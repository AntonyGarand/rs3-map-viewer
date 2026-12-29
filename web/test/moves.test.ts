import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeClip } from "../src/replay/clip.ts";
import type { Actor } from "../src/replay/clip.ts";
import { findDeeds, findFights, moveAt } from "../src/replay/moves.ts";
import { DEMO } from "./recordings.ts";

const clip = decodeClip(DEMO);
const [you] = clip.actors;
const goblin = clip.actors.find(({ id }) => id === 3264);
assert.ok(goblin !== undefined);

/** Animations that know their name. */
const MOVES = new Map(
  ["Stand", "Walk", "Run", "melee", "take", "Attack", "Death"].map((name) => [
    name,
    { name, seconds: 1 },
  ]),
);
const NOTHING = { deeds: [], fights: [] };
const story = { deeds: findDeeds(clip), fights: findFights(clip) };
const [fight, ...others] = story.fights;
assert.ok(fight !== undefined);
const { death } = fight;
assert.ok(death !== null);

function moveOf(actor: Actor, t: number): string | undefined {
  return moveAt(MOVES, actor, t, story)?.move.name;
}

test("finds the fight, who it was with and that it was won", () => {
  assert.equal(others.length, 0);
  assert.equal(fight.target, goblin);
  assert.equal(fight.style, "melee");
  assert.ok(death < goblin.last);
});

test("moves the way someone moves", () => {
  assert.equal(moveOf(you, 5 * 50), "Run");
  assert.equal(moveOf(you, 28 * 50), "Stand");
});

test("both hit each other in a fight, and the loser dies", () => {
  const during = (actor: Actor): Set<string | undefined> => {
    const seen = new Set<string | undefined>();
    for (let t = death - 200; t < death; t += 5) {
      seen.add(moveOf(actor, t));
    }
    return seen;
  };
  assert.deepEqual(during(you), new Set(["Stand", "melee"]));
  assert.deepEqual(during(goblin), new Set(["Attack", "Stand"]));
  assert.equal(moveOf(goblin, death + 5), "Death");
  assert.equal(moveOf(you, death + 5), "Stand");
});

test("bends down for an item", () => {
  const item = clip.events.find(({ kind }) => kind === "item");
  assert.ok(item !== undefined);
  assert.equal(moveOf(you, item.t), "take");
});

test("shows somebody without some animations anyway", () => {
  const stand = { seconds: 1 };
  assert.equal(moveAt(new Map([["Stand", stand]]), you, 5 * 50, NOTHING)?.move, stand);
  assert.equal(moveAt(new Map(), you, 0, NOTHING), null);
});
