// Lays things on the ground: grass, bushes, fences and all else that follows
// its slope. The files hold each kind once; here every one of them gets its own
// triangles. World::bake in assets/studio does the same for what is far away.

import { TILE } from "./units.js";

const CORNER = 20; // bytes: 3 x i16 place, u16 material, 4 x i8 normal, 4 x u8 colour, 2 x i16 uv
const SIDE = 64;
const NONE = 0xffff, GRASS = 64;
const LESS_ABOVE = 1, LEAN = 2;

/**
 * Adds everything in `laid` to a mesh { corners, index }.
 * Returns the new { mesh, land }, with one group in land for each way of drawing in a piece.
 */
export function layOut(laid, old) {
  const { forms, pieces, around, offset, scale } = laid;
  const spots = new Float32Array(laid.spots.buffer), kinds = new Uint32Array(laid.spots.buffer);
  const wide = SIDE + 2 * around + 1;
  const heights = new Float32Array(laid.ground.buffer), soils = laid.ground;
  const from = new Int16Array(laid.corners.buffer), fromBytes = new Int8Array(laid.corners.buffer), fromColours = laid.corners;

  // The corners that each part of a form uses are one after the other.
  for (const group of forms.flat()) {
    let low = Infinity, high = -1;
    for (let i = group.first; i < group.first + group.count; i++) {
      const c = laid.index[i];
      if (c < low) low = c;
      if (c > high) high = c;
    }
    group.low = low;
    group.corners = Math.max(0, high + 1 - low);
  }

  // First how much there is, to get the memory only once.
  const land = [], work = [];
  let corners = old.corners.byteLength / CORNER, count = old.index.byteLength / 4, spot = 0;
  for (const { count: things, level, small, box } of pieces) {
    const hows = new Map();
    for (const end = spot + things; spot < end; spot++) {
      for (const group of forms[kinds[spot * 16 + 15] & 0xffff]) {
        let list = hows.get(group.how);
        if (!list) hows.set(group.how, list = { how: group.how, parts: [], count: 0, corners: 0, low: [Infinity, Infinity], high: [-Infinity, -Infinity] });
        list.parts.push(spot, group);
        list.count += group.count;
        list.corners += group.corners;
        if (group.reach === undefined) group.reach = reachOf(group, from);
        for (let k = 0; k < 2; k++) {
          list.low[k] = Math.min(list.low[k], group.reach[k]);
          list.high[k] = Math.max(list.high[k], group.reach[k + 2]);
        }
      }
    }
    for (const list of hows.values()) {
      const start = [0, 1].map((k) => Math.floor((list.low[k] + list.high[k]) / 2));
      const step = Math.max(0.01, ...[0, 1].flatMap((k) => [list.high[k] - start[k], start[k] - list.low[k]])) / 32767;
      land.push({ how: list.how, level, small, box, offset, scale, first: count, count: list.count, uv: [0, 0, step] });
      work.push({ parts: list.parts, start, step });
      corners += list.corners;
      count += list.count;
    }
  }

  const bytes = new Uint8Array(corners * CORNER), index = new Uint32Array(count);
  bytes.set(new Uint8Array(old.corners));
  index.set(new Uint32Array(old.index));
  const places = new Int16Array(bytes.buffer), materials = new Uint16Array(bytes.buffer), normals = new Int8Array(bytes.buffer);
  let to = old.corners.byteLength / CORNER, next = old.index.byteLength / 4;

  const height = (floor, x, z) => {
    const tx = Math.floor(x), tz = Math.floor(z), fx = x - tx, fz = z - tz;
    const at = (floor * wide + inside(tx + around, wide)) * wide + inside(tz + around, wide);
    const a = heights[at * 2], b = heights[(at + wide) * 2], c = heights[(at + 1) * 2], d = heights[(at + wide + 1) * 2];
    // Two triangles, as they are drawn.
    return fx + fz < 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  };
  const soil = [0, 0, 0];
  const findSoil = (floor, x, z) => {
    const tx = Math.floor(x), tz = Math.floor(z), fx = x - tx, fz = z - tz;
    const at = (floor * wide + inside(tx + around, wide)) * wide + inside(tz + around, wide);
    let all = 0;
    soil[0] = soil[1] = soil[2] = 0;
    for (let k = 0; k < 4; k++) {
      const share = (k & 1 ? fx : 1 - fx) * (k & 2 ? fz : 1 - fz);
      const p = (at + (k & 1 ? wide : 0) + (k >> 1)) * 8 + 4;
      if (soils[p + 3] === 0) continue;
      all += share;
      for (let n = 0; n < 3; n++) soil[n] += soils[p + n] * share;
    }
    if (all <= 0.01) return false;
    for (let n = 0; n < 3; n++) soil[n] /= all;
    return true;
  };

  for (const { parts, start, step } of work) {
    for (let w = 0; w < parts.length; w += 2) {
      const s = parts[w] * 16, group = parts[w + 1];
      const m = spots.subarray(s, s + 12), [p0, p1, base] = [spots[s + 12], spots[s + 13], spots[s + 14]];
      const kind = kinds[s + 15] >> 16 & 0xff, floor = kinds[s + 15] >> 24;
      const [ox, oy, oz] = group.offset, size = group.scale, [u0, v0, uvStep] = group.uv;
      for (let c = 0; c < group.corners; c++) {
        const f = (group.low + c) * CORNER, t = (to + c) * CORNER;
        const x = from[f / 2] * size + ox, y = from[f / 2 + 1] * size + oy, z = from[f / 2 + 2] * size + oz;
        const px = m[0] * x + m[1] * y + m[2] * z + m[3], pz = m[8] * x + m[9] * y + m[10] * z + m[11];
        let py = m[4] * x + m[5] * y + m[6] * z + m[7];
        if (kind === LEAN) py += p0 * (px - m[3]) + p1 * (pz - m[11]);
        else {
          const lift = height(floor, px / TILE, pz / TILE) - base;
          py += kind === LESS_ABOVE ? lift * Math.min(1, Math.max(0, 1 - (py - m[7]) / p0)) : lift;
        }
        places[t / 2] = Math.round((px - offset[0]) / scale);
        places[t / 2 + 1] = Math.round((py - offset[1]) / scale);
        places[t / 2 + 2] = Math.round((pz - offset[2]) / scale);
        const material = materials[t / 2 + 3] = from[f / 2 + 3] & 0xffff;

        const a = fromBytes[f + 8], b = fromBytes[f + 9], d = fromBytes[f + 10], kindOf = fromBytes[f + 11];
        let nx = m[0] * a + m[1] * b + m[2] * d, ny = m[4] * a + m[5] * b + m[6] * d, nz = m[8] * a + m[9] * b + m[10] * d;
        let long = 127 / Math.max(1e-6, Math.hypot(nx, ny, nz));
        for (let k = 12; k < 16; k++) bytes[t + k] = fromColours[f + k];
        if (kindOf <= 0 && material !== NONE && laid.materials[material].grass && findSoil(floor, px / TILE, pz / TILE)) {
          // Lit like the ground, or it would stand out.
          nx *= long / 127 * 0.35;
          ny = Math.abs(ny * long / 127) * 0.35 + 0.65;
          nz *= long / 127 * 0.35;
          long = 127 / Math.hypot(nx, ny, nz);
          normals[t + 11] = GRASS;
          for (let k = 0; k < 3; k++) bytes[t + 12 + k] = soil[k];
        } else normals[t + 11] = kindOf;
        normals[t + 8] = nx * long;
        normals[t + 9] = ny * long;
        normals[t + 10] = nz * long;

        places[t / 2 + 8] = Math.round((from[f / 2 + 8] * uvStep + u0 - start[0]) / step);
        places[t / 2 + 9] = Math.round((from[f / 2 + 9] * uvStep + v0 - start[1]) / step);
      }
      for (let i = 0; i < group.count; i++) index[next++] = laid.index[group.first + i] - group.low + to;
      to += group.corners;
    }
  }
  return { land, mesh: { corners: bytes.buffer, index: index.buffer } };
}

const inside = (v, wide) => Math.min(wide - 2, Math.max(0, v));

// The smallest and largest texture places of a part: [u, v, u, v].
function reachOf({ low, corners, uv: [u, v, step] }, from) {
  const reach = [Infinity, Infinity, -Infinity, -Infinity];
  for (let c = low; c < low + corners; c++) {
    const at = [from[c * 10 + 8] * step + u, from[c * 10 + 9] * step + v];
    for (let k = 0; k < 2; k++) {
      reach[k] = Math.min(reach[k], at[k]);
      reach[k + 2] = Math.max(reach[k + 2], at[k]);
    }
  }
  return reach;
}
