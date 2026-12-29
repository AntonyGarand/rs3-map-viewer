//! Reads things from the cache and writes them the way `pack` describes.

use crate::pack::{File, Grid, Meshes};
use anyhow::{Context, Result, anyhow};
use half::f16;
use image::codecs::{jpeg::JpegEncoder, webp::WebPEncoder};
use rayon::prelude::*;
use rsct::anim::Animation;
use rsct::backdrop::Sky;
use rsct::cache::{Cache, Kind};
use rsct::image2d::Img;
use rsct::model::Model;
use rsct::outfit::{self, Look, Wardrobe};
use rsct::transmog::size_of;
use rsct::map::Map;
use rsct::places::Places;
use rsct::routes::Place;
use rsct::world::{Block, Figure, Ground, How, Laid, Mat, Mesh, Moving, Show, Spot, TILE, World};
use rustc_hash::FxHashMap;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, OnceLock};

/// Tiles along a side of a map square.
const SIDE: usize = 64;
/// Tiles around a square whose heights are sent as well, for things that reach over its edge.
const AROUND: i32 = 16;
/// Units that are told apart far away.
const COARSE: f32 = 4.0;
/// Longest side of a texture.
const FINE: usize = 256;
/// Pictures in a second of an animation, and the most for one.
const FPS: f32 = 25.0;
const MOST: usize = 150;

/// What the player seems to do when XP comes in. The recording does not say which animation it
/// was, so these are the usual ones, by their names in the cache.
const ACTIONS: [(&str, &str); 20] = [
    ("punch", "HUMAN_UNARMEDPUNCH"),
    ("melee", "HUMAN_SWORD_SLASH"),
    ("ranged", "HUMAN_BOW"),
    ("magic", "HUMAN_CASTSTRIKE"),
    ("necromancy", "PLAYER_COMBAT_AUTO_ATTACK_NECROMANCY_ARMGUARD"),
    ("Death", "HUMAN_DEATH"),
    ("take", "HUMAN_PICKUPFLOOR_2013_UPDATE"),
    ("woodcutting", "HUMAN_WOODCUTTING_ANMA_AXE_2013_UPDATE"),
    ("mining", "HUMAN_MINING_FIREDUP_ADZE"),
    ("fishing", "HUMAN_FISHING_CASTING"),
    ("cooking", "HUMAN_COOKING"),
    ("firemaking", "HUMAN_CREATEFIRE"),
    ("smithing", "HUMAN_SMITHING"),
    ("crafting", "HUMAN_LEATHER_CRAFTING"),
    ("runecrafting", "HUMAN_RUNECRAFT"),
    ("prayer", "COMBAT_2012_BURY_BONES"),
    ("herblore", "HUMAN_HERBING_VIAL"),
    ("fletching", "HUMAN_FLETCHING"),
    ("thieving", "HUMAN_PICKPOCKET"),
    ("farming", "HUMAN_FARMING"),
];

/// The skeleton of people.
const HUMAN: u32 = 0;

/// The animation with this word in its name that has most words in common with `name`.
fn most_like(name: &str, word: &str, all: &[(u32, String)]) -> Option<u32> {
    let own: Vec<&str> = name.split('_').collect();
    let score = |n: &str| {
        let words: Vec<&str> = n.split('_').collect();
        let start = own.iter().zip(&words).take_while(|(a, b)| a == b).count() as i32;
        let common = words.iter().filter(|w| own.contains(w)).count() as i32;
        (start > 0 && words.contains(&word) && !words.contains(&"SPOTANIM")).then_some(start * 4 + common * 6 - words.len() as i32 * 2)
    };
    // The first of equals: later ones are often variations.
    all.iter().filter_map(|(id, n)| Some((score(n)?, std::cmp::Reverse(*id)))).max().map(|b| b.1.0)
}

