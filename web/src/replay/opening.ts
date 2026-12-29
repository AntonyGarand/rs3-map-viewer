// Finds recordings in files and in the address of the page.

import sqlWasmUrl from "sql.js/dist/sql-wasm.wasm?url";

import { decodeClip, TICKS_PER_SECOND } from "./clip.ts";
import type { Clip } from "./clip.ts";
import { isDatabase, readRecordings } from "./database.ts";
import { unpack } from "./link.ts";

const START = "RS3REPLAY\t";

export interface Recording {
  readonly text: string;
  readonly clip: Clip;
}
/** Everything in the database of the game client. */
export interface Library {
  readonly recordings: readonly Recording[];
  readonly damaged: number;
}

/** A replay that the address of the page names. */
export interface Linked {
  readonly text: string;
  /** Its name, when it comes from this website. */
  readonly id: string | null;
  /** In ticks. */
  readonly startAt: number;
}

async function readDatabase(bytes: Uint8Array): Promise<string[]> {
  const { default: initSqlJs } = await import("sql.js");
  const sql = await initSqlJs({ locateFile: () => sqlWasmUrl });
  try {
    return readRecordings(sql, bytes);
  } catch (error) {
    console.error(error);
    throw new Error("This database could not be read. Close the game and try again.", {
      cause: error,
    });
  }
}

async function openLibrary(bytes: Uint8Array): Promise<Library> {
  const recordings: Recording[] = [];
  let damaged = 0;
  for (const text of await readDatabase(bytes)) {
    try {
      recordings.push({ text, clip: decodeClip(text) });
    } catch {
      damaged += 1;
    }
  }
  if (recordings.length === 0) {
    throw new Error(
      damaged > 0
        ? "The recordings in this file are damaged or were made by another version of the plugin."
        : "There are no recordings in this file yet. Save one in the game first.",
    );
  }
  return { recordings, damaged };
}

async function readBytes(file: File): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    throw new Error("The file could not be read. Close the game and try again.", { cause: error });
  }
}

/** The text of a saved replay, or everything in a database. */
export async function openFile(file: File): Promise<Library | string> {
  const bytes = await readBytes(file);
  if (isDatabase(bytes)) {
    return openLibrary(bytes);
  }
  const text = new TextDecoder().decode(bytes);
  if (!text.startsWith(START)) {
    throw new Error(
      "There is no replay in this file. Choose PluginData.db or a saved .rs3replay file.",
    );
  }
  return text;
}

async function fetchReplay(id: string): Promise<string> {
  if (!/^[\w-]+$/u.test(id)) {
    throw new Error("This link is not right.");
  }
  const response = await fetch(`replays/${id}.rs3replay`).catch((error: unknown) => {
    throw new Error("The replay could not be loaded. Check your connection.", { cause: error });
  });
  const text = response.ok ? await response.text() : "";
  if (!text.startsWith(START)) {
    throw new Error("This replay does not exist (any more).");
  }
  return text;
}

/** The replay in the address: ?r=<name> or #d=<the replay itself>. Null when there is none. */
export async function openAddress({ hash, search }: Location): Promise<Linked | null> {
  const inside = new URLSearchParams(hash.slice(1));
  const query = new URLSearchParams(search);
  const seconds = Number(inside.get("t") ?? query.get("t"));
  const startAt = Number.isFinite(seconds) ? seconds * TICKS_PER_SECOND : 0;
  const packed = inside.get("d");
  if (packed !== null) {
    return { text: await unpack(packed), id: null, startAt };
  }
  const id = query.get("r");
  return id === null ? null : { text: await fetchReplay(id), id, startAt };
}
