//! Turns the RuneScape 3 cache into files that the web viewer can draw, on
//! request, and keeps them for the next time.
//!
//!   /info                 build number, outfits
//!   /square/50_50         a map square: ground, objects, people, heights, light
//!   /far/50_50            the same with few triangles, for the distance
//!   /map/0/50_50          a picture of it from above; with 1 of 2 by 2 squares, and so on
//!   /atlas                names of towns, dungeons and people, and where they are
//!   /npc/3264             an NPC with its animations
//!   /idle/3264            the same, only standing around
//!   /player/0/m           a player in outfit 0, m or f
//!   /texture/1234         picture of a material
//!   /sky/148              the six sides of a sky, below each other

mod bake;
mod pack;

use anyhow::{Context, Result, anyhow, bail};
use bake::Baker;
use clap::Parser;
use rayon::prelude::*;
use rsct::cache::Cache;
use rsct::source::{LiveSource, Source, open_dir};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tiny_http::{Header, Method, Request, Response, Server};

#[derive(Parser)]
struct Args {
    /// Folder of the game client with the js5-*.jcache files. Only read.
    #[arg(long)]
    cache: PathBuf,
    /// Folder for downloads and finished files.
    #[arg(long, default_value = "store")]
    store: PathBuf,
    /// Take files that changed since from Jagex.
    #[arg(long)]
    live: bool,
    #[arg(long, default_value = "127.0.0.1:8099")]
    listen: String,
    /// Stop after this many hours, so that a restart picks up a game update.
    #[arg(long)]
    hours: Option<u64>,
    /// Room for finished files, in gigabytes: map squares are deleted first, the oldest first.
    #[arg(long, default_value_t = 20)]
    room: u64,
    /// Make the whole world in the background, before somebody asks for it.
    #[arg(long)]
    ahead: bool,
    /// Make the whole world and stop. The folder `made` in the store can then be put online as it is.
    #[arg(long)]
    all: bool,
    /// Make one file, such as square/50_50, and stop.
    #[arg(long)]
    make: Option<String>,
}

/// Changes whenever the format of the files changes.
const FORMAT: u32 = 1;

struct Service {
    baker: Baker,
    store: PathBuf,
    build: String,
    /// One lock for each file that is being made.
    busy: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    turns: Turns,
}

/// Squares need much memory while they are made, so only some are at the same time. What somebody
/// waits for goes first.
#[derive(Default)]
struct Turns {
    /// How many are made now, and how many people wait.
    now: Mutex<(usize, usize)>,
    next: Condvar,
}
const TURNS: usize = 14;
struct Turn<'a>(&'a Turns);
impl Turns {
    fn take(&self, hurry: bool) -> Turn<'_> {
        let mut now = lock(&self.now);
        now.1 += hurry as usize;
        while now.0 >= TURNS || !hurry && now.1 > 0 {
            now = self.next.wait(now).unwrap_or_else(|e| e.into_inner());
        }
        now.0 += 1;
        now.1 -= hurry as usize;
        drop(now);
        self.next.notify_all();
        Turn(self)
    }
}
impl Drop for Turn<'_> {
    fn drop(&mut self) {
        lock(&self.0.now).0 -= 1;
        self.0.next.notify_all();
    }
}

fn main() -> Result<()> {
    let args = Args::parse();
    let live = args.live.then(|| Arc::new(LiveSource::new(args.store.join("jagex"))));
    let cache = Cache::new(open_dir(&args.cache)?, live.clone());
    cache.download.store(args.live, Relaxed);
    let build = build_number(&cache, live.as_deref())?;
    let made = args.store.join("made");
    let baker = Baker::new(Arc::new(cache))?;
    // Before anything in the store changes.
    if baker.squares().is_empty() {
        bail!("there is no map in {}: is this the folder of a complete game?", args.cache.display());
    }
    let service = Arc::new(Service { baker, store: made.join(&build), build, busy: Default::default(), turns: Default::default() });
    std::fs::create_dir_all(&service.store)?;
    std::fs::write(made.join("info"), service.baker.info(&service.build)?)?;

    if let Some(what) = args.make {
        let t = Instant::now();
        let (data, _) = service.get(&what, true)?;
        println!("{what}: {} bytes in {:?}", data.len(), t.elapsed());
        return Ok(());
    }
    if args.all {
        service.everything()?;
        forget_old_builds(&made, &service.build);
        return Ok(());
    }
    let server = Arc::new(Server::http(&args.listen).map_err(|e| anyhow!("{e}"))?);
    println!("build {} on http://{}", service.build, args.listen);
    // Those who wait for a square must not keep the others waiting.
    for _ in 0..32 {
        let (server, service) = (server.clone(), service.clone());
        std::thread::spawn(move || {
            while let Ok(r) = server.recv() {
                service.answer(r);
            }
        });
    }
    // Worlds of older game versions stay until their room is needed.
    let room = args.room;
    std::thread::spawn(move || loop {
        tidy(&made, room << 30).ok();
        std::thread::sleep(Duration::from_secs(60));
    });
    let early = service.clone();
    std::thread::spawn(move || early.baker.open_map().is_some());
    if args.ahead {
        let service = service.clone();
        std::thread::spawn(move || service.everything().map_err(|e| println!("{e:#}")));
    }
    std::thread::sleep(Duration::from_secs(args.hours.unwrap_or(24 * 365 * 10) * 3600));
    Ok(())
}