pub struct Baker {
    c: Arc<Cache>,
    world: World,
    wardrobe: Wardrobe,
    /// Outfits to choose from, by their place in the wardrobe; the first is plain clothes.
    outfits: Vec<Option<usize>>,
    actions: Vec<(&'static str, u32)>,
    /// Who stands in each square.
    folk: HashMap<(u8, u8), Vec<(u32, Place)>>,
    places: Places,
    map: OnceLock<Option<Map>>,
    /// Squares made since what nobody uses any more was forgotten.
    since: AtomicUsize,
}

/// The materials of a file, each once.
#[derive(Default)]
struct Materials(Vec<i32>, HashMap<i32, u16>);
impl Materials {
    fn place(&mut self, id: i32) -> u16 {
        if id < 0 {
            return u16::MAX;
        }
        *self.1.entry(id).or_insert_with(|| {
            self.0.push(id);
            self.0.len() as u16 - 1
        })
    }
    fn json(&self, w: &World, alive: bool) -> Value {
        self.0.iter().map(|id| match w.surface(*id) {
            Some(s) => json!({ "id": id, "tint": s.material.seen(!alive), "alpha": s.material.alpha, "cutoff": s.material.cutoff, "glow": s.material.glow, "texture": s.texture.is_some(), "grass": w.is_grass(*id),
                // Shown until the texture has arrived.
                "mean": s.texture.as_ref().and_then(|t| t.0.last()).map(|t| mean(t).map(|v| v.round() as u8)) }),
            None => json!({ "id": id, "tint": 0, "alpha": 0, "cutoff": 128, "glow": false, "texture": false }),
        }).collect()
    }
}

impl Baker {
    pub fn new(c: Arc<Cache>) -> Result<Self> {
        let mut world = World::new(c.clone(), FINE)?;
        // Browsers do that.
        world.lay_small = false;
        // People are sent on their own, so that they can move.
        let folk = std::mem::take(&mut world.folk);
        let places = Places::new(&c)?;
        let wardrobe = Wardrobe::load(&c)?;
        let outfits = std::iter::once(None).chain(wardrobe.presets.iter().enumerate().filter(|p| matches!(p.1.group, "Best in slot" | "Classic looks")).map(|p| Some(p.0))).collect();
        let names: HashMap<String, u32> = c.animation_ids()?.into_iter().filter_map(|i| Some((c.internal("animation", i)?, i))).collect();
        let actions = ACTIONS.iter().filter_map(|(k, n)| Some((*k, *names.get(*n)?))).collect();
        // Finding out which animations belong together takes some seconds: not while someone waits.
        let early = c.clone();
        std::thread::spawn(move || early.animations_with(HUMAN).map(drop));
        Ok(Self { c, world, wardrobe, outfits, actions, folk, places, map: OnceLock::new(), since: Default::default() })
    }
    pub fn info(&self, build: &str) -> Result<Vec<u8>> {
        let names: Vec<&str> = self.outfits.iter().map(|o| o.map_or("Plain clothes", |i| &self.wardrobe.presets[i].name)).collect();
        Ok(serde_json::to_vec(&json!({ "build": build, "outfits": names }))?)
    }

    // ------------------------------------------------------------- squares

