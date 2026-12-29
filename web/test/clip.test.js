import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import initSqlJs from "sql.js";
import { decodeClip, positionAt, pathBetween, formatTime, isPresent } from "../src/replay/clip.js";
import { readRecordings, isDatabase } from "../src/replay/database.js";
import { pack, unpack } from "../src/replay/link.js";

// Made by the plugin's own tests: node tools/run-tests.js
const demo = fs.readFileSync(new URL("../public/replays/demo.rs3replay", import.meta.url), "utf8");
const expected = JSON.parse(fs.readFileSync(new URL("demo.json", import.meta.url)));

test("reads what the plugin wrote", () => {
  const clip = decodeClip(demo);
  assert.equal(clip.title, "Demo: a walk in Lumbridge");
  assert.equal(clip.actors.length, 6);
  assert.equal(clip.actors[0].kind, "player");
  assert.ok(clip.events.some((e) => e.kind === "xp" && /12/.test(e.text)));
});

test("gives the same positions as the plugin", () => {
  const clip = decodeClip(demo);
  assert.ok(expected.length > 200);
  for (const [actor, t, ...values] of expected) {
    const at = positionAt(clip.actors[actor], t);
    const mine = [at.x, at.y, at.z, at.facing, at.level, at.speed, at.walked];
    values.forEach((value, i) => assert.ok(Math.abs(value - mine[i]) < 0.01,
      `actor ${actor} at ${t}, value ${i}: ${mine[i]} instead of ${value}`));
  }
});

test("jumps instead of sliding when someone teleports", () => {
  const clip = decodeClip("RS3REPLAY\t1\t100\t-\t0\nA\tplayer\t0\t1\t800\t0\t0\t100\tYou\n" +
    "S\t0,0,0,0,350,0;50,512,0,0,10,0;10,51200,0,0,0,0;40,512,0,0,0,0;");
  const you = clip.actors[0];
  assert.equal(positionAt(you, 25).x, 256);
  assert.equal(positionAt(you, 25).facing, 0);
  assert.equal(positionAt(you, 59).x, 512);
  assert.equal(positionAt(you, 60).x, 51712);
  assert.equal(pathBetween(you, 0, 100).length, 2);
  assert.ok(isPresent(you, 100) && !isPresent(you, 101));
});

test("refuses other files with a readable reason", () => {
  assert.throws(() => decodeClip("hello"), /not a replay/);
  assert.throws(() => decodeClip("RS3REPLAY\t2\t100"), /another version/);
  assert.throws(() => decodeClip("RS3REPLAY\t1\t100\t-\t0"), /damaged/);
  assert.throws(() => decodeClip("RS3REPLAY\t1\t100\t-\t0\nA\tnpc\t1\t1\t1\t0\t0\t5\tX\nS\t1,2;"), /damaged/);
});

test("formats times", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(75.4 * 50), "1:15");
});

test("finds recordings in the client's database", async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run("CREATE TABLE DataStore(PluginID TEXT NOT NULL, Key TEXT NOT NULL, Type INTEGER, Value BLOB, PRIMARY KEY(PluginID, Key))");
  const put = (plugin, key, value) =>
    db.run("INSERT INTO DataStore VALUES (?, ?, 3, ?)", [plugin, key, value]);
  const bytes = (text) => new TextEncoder().encode(text);

  // Recording 1: 12 pieces (so 10 must not sort before 2), as bytes ending in
  // a zero, cut in the middle of the "é".
  const accented = bytes(demo.replace("Lumbridge", "é".repeat(20)));
  const size = Math.ceil(accented.length / 12);
  for (let i = 0; i < 12; i++) {
    const piece = accented.subarray(i * size, (i + 1) * size);
    put("Replay Recorder", `clip.1.${i + 1}`, new Uint8Array([...piece, 0]));
  }
  put("Replay Recorder", "clip.2.1", demo);                 // stored as text
  put("Replay Recorder", "clip.3.2", "only a second piece"); // incomplete
  put("Replay Recorder", "index", "[ ]");
  put("Another plugin", "clip.9.1", "something else");
  const file = db.export();

  assert.ok(isDatabase(file) && !isDatabase(bytes(demo)));
  const found = readRecordings(SQL, file);
  assert.equal(found.length, 2);
  assert.equal(found[0], demo);
  assert.equal(found[1], new TextDecoder().decode(accented));
});

test("fits a recording in a link", async () => {
  const letters = await pack(demo);
  assert.match(letters, /^[\w-]+$/);
  assert.equal(await unpack(letters), demo);
  console.log(`      demo: ${demo.length} letters, link ${letters.length}`);
  await assert.rejects(unpack(letters.slice(0, 200)), /cut off/);
  await assert.rejects(unpack("%%%"), /damaged/);
});
