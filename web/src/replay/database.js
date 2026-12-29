// Finds the recordings inside PluginData.db, the file in which the RuneScape
// client keeps the data of every plugin. It is an SQLite database:
//   DataStore(PluginID, Key, Type, Value)
// The plugin stores a recording in pieces, under the keys "clip.<id>.<part>".
// Only those keys are read; the data of other plugins is left alone.

export const isDatabase = (bytes) =>
  new TextDecoder().decode(bytes.subarray(0, 15)) === "SQLite format 3";

function join(pieces) {
  const all = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

// The client ends some values with a zero byte.
function withoutZeros(bytes) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return bytes.subarray(0, end);
}

/**
 * SQL is the sql.js library. Returns the text of every recording, newest first.
 */
export function readRecordings(SQL, bytes) {
  const db = new SQL.Database(bytes);
  try {
    const recordings = new Map();
    // Cast to bytes: a piece can end in the middle of a letter such as "é".
    const rows = db.prepare(
      "SELECT PluginID, Key, CAST(Value AS BLOB) FROM DataStore WHERE Key LIKE 'clip.%'");
    while (rows.step()) {
      const [plugin, key, value] = rows.get();
      const match = /^clip\.(\d+)\.(\d+)$/.exec(key);
      if (!match || !value) continue;
      const name = `${plugin}\n${match[1]}`;
      if (!recordings.has(name)) recordings.set(name, { id: Number(match[1]), pieces: [] });
      recordings.get(name).pieces[Number(match[2]) - 1] = withoutZeros(value);
    }
    rows.free();

    return [...recordings.values()]
      .sort((a, b) => b.id - a.id)
      .filter(({ pieces }) => !Array.from(pieces).includes(undefined)) // a piece is missing
      .map(({ pieces }) => new TextDecoder().decode(join(pieces)))
      .filter((text) => text.startsWith("RS3REPLAY\t"));
  } finally {
    db.close();
  }
}