    /// The file of a square, and the one of how it looks from far away.
    pub fn square(&self, at: (u8, u8)) -> Result<[Vec<u8>; 2]> {
        let w = &self.world;
        let ground = w.ground(at).context("there is nothing here")?;
        let mut b = w.block(at)?;
        let base = [at.0 as f32 * SIDE as f32 * TILE, 0.0, at.1 as f32 * SIDE as f32 * TILE];
        for c in b.meshes.iter_mut().flat_map(|m| &mut m.corners) {
            c.pos = std::array::from_fn(|i| c.pos[i] - base[i]);
        }
        let (far, near) = rayon::join(|| self.far(&b, base), || self.near(at, &b, &ground, base));
        drop(b);
        // Neighbours need much of the same.
        if self.since.fetch_add(1, Relaxed) % 16 == 15 {
            w.tidy();
        }
        Ok([near?, far?])
    }
    fn near(&self, at: (u8, u8), b: &Block, ground: &Ground, base: [f32; 3]) -> Result<Vec<u8>> {
        let w = &self.world;
        let show = Show { people: false, quest: false };
        let (mut file, mut materials, mut meshes) = (File::default(), Materials::default(), Meshes::new(0));
        let mut models = Meshes::new(0);

        let ends = b.meshes(show).filter(|m| m.piece.is_some()).flat_map(|m| [m.low, m.high]).map(|p| std::array::from_fn(|i| p[i] - base[i]));
        let grid = Grid::around(b.meshes(show).flat_map(|m| &m.corners).map(|c| c.pos).chain(ends), 1.0);
        let mut land = vec![];
        // Things that follow the ground are sent once, and laid out by the browser.
        let laid = self.laid(at, b, base, grid, &mut models, &mut materials, &mut file)?;
        for m in b.meshes(show).filter(|m| m.piece.is_none()) {
            for mut g in self.groups(&mut meshes, &mut materials, m, &[], grid) {
                g["level"] = m.level.into();
                g["small"] = m.small.into();
                g["box"] = json!([m.low, m.high].map(|p| [p[0] - base[0], p[1], p[2] - base[2]]));
                land.push(g);
            }
        }

        // Every kind of object once, and all the places where it stands.
        let mut place: HashMap<*const rsct::world::Form, usize> = HashMap::new();
        let mut spots: Vec<Vec<&Spot>> = vec![];
        for s in b.spots(show) {
            let i = *place.entry(Arc::as_ptr(&s.form)).or_insert_with(|| {
                spots.push(vec![]);
                spots.len() - 1
            });
            spots[i].push(s);
        }
        // What moves starts from another pose.
        let posed: Vec<Option<Mesh>> = spots.par_iter().map(|list| {
            let f = &list[0].form;
            f.moves.as_ref().filter(|_| f.mesh.skin.len() == f.mesh.corners.len())?;
            let mut mesh = Mesh { corners: f.mesh.corners.clone(), index: f.mesh.index.clone(), patches: f.mesh.patches.clone(), ..Default::default() };
            for (c, s) in mesh.corners.iter_mut().zip(&f.mesh.skin) {
                (c.pos, c.normal) = (s.pos, [s.normal[0], s.normal[1], s.normal[2], c.normal[3]]);
            }
            Some(mesh)
        }).collect();
        let (mut forms, mut alive, mut mats, mut names) = (vec![], vec![], vec![], serde_json::Map::new());
        // What moves has bones, which the rest has no room for.
        let mut bending = Meshes::new(1);
        for (list, posed) in spots.iter().zip(&posed) {
            let f = &list[0].form;
            let mut form = json!({
                "first": mats.len() / 12,
                "spots": list.iter().map(|s| json!([s.level, s.id, s.centre[0] - base[0], s.centre[1], s.centre[2] - base[2], s.radius])).collect::<Vec<_>>(),
            });
            for s in list {
                let mut m: Mat = s.mat;
                (0..3).for_each(|i| m[i][3] -= base[i]);
                mats.extend(m.as_flattened());
                self.note(&mut names, s.id);
            }
            if let (Some(m), Some(mesh)) = (&f.moves, posed) {
                let grid = Grid::around(mesh.corners.iter().map(|c| c.pos), 1.0);
                form["groups"] = self.groups(&mut bending, &mut materials, mesh, &[&f.mesh.skin], grid).into();
                form["animation"] = moving(&mut file, m)?;
                alive.push(form);
            } else {
                let grid = Grid::around(f.mesh.corners.iter().map(|c| c.pos), 1.0);
                form["groups"] = self.groups(&mut meshes, &mut materials, &f.mesh, &[], grid).into();
                forms.push(form);
            }
        }
        let named: Vec<Value> = b.named(show).filter(|n| self.note(&mut names, n.id)).map(|n| json!([n.id, n.centre[0] - base[0], n.centre[1], n.centre[2] - base[2], n.radius])).collect();

        // Heights of the corners between tiles, floor by floor, and one byte for each tile:
        // 1 bridge, 2 roof, 4 ground, 8 water.
        let heights: Vec<f32> = (0..4).flat_map(|l| (0..=SIDE).flat_map(move |x| (0..=SIDE).map(move |z| (l, x, z)))).map(|(l, x, z)| w.height(l, base[0] + x as f32 * TILE, base[2] + z as f32 * TILE)).collect();
        let tiles: Vec<u8> = (0..4).flat_map(|l| (0..SIDE).flat_map(move |x| (0..SIDE).map(move |z| (l, x, z)))).map(|(l, x, z)| {
            let f = ground.flags.get((l * SIDE + x) * SIDE + z).copied().unwrap_or(0);
            let (soil, _, wet) = ground.tile(l, x, z);
            (f >> 1 & 1) | (f >> 1 & 2) | (soil as u8) << 2 | (wet as u8) << 3
        }).collect();

        let head = json!({
            "air": air(b),
            "materials": materials.json(w, false),
            "land": land,
            "laid": laid,
            "models": models.finish(&mut file)?,
            "forms": forms,
            "alive": alive,
            "names": names,
            "named": named,
            "people": self.people(at),
            "mats": file.floats(&mats),
            "heights": file.floats(&heights),
            "tiles": file.put(&tiles, tiles.len()),
            "mesh": meshes.finish(&mut file)?,
            "bending": bending.finish(&mut file)?,
        });
        file.whole(&head)
    }

    /// Every kind of thing that follows the ground, where they stand, and the ground around them.
    #[allow(clippy::too_many_arguments)]
    fn laid<'a>(&self, at: (u8, u8), b: &'a Block, base: [f32; 3], grid: Grid, models: &mut Meshes<'a>, materials: &mut Materials, file: &mut File) -> Result<Value> {
        let mut all: Vec<&Laid> = b.laid.iter().filter(|l| !l.spot.quest).collect();
        all.sort_by_key(|l| l.piece);
        let mut place: HashMap<*const rsct::world::Form, u16> = HashMap::new();
        let mut forms: Vec<Value> = vec![];
        let mut spots = vec![];
        for l in &all {
            let f = &l.spot.form;
            let form = *place.entry(Arc::as_ptr(f)).or_insert_with(|| {
                let grid = Grid::around(f.mesh.corners.iter().map(|c| c.pos), 1.0);
                forms.push(self.groups(models, materials, &f.mesh, &[], grid).into());
                forms.len() as u16 - 1
            });
            let mut m = l.spot.mat;
            (0..3).for_each(|i| m[i][3] -= base[i]);
            let mut row = [0.0f32; 16];
            row[..12].copy_from_slice(m.as_flattened());
            row[12..].copy_from_slice(&[l.by[0], l.by[1], l.base, f32::from_bits(form as u32 | (l.kind as u32) << 16 | (l.level as u32) << 24)]);
            spots.push(row);
        }
        let pieces: Vec<Value> = b.meshes.iter().filter(|m| !m.quest).filter_map(|m| {
            let count = all.iter().filter(|l| Some(l.piece) == m.piece).count();
            m.piece.map(|_| json!({ "count": count, "level": m.level, "small": m.small, "box": json!([m.low, m.high].map(|p| [p[0] - base[0], p[1], p[2] - base[2]])) }))
        }).collect();
        let floors = all.iter().map(|l| l.level as i32 + 1).max().unwrap_or(0);
        let side = SIDE as i32 + 2 * AROUND;
        let (x0, z0) = (at.0 as i32 * SIDE as i32 - AROUND, at.1 as i32 * SIDE as i32 - AROUND);
        let ground: Vec<(f32, [u8; 4])> = (0..floors).flat_map(|l| (0..=side).flat_map(move |x| (0..=side).map(move |z| (l, x, z)))).map(|(l, x, z)| self.world.corner_of(l as usize, x0 + x, z0 + z)).collect();
        let ground: Vec<[u8; 8]> = ground.into_iter().map(|(h, c)| { let h = h.to_le_bytes(); [h[0], h[1], h[2], h[3], c[0], c[1], c[2], c[3]] }).collect();
        Ok(json!({ "offset": grid.offset, "scale": grid.scale, "forms": forms, "pieces": pieces, "spots": file.vertices(&spots)?, "around": AROUND, "ground": file.vertices(&ground)? }))
    }