/// A short name for this state of the game and of our format.
fn build_number(c: &Cache, live: Option<&LiveSource>) -> Result<String> {
    let mut h = crc32fast::Hasher::new();
    // Files made by another version of this program are of no use either.
    for code in [&include_bytes!("bake.rs")[..], include_bytes!("pack.rs"), include_bytes!("../studio.patch")] {
        h.update(code);
    }
    h.update(&FORMAT.to_le_bytes());
    for i in c.src.indexes()? {
        // Without a connection the game folder is all there is.
        let table = live.and_then(|l| l.table(i).ok()).map_or_else(|| c.src.table(i), Ok);
        h.update(&table.unwrap_or_default());
    }
    Ok(format!("{:08x}", h.finalize()))
}
fn forget_old_builds(made: &Path, build: &str) {
    for old in std::fs::read_dir(made).into_iter().flatten().flatten().filter(|d| d.file_name() != build && d.path().is_dir()) {
        std::fs::remove_dir_all(old.path()).ok();
    }
}

/// Deletes files until all of them fit: map squares first, and the oldest first.
fn tidy(made: &Path, room: u64) -> Result<()> {
    let mut files = vec![];
    let mut folders = vec![made.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for f in std::fs::read_dir(&folder)?.flatten() {
            let Ok(m) = f.metadata() else { continue };
            if m.is_dir() {
                folders.push(f.path());
            } else if f.file_name() != "info" {
                // Map squares are the largest by far. The simple ones and all else stay longer.
                files.push((!folder.ends_with("square"), m.modified()?, m.len(), f.path()));
            }
        }
    }
    let mut all: u64 = files.iter().map(|f| f.2).sum();
    files.sort();
    for (.., size, path) in files {
        if all <= room {
            break;
        }
        std::fs::remove_file(path)?;
        all -= size;
    }
    Ok(())
}

fn under(folder: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(folder).into_iter().flatten().flatten().flat_map(|f| if f.path().is_dir() { under(&f.path()) } else { vec![f.path()] }).collect()
}

impl Service {
    fn answer(&self, r: Request) {
        let path = r.url().split('?').next().unwrap_or("").trim_matches('/').to_string();
        let done = if *r.method() != Method::Get {
            Err(anyhow!("only GET"))
        } else if path == "info" {
            self.baker.info(&self.build).map(|i| (i, "application/json"))
        } else {
            // Files are asked for with their build, so that browsers can keep them for good.
            path.strip_prefix(&self.build).and_then(|p| p.strip_prefix('/')).context("another build").and_then(|p| self.get(p, true))
        };
        let header = |k: &str, v: &str| Header::from_bytes(k, v).expect("plain text");
        let plain = !r.headers().iter().any(|h| h.field.equiv("Accept-Encoding") && h.value.as_str().split([',', ' ']).any(|v| v == "br"));
        let sent = match done {
            Ok((mut data, kind)) => {
                let packed = kind == PACKED && !plain;
                if kind == PACKED && plain {
                    data = unpacked(&data).unwrap_or_default();
                }
                let lasting = if path == "info" { "no-cache" } else { "public, max-age=31536000, immutable" };
                let mut a = Response::from_data(data).with_header(header("Content-Type", kind)).with_header(header("Cache-Control", lasting)).with_header(header("Access-Control-Allow-Origin", "*"));
                if packed {
                    a.add_header(header("Content-Encoding", "br"));
                }
                r.respond(a)
            }
            Err(e) => r.respond(Response::from_string(format!("{e:#}")).with_status_code(404).with_header(header("Access-Control-Allow-Origin", "*"))),
        };
        // The browser may have gone away.
        drop(sent);
    }

