# Asset service

Reads the files of the RuneScape client and turns them into files that a
browser can draw: map squares, NPCs, players, textures, skies and the 2D world
map. It is built on
[RuneScape Cache Studio](https://github.com/MrGoodGuy2144/runescape-cache-studio)
(MIT), at a fixed version and with the changes in `studio.patch`.

## Run it

It needs Rust, Git and a folder with the client's `js5-*.jcache` files, which
is only read.

```bash
sh build.sh
./target/release/rs3-assets --cache C:/ProgramData/Jagex/RuneScape
```

It listens on `http://127.0.0.1:8099`. A map square is made when somebody first
looks at it, in about a second, and is then kept in `store/made/`.

| Option | Meaning |
| --- | --- |
| `--ahead` | Make the whole world in the background |
| `--all` | Make the whole world and stop |
| `--room 20` | Gigabytes for finished files, also those of older game versions; map squares are deleted first, the oldest first |
| `--live` | Get files that changed since from Jagex |
| `--hours 24` | Stop after a day, so that a restart picks up a game update |
| `--make square/50_50` | Make one file and stop |

On Linux the build needs `libasound2-dev` and `libudev-dev`.

## Host it without this program

After `--all`, the folder `store/made/` holds everything the map viewer asks
for, under the same names, so any file host can serve it. That is about 34,000
files and 4.2 GB. A first visit downloads some 40 MB on a computer and 16 MB on
a phone.

`web/scripts/host.ts` puts it on Cloudflare R2, together with the page:

```bash
cd ../web
node scripts/host.ts setup   # once: bucket, address and cache rules
node scripts/host.ts         # uploads what is not there yet, and the page last
node scripts/host.ts clean   # deletes older versions of the world
```

The top of that file shows the settings it needs. Everything is cached for a
year, except the page itself, which names the version of the world to use.
Visitors with an old page keep the old world until `clean`.

After a game update: `--all`, then `node scripts/host.ts`, and `clean` a day later.

On another host, the files need these headers, and HTTPS, as browsers accept
Brotli only over that:

- `Cache-Control: public, max-age=31536000, immutable`;
- `Content-Encoding: br` for all but `texture/`, `sky/` and `map/`.

The replay viewer also asks for `npc/`, the NPCs with all their animations,
which `--all` does not make. `host.ts` therefore leaves that viewer out.

## What it serves

`/info` gives the name of the current build. Everything else is below that name
and never changes, so browsers may keep it.

| Address | What |
| --- | --- |
| `square/50_50` | A map square with everything in it |
| `far/50_50` | The same, simple, for far away |
| `idle/0` | An NPC that only stands around |
| `npc/0`, `player/3/m` | A model with all its animations |
| `texture/ID`, `sky/ID` | Pictures |
| `map/ZOOM/X_Y` | The 2D world map |
| `atlas` | Names of places and NPCs, and which squares exist |

After changing the Cache Studio in `studio/`, write the patch again:

```bash
git -C studio -c core.autocrlf=false diff > studio.patch
```

## Whose is it

The game's models, textures and maps belong to Jagex. Most NPC places in Cache
Studio come from the [RuneScape Wiki](https://runescape.wiki/), under
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).
