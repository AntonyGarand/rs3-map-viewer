// Puts the viewer, or one recording, on your own web server with scp.
//
//   node publish.js             lists the recordings in the game client's files
//   node publish.js 3           uploads recording 3 and prints its link
//   node publish.js my.rs3replay   uploads a saved file
//   node publish.js site        builds and uploads the viewer itself
//
// Anyone who has the link of an uploaded recording can watch it.
//
// Needs publish.config.json next to this file:
//   { "ssh": "user@server", "folder": "/var/www/replays", "url": "https://example.com/replays/" }

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import initSqlJs from "sql.js";
import { decodeClip, formatTime } from "./src/replay/clip.js";
import { readRecordings } from "./src/replay/database.js";

const here = import.meta.dirname;
const programData = process.env.ProgramData ?? "C:/ProgramData";
const DATABASES = ["RuneScape", "RuneScape-BETA"]
  .map((client) => path.join(programData, "Jagex", client, "plugins", "PluginData.db"));

function readConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(here, "publish.config.json"), "utf8"));
    if (config.ssh && config.folder && config.url) return config;
  } catch { /* explained below */ }
  throw new Error("publish.config.json is missing or incomplete. The top of publish.js shows an example.");
}

async function findRecordings() {
  const SQL = await initSqlJs();
  const recordings = [];
  for (const file of DATABASES.filter((name) => fs.existsSync(name))) {
    for (const text of readRecordings(SQL, fs.readFileSync(file))) {
      try {
        recordings.push({ text, clip: decodeClip(text) });
      } catch { /* damaged */ }
    }
  }
  return recordings;
}

// scp reads "C:\..." as a server named C, so it runs inside the folder.
function upload(folder, names, config, target) {
  execFileSync("scp", ["-q", "-r", ...names, `${config.ssh}:${target}`],
    { cwd: folder, stdio: "inherit" });
}

function uploadSite(config) {
  const vite = path.join(here, "node_modules", "vite", "bin", "vite.js");
  execFileSync(process.execPath, [vite, "build", "--logLevel", "warn"], { cwd: here, stdio: "inherit" });
  execFileSync("ssh", [config.ssh, `mkdir -p '${config.folder}'`], { stdio: "inherit" });
  const dist = path.join(here, "dist");
  upload(dist, fs.readdirSync(dist), config, config.folder);
  return config.url;
}

function uploadRecording(text, config) {
  const { title } = decodeClip(text); // also refuses damaged files
  const words = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  // The random part keeps others from guessing the link.
  const id = `${words || "replay"}-${randomBytes(5).toString("hex")}`;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "rs3replay-"));
  try {
    fs.writeFileSync(path.join(folder, `${id}.rs3replay`), text, { mode: 0o644 });
    upload(folder, [`${id}.rs3replay`], config, `${config.folder}/replays/`);
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
  return `${config.url}replay.html?r=${id}`;
}

async function main(what) {
  if (what === "site") return uploadSite(readConfig());
  if (what && fs.existsSync(what)) return uploadRecording(fs.readFileSync(what, "utf8"), readConfig());
  const recordings = await findRecordings();
  if (what) {
    const chosen = recordings[Number(what) - 1];
    if (!chosen) throw new Error(`There is no recording or file "${what}".`);
    return uploadRecording(chosen.text, readConfig());
  }
  if (recordings.length === 0) return "No recordings found. Save one in the game first.";
  return recordings.map(({ clip }, i) =>
    `${String(i + 1).padStart(3)}  ${formatTime(clip.duration).padStart(6)}  ${clip.title}  ${clip.date}`).join("\n");
}

try {
  console.log(await main(process.argv[2]));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