    /// Keeps the name of an object. False when it has none.
    fn note(&self, names: &mut serde_json::Map<String, Value>, id: u32) -> bool {
        let key = id.to_string();
        if names.contains_key(&key) {
            return true;
        }
        let name = self.name(Kind::Object, id);
        name.map(|n| names.insert(key, n.into())).is_some()
    }
    fn name(&self, kind: Kind, id: u32) -> Option<String> {
        let m = self.c.config(kind, id).ok()?;
        let name = rsct::cache::plain(m.get("name")?.as_str()?);
        (!name.is_empty() && name != "null").then_some(name)
    }

    /// Who stands in a square: number, name, tile, floor and the way they look.
    fn people(&self, at: (u8, u8)) -> Vec<Value> {
        self.folk.get(&at).into_iter().flatten().filter_map(|(id, (x, z, level))| {
            let (id, quest) = self.world.who(*id)?;
            let id = self.world.real(Kind::Npc, id);
            let name = self.name(Kind::Npc, id).filter(|_| !quest);
            let size = self.c.config(Kind::Npc, id).ok()?.get("size").and_then(Value::as_u64).unwrap_or(1).clamp(1, 16);
            // Not all of them face the same way.
            let turn = (id.wrapping_mul(7) ^ x.wrapping_mul(13) ^ z.wrapping_mul(31)) % 8 * 45;
            (!quest).then(|| json!([id, name, x % 64, z % 64, level, turn, size]))
        }).collect()
    }

