import { defineConfig } from "vite";

// The asset service (../assets), which the viewer expects next to itself.
const proxy = { "/game": { target: "http://127.0.0.1:8099", rewrite: (path) => path.replace("/game", "") } };

// MAP_ONLY=1 leaves the replay viewer out, for a site of plain files: see host.js.
const mapOnly = process.env.MAP_ONLY === "1";
const withoutReplays = {
  name: "without-replays",
  transformIndexHtml: (html) => (mapOnly ? html.replace(/^.*href="replay\.html".*\n/m, "") : html),
};

export default defineConfig({
  base: "./", // works from any folder on any website
  server: { proxy },
  preview: { proxy },
  worker: { format: "es" },
  plugins: [withoutReplays],
  publicDir: mapOnly ? false : "public",
  build: {
    target: "es2022",
    outDir: mapOnly ? "dist-map" : "dist",
    rolldownOptions: { input: mapOnly ? ["index.html"] : ["index.html", "replay.html"] },
  },
});
