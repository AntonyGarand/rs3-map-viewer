// The address of a view: #x,z,height,yaw,pitch in tiles and degrees, or #x,z.

import { SIDE } from "../world/units.ts";

/** Tiles from west to east, and from south to north. */
export const WIDE = 128 * SIDE;
export const TALL = 256 * SIDE;

const HIGHEST = 1000;

export interface Tile {
  readonly x: number;
  readonly z: number;
}
/** An exact place of the camera, in tiles and degrees. */
export interface Position extends Tile {
  readonly height: number;
  readonly yaw: number;
  readonly pitch: number;
}

export function isPosition(view: Position | Tile): view is Position {
  return "pitch" in view;
}

export function isInWorld({ x, z }: Tile): boolean {
  return x >= 0 && x < WIDE && z >= 0 && z < TALL;
}

export function writeView({ x, z, height, yaw, pitch }: Position): string {
  return `#${[x.toFixed(1), z.toFixed(1), height.toFixed(1), yaw, pitch].join(",")}`;
}

/** Null for an address that is not right. */
export function readView(hash: string): Position | Tile | null {
  const numbers = hash
    .replace(/^#/u, "")
    .split(",")
    .map((text) => (text.trim() === "" ? Number.NaN : Number(text)));
  if (!numbers.every((number) => Number.isFinite(number))) {
    return null;
  }
  const [x = -1, z = -1, height = 0, yaw = 0, pitch = 0] = numbers;
  if (!isInWorld({ x, z })) {
    return null;
  }
  if (numbers.length === 2) {
    return { x: Math.floor(x), z: Math.floor(z) };
  }
  if (numbers.length !== 5 || Math.abs(height) > HIGHEST || Math.abs(pitch) > 90) {
    return null;
  }
  return { x, z, height, yaw, pitch };
}
