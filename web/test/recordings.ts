// The recording that the tests use. The plugin's own tests made it: node tools/run-tests.js

import { readFileSync } from "node:fs";

export const DEMO: string = readFileSync(
  new URL("../public/replays/demo.rs3replay", import.meta.url),
  "utf8",
);

/** The table in which the game client keeps what plugins store. */
export const TABLE =
  "CREATE TABLE DataStore(PluginID TEXT NOT NULL, Key TEXT NOT NULL, Type INTEGER, Value BLOB, PRIMARY KEY(PluginID, Key))";
