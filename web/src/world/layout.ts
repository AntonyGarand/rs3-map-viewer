// Lays things on the ground: grass, bushes, fences and all else that follows
// its slope. The files hold each kind once; here every one of them gets its own
// triangles. World::bake in assets/studio does the same for what is far away.

import { clamp } from "../numbers.ts";
import type { Group, How, Laid, LandGroup, Material, MeshData } from "./formats.ts";
import { Terrain } from "./terrain.ts";
import { TILE } from "./units.ts";
import type { Vec2, Vec3, Vec4 } from "./vectors.ts";

/** Bytes of a corner: 3 x i16 place, u16 material, 4 x i8 normal, 4 x u8 colour, 2 x i16 uv. */
export const CORNER = 20;
/** Bytes of a thing that is laid: 12 x f32 matrix, 2 x f32 slope, f32 base, u16 form, u8 way, u8 level. */
export const SPOT = 64;

// Where the parts of a corner are.
const MATERIAL = 6;
const NORMAL = 8;
const COLOUR = 12;
const UV = 16;

/** What the fourth number of a normal says about grass. */
const GRASS = 64;
/** The largest number of 16 and of 8 bits. */
const MOST = 32_767;
const LONG = 127;

// How things follow the ground: all of it, less further up, or only leaning.
const LESS_ABOVE = 1;
const LEAN = 2;

interface Input extends Laid<ArrayBuffer>, Pick<MeshData, "corners" | "index"> {
  readonly materials: readonly Material[];
}

/** Three rows of four numbers. */
type Matrix = readonly [Vec4, Vec4, Vec4];

/** A group of a form, with the corners that it uses, which are one after the other. */
interface Part {
  readonly group: Group;
  readonly low: number;
  readonly corners: number;
  /** The smallest and the largest places on the texture. */
  readonly reach: readonly [low: Vec2, high: Vec2];
}

/** Everything in a piece of the map that is drawn in the same way. */
interface Batch {
  readonly how: How;
  readonly things: Array<{ readonly spot: number; readonly part: Part }>;
  /** Where its places on the texture start, and their steps. */
  start: Vec2;
  step: number;
}

function measure(group: Group, corners: DataView, index: DataView): Part {
  let low = Infinity;
  let high = -1;
  for (let i = group.first; i < group.first + group.count; i++) {
    const corner = index.getUint32(i * 4, true);
    low = Math.min(low, corner);
    high = Math.max(high, corner);
  }
  const [u, v, step] = group.uv;
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let corner = low; corner <= high; corner++) {
    const across = corners.getInt16(corner * CORNER + UV, true) * step + u;
    const along = corners.getInt16(corner * CORNER + UV + 2, true) * step + v;
    west = Math.min(west, across);
    east = Math.max(east, across);
    south = Math.min(south, along);
    north = Math.max(north, along);
  }
  return {
    group,
    low,
    corners: Math.max(0, high + 1 - low),
    reach: [
      [west, south],
      [east, north],
    ],
  };
}

function sum(batch: Batch, amount: (part: Part) => number): number {
  return batch.things.reduce((all, { part }) => all + amount(part), 0);
}

// Places on a texture are whole numbers too, so all of a batch must fit.
function fitTexture(batch: Batch): void {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { part } of batch.things) {
    const [low, high] = part.reach;
    west = Math.min(west, low[0]);
    south = Math.min(south, low[1]);
    east = Math.max(east, high[0]);
    north = Math.max(north, high[1]);
  }
  const u = Math.floor((west + east) / 2);
  const v = Math.floor((south + north) / 2);
  batch.start = [u, v];
  batch.step = Math.max(0.01, east - u, u - west, north - v, v - south) / MOST;
}

/** Puts the things of a piece that are drawn in the same way together. */
function batchesOf(
  spots: DataView,
  first: number,
  count: number,
  forms: readonly Part[][],
): Batch[] {
  const batches = new Map<How, Batch>();
  for (let spot = first; spot < first + count; spot++) {
    for (const part of forms[spots.getUint16(spot * SPOT + 60, true)] ?? []) {
      const { how } = part.group;
      const batch = batches.get(how) ?? { how, things: [], start: [0, 0], step: 1 };
      batches.set(how, batch);
      batch.things.push({ spot, part });
    }
  }
  return [...batches.values()];
}

