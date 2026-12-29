import assert from "node:assert/strict";
import { test } from "node:test";

import type { Group, LandGroup } from "../src/world/formats.ts";
import { layOut } from "../src/world/layout.ts";

const AROUND = 1;
const WIDE = 64 + 2 * AROUND + 1;

/** Ground that rises by 100 units for each tile to the east, with one colour. */
function makeGround(): ArrayBuffer {
  const ground = new DataView(new ArrayBuffer(WIDE * WIDE * 8));
  for (let x = 0; x < WIDE; x++) {
    for (let z = 0; z < WIDE; z++) {
      const at = (x * WIDE + z) * 8;
      ground.setFloat32(at, (x - AROUND) * 100, true);
      new Uint8Array(ground.buffer).set([10, 200, 30, 255], at + 4);
    }
  }
  return ground.buffer;
}

/** A triangle: two corners on the ground, one tile apart, and one above. */
function makeTriangle(): ArrayBuffer {
  const corners = new ArrayBuffer(60);
  for (const [i, [x, y]] of (
    [
      [0, 0],
      [512, 0],
      [0, 400],
    ] as const
  ).entries()) {
    const at = i * 20;
    new Int16Array(corners, at, 3).set([x, y, 0]);
    new Int8Array(corners, at + 8, 4).set([0, 124, 0, 0]);
    new Uint8Array(corners, at + 12, 4).set([1, 2, 3, 255]);
    new Int16Array(corners, at + 16, 2).set([i * 100, 0]);
  }
  return corners;
}

const TRIANGLE: Group = {
  how: "solid",
  first: 0,
  count: 3,
  offset: [0, 0, 0],
  scale: 1,
  uv: [0, 0, 0.01],
};

interface Laid {
  readonly land: LandGroup;
  readonly index: number[];
  readonly bytes: Uint8Array;
  /** The places of the three new corners, and where they are on the texture. */
  readonly at: number[][];
  readonly u: number[];
}

/** Lays the triangle on tile 2, 2, behind a mesh that has one corner. */
function lay(way: number, by: readonly [number, number], grass = false): Laid {
  const spots = new ArrayBuffer(64);
  new Float32Array(spots).set([1, 0, 0, 1024, 0, 1, 0, 200, 0, 0, 1, 1024, ...by, 200]);
  new Uint32Array(spots)[15] = way * 2 ** 16;
  const old = { corners: new ArrayBuffer(20), skins: [], index: new ArrayBuffer(12) };
  const input = {
    forms: [[TRIANGLE]],
    pieces: [
      {
        count: 1,
        level: 0,
        small: true,
        box: [
          [0, 0, 0],
          [0, 0, 0],
        ],
      },
    ],
    around: AROUND,
    offset: [0, 0, 0],
    scale: 1,
    corners: makeTriangle(),
    index: new Uint32Array([0, 1, 2]).buffer,
    materials: [{ id: 1, tint: 0, alpha: 0, cutoff: 0, glow: false, texture: true, grass }],
    spots,
    ground: makeGround(),
  } as const;
  const { land, mesh } = layOut(input, old);
  const [group] = land;
  assert.ok(group !== undefined);
  const places = new Int16Array(mesh.corners);
  const placeOf = (corner: number): number[] => [...places.subarray(corner * 10, corner * 10 + 3)];
  return {
    land: group,
    index: [...new Uint32Array(mesh.index)],
    bytes: new Uint8Array(mesh.corners),
    at: [placeOf(1), placeOf(2), placeOf(3)],
    u: [1, 2, 3].map((corner) => places[corner * 10 + 8] ?? Number.NaN),
  };
}

test("things go up and down with the ground", () => {
  const { at, land, index } = lay(0, [0, 0]);
  assert.deepEqual(at, [
    [1024, 200, 1024],
    [1536, 300, 1024],
    [1024, 600, 1024],
  ]);
  assert.deepEqual([land.first, land.count, land.how, land.small], [3, 3, "solid", true]);
  assert.deepEqual(index, [0, 0, 0, 1, 2, 3]);
});

test("some only lean with it, and some follow less further up", () => {
  assert.deepEqual(lay(2, [100 / 512, 0]).at[1], [1536, 300, 1024]);
  assert.deepEqual(lay(1, [400, 0]).at, [
    [1024, 200, 1024],
    [1536, 300, 1024],
    [1024, 600, 1024],
  ]);
});

test("grass has the colour of the ground, other things their own", () => {
  assert.deepEqual([...lay(0, [0, 0], true).bytes.subarray(31, 36)], [64, 10, 200, 30, 255]);
  assert.deepEqual([...lay(0, [0, 0]).bytes.subarray(31, 36)], [0, 1, 2, 3, 255]);
});

test("textures keep their place", () => {
  const { land, u } = lay(0, [0, 0]);
  const [first = Number.NaN, , last = Number.NaN] = u;
  assert.ok(Math.abs((last - first) * land.uv[2] - 2) < 1e-3);
});
