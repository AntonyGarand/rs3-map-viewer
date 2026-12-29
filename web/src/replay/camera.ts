// A camera that circles around a place, moved by mouse, touch or keys.

import { followFingers } from "../fingers.ts";
import type { Drag } from "../fingers.ts";
import { clamp } from "../numbers.ts";
import { TILE } from "../world/units.ts";
import { minus, plus, times } from "../world/vectors.ts";
import type { Vec2, Vec3 } from "../world/vectors.ts";
import { axesOf, lensOf } from "../world/view.ts";
import type { Eye } from "../world/view.ts";

const NEAREST = 2.5 * TILE;
const FARTHEST = 45 * TILE;
/** How far away it starts: further on narrow screens. */
const WIDE = 11 * TILE;
const NARROW = 15 * TILE;
const DOWNWARDS = -0.62;
/** The eye stays so much above the ground. */
const ABOVE = 0.4 * TILE;
/** Half the height of the picture at distance one. */
const HALF = 0.42;
/** Radians for each pixel. */
const LOOK = 0.006;

export class Camera {
  /** What it circles around, in game units. */
  focus: Vec3 = [0, 0, 0];
  canPan = false;
  distance = WIDE;
  private readonly changed: () => void;
  /** 0 looks north, a quarter turn looks east. */
  private yaw = 0;
  private pitch = DOWNWARDS;
  private width = 1;
  private height = 1;

  constructor(element: HTMLElement, changed: () => void) {
    this.changed = changed;
    followFingers(element, {
      dragged: (drag) => {
        this.follow(drag);
      },
    });
    element.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoom(Math.exp(clamp(event.deltaY, -100, 100) * 0.0015));
      },
      { passive: false },
    );
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
    });
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  reset(): void {
    this.yaw = 0;
    this.pitch = DOWNWARDS;
    this.distance = this.width < this.height ? NARROW : WIDE;
    this.changed();
  }

  turn(yaw: number, pitch = 0): void {
    this.yaw += yaw;
    this.pitch = clamp(this.pitch + pitch, -1.5, 0.15);
    this.changed();
  }

  zoom(factor: number): void {
    this.distance = clamp(this.distance * factor, NEAREST, FARTHEST);
    this.changed();
  }

  // Over the ground, as if it was dragged by so many pixels.
  private pan([x, y]: Vec2): void {
    if (!this.canPan) {
      return;
    }
    const step = this.distance / this.height;
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    this.focus = plus(this.focus, [(-x * cos + y * sin) * step, 0, (x * sin + y * cos) * step]);
    this.changed();
  }

  private follow({ fingers, isPlain, by, before, after }: Drag): void {
    if (fingers > 1) {
      if (before.apart > 0 && after.apart > 0) {
        this.zoom(before.apart / after.apart);
      }
      this.pan([after.middle[0] - before.middle[0], after.middle[1] - before.middle[1]]);
    } else if (isPlain) {
      this.turn(by[0] * LOOK, -by[1] * LOOK);
    } else {
      this.pan(by);
    }
  }

  /** What the renderer needs. `groundAt` keeps the eye above the ground. */
  view(groundAt: (x: number, z: number) => number | null): Eye {
    const axes = axesOf(this.yaw, this.pitch);
    const [x, y, z] = minus(this.focus, times(axes[0], this.distance));
    const ground = groundAt(x, z);
    const height = ground === null ? y : Math.max(y, ground + ABOVE);
    return { eye: [x, height, z], axes, lens: lensOf(this.width, this.height, HALF) };
  }
}
