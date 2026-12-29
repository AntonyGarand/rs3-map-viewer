// Marks on the ground of a replay: lists of triangles, with the place and the
// colour of each corner.

import { TILE } from "../world/units.ts";
import { minus, plus } from "../world/vectors.ts";
import type { Vec2, Vec3, Vec4 } from "../world/vectors.ts";
import type { Paint } from "../world/view.ts";
import type { ClipEvent, Location } from "./clip.ts";

const BLUE: Vec4 = [0.31, 0.76, 0.97, 0.55];
const YELLOW: Vec4 = [1, 0.92, 0.23, 0.9];
const RED: Vec4 = [1, 0.32, 0.32, 0.9];
const GREEN: Vec4 = [0.22, 0.27, 0.19, 1];

/** Game units: half the width of a trail and of a clicked tile, and how far marks are above the ground. */
const TRAIL = 28;
const TARGET = 250;
const TRAIL_HEIGHT = 16;
const TARGET_HEIGHT = 20;
/** Where the inner edge of a clicked tile is. */
const INNER = 0.82;
const FLOOR = 128 * TILE;

const SQUARE: readonly Vec2[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/** Tells where the ground is at a place. */
type OnGround = (at: Location) => Vec3;
type Corner = readonly number[];

// Two triangles between two edges.
function strip([a, b]: readonly [Corner, Corner], [c, d]: readonly [Corner, Corner]): number[] {
  return [...a, ...b, ...c, ...b, ...d, ...c];
}

/** Calls `work` for all neighbours in a list. */
function pairs<Item, Result>(
  items: readonly Item[],
  work: (a: Item, b: Item) => readonly Result[],
): Result[] {
  return items.slice(1).flatMap((item, i) => {
    const before = items[i];
    return before === undefined ? [] : work(before, item);
  });
}

function floorCorner(east: number, north: number): Corner {
  return [east * FLOOR, 0, north * FLOOR, ...GREEN];
}

/** A plain floor for places without a map. */
export function makeFloor({ x, z }: Location, height: number): Paint {
  return {
    place: [Math.round(x / TILE) * TILE, height, Math.round(z / TILE) * TILE],
    data: strip([floorCorner(-1, -1), floorCorner(1, -1)], [floorCorner(-1, 1), floorCorner(1, 1)]),
    isFloor: true,
  };
}

// Enough points to follow the slopes.
function pointsOn(path: readonly Location[], onGround: OnGround): Vec3[] {
  const points = path.slice(0, 1).map((start) => onGround(start));
  points.push(
    ...pairs(path, (from, to) => {
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / (TILE / 2)));
      return Array.from({ length: steps }, (_, n) => {
        const share = (n + 1) / steps;
        return onGround({
          x: from.x + (to.x - from.x) * share,
          y: from.y + (to.y - from.y) * share,
          z: from.z + (to.z - from.z) * share,
          level: to.level,
        });
      });
    }),
  );
  return points;
}

/** The way that someone went, relative to a place. */
export function makeTrail(
  place: Vec3,
  paths: ReadonlyArray<readonly Location[]>,
  onGround: OnGround,
): Paint {
  const data = paths.flatMap((path) => {
    const points = pointsOn(path, onGround);
    const edges = points.map((point, i): readonly [Corner, Corner] => {
      const [before, after] = [points[i - 1] ?? point, points[i + 1] ?? point];
      const [x, , z] = minus(after, before);
      const length = Math.max(1, Math.hypot(x, z));
      const side: Vec3 = [(z / length) * TRAIL, 0, (-x / length) * TRAIL];
      const middle = plus(minus(point, place), [0, TRAIL_HEIGHT, 0]);
      return [
        [...plus(middle, side), ...BLUE],
        [...minus(middle, side), ...BLUE],
      ];
    });
    return pairs(edges, strip);
  });
  return { place, data, isFloor: false };
}

/** Lights up a clicked tile: yellow for walking, red for actions. It gets smaller with its age from 0 to 1. */
export function makeTarget(
  place: Vec3,
  { kind, x, z, level }: ClipEvent,
  from: Location,
  age: number,
  onGround: OnGround,
): Paint {
  if (x === null || z === null) {
    return { place, data: [], isFloor: false };
  }
  const colour = kind === "walk" ? YELLOW : RED;
  const size = TARGET * (1 - 0.5 * age);
  const corner = ([east, north]: Vec2, much: number): Corner => {
    const at = {
      x: x + east * size * much,
      y: from.y,
      z: z + north * size * much,
      level: level ?? from.level,
    };
    const [cx, cy, cz] = minus(onGround(at), place);
    return [cx, cy + TARGET_HEIGHT, cz, ...colour];
  };
  const edges = [...SQUARE, ...SQUARE.slice(0, 1)].map((way): readonly [Corner, Corner] => [
    corner(way, 1),
    corner(way, INNER),
  ]);
  return { place, data: pairs(edges, strip), isFloor: false };
}