    /// A square with few triangles and only what is large, as one piece for each floor.
    fn far(&self, b: &Block, base: [f32; 3]) -> Result<Vec<u8>> {
        let show = Show { people: false, quest: false };
        let mut floors: [Mesh; 4] = Default::default();
        fn put(to: &mut Mesh, corners: impl Iterator<Item = rsct::world::Corner>, index: &[u32], how: How, material: i32) {
            let start = to.corners.len() as u32;
            to.corners.extend(corners);
            to.patches.push(rsct::world::Patch { how, material, first: to.index.len() as u32, count: index.len() as u32 });
            to.index.extend(index.iter().map(|i| i + start));
        }
        let patches: Vec<_> = b.meshes(show).flat_map(|m| m.patches.iter().filter(|p| p.how != How::Glass).map(move |p| (m, p))).collect();
        let less: Vec<_> = patches.par_iter().map(|(m, p)| {
            let index = &m.index[p.first as usize..][..p.count as usize];
            let soil = index.first().is_some_and(|i| m.corners[*i as usize].normal[3] == 127);
            if soil || p.how != How::Solid {
                Some((index.iter().map(|i| m.corners[*i as usize]).collect(), (0..index.len() as u32).collect()))
            } else {
                (!m.small).then(|| simpler(&m.corners, index, 0.12, 0.04))
            }
        }).collect();
        for ((m, p), less) in patches.iter().zip(less) {
            if let Some((corners, index)) = less {
                put(&mut floors[m.level as usize & 3], corners.into_iter(), &index, p.how, p.material);
            }
        }
        // Every kind of object is made simpler once.
        type Less = Vec<(i32, Vec<rsct::world::Corner>, Vec<u32>)>;
        let large: Vec<&Spot> = b.spots(show).filter(|s| s.radius > LARGE).collect();
        let kinds: HashMap<_, _> = large.iter().map(|s| (Arc::as_ptr(&s.form) as usize, &s.form.mesh)).collect();
        let known: HashMap<usize, Less> = kinds.into_par_iter().map(|(kind, m)| {
            (kind, m.patches.iter().filter(|p| p.how == How::Solid).map(|p| {
                let (c, i) = simpler(&m.corners, &m.index[p.first as usize..][..p.count as usize], 0.06, 0.12);
                (p.material, c, i)
            }).collect())
        }).collect();
        for s in large {
            let less = &known[&(Arc::as_ptr(&s.form) as usize)];
            let m = s.mat;
            for (material, corners, index) in less {
                put(&mut floors[s.level as usize & 3], corners.iter().map(|c| {
                    let mut c = *c;
                    let n = c.normal.map(f32::from);
                    let turned: [f32; 3] = std::array::from_fn(|i| m[i][0] * n[0] + m[i][1] * n[1] + m[i][2] * n[2]);
                    let long = turned.iter().map(|v| v * v).sum::<f32>().sqrt().max(0.001);
                    c.pos = std::array::from_fn(|i| m[i][0] * c.pos[0] + m[i][1] * c.pos[1] + m[i][2] * c.pos[2] + m[i][3] - base[i]);
                    (0..3).for_each(|i| c.normal[i] = (turned[i] / long * 127.0) as i8);
                    c
                }), index, How::Solid, *material);
            }
        }
        // From far away only the mean colour of a texture is seen, except where it has holes.
        for m in &mut floors {
            for p in &mut m.patches {
                let Some(s) = self.world.surface(p.material).filter(|s| s.material.alpha != 1) else { continue };
                let Some(mean) = s.texture.as_ref().and_then(|t| t.0.last()).map(mean) else { continue };
                let tint = s.material.seen(true);
                // Every corner belongs to one patch, but may be used more than once.
                let own: std::collections::HashSet<u32> = m.index[p.first as usize..][..p.count as usize].iter().copied().collect();
                for i in own {
                    let c = &mut m.corners[i as usize];
                    c.uv = [0.0; 2];
                    (0..3).for_each(|k| c.colour[k] = ((1.0 + (c.colour[k] as f32 / 255.0 - 1.0) * tint) * mean[k]) as u8 & 0xfc);
                }
                p.material = -1;
            }
        }
        let (mut file, mut materials, mut meshes) = (File::default(), Materials::default(), Meshes::new(0));
        let grid = Grid::around(floors.iter().flat_map(|m| &m.corners).map(|c| c.pos), COARSE);
        let mut land = vec![];
        for (level, m) in floors.iter().enumerate() {
            let (mut low, mut high) = ([f32::MAX; 3], [f32::MIN; 3]);
            for c in &m.corners {
                (0..3).for_each(|i| (low[i], high[i]) = (low[i].min(c.pos[i]), high[i].max(c.pos[i])));
            }
            for mut g in self.groups(&mut meshes, &mut materials, m, &[], grid) {
                g["level"] = level.into();
                g["small"] = false.into();
                g["box"] = json!([low, high]);
                land.push(g);
            }
        }
        let head = json!({ "air": air(b), "materials": materials.json(&self.world, false), "land": land, "mesh": meshes.finish(&mut file)? });
        file.whole(&head)
    }

    // -------------------------------------------------------------- the map

    /// Towns, dungeons and people, to search in.
    pub fn atlas(&self) -> Result<Vec<u8>> {
        let mut people: std::collections::BTreeMap<String, Vec<Value>> = Default::default();
        for (id, (x, z, level)) in self.folk.values().flatten() {
            if let Some((id, false)) = self.world.who(*id)
                && let Some(name) = self.name(Kind::Npc, self.world.real(Kind::Npc, id))
            {
                people.entry(name).or_default().push(json!([x, z, level]));
            }
        }
        let areas: Vec<Value> = self.places.areas.iter().filter(|a| a.name != "RuneScape Surface").map(|a| { let ([x, z], [w, h]) = a.view(); json!([a.name, x, z, a.level, w.max(h), a.parts.iter().map(|p| p.1).collect::<Vec<_>>()]) }).collect();
        Ok(serde_json::to_vec(&json!({
            "towns": self.places.towns.iter().map(|(n, size, x, z)| json!([n, x, z, size])).collect::<Vec<_>>(),
            "areas": areas,
            "people": people,
            "squares": self.squares(),
        }))?)
    }
    /// All squares that exist, those that are most likely to be looked at first.
    pub fn squares(&self) -> Vec<(u8, u8)> {
        let mut all: Vec<(u8, u8)> = self.c.table(rsct::core::idx::MAPS).map(|t| t.files.iter().filter(|f| f.1.entries.contains(&3)).map(|(k, _)| ((k & 127) as u8, (k >> 7) as u8)).collect()).unwrap_or_default();
        // From Lumbridge outwards.
        all.sort_by_key(|(x, z)| (*x as i32 - 50).pow(2) + (*z as i32 - 50).pow(2));
        all
    }
    /// Everybody who stands somewhere, as the squares name them.
    pub fn everybody(&self) -> std::collections::BTreeSet<u32> {
        self.folk.values().flatten().filter_map(|(id, _)| self.world.who(*id)).filter(|w| !w.1).map(|w| self.world.real(Kind::Npc, w.0)).collect()
    }
    pub fn outfits(&self) -> usize {
        self.outfits.len()
    }
    /// Reads what the pictures need, which takes a few seconds.
    pub fn open_map(&self) -> Option<&Map> {
        self.map.get_or_init(|| Map::new(self.c.clone()).ok()).as_ref()
    }
    /// A picture from above, 256 wide. Each step of `zoom` shows twice as many squares along a side.
    pub fn picture(&self, zoom: u32, x: u32, z: u32) -> Result<Vec<u8>> {
        let map = self.open_map().context("there is no map")?;
        let img = draw(map, zoom, x, z).context("there is nothing here")?;
        encode(&img, false)
    }