function readMatrix(data: DataView, at: number): Matrix {
  const number = (n: number): number => data.getFloat32(at + n * 4, true);
  const row = (n: number): Vec4 => [number(n), number(n + 1), number(n + 2), number(n + 3)];
  return [row(0), row(4), row(8)];
}

/** Writes the triangles, one thing after the other. */
class Writer {
  private readonly input: Input;
  private readonly terrain: Terrain;
  private readonly from: DataView;
  private readonly fromIndex: DataView;
  private readonly spots: DataView;
  private readonly grass: readonly boolean[];
  private readonly to: DataView;
  private readonly toIndex: Uint32Array;
  /** The next corner, and the next place in the index. */
  private corner: number;
  private next: number;

  constructor(input: Input, old: MeshData, mesh: MeshData) {
    this.input = input;
    this.terrain = new Terrain(input.ground, input.around);
    this.from = new DataView(input.corners);
    this.fromIndex = new DataView(input.index);
    this.spots = new DataView(input.spots);
    this.grass = input.materials.map(({ grass }) => grass === true);
    this.to = new DataView(mesh.corners);
    this.toIndex = new Uint32Array(mesh.index);
    this.corner = old.corners.byteLength / CORNER;
    this.next = old.index.byteLength / 4;
  }

  add(spot: number, { group, low, corners }: Part, { start, step }: Batch): void {
    const { from, to, spots } = this;
    const at = spot * SPOT;
    const matrix = readMatrix(spots, at);
    const [u, v, size] = group.uv;
    for (let c = 0; c < corners; c++) {
      const f = (low + c) * CORNER;
      const t = (this.corner + c) * CORNER;
      const place = this.addPlace(f, t, at, matrix, group);
      const isGreen = this.addColour(f, t, spots.getUint8(at + 63), place);
      this.addNormal(f, t, matrix, isGreen);
      const across = from.getInt16(f + UV, true) * size + u;
      const along = from.getInt16(f + UV + 2, true) * size + v;
      to.setInt16(t + UV, Math.round((across - start[0]) / step), true);
      to.setInt16(t + UV + 2, Math.round((along - start[1]) / step), true);
    }
    for (let i = group.first; i < group.first + group.count; i++) {
      this.toIndex[this.next] = this.fromIndex.getUint32(i * 4, true) - low + this.corner;
      this.next += 1;
    }
    this.corner += corners;
  }

  // Returns where the corner came to be.
  private addPlace(
    f: number,
    t: number,
    at: number,
    [east, up, north]: Matrix,
    group: Group,
  ): Vec2 {
    const { from, to, spots, terrain } = this;
    const { offset, scale } = this.input;
    const x = from.getInt16(f, true) * group.scale + group.offset[0];
    const y = from.getInt16(f + 2, true) * group.scale + group.offset[1];
    const z = from.getInt16(f + 4, true) * group.scale + group.offset[2];
    const px = east[0] * x + east[1] * y + east[2] * z + east[3];
    const pz = north[0] * x + north[1] * y + north[2] * z + north[3];
    let py = up[0] * x + up[1] * y + up[2] * z + up[3];
    const by = spots.getFloat32(at + 48, true);
    const way = spots.getUint8(at + 62);
    if (way === LEAN) {
      py += by * (px - east[3]) + spots.getFloat32(at + 52, true) * (pz - north[3]);
    } else {
      const ground = terrain.height(spots.getUint8(at + 63), px / TILE, pz / TILE);
      const lift = ground - spots.getFloat32(at + 56, true);
      py += way === LESS_ABOVE ? lift * clamp(1 - (py - up[3]) / by, 0, 1) : lift;
    }
    to.setInt16(t, Math.round((px - offset[0]) / scale), true);
    to.setInt16(t + 2, Math.round((py - offset[1]) / scale), true);
    to.setInt16(t + 4, Math.round((pz - offset[2]) / scale), true);
    return [px, pz];
  }

