import { defineConfig } from "vite";
import type { Plugin, UserConfig } from "vite";

// The asset service (../assets), which the viewer expects next to itself.
const proxy = {
  "/game": {
    target: "http://127.0.0.1:8099",
    rewrite: (path: string): string => path.replace("/game", ""),
  },
};

// MAP_ONLY=1 leaves the replay viewer out, for a site of plain files: see scripts/host.ts.
const isMapOnly = process.env["MAP_ONLY"] === "1";
const withoutReplays: Plugin = {
  name: "without-replays",
  transformIndexHtml: (html): string =>
    isMapOnly ? html.replace(/^.*href="replay\.html".*\n/mu, "") : html,
};

const config: UserConfig = defineConfig({
  base: "./", // It works from any folder on any website.
  server: { proxy },
  preview: { proxy },
  worker: { format: "es" },
  plugins: [withoutReplays],
  publicDir: isMapOnly ? false : "public",
  build: {
    target: "es2022",
    outDir: isMapOnly ? "dist-map" : "dist",
    rolldownOptions: { input: isMapOnly ? ["index.html"] : ["index.html", "replay.html"] },
  },
});

export default config;
