// The height and the colour of the ground, for what is laid on it.

import { clamp } from "../numbers.ts";
import { SIDE } from "./units.ts";

/** Bytes of a corner of the ground: f32 height, 3 x u8 colour, u8 whether there is any. */
export const SOIL = 8;

/** The ground of a square and a bit around it. */
export class Terrain {
  private readonly data: DataView;
  private readonly around: number;
  private readonly wide: number;
  /** The colour that findColour() found. */
  red = 0;
  green = 0;
  blue = 0;

  constructor(ground: ArrayBuffer, around: number) {
    this.data = new DataView(ground);
    this.around = around;
    this.wide = SIDE + 2 * around + 1;
  }

  // The south-west corner of a tile.
  private corner(floor: number, x: number, z: number): number {
    const { around, wide } = this;
    const row = floor * wide + clamp(x + around, 0, wide - 2);
    return row * wide + clamp(z + around, 0, wide - 2);
  }

  /** The height at a place in tiles. */
  height(floor: number, x: number, z: number): number {
    const { data, wide } = this;
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    const fx = x - tx;
    const fz = z - tz;
    const at = this.corner(floor, tx, tz);
    const east = data.getFloat32((at + wide) * SOIL, true);
    const north = data.getFloat32((at + 1) * SOIL, true);
    // Two triangles, as they are drawn.
    if (fx + fz < 1) {
      const here = data.getFloat32(at * SOIL, true);
      return here + (east - here) * fx + (north - here) * fz;
    }
    const across = data.getFloat32((at + wide + 1) * SOIL, true);
    return across + (north - across) * (1 - fx) + (east - across) * (1 - fz);
  }

  /** Finds the colour at a place in tiles. False where there is no ground. */
  findColour(floor: number, x: number, z: number): boolean {
    const { wide } = this;
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    const at = this.corner(floor, tx, tz);
    const [fx, fz] = [x - tx, z - tz];
    this.red = 0;
    this.green = 0;
    this.blue = 0;
    const all =
      this.addColour(at, (1 - fx) * (1 - fz)) +
      this.addColour(at + wide, fx * (1 - fz)) +
      this.addColour(at + 1, (1 - fx) * fz) +
      this.addColour(at + wide + 1, fx * fz);
    if (all <= 0.01) {
      return false;
    }
    this.red /= all;
    this.green /= all;
    this.blue /= all;
    return true;
  }

  // Returns how much there was to add.
  private addColour(corner: number, share: number): number {
    const { data } = this;
    const from = corner * SOIL + 4;
    if (data.getUint8(from + 3) === 0) {
      return 0;
    }
    this.red += data.getUint8(from) * share;
    this.green += data.getUint8(from + 1) * share;
    this.blue += data.getUint8(from + 2) * share;
    return share;
  }
}
