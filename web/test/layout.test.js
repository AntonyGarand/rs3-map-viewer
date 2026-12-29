import test from "node:test";
import assert from "node:assert/strict";
import { layOut } from "../src/world/layout.js";

const AROUND = 1, WIDE = 64 + 2 * AROUND + 1;

// Ground that rises by 100 units for each tile to the east, with one colour.
const ground = new Uint8Array(WIDE * WIDE * 8);
for (let x = 0; x < WIDE; x++) {
  for (let z = 0; z < WIDE; z++) {
    const at = (x * WIDE + z) * 8;
    new DataView(ground.buffer).setFloat32(at, (x - AROUND) * 100, true);
    ground.set([10, 200, 30, 255], at + 4);
  }
}
// A triangle: two corners on the ground, one tile apart, and one above.
const corners = new Uint8Array(60);
[[0, 0], [512, 0], [0, 400]].forEach(([x, y], i) => {
  new Int16Array(corners.buffer, i * 20, 3).set([x, y, 0]);
  new Int8Array(corners.buffer, i * 20 + 8, 4).set([0, 124, 0, 0]);
  corners.set([1, 2, 3, 255], i * 20 + 12);
  new Int16Array(corners.buffer, i * 20 + 16, 2).set([i * 100, 0]);
});
const group = () => ({ how: "solid", first: 0, count: 3, offset: [0, 0, 0], scale: 1, uv: [0, 0, 0.01] });

function lay(kind, by, grass = false) {
  const spots = new Uint8Array(64), numbers = new Float32Array(spots.buffer);
  numbers.set([1, 0, 0, 1024, 0, 1, 0, 200, 0, 0, 1, 1024, ...by, 200]); // tile 2, 2
  new Uint32Array(spots.buffer)[15] = kind << 16;
  const old = { corners: new Uint8Array(20).buffer, index: new Uint32Array([0, 0, 0]).buffer };
  const { land, mesh } = layOut({ forms: [[group()]], pieces: [{ count: 1, level: 0, small: true, box: [] }], around: AROUND,
    offset: [0, 0, 0], scale: 1, corners, index: new Uint32Array([0, 1, 2]), materials: [{ grass }], spots, ground }, old);
  const places = new Int16Array(mesh.corners);
  return { land, index: [...new Uint32Array(mesh.index)], bytes: new Uint8Array(mesh.corners),
    at: [1, 2, 3].map((c) => [...places.subarray(c * 10, c * 10 + 3)]), u: [1, 2, 3].map((c) => places[c * 10 + 8]) };
}

test("things go up and down with the ground", () => {
  const { at, land, index } = lay(0, [0, 0]);
  assert.deepEqual(at, [[1024, 200, 1024], [1536, 300, 1024], [1024, 600, 1024]]);
  assert.deepEqual([land[0].first, land[0].count, land[0].how, land[0].small], [3, 3, "solid", true]);
  assert.deepEqual(index, [0, 0, 0, 1, 2, 3]);
});
test("some only lean with it, and some follow less further up", () => {
  assert.deepEqual(lay(2, [100 / 512, 0]).at[1], [1536, 300, 1024]);
  assert.deepEqual(lay(1, [400, 0]).at, [[1024, 200, 1024], [1536, 300, 1024], [1024, 600, 1024]]);
});
test("grass has the colour of the ground, other things their own", () => {
  assert.deepEqual([...lay(0, [0, 0], true).bytes.subarray(20 + 11, 20 + 16)], [64, 10, 200, 30, 255]);
  assert.deepEqual([...lay(0, [0, 0]).bytes.subarray(20 + 11, 20 + 16)], [0, 1, 2, 3, 255]);
});
test("textures keep their place", () => {
  const { land, u } = lay(0, [0, 0]);
  const step = land[0].uv[2];
  assert.ok(Math.abs((u[2] - u[0]) * step - 2) < 1e-3);
});