    /// Makes all files of the map viewer that are not there yet.
    fn everything(&self) -> Result<()> {
        let t = Instant::now();
        let make = |what: Vec<String>, name: &str| {
            let (done, bad, all) = (AtomicUsize::new(0), Mutex::new(vec![]), what.len());
            // Not in the pool that the work on each file is shared with.
            let next = AtomicUsize::new(0);
            std::thread::scope(|s| {
                for _ in 0..TURNS {
                    s.spawn(|| while let Some(w) = what.get(next.fetch_add(1, Relaxed)) {
                        if let Err(e) = self.get(w, false) {
                            lock(&bad).push(format!("{w}: {e:#}"));
                        }
                        let n = done.fetch_add(1, Relaxed) + 1;
                        if n % 250 == 0 {
                            println!("{name} {n} of {all}, {:.0} s", t.elapsed().as_secs_f32());
                        }
                    });
                }
            });
            let bad = lock(&bad);
            println!("{name}: {all}, {} not possible{}, {:.0} s", bad.len(), bad.first().map_or(String::new(), |b| format!(" ({b})")), t.elapsed().as_secs_f32());
        };
        let squares = self.baker.squares();
        make(vec!["atlas".into()], "atlas");
        make(squares.iter().map(|(x, z)| format!("far/{x}_{z}")).collect(), "squares");
        make(self.baker.everybody().iter().map(|id| format!("idle/{id}")).collect(), "people");
        make((0..self.baker.outfits()).flat_map(|o| ["m", "f"].map(|b| format!("player/{o}/{b}"))).collect(), "players");
        let maps = (0..=5).flat_map(|zoom| {
            let all: BTreeSet<_> = squares.iter().map(|(x, z)| (x >> zoom, z >> zoom)).collect();
            all.into_iter().map(move |(x, z)| format!("map/{zoom}/{x}_{z}"))
        });
        make(maps.collect(), "map pictures");

        // What all of these are covered with.
        let files: Vec<PathBuf> = ["square", "idle", "player"].iter().flat_map(|k| under(&self.store.join(k))).collect();
        let used: BTreeSet<String> = files.par_iter().flat_map_iter(|f| {
            let head = std::fs::read(f).ok().and_then(|d| unpacked(&d).ok()).and_then(|d| {
                let long = u32::from_le_bytes(d.get(..4)?.try_into().ok()?) as usize;
                serde_json::from_slice::<serde_json::Value>(d.get(4..4 + long)?).ok()
            }).unwrap_or_default();
            let mut all: Vec<String> = head["materials"].as_array().into_iter().flatten().filter(|m| m["texture"] == true).map(|m| format!("texture/{}", m["id"])).collect();
            all.extend(head["air"]["sky"].as_u64().map(|s| format!("sky/{s}")));
            all
        }).collect();
        make(used.into_iter().collect(), "textures and skies");
        Ok(())
    }

