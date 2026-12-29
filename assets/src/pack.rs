//! Small files for triangles: corners become 20 bytes, equal ones are stored
//! once, and the rest is squeezed with meshoptimizer.
//!
//! A file is the length of a JSON text (4 bytes, little endian), that text, and
//! data. The JSON names places in the data as [first byte, bytes, count].

use anyhow::Result;
use rayon::prelude::*;
use rsct::world::{Corner, Skin};
use rustc_hash::FxHashMap;
use serde_json::{Value, json};

/// As the graphics card reads it. See web/src/world/format.js.
#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
#[repr(C)]
pub struct Packed {
    pos: [i16; 3],
    /// Place in the list of materials, or 0xffff for none.
    material: u16,
    normal: [i8; 4],
    colour: [u8; 4],
    uv: [i16; 2],
}
#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
#[repr(C)]
pub struct Bones {
    bones: [u16; 4],
    share: [u8; 4],
}
impl From<&Skin> for Bones {
    fn from(s: &Skin) -> Self {
        Self { bones: s.bones, share: s.share }
    }
}

/// How whole numbers become places: number * scale + offset.
#[derive(Clone, Copy)]
pub struct Grid {
    pub offset: [f32; 3],
    pub scale: f32,
}
impl Grid {
    /// `step`: the smallest difference in units. All places are a multiple of it, so that
    /// neighbours fit together exactly.
    pub fn around(points: impl Iterator<Item = [f32; 3]>, step: f32) -> Self {
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in points {
            for i in 0..3 {
                (lo[i], hi[i]) = (lo[i].min(p[i]), hi[i].max(p[i]));
            }
        }
        if lo[0] > hi[0] {
            return Self { offset: [0.0; 3], scale: 1.0 };
        }
        let half = (0..3).map(|i| (hi[i] - lo[i]) / 2.0).fold(1.0, f32::max) + 1.0;
        let scale = (half / 32767.0 / step).ceil() * step;
        let offset = std::array::from_fn(|i| ((lo[i] + hi[i]) / 2.0 / scale).round() * scale);
        Self { offset, scale }
    }
}

/// Parts of a texture that are told apart: an eighth of a pixel.
const FINEST: f32 = 1.0 / 2048.0;
/// Directions in steps of about two degrees.
fn smooth(v: i8) -> i8 {
    ((v as f32 / 4.0).round() * 4.0).clamp(-124.0, 124.0) as i8
}

/// Triangles that are drawn with one call. They are packed at the end, all at the same time.
struct Job<'a> {
    corners: &'a [Corner],
    skins: Vec<&'a [Skin]>,
    /// Each corner and the place of its material in the list.
    index: Vec<(u32, u16)>,
    grid: Grid,
    start: [f32; 2],
    step: f32,
}
#[derive(Default)]
struct Done {
    corners: Vec<Packed>,
    /// One list for each way to hang on bones, as long as the corners.
    skins: Vec<Vec<Bones>>,
    index: Vec<u32>,
}
impl Job<'_> {
    fn run(self) -> Done {
        let Self { corners, skins, index, grid: g, start, step } = self;
        let mut known: FxHashMap<(Packed, [Bones; 2]), u32> = FxHashMap::with_capacity_and_hasher(index.len() / 2, Default::default());
        let (mut own, mut hang, mut list) = (vec![], vec![vec![]; skins.len()], Vec::with_capacity(index.len()));
        for (i, material) in &index {
            let c = &corners[*i as usize];
            let p = Packed {
                pos: std::array::from_fn(|k| ((c.pos[k] - g.offset[k]) / g.scale).round().clamp(-32767.0, 32767.0) as i16),
                material: *material,
                normal: [smooth(c.normal[0]), smooth(c.normal[1]), smooth(c.normal[2]), c.normal[3]],
                colour: c.colour,
                uv: std::array::from_fn(|k| ((c.uv[k] - start[k]) / step).round().clamp(-32767.0, 32767.0) as i16),
            };
            let b: [Bones; 2] = std::array::from_fn(|k| skins.get(k).map_or(Bones::default(), |s| (&s[*i as usize]).into()));
            list.push(*known.entry((p, b)).or_insert_with(|| {
                own.push(p);
                hang.iter_mut().zip(b).for_each(|(h, b)| h.push(b));
                own.len() as u32 - 1
            }));
        }
        meshopt::optimize_vertex_cache_in_place(&mut list, own.len());
        // In the order in which they are used.
        let mut place = vec![u32::MAX; own.len()];
        let mut done = Done { skins: vec![vec![]; skins.len()], ..Default::default() };
        for i in list {
            let p = &mut place[i as usize];
            if *p == u32::MAX {
                *p = done.corners.len() as u32;
                done.corners.push(own[i as usize]);
                done.skins.iter_mut().zip(&hang).for_each(|(s, h)| s.push(h[i as usize]));
            }
            done.index.push(*p);
        }
        done
    }
}

