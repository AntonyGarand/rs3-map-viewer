// What a picture of the world shows, and from where.

import type { Air } from "./formats.ts";
import type { Move, Person } from "./people.ts";
import type { Land } from "./squares.ts";
import { dot } from "./vectors.ts";
import type { Vec2, Vec3 } from "./vectors.ts";

/** Directions of length one. */
export type Axes = readonly [ahead: Vec3, right: Vec3, up: Vec3];

export interface Eye {
  readonly eye: Vec3;
  readonly axes: Axes;
  /** How much larger things get to the side and upwards. */
  readonly lens: Vec2;
}

/** Someone in the picture. */
export interface Figure {
  readonly model: Person;
  readonly position: Vec3;
  readonly facing: number;
  readonly move: Move | null;
  readonly seconds: number;
}

/** Triangles without a texture: three numbers for the place and four for the colour of each corner. */
export interface Paint {
  readonly place: Vec3;
  readonly data: readonly number[];
  /** Whether it is a floor of tiles. */
  readonly isFloor: boolean;
}

export interface View extends Eye {
  /** What the camera looks at: shadows are best there. */
  readonly focus: Vec3;
  /** How far one sees. */
  readonly far: number;
  /** The highest floor to show. */
  readonly top: number;
  readonly size: Vec2;
  readonly seconds: number;
  readonly people: readonly Figure[];
  readonly paint: readonly Paint[];
  /** The light, if it is not that of the place in focus. */
  readonly air: Air | null;
  /** Simple squares, for where there are no good ones. */
  readonly distant: readonly Land[];
}

/** The light where a place has none of its own. */
export const DAY: Air = {
  sun: [1, 1, 0.96],
  around: [0, 0, 0],
  way: [-0.41, -0.82, -0.41],
  fog: [0.54, 0.61, 0.8],
  thick: 850,
  sky: null,
};

export function axesOf(yaw: number, pitch: number): Axes {
  const [sy, cy] = [Math.sin(yaw), Math.cos(yaw)];
  const [sp, cp] = [Math.sin(pitch), Math.cos(pitch)];
  return [
    [sy * cp, sp, cy * cp],
    [cy, 0, -sy],
    [-sy * sp, cp, -cy * sp],
  ];
}

/** `height` is half the height of the picture at distance one. */
export function lensOf(width: number, tall: number, height: number): Vec2 {
  return [tall / width / height, 1 / height];
}

/** Tells how far away a ball around a place (from the eye) is, or null when it is not in the picture. */
export type Sight = (at: Vec3, radius: number) => number | null;

export function sightOf({ axes: [ahead, right, up], lens: [wide, tall], far }: View): Sight {
  const side = Math.hypot(1, wide);
  const top = Math.hypot(1, tall);
  return (at, radius) => {
    const deep = dot(at, ahead);
    const isOutside =
      deep < -radius ||
      deep > far + radius ||
      (Math.abs(dot(at, right)) * wide - deep) / side > radius ||
      (Math.abs(dot(at, up)) * tall - deep) / top > radius;
    return isOutside ? null : deep;
  };
}
