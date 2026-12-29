// Finds the recordings inside PluginData.db, the file in which the RuneScape
// client keeps the data of every plugin. It is an SQLite database:
//   DataStore(PluginID, Key, Type, Value)
// The plugin stores a recording in pieces, under the keys "clip.<id>.<part>".
// Only those keys are read; the data of other plugins is left alone.

import type { Database, SqlJsStatic } from "sql.js";

// Cast to bytes: a piece can end in the middle of a letter such as "é".
const QUERY = "SELECT PluginID, Key, CAST(Value AS BLOB) FROM DataStore WHERE Key LIKE 'clip.%'";

interface Recording {
  readonly id: number;
  /** By their numbers. */
  readonly pieces: Map<number, Uint8Array>;
}

export function isDatabase(bytes: Uint8Array): boolean {
  return new TextDecoder().decode(bytes.subarray(0, 15)) === "SQLite format 3";
}

// The client ends some values with a zero byte.
function withoutZeros(bytes: Uint8Array): Uint8Array {
  return bytes.subarray(0, bytes.findLastIndex((byte) => byte !== 0) + 1);
}

// Null when a piece is missing.
function join({ pieces }: Recording): string | null {
  const decoder = new TextDecoder();
  let text = "";
  for (let part = 1; part <= Math.max(...pieces.keys()); part++) {
    const piece = pieces.get(part);
    if (piece === undefined) {
      return null;
    }
    text += decoder.decode(piece, { stream: true });
  }
  return text + decoder.decode();
}

function readPieces(database: Database): Recording[] {
  const recordings = new Map<string, Recording>();
  const rows = database.prepare(QUERY);
  while (rows.step()) {
    const [plugin, key, value] = rows.get();
    const { groups } = /^clip\.(?<id>\d+)\.(?<part>\d+)$/u.exec(String(key)) ?? {};
    if (groups !== undefined && value instanceof Uint8Array) {
      const id = Number(groups["id"]);
      const name = `${String(plugin)}\n${id}`;
      const recording = recordings.get(name) ?? { id, pieces: new Map() };
      recordings.set(name, recording);
      recording.pieces.set(Number(groups["part"]), withoutZeros(value));
    }
  }
  rows.free();
  return [...recordings.values()];
}

/** The text of every recording, newest first. */
export function readRecordings(sql: SqlJsStatic, bytes: Uint8Array): string[] {
  const database = new sql.Database(bytes);
  try {
    return readPieces(database)
      .toSorted((a, b) => b.id - a.id)
      .flatMap((recording) => join(recording) ?? [])
      .filter((text) => text.startsWith("RS3REPLAY\t"));
  } finally {
    database.close();
  }
}