    /// The triangles of a mesh by the way they are drawn.
    fn groups<'a>(&self, to: &mut Meshes<'a>, materials: &mut Materials, m: &'a Mesh, skins: &[&'a [rsct::world::Skin]], g: Grid) -> Vec<Value> {
        let mut by: Vec<(&str, Vec<(u32, u16)>)> = vec![];
        for p in &m.patches {
            let index = &m.index[p.first as usize..][..p.count as usize];
            let place = materials.place(p.material);
            let adds = self.world.surface(p.material).is_some_and(|s| s.material.adds);
            for t in index.as_chunks::<3>().0 {
                // The ground on its own: its textures run on and on.
                let how = match p.how {
                    How::Solid if m.corners[t[0] as usize].normal[3] == 127 => "soil",
                    How::Solid | How::Floor => "solid",
                    How::Fading => "fading",
                    How::Glass if adds => "light",
                    How::Glass => "glass",
                    How::Water => "water",
                };
                let list = match by.iter_mut().position(|b| b.0 == how) {
                    Some(i) => &mut by[i].1,
                    None => {
                        by.push((how, vec![]));
                        &mut by.last_mut().expect("just added").1
                    }
                };
                list.extend(t.map(|i| (i, place)));
            }
        }
        by.into_iter().map(|(how, index)| {
            let mut v = to.add(&m.corners, skins, index, g);
            v["how"] = how.into();
            v
        }).collect()
    }

    // ---------------------------------------------------------- characters

    /// Someone with all their animations, or only the one of standing around.
    pub fn npc(&self, id: u32, idle: bool) -> Result<Vec<u8>> {
        let id = self.world.real(Kind::Npc, id);
        let model = self.c.config_model(Kind::Npc, id)?;
        let [wide, high] = size_of(&self.c.config(Kind::Npc, id)?);
        let mut moves = self.c.own_animations(Kind::Npc, id);
        if idle {
            let stand = moves.iter().position(|m| m.0 == "Stand").unwrap_or(0);
            moves = moves.into_iter().skip(stand).take(1).collect();
        } else {
            moves.extend(self.fighting(&moves));
        }
        self.figure(&model, [wide, high, wide], &moves)
    }
    pub fn player(&self, outfit: usize, woman: bool) -> Result<Vec<u8>> {
        let preset = self.outfits.get(outfit).context("no such outfit")?;
        let mut look = Look { woman, ..Default::default() };
        if let Some(p) = preset {
            self.wardrobe.put_on(&mut look, &self.wardrobe.presets[*p]);
        }
        let (model, _) = outfit::model(&self.c, &self.wardrobe, &look)?;
        let mut moves = outfit::movements(&self.c, &self.wardrobe, &look);
        // Nobody boxes with a sword in the hand.
        let other = if look.worn.contains_key(&3) { "punch" } else { "melee" };
        moves.extend(self.actions.iter().filter(|a| a.0 != other).map(|(k, a)| (if *k == "punch" { "melee" } else { k }.to_string(), *a)));
        self.figure(&model, [1.0; 3], &moves)
    }
    /// How a creature hits and dies. Its settings do not say, but the names of animations made
    /// for the same bones do: the one most like the name of how it stands is taken.
    fn fighting(&self, own: &[(String, u32)]) -> Vec<(String, u32)> {
        let Some((_, stand)) = own.iter().find(|a| a.0 == "Stand").or(own.first()) else { return vec![] };
        let Ok(a) = self.c.animation(*stand) else { return vec![] };
        if a.skeleton == HUMAN {
            return self.actions.iter().filter(|a| matches!(a.0, "punch" | "Death")).map(|(k, a)| (if *k == "punch" { "Attack" } else { k }.to_string(), *a)).collect();
        }
        let name = self.c.internal("animation", *stand).unwrap_or_default();
        let all = self.c.animations_with(a.skeleton).unwrap_or_default();
        ["Attack", "Death"].iter().filter_map(|k| Some((k.to_string(), most_like(&name, &k.to_uppercase(), &all)?))).collect()
    }
    fn figure(&self, model: &Model, scale: [f32; 3], moves: &[(String, u32)]) -> Result<Vec<u8>> {
        let f: Figure = self.world.figure(model, 0).ok_or_else(|| anyhow!("there is nothing to see"))?;
        let (mut file, mut materials, mut meshes) = (File::default(), Materials::default(), Meshes::new(2));
        let still = f.still();
        let grid = Grid::around(still.mesh.corners.iter().map(|c| c.pos), 1.0);
        // Models without bones of a kind do not move with the animations of that kind.
        let none = vec![rsct::world::Skin { share: [255, 0, 0, 0], ..Default::default() }; still.mesh.corners.len()];
        let skins = [0, 1].map(|i| { let s = &f.forms[i].mesh.skin; if s.is_empty() { &none[..] } else { &s[..] } });
        let groups = self.groups(&mut meshes, &mut materials, &still.mesh, &skins, grid);

        let mut animations = vec![];
        for (name, id) in moves {
            // Only what the viewer can use.
            if name.starts_with("Walk ") || name.starts_with("Turn") {
                continue;
            }
            let Ok(a) = self.c.animation(*id) else { continue };
            if a.fits(model) && a.length > 0.0 {
                animations.extend(self.animation(&mut file, &f, &a, name, scale)?);
            }
        }
        let head = json!({
            "materials": materials.json(&self.world, true),
            "groups": groups,
            "scale": scale,
            "height": still.mesh.high[1] * scale[1],
            "radius": still.radius * scale[0].max(scale[1]),
            "animations": animations,
            "mesh": meshes.finish(&mut file)?,
        });
        self.world.tidy();
        file.whole(&head)
    }
    /// Where every bone is in every picture, as three rows of four numbers of 16 bits.
    fn animation(&self, file: &mut File, f: &Figure, a: &Animation, name: &str, scale: [f32; 3]) -> Result<Option<Value>> {
        // Most of a death is lying there.
        let length = if name == "Death" { a.length.min(3.0) } else { a.length };
        let frames = ((length * FPS).ceil() as usize).clamp(1, MOST);
        let mut data: Vec<[f16; 12]> = vec![];
        let mut bones = 0;
        for i in 0..frames {
            let (_, Some(all)) = f.pose(a, length * i as f32 / frames as f32) else { return Ok(None) };
            bones = all.len();
            for m in all {
                data.push(std::array::from_fn(|k| f16::from_f32(m[k / 4][k % 4] * scale[k / 4])));
            }
        }
        // One bone after the other, as they change little from picture to picture.
        let sorted: Vec<[u16; 12]> = (0..bones).flat_map(|b| (0..frames).map(move |i| i * bones + b)).map(|i| data[i].map(f16::to_bits)).collect();
        Ok(Some(json!({ "name": name, "seconds": length, "frames": frames, "bones": bones, "skin": a.is_skeletal() as u8, "data": file.vertices(&sorted)? })))
    }

    // ------------------------------------------------------------ pictures

    pub fn texture(&self, id: u32) -> Result<Vec<u8>> {
        let s = self.world.surface(id as i32).with_context(|| format!("no material {id}"))?;
        let picture = s.texture.as_ref().and_then(|t| t.0.first()).context("it has no texture")?;
        encode(picture, s.material.alpha == 0)
    }
    pub fn sky(&self, id: u32) -> Result<Vec<u8>> {
        let sky = self.world.sky(id, 512).with_context(|| format!("no sky {id}"))?;
        let all = match &*sky {
            Sky::Plain(c) => Img { w: 1, h: 6, px: [c[0], c[1], c[2], 255].repeat(6) },
            Sky::Cube(f) => Img { w: f[0].w, h: f[0].h * 6, px: f.iter().flat_map(|i| &i.px).copied().collect() },
        };
        encode(&all, true)
    }
}
fn air(b: &Block) -> Value {
    let a = &b.air;
    json!({ "sun": a.sun, "around": a.around, "way": a.way, "fog": a.fog, "thick": a.thick, "sky": a.sky })
}
/// Objects smaller than this (half their size, in game units) are not seen from far away.
const LARGE: f32 = 420.0;

