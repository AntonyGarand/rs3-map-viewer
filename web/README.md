# Web viewer

Two pages, drawn from the files of the game itself:

- **`index.html`, the map viewer**: fly through the whole world of RuneScape.
- **`replay.html`, the replay viewer**: watch recordings of the Replay Recorder
  plugin in that world. It is to become a part of the map viewer.

Both need the [asset service](../assets/README.md), which reads the game's
files. Without it the map viewer has nothing to show; the replay viewer then
shows figures on a plain grid.

## Map viewer

| | Mouse and keyboard | Touch |
| --- | --- | --- |
| Look around | Drag | Twist, or slide two fingers up or down |
| Move | **W A S D**, up and down arrows, or drag with the right button | Drag |
| Closer, further | Wheel | Pinch |
| Turn, up and down | **Q E** or left and right arrows, **R F** | |
| Faster | **Shift** | |
| What is this? | Click | Tap |
| Search, world map | **/**, **M** | Buttons |

Search finds towns, dungeons, NPCs and coordinates such as `3222, 3218`.
**Options** hides roofs and upper floors, and sets how far one sees. The
address in the browser always leads to the view on the screen; `#3222,3218`
is enough for a place.

NPCs stand where the wiki says they are found, so not every NPC is there and
none of them walk around.

## Replay viewer

Open `PluginData.db`, the file in which the game client keeps the recordings:

- normal client: `C:\ProgramData\Jagex\RuneScape\plugins\PluginData.db`
- beta client: `C:\ProgramData\Jagex\RuneScape-BETA\plugins\PluginData.db`

The file is read inside the browser and is not uploaded. There are three ways
to share a recording:

| Way | For | Where the recording goes |
| --- | --- | --- |
| **Copy link** | Short clips, up to 30,000 letters | Inside the link itself |
| **Save file** | Any length | A file; the other person opens it in the viewer |
| `node publish.js <number>` | Any length, with a short link | Your web server; anyone with the link can watch |

Add `&t=12` to a link to start at 12 seconds.

The plugin API does not tell which animation someone plays or what they wear.
Fights, skilling and clothes in a replay are guesses from the names of the
actions; positions, XP and items are recorded.

## Work on it

Start the asset service first, then:

```bash
npm install
npm run dev            # opens a local server that passes /game on to the service
npm test               # recordings, databases, links, search
npm run test:browser   # builds, then uses both pages in Chrome; pictures go to ../build/
```

| Folder | What it does |
| --- | --- |
| `src/world/` | The engine (WebGL 2): loading, textures, shadows, people, drawing |
| `src/map/` | The map viewer: camera, search, world map, page |
| `src/replay/` | The replay viewer: recordings, databases, movements, page |

`src/replay/clip.js` reads the same format as `src/codec.lua` of the
Replay Recorder plugin, which is not in this repository, and follows its
`src/track.lua`. Change them together.

## Put it online

For the map viewer alone, without any server program, see
[Host it without this program](../assets/README.md#host-it-without-this-program).

With the replay viewer:

`npm run build` makes `dist/`, which works in any folder of a website. The
folder `game/` beside the pages must lead to the asset service; with nginx:

```nginx
location /viewer/game/ { proxy_pass http://127.0.0.1:8099/; }
```

`npm run publish-site` builds the pages and copies them to a server with `scp`.
The top of `publish.js` shows the settings file that this needs. Set up the
service first.
