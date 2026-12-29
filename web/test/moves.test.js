import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decodeClip } from "../src/replay/clip.js";
import { findDeeds, findFights, moveAt } from "../src/replay/moves.js";

const demo = fs.readFileSync(new URL("../public/replays/demo.rs3replay", import.meta.url), "utf8");
const clip = decodeClip(demo);
const [you] = clip.actors;
const goblin = clip.actors.find((actor) => actor.id === 3264);

// Animations that know their name.
const moves = Object.fromEntries(
  ["Stand", "Walk", "Run", "melee", "take", "Attack", "Death"].map((name) => [name, { name, seconds: 1 }]));
const deeds = findDeeds(clip), fights = findFights(clip);
const at = (actor, t) => moveAt(moves, actor, t, deeds, fights).move.name;

test("finds the fight, who it was with and that it was won", () => {
  assert.equal(fights.length, 1);
  assert.equal(fights[0].target, goblin);
  assert.equal(fights[0].style, "melee");
  assert.ok(fights[0].death < goblin.last);
});

test("moves the way someone moves", () => {
  assert.equal(at(you, 5 * 50), "Run");
  assert.equal(at(you, 28 * 50), "Stand");
});

test("both hit each other in a fight, and the loser dies", () => {
  const { death } = fights[0];
  const during = (actor) => {
    const seen = new Set();
    for (let t = death - 200; t < death; t += 5) seen.add(at(actor, t));
    return [...seen].sort();
  };
  assert.deepEqual(during(you), ["Stand", "melee"]);
  assert.deepEqual(during(goblin), ["Attack", "Stand"]);
  assert.equal(at(goblin, death + 5), "Death");
  assert.equal(at(you, death + 5), "Stand");
});

test("bends down for an item", () => {
  const { t } = clip.events.find((event) => event.kind === "item");
  assert.equal(at(you, t), "take");
});

test("shows somebody without some animations anyway", () => {
  const { Stand } = moves;
  assert.equal(moveAt({ Stand }, you, 5 * 50).move, Stand);
  assert.equal(moveAt({}, you, 0).move, null);
});