/// The mean colour, as the eye would see it.
fn mean(i: &Img) -> [f32; 3] {
    let count = (i.px.len() / 4).max(1) as f32;
    std::array::from_fn(|k| (i.px.iter().skip(k).step_by(4).map(|v| (*v as f32).powi(2)).sum::<f32>() / count).sqrt())
}

/// Fewer triangles that look nearly the same, and only the corners they need.
fn simpler(corners: &[rsct::world::Corner], index: &[u32], share: f32, error: f32) -> (Vec<rsct::world::Corner>, Vec<u32>) {
    // The same corner must have one number for it to be recognised.
    let mut known: FxHashMap<[u32; 8], u32> = Default::default();
    let mut own: Vec<rsct::world::Corner> = vec![];
    let list: Vec<u32> = index.iter().map(|i| {
        let c = corners[*i as usize];
        let [nx, ny, nz, nw] = c.normal.map(|v| v as u8 as u32);
        let key = [c.pos[0].to_bits(), c.pos[1].to_bits(), c.pos[2].to_bits(), c.uv[0].to_bits(), c.uv[1].to_bits(), u32::from_le_bytes(c.colour), nx | ny << 8 | nz << 16 | nw << 24, 0];
        *known.entry(key).or_insert_with(|| {
            own.push(c);
            own.len() as u32 - 1
        })
    }).collect();
    let places: Vec<u8> = own.iter().flat_map(|c| c.pos).flat_map(f32::to_ne_bytes).collect();
    let Ok(view) = meshopt::VertexDataAdapter::new(&places, 12, 0) else { return (own, list) };
    let target = ((list.len() as f32 * share) as usize / 3 * 3).max(36);
    let options = meshopt::SimplifyOptions::Permissive | meshopt::SimplifyOptions::Prune;
    let less = if list.len() > target { meshopt::simplify(&list, &view, target, error, options, None) } else { list };
    let mut place = vec![u32::MAX; own.len()];
    let mut used = vec![];
    let less = less.into_iter().map(|i| {
        let p = &mut place[i as usize];
        if *p == u32::MAX {
            *p = used.len() as u32;
            used.push(own[i as usize]);
        }
        *p
    }).collect();
    (used, less)
}

