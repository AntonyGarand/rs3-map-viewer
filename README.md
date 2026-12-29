# RuneScape 3 map viewer

Fly through the whole world of RuneScape 3 in your browser:
**[world.runescape.cloud](https://world.runescape.cloud/)**

![Lumbridge from above](docs/map.jpg)

- The world as the game draws it: ground, buildings, water, light, dungeons, and
  scenery that moves. It is drawn with WebGL 2, without an engine or plugin.
- NPCs stand where they are found in the game.
- Search towns, dungeons, NPCs and coordinates, or click on the world map.
- Click something to see its name. Hide roofs and upper floors.
- The address always leads to exactly the view on the screen.
- Works on phones as well.

## How it works

| Folder | What it is |
| --- | --- |
| [`assets/`](assets/README.md) | A Rust program that reads the files of the game client and makes small files for the browser: one for each map square, NPC and texture |
| [`web/`](web/README.md) | The page and its WebGL 2 engine, in TypeScript |

The whole world is about 34,000 files and 4.2 GB. They are made once for each
version of the game and served as they are, so the site needs no server
program. A visitor only downloads what is around them.

Things that follow the slope of the ground, such as grass, fences and walls, are
stored once, and the browser lays them out. That alone makes the files less than
half as large.

## Run it

You need Rust, Git, Node.js 24 or newer and an installed RuneScape client, whose files are
only read. The repository holds no game files.

```bash
cd assets
sh build.sh
./target/release/rs3-assets --cache C:/ProgramData/Jagex/RuneScape
```

Then, in a second terminal:

```bash
cd web
npm install
npm run dev
```

[assets/README.md](assets/README.md) also tells how to make the whole world at
once and host it.

## Credits

RuneScape and its models, textures and maps belong to Jagex. This is a fan
project that Jagex neither made nor approved.

The game's files are read with
[RuneScape Cache Studio](https://github.com/MrGoodGuy2144/runescape-cache-studio),
which `build.sh` fetches and changes with `assets/studio.patch`. The shaders of
the page also began as its shaders. Its
[MIT licence](assets/LICENSE-cache-studio.txt) covers those parts. Most NPC
places in it come from the [RuneScape Wiki](https://runescape.wiki/), under
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).