#[derive(Default)]
pub struct Meshes<'a> {
    jobs: Vec<Job<'a>>,
    /// How many lists of bones the corners have.
    skins: usize,
    count: usize,
}
impl<'a> Meshes<'a> {
    pub fn new(skins: usize) -> Self {
        Self { skins, ..Default::default() }
    }
    /// Adds triangles that are drawn with one call. `material` tells the place in the list for
    /// each corner of `index`.
    pub fn add(&mut self, corners: &'a [Corner], skins: &[&'a [Skin]], index: Vec<(u32, u16)>, g: Grid) -> Value {
        // Textures repeat, so whole steps can be left out.
        let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
        for (i, _) in &index {
            let uv = corners[*i as usize].uv;
            for k in 0..2 {
                (lo[k], hi[k]) = (lo[k].min(uv[k]), hi[k].max(uv[k]));
            }
        }
        let start: [f32; 2] = std::array::from_fn(|k| ((lo[k] + hi[k]) / 2.0).floor());
        let step = (0..2).map(|k| (hi[k] - start[k]).max(start[k] - lo[k])).fold(0.01, f32::max) / 32767.0;
        // Finer steps than those of a texture only make files larger.
        let step = step.max(FINEST);
        let v = json!({ "first": self.count, "count": index.len(), "offset": g.offset, "scale": g.scale, "uv": [start[0].rem_euclid(1.0), start[1].rem_euclid(1.0), step] });
        self.count += index.len();
        self.jobs.push(Job { corners, skins: skins.to_vec(), index, grid: g, start, step });
        v
    }
    pub fn finish(self, f: &mut File) -> Result<Value> {
        let mut all = Done { skins: vec![vec![]; self.skins], ..Default::default() };
        for mut part in self.jobs.into_par_iter().map(Job::run).collect::<Vec<_>>() {
            let first = all.corners.len() as u32;
            all.corners.append(&mut part.corners);
            all.skins.iter_mut().zip(&mut part.skins).for_each(|(a, p)| a.append(p));
            all.index.extend(part.index.iter().map(|i| i + first));
        }
        let (corners, index) = rayon::join(|| meshopt::encode_vertex_buffer(&all.corners), || meshopt::encode_index_buffer(&all.index, all.corners.len()));
        let skins = all.skins.iter().map(|s| f.vertices(s)).collect::<Result<Vec<_>>>()?;
        Ok(json!({ "corners": f.put(&corners?, all.corners.len()), "skins": skins, "index": f.put(&index?, all.index.len()) }))
    }
}

/// The data behind the JSON.
#[derive(Default)]
pub struct File(Vec<u8>);
impl File {
    pub fn put(&mut self, d: &[u8], count: usize) -> Value {
        while self.0.len() % 4 != 0 {
            self.0.push(0);
        }
        let at = self.0.len();
        self.0.extend(d);
        json!([at, d.len(), count])
    }
    pub fn vertices<T: Clone + Default>(&mut self, v: &[T]) -> Result<Value> {
        let d = meshopt::encode_vertex_buffer(v)?;
        Ok(self.put(&d, v.len()))
    }
    pub fn floats(&mut self, v: &[f32]) -> Value {
        let d: Vec<u8> = v.iter().flat_map(|v| v.to_le_bytes()).collect();
        self.put(&d, v.len())
    }
    pub fn whole(self, head: &Value) -> Result<Vec<u8>> {
        let mut text = serde_json::to_vec(head)?;
        while text.len() % 4 != 0 {
            text.push(b' ');
        }
        Ok([&(text.len() as u32).to_le_bytes()[..], &text, &self.0].concat())
    }
}