  // Grass takes the colour of the ground: returns whether it did.
  private addColour(f: number, t: number, floor: number, [x, z]: Vec2): boolean {
    const { from, to, terrain } = this;
    const material = from.getUint16(f + MATERIAL, true);
    to.setUint16(t + MATERIAL, material, true);
    const plain = from.getInt8(f + NORMAL + 3);
    if (
      plain > 0 ||
      this.grass[material] !== true ||
      !terrain.findColour(floor, x / TILE, z / TILE)
    ) {
      to.setInt8(t + NORMAL + 3, plain);
      to.setUint32(t + COLOUR, from.getUint32(f + COLOUR));
      return false;
    }
    to.setInt8(t + NORMAL + 3, GRASS);
    to.setUint8(t + COLOUR, terrain.red);
    to.setUint8(t + COLOUR + 1, terrain.green);
    to.setUint8(t + COLOUR + 2, terrain.blue);
    to.setUint8(t + COLOUR + 3, from.getUint8(f + COLOUR + 3));
    return true;
  }

  // What has the colour of the ground is also lit like it, or it would stand out.
  private addNormal(f: number, t: number, [east, up, north]: Matrix, asGround: boolean): void {
    const { from, to } = this;
    const a = from.getInt8(f + NORMAL);
    const b = from.getInt8(f + NORMAL + 1);
    const c = from.getInt8(f + NORMAL + 2);
    let x = east[0] * a + east[1] * b + east[2] * c;
    let y = up[0] * a + up[1] * b + up[2] * c;
    let z = north[0] * a + north[1] * b + north[2] * c;
    let long = LONG / Math.max(1e-6, Math.hypot(x, y, z));
    if (asGround) {
      x *= (long / LONG) * 0.35;
      y = (Math.abs(y * long) / LONG) * 0.35 + 0.65;
      z *= (long / LONG) * 0.35;
      long = LONG / Math.hypot(x, y, z);
    }
    to.setInt8(t + NORMAL, x * long);
    to.setInt8(t + NORMAL + 1, y * long);
    to.setInt8(t + NORMAL + 2, z * long);
  }
}

/** Memory for the old triangles and for more behind them. */
function enlarge(old: MeshData, batches: readonly Batch[]): MeshData {
  const corners = batches.reduce((all, batch) => all + sum(batch, (part) => part.corners), 0);
  const count = batches.reduce((all, batch) => all + sum(batch, (part) => part.group.count), 0);
  const mesh = {
    corners: new ArrayBuffer(old.corners.byteLength + corners * CORNER),
    skins: old.skins,
    index: new ArrayBuffer(old.index.byteLength + count * 4),
  };
  new Uint8Array(mesh.corners).set(new Uint8Array(old.corners));
  new Uint8Array(mesh.index).set(new Uint8Array(old.index));
  return mesh;
}

interface Plan {
  readonly land: LandGroup[];
  readonly batches: Batch[];
}

/** What to draw, from a place in the index on. */
function makePlan(input: Input, first: number): Plan {
  const { pieces, offset, scale } = input;
  const corners = new DataView(input.corners);
  const index = new DataView(input.index);
  const spots = new DataView(input.spots);
  const forms = input.forms.map((groups) => groups.map((group) => measure(group, corners, index)));
  const plan: Plan = { land: [], batches: [] };
  let next = first;
  let spot = 0;
  for (const { count: things, level, small, box } of pieces) {
    for (const batch of batchesOf(spots, spot, things, forms)) {
      fitTexture(batch);
      const count = sum(batch, (part) => part.group.count);
      const uv: Vec3 = [0, 0, batch.step];
      plan.land.push({ how: batch.how, level, small, box, offset, scale, first: next, count, uv });
      plan.batches.push(batch);
      next += count;
    }
    spot += things;
  }
  return plan;
}

/** Adds everything in `laid` to a mesh. The new `land` has one group for each way of drawing in a piece. */
export function layOut(input: Input, old: MeshData): { land: LandGroup[]; mesh: MeshData } {
  const { land, batches } = makePlan(input, old.index.byteLength / 4);
  // Now it is known how much there is, so the memory is only needed once.
  const mesh = enlarge(old, batches);
  const writer = new Writer(input, old, mesh);
  for (const batch of batches) {
    for (const { spot, part } of batch.things) {
      writer.add(spot, part, batch);
    }
  }
  return { land, mesh };
}
