import assert from "node:assert/strict";
import { test } from "node:test";

import { readView, writeView } from "../src/map/link.ts";
import { makeIndex, nameOf, search } from "../src/map/places.ts";
import type { Atlas } from "../src/world/formats.ts";

const ATLAS: Atlas = {
  towns: [
    ["Lumbridge", 3222, 3218, 1],
    ["Lumbridge", 3230, 3220, 0],
    ["Port Sarim", 3020, 3222, 1],
    ["Church", 3243, 3208, 0],
  ],
  areas: [
    ["Lumbridge", 5000, 9000, 0, 60, [[4970, 8970, 5030, 9030]]],
    ["Lumbridge Catacombs", 3900, 5500, 0, 80, [[3860, 5460, 3940, 5540]]],
    ["Underground", 3900, 5500, 0, 400, [[3700, 5300, 4100, 5700]]],
  ],
  people: {
    Hans: [[3221, 3219, 0]],
    "Vannaka's": [
      [3100, 9900, 0],
      [3222, 3222, 1],
    ],
  },
  squares: [],
};
const index = makeIndex(ATLAS);

function namesFor(text: string): string[] {
  return search(index, text).map(({ name }) => name);
}

test("writes and reads the address of a view", () => {
  const view = { x: 3222.5, z: 3206.4, height: 12.3, yaw: 90, pitch: -35 };
  assert.deepEqual(readView(writeView(view)), view);
  assert.deepEqual(readView("#3222,3218"), { x: 3222, z: 3218 });
  for (const wrong of [
    "",
    "#",
    "#a,b",
    "#1",
    "#1,2,3",
    "#99999,3",
    "#1,2,3,4,500",
    "#d=abc",
    "#1,,3,4,5",
  ]) {
    assert.equal(readView(wrong), null, wrong);
  }
});

test("finds places, the best first and each once", () => {
  assert.deepEqual(namesFor("lumbridge"), ["Lumbridge", "Lumbridge Catacombs"]);
  assert.deepEqual(namesFor("  PORT sar"), ["Port Sarim"]);
  assert.deepEqual(namesFor("vannakas"), ["Vannaka's"]);
  assert.deepEqual(namesFor(""), []);
  assert.deepEqual(namesFor("nowhere"), []);
});

test("understands coordinates", () => {
  const places = search(index, "3222, 3218").map(({ x, z, level }) => [x, z, level]);
  assert.deepEqual(places, [[3222, 3218, 0]]);
  assert.equal(search(index, "3222 3218 2")[0]?.level, 2);
  assert.deepEqual(search(index, "99999 1"), []);
});

test("names a place after the town around it", () => {
  for (const [x, z, name] of [
    [3222, 3240, "Lumbridge"],
    [3243, 3209, "Church"],
    [100, 100, ""],
    [3900, 5500, "Lumbridge Catacombs"],
    [3720, 5500, "Underground"],
  ] as const) {
    assert.equal(nameOf(ATLAS, { x, z }), name);
  }
});
