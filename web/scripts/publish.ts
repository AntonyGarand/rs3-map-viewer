// Puts the viewer, or one recording, on your own web server with scp.
//
//   node scripts/publish.ts                lists the recordings in the game client's files
//   node scripts/publish.ts 3              uploads recording 3 and prints its link
//   node scripts/publish.ts my.rs3replay   uploads a saved file
//   node scripts/publish.ts site           builds and uploads the viewer itself
//
// Anyone who has the link of an uploaded recording can watch it.
//
// Needs publish.config.json in the folder web/:
//   { "ssh": "user@server", "folder": "/var/www/replays", "url": "https://example.com/replays/" }

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import initSqlJs from "sql.js";
import { minLength, object, pipe, string } from "valibot";
import type { InferOutput } from "valibot";

import { decodeClip, formatTime } from "../src/replay/clip.ts";
import type { Clip } from "../src/replay/clip.ts";
import { readRecordings } from "../src/replay/database.ts";
import { buildPages, readJson, WEB } from "./files.ts";

const PROGRAM_DATA = process.env["ProgramData"] ?? "C:/ProgramData";
const DATABASES = ["RuneScape", "RuneScape-BETA"].map((client) =>
  path.join(PROGRAM_DATA, "Jagex", client, "plugins", "PluginData.db"),
);
const LONGEST_NAME = 40;

const Text = pipe(string(), minLength(1));
const ConfigSchema = object({ ssh: Text, folder: Text, url: Text });
type Config = InferOutput<typeof ConfigSchema>;

function readConfig(): Config {
  try {
    return readJson(path.join(WEB, "publish.config.json"), ConfigSchema);
  } catch (error) {
    const reason =
      "publish.config.json is missing or incomplete. The top of publish.ts shows an example.";
    throw new Error(reason, { cause: error });
  }
}

async function findRecordings(): Promise<Array<{ text: string; clip: Clip }>> {
  const sql = await initSqlJs();
  const texts = DATABASES.filter((file) => existsSync(file)).flatMap((file) =>
    readRecordings(sql, readFileSync(file)),
  );
  return texts.flatMap((text) => {
    try {
      return [{ text, clip: decodeClip(text) }];
    } catch {
      return []; // It is damaged.
    }
  });
}

// Reads "C:\..." as a server named C, so it runs inside the folder.
function copyToServer(
  folder: string,
  names: readonly string[],
  { ssh }: Config,
  target: string,
): void {
  execFileSync("scp", ["-q", "-r", ...names, `${ssh}:${target}`], {
    cwd: folder,
    stdio: "inherit",
  });
}

function uploadSite(config: Config): string {
  buildPages();
  execFileSync("ssh", [config.ssh, `mkdir -p '${config.folder}'`], { stdio: "inherit" });
  const folder = path.join(WEB, "dist");
  copyToServer(folder, readdirSync(folder), config, config.folder);
  return config.url;
}

function uploadRecording(text: string, config: Config): string {
  const { title } = decodeClip(text); // Also refuses damaged files.
  const words = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "")
    .slice(0, LONGEST_NAME);
  // The random part keeps others from guessing the link.
  const id = `${words === "" ? "replay" : words}-${randomBytes(5).toString("hex")}`;
  const folder = mkdtempSync(path.join(os.tmpdir(), "rs3replay-"));
  try {
    const name = `${id}.rs3replay`;
    writeFileSync(path.join(folder, name), text, { mode: 0o644 });
    copyToServer(folder, [name], config, `${config.folder}/replays/`);
  } finally {
    rmSync(folder, { recursive: true });
  }
  return `${config.url}replay.html?r=${id}`;
}

async function listRecordings(): Promise<string> {
  const recordings = await findRecordings();
  if (recordings.length === 0) {
    return "No recordings found. Save one in the game first.";
  }
  const lines = recordings.map(({ clip }, i) => {
    const number = String(i + 1).padStart(3);
    return `${number}  ${formatTime(clip.duration).padStart(6)}  ${clip.title}  ${clip.date}`;
  });
  return lines.join("\n");
}

async function main(what: string | undefined): Promise<string> {
  if (what === undefined) {
    return listRecordings();
  }
  if (what === "site") {
    return uploadSite(readConfig());
  }
  if (existsSync(what)) {
    return uploadRecording(readFileSync(what, "utf8"), readConfig());
  }
  const recordings = await findRecordings();
  const chosen = recordings[Number(what) - 1];
  if (chosen === undefined) {
    throw new Error(`There is no recording or file "${what}".`);
  }
  return uploadRecording(chosen.text, readConfig());
}

try {
  console.log(await main(process.argv[2]));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
