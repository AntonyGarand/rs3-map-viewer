// A camera that flies freely: keys and mouse on a computer, fingers on a phone.

import { followFingers } from "../fingers.ts";
import type { Drag } from "../fingers.ts";
import { clamp } from "../numbers.ts";
import { hasModifier, isFor } from "../page.ts";
import { TILE } from "../world/units.ts";
import { between, plus, times } from "../world/vectors.ts";
import type { Vec2, Vec3 } from "../world/vectors.ts";
import { axesOf, lensOf } from "../world/view.ts";
import type { Axes } from "../world/view.ts";

/** To the right, up and ahead. */
const MOVES: ReadonlyMap<string, Vec3> = new Map<string, Vec3>([
  ["KeyW", [0, 0, 1]],
  ["ArrowUp", [0, 0, 1]],
  ["KeyS", [0, 0, -1]],
  ["ArrowDown", [0, 0, -1]],
  ["KeyA", [-1, 0, 0]],
  ["KeyD", [1, 0, 0]],
  ["Space", [0, 1, 0]],
  ["KeyR", [0, 1, 0]],
  ["KeyC", [0, -1, 0]],
  ["KeyF", [0, -1, 0]],
]);
const TURNS: ReadonlyMap<string, number> = new Map([
  ["ArrowLeft", -1],
  ["KeyQ", -1],
  ["ArrowRight", 1],
  ["KeyE", 1],
]);

const LOWEST = -10 * TILE;
const HIGHEST = 160 * TILE;
/** Half the height of the picture at distance one. */
const HALF = 0.52;
/** Radians for each pixel. */
const LOOK = 0.004;

export class FlyCamera {
  /** In game units. */
  eye: Vec3 = [0, 0, 0];
  /** 0 looks north, a quarter turn looks east. */
  yaw = 0;
  /** Below zero looks down. */
  pitch = -0.6;
  /** Height of the ground below the camera, for the speed. */
  ground = 0;
  private speed: Vec3 = [0, 0, 0];
  private readonly keys = new Set<string>();
  private readonly element: HTMLElement;

  /** `touched` is called for clicks and taps that did not move the camera. */
  constructor(element: HTMLElement, touched: (event: PointerEvent) => void) {
    this.element = element;
    this.listenToKeys();
    followFingers(element, {
      pressed: () => {
        element.focus({ preventScroll: true });
      },
      dragged: (drag) => {
        this.follow(drag);
      },
      tapped: touched,
    });
    element.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.forward(-clamp(event.deltaY, -150, 150) * this.scale * 0.0022);
      },
      { passive: false },
    );
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
    });
  }

  get axes(): Axes {
    return axesOf(this.yaw, this.pitch);
  }
  get lens(): Vec2 {
    return lensOf(this.element.clientWidth, this.element.clientHeight, HALF);
  }
  /** How far away things are that one looks at, roughly. */
  private get scale(): number {
    return clamp(this.eye[1] - this.ground, 4 * TILE, 100 * TILE);
  }

  private look(yaw: number, pitch: number): void {
    this.yaw = (this.yaw + yaw) % (2 * Math.PI);
    this.pitch = clamp(this.pitch + pitch, -1.55, 1.2);
  }

  private moveTo([x, y, z]: Vec3): void {
    this.eye = [x, clamp(y, LOWEST, HIGHEST), z];
  }

  /** Along the view, without turning. */
  private forward(distance: number): void {
    this.moveTo(plus(this.eye, times(this.axes[0], distance)));
  }

  /** Moves to the right, up and ahead, over the ground. */
  private move(right: number, up: number, ahead: number): void {
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    this.moveTo(plus(this.eye, [ahead * sin + right * cos, up, ahead * cos - right * sin]));
  }

  /** Over the ground, as if it was dragged by so many pixels. */
  private drag([x, y]: Vec2): void {
    const flat = Math.max(0.35, Math.sin(-this.pitch));
    const step = (2 * this.scale) / this.lens[1] / this.element.clientHeight / flat;
    this.move(-x * step, 0, y * step);
  }

  private follow({ event, fingers, isPlain, by, before, after }: Drag): void {
    if (fingers === 2) {
      this.forward(
        Math.log(Math.max(1, after.apart) / Math.max(1, before.apart)) * this.scale * 1.5,
      );
      let angle = after.angle - before.angle;
      if (Math.abs(angle) > Math.PI) {
        angle -= Math.sign(angle) * 2 * Math.PI;
      }
      this.look(-angle, (after.middle[1] - before.middle[1]) * LOOK);
    } else if (event.pointerType === "touch" || !isPlain) {
      this.drag(by);
    } else {
      this.look(-by[0] * LOOK, by[1] * LOOK);
    }
  }

  /** Moves on by some seconds. */
  step(seconds: number): void {
    let wish: Vec3 = [0, 0, 0];
    let turn = 0;
    for (const key of this.keys) {
      wish = plus(wish, MOVES.get(key) ?? [0, 0, 0]);
      turn += TURNS.get(key) ?? 0;
    }
    this.look(turn * seconds * 1.6, 0);
    // Faster high above the ground, where everything looks slower.
    const fast = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 4 : 1;
    const pace = (6 * TILE + this.scale * 1.1) * fast;
    this.speed = between(this.speed, times(wish, pace), 1 - Math.exp(-seconds * 9));
    if (Math.hypot(...this.speed) >= 1) {
      this.move(...times(this.speed, seconds));
    }
  }

  stop(): void {
    this.speed = [0, 0, 0];
    this.keys.clear();
  }

  // Keys count everywhere on the page, but not while someone types or uses a control.
  private listenToKeys(): void {
    addEventListener("keydown", (event) => {
      const isBusy =
        hasModifier(event) ||
        isFor(event, "input, select, dialog, [popover]") ||
        (event.code === "Space" && isFor(event, "button, a"));
      if (isBusy) {
        return;
      }
      if (MOVES.has(event.code) || TURNS.has(event.code)) {
        event.preventDefault();
      }
      this.keys.add(event.code);
    });
    addEventListener("keyup", (event) => {
      this.keys.delete(event.code);
    });
    addEventListener("blur", () => {
      this.keys.clear();
    });
  }
}