/// The bones of something that moves by itself, as in `Baker::animation`.
fn moving(file: &mut File, m: &Moving) -> Result<Value> {
    let frames = ((m.length() * FPS).ceil() as usize).clamp(2, MOST);
    let all: Vec<Vec<Mat>> = (0..frames).map(|i| m.bones(m.length() * i as f32 / frames as f32, 0.0)).collect();
    let bones = all[0].len();
    let sorted: Vec<[u16; 12]> = (0..bones).flat_map(|b| all.iter().map(move |f| std::array::from_fn(|k| f16::from_f32(f[b][k / 4][k % 4]).to_bits()))).collect();
    Ok(json!({ "seconds": m.length(), "frames": frames, "bones": bones, "data": file.vertices(&sorted)? }))
}

/// Side of a picture of the map.
const PICTURE: usize = 256;
fn draw(map: &Map, zoom: u32, x: u32, z: u32) -> Option<Img> {
    if zoom == 0 {
        return map.draw((x.try_into().ok()?, z.try_into().ok()?), 0, PICTURE).ok();
    }
    let parts: Vec<Option<Img>> = [(0, 1), (1, 1), (0, 0), (1, 0)].into_par_iter().map(|(i, j)| draw(map, zoom - 1, x * 2 + i, z * 2 + j)).collect();
    if parts.iter().all(Option::is_none) {
        return None;
    }
    let mut all = Img::new(PICTURE, PICTURE);
    for (n, part) in parts.iter().enumerate() {
        let Some(part) = part.as_ref().map(Img::half) else { continue };
        let (left, top) = (n % 2 * PICTURE / 2, n / 2 * PICTURE / 2);
        for row in 0..part.h.min(PICTURE / 2) {
            let to = ((top + row) * PICTURE + left) * 4;
            all.px[to..to + part.w * 4].copy_from_slice(&part.px[row * part.w * 4..][..part.w * 4]);
        }
    }
    Some(all)
}
fn encode(i: &Img, solid: bool) -> Result<Vec<u8>> {
    let mut out = vec![];
    let (w, h) = (i.w as u32, i.h as u32);
    if solid {
        let rgb: Vec<u8> = i.px.as_chunks::<4>().0.iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
        JpegEncoder::new_with_quality(&mut out, 88).encode(&rgb, w, h, image::ExtendedColorType::Rgb8)?;
    } else {
        WebPEncoder::new_lossless(&mut out).encode(&i.px, w, h, image::ExtendedColorType::Rgba8)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_how_a_creature_fights() {
        let all: Vec<(u32, String)> = [
            "SLICE_SURFACE_GOBLIN_DEATH", "SLICE_SURFACE_GOBLIN_SQUAT_UNARMED_ATTACK", "SLICE_SURFACE_GOBLIN_ARMED_ATTACK",
            "SLICE_SURFACE_GOBLIN_SQUAT_ATTACK_SPEAR", "SLICE_SURFACE_GOBLIN_DEATH_SPEAR", "GODWARS_GOBLIN_ATTACK", "LOTG_DEATH",
        ].iter().enumerate().map(|(i, n)| (i as u32, n.to_string())).collect();
        let of = |name, word| most_like(name, word, &all);
        assert_eq!(of("SLICE_SURFACE_GOBLIN_SQUAT_READY_SPEAR", "ATTACK"), Some(3));
        assert_eq!(of("SLICE_SURFACE_GOBLIN_SQUAT_READY_SPEAR", "DEATH"), Some(4));
        assert_eq!(of("SLICE_SURFACE_GOBLIN_READY", "DEATH"), Some(0));
        assert_eq!(of("SPIDER_READY", "ATTACK"), None);
    }
}
