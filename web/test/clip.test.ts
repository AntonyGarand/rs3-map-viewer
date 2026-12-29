import assert from "node:assert/strict";
import { test } from "node:test";

import initSqlJs from "sql.js";
import { array, number, tupleWithRest } from "valibot";

import { readJson } from "../scripts/files.ts";
import { decodeClip, formatTime, isPresent, pathBetween, positionAt } from "../src/replay/clip.ts";
import { isDatabase, readRecordings } from "../src/replay/database.ts";
import { pack, unpack } from "../src/replay/link.ts";
import { DEMO, TABLE } from "./recordings.ts";

const Expected = array(tupleWithRest([number(), number()], number()));
const PIECES = 12;

function toBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

test("reads what the plugin wrote", () => {
  const clip = decodeClip(DEMO);
  assert.equal(clip.title, "Demo: a walk in Lumbridge");
  assert.equal(clip.actors.length, 6);
  assert.equal(clip.actors[0].kind, "player");
  assert.ok(clip.events.some(({ kind, text }) => kind === "xp" && text.includes("12")));
});

test("gives the same positions as the plugin", () => {
  const clip = decodeClip(DEMO);
  const expected = readJson(`${import.meta.dirname}/demo.json`, Expected);
  assert.ok(expected.length > 200);
  for (const [i, t, ...values] of expected) {
    const actor = clip.actors[i];
    assert.ok(actor !== undefined);
    const at = positionAt(actor, t);
    const mine = [at.x, at.y, at.z, at.facing, at.level, at.speed, at.walked];
    assert.equal(values.length, mine.length);
    for (const [n, value] of values.entries()) {
      const own = mine[n] ?? Number.NaN;
      assert.ok(
        Math.abs(value - own) < 0.01,
        `actor ${i} at ${t}, value ${n}: ${own} instead of ${value}`,
      );
    }
  }
});

test("jumps instead of sliding when someone teleports", () => {
  const clip = decodeClip(
    "RS3REPLAY\t1\t100\t-\t0\nA\tplayer\t0\t1\t800\t0\t0\t100\tYou\n" +
      "S\t0,0,0,0,350,0;50,512,0,0,10,0;10,51200,0,0,0,0;40,512,0,0,0,0;",
  );
  const [you] = clip.actors;
  assert.equal(positionAt(you, 25).x, 256);
  assert.equal(positionAt(you, 25).facing, 0);
  assert.equal(positionAt(you, 59).x, 512);
  assert.equal(positionAt(you, 60).x, 51_712);
  assert.equal(pathBetween(you, 0, 100).length, 2);
  assert.ok(isPresent(you, 100) && !isPresent(you, 101));
});

test("refuses other files with a readable reason", () => {
  for (const [text, reason] of [
    ["hello", /not a replay/u],
    ["RS3REPLAY\t2\t100", /another version/u],
    ["RS3REPLAY\t1\t100\t-\t0", /damaged/u],
    ["RS3REPLAY\t1\t100\t-\t0\nA\tnpc\t1\t1\t1\t0\t0\t5\tX\nS\t1,2;", /damaged/u],
  ] as const) {
    assert.throws(() => decodeClip(text), reason);
  }
});

test("formats times", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(75.4 * 50), "1:15");
});

test("finds recordings in the client's database", async () => {
  const sql = await initSqlJs();
  const database = new sql.Database();
  database.run(TABLE);
  const put = (plugin: string, key: string, value: Uint8Array | string): void => {
    database.run("INSERT INTO DataStore VALUES (?, ?, 3, ?)", [plugin, key, value]);
  };

  // Recording 1: 12 pieces (so 10 must not sort before 2), as bytes ending in
  // a zero, cut in the middle of the "é".
  const accented = toBytes(DEMO.replace("Lumbridge", "é".repeat(20)));
  const size = Math.ceil(accented.length / PIECES);
  for (let i = 0; i < PIECES; i++) {
    const piece = accented.subarray(i * size, (i + 1) * size);
    put("Replay Recorder", `clip.1.${i + 1}`, new Uint8Array([...piece, 0]));
  }
  put("Replay Recorder", "clip.2.1", DEMO); // Stored as text.
  put("Replay Recorder", "clip.3.2", "only a second piece"); // Incomplete.
  put("Replay Recorder", "index", "[ ]");
  put("Another plugin", "clip.9.1", "something else");
  const file = database.export();

  assert.ok(isDatabase(file) && !isDatabase(toBytes(DEMO)));
  assert.deepEqual(readRecordings(sql, file), [DEMO, new TextDecoder().decode(accented)]);
});

test("fits a recording in a link", async () => {
  const letters = await pack(DEMO);
  assert.match(letters, /^[\w-]+$/u);
  assert.equal(await unpack(letters), DEMO);
  await assert.rejects(unpack(letters.slice(0, 200)), /cut off/u);
  await assert.rejects(unpack("%%%"), /damaged/u);
});