    /// A finished file, made now if it is wanted for the first time.
    /// `hurry` when somebody waits for it.
    fn get(&self, what: &str, hurry: bool) -> Result<(Vec<u8>, &'static str)> {
        let parts: Vec<&str> = what.split('/').collect();
        let number = |s: &str| s.parse::<u32>().map_err(|_| anyhow!("{s} is not a number"));
        // Read first: only names that make sense become files.
        enum Want { Atlas, Square(u8, u8), Far(u8, u8), Map(u32, u32, u32), Npc(u32, bool), Player(u32, bool), Texture(u32), Sky(u32) }
        let want = match parts[..] {
            ["atlas"] => Want::Atlas,
            [kind @ ("square" | "far"), at] => {
                let (x, y) = at.split_once('_').context("not a square")?;
                let (x, y) = (u8::try_from(number(x)?)?, u8::try_from(number(y)?)?);
                if kind == "far" { Want::Far(x, y) } else { Want::Square(x, y) }
            }
            ["map", zoom, at] => {
                let (x, y) = at.split_once('_').context("not a square")?;
                let zoom = number(zoom)?;
                // The world is 128 by 256 squares.
                if zoom > 5 || number(x)? > 127 >> zoom || number(y)? > 255 >> zoom {
                    bail!("outside of the world");
                }
                Want::Map(zoom, number(x)?, number(y)?)
            }
            [kind @ ("npc" | "idle"), id] => Want::Npc(number(id)?, kind == "idle"),
            ["player", outfit, body @ ("m" | "f")] => Want::Player(number(outfit)?, body == "f"),
            ["texture", id] => Want::Texture(number(id)?),
            ["sky", id] => Want::Sky(number(id)?),
            _ => bail!("nothing here"),
        };
        let kind = match want { Want::Texture(_) | Want::Sky(_) | Want::Map(..) => "image", _ => PACKED };
        // As the address, so that a plain web server can take over.
        let name = match want {
            Want::Atlas => "atlas".into(),
            Want::Square(x, y) => format!("square/{x}_{y}"),
            Want::Far(x, y) => format!("far/{x}_{y}"),
            Want::Map(n, x, y) => format!("map/{n}/{x}_{y}"),
            Want::Npc(n, idle) => format!("{}/{n}", if idle { "idle" } else { "npc" }),
            Want::Player(n, f) => format!("player/{n}/{}", if f { "f" } else { "m" }),
            Want::Texture(n) => format!("texture/{n}"),
            Want::Sky(n) => format!("sky/{n}"),
        };
        let file = self.store.join(&name);
        let known = |d: Vec<u8>| { let kind = if kind == PACKED { PACKED } else { picture(&d) }; (d, kind) };
        if let Ok(d) = std::fs::read(&file) {
            return Ok(known(d));
        }
        // The two files of a square are made together.
        let together = name.replace("far/", "square/");
        let turn = lock(&self.busy).entry(together.clone()).or_default().clone();
        let result = (|| {
            let _turn = lock(&turn);
            if let Ok(d) = std::fs::read(&file) {
                return Ok(d);
            }
            let d = match want {
                Want::Atlas => packed(&self.baker.atlas()?)?,
                Want::Square(x, y) | Want::Far(x, y) => {
                    let _turn = self.turns.take(hurry);
                    let [near, far] = self.baker.square((x, y))?;
                    let (near, far) = rayon::join(|| packed(&near), || packed(&far));
                    let (near, far) = (near?, far?);
                    let is_far = matches!(want, Want::Far(..));
                    let (other, data) = if is_far { (format!("square/{x}_{y}"), &near) } else { (format!("far/{x}_{y}"), &far) };
                    write(&self.store.join(other), data)?;
                    if is_far { far } else { near }
                }
                Want::Map(n, x, y) => self.baker.picture(n, x, y)?,
                Want::Npc(n, idle) => packed(&self.baker.npc(n, idle)?)?,
                Want::Player(n, f) => packed(&self.baker.player(n as usize, f)?)?,
                Want::Texture(n) => self.baker.texture(n)?,
                Want::Sky(n) => self.baker.sky(n)?,
            };
            write(&file, &d)?;
            Ok(d)
        })();
        lock(&self.busy).remove(&together);
        result.map(known)
    }
}
const PACKED: &str = "application/octet-stream";

fn picture(d: &[u8]) -> &'static str {
    if d.starts_with(b"\xff\xd8") { "image/jpeg" } else { "image/webp" }
}
fn write(file: &Path, d: &[u8]) -> Result<()> {
    std::fs::create_dir_all(file.parent().context("no folder")?)?;
    rsct::source::write_file(file, d)?;
    Ok(())
}
fn packed(d: &[u8]) -> Result<Vec<u8>> {
    let mut to = vec![];
    // Higher numbers take much longer for little.
    let how = brotli::enc::BrotliEncoderParams { quality: 6, lgwin: 24, size_hint: d.len(), ..Default::default() };
    brotli::BrotliCompress(&mut &d[..], &mut to, &how)?;
    Ok(to)
}
fn unpacked(d: &[u8]) -> Result<Vec<u8>> {
    let mut to = vec![];
    brotli::BrotliDecompress(&mut &d[..], &mut to)?;
    Ok(to)
}
pub fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_to_its_room() {
        let dir = std::env::temp_dir().join(format!("rs3-assets-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("square")).unwrap();
        for (i, name) in ["info", "old", "square/1", "square/2"].iter().enumerate() {
            let f = std::fs::File::create(dir.join(name)).unwrap();
            f.set_len(100).unwrap();
            f.set_modified(std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(i as u64 * 100)).unwrap();
        }
        tidy(&dir, 200).unwrap();
        let left = |n: &str| dir.join(n).exists();
        assert_eq!((left("info"), left("old"), left("square/1"), left("square/2")), (true, true, false, true));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn forgets_only_other_builds() {
        let dir = std::env::temp_dir().join(format!("rs3-builds-{}", std::process::id()));
        for build in ["old", "new"] {
            std::fs::create_dir_all(dir.join(build)).unwrap();
        }
        std::fs::write(dir.join("info"), "{}").unwrap();
        forget_old_builds(&dir, "new");
        let left = |n: &str| dir.join(n).exists();
        assert_eq!((left("info"), left("old"), left("new")), (true, false, true));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
