// A camera that flies freely: keys and mouse on a computer, fingers on a phone.

import { TILE } from "../world/units.js";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const MOVES = {
  KeyW: [0, 0, 1], ArrowUp: [0, 0, 1], KeyS: [0, 0, -1], ArrowDown: [0, 0, -1],
  KeyA: [-1, 0, 0], KeyD: [1, 0, 0],
  Space: [0, 1, 0], KeyR: [0, 1, 0], KeyC: [0, -1, 0], KeyF: [0, -1, 0],
};
const TURNS = { ArrowLeft: -1, KeyQ: -1, ArrowRight: 1, KeyE: 1 };
const LOWEST = -10 * TILE, HIGHEST = 160 * TILE;

export class FlyCamera {
  /** touched(x, y) is called for clicks and taps that did not move the camera. */
  constructor(element, touched) {
    this.eye = [0, 0, 0];  // game units
    this.yaw = 0;          // 0 looks north, a quarter turn looks east
    this.pitch = -0.6;     // below zero looks down
    this.speed = [0, 0, 0];
    this.keys = new Set();
    this.element = element;
    this.touched = touched;
    this.ground = 0;       // height below the camera, for the speed
    this.listen(element);
  }

  get axes() {
    const [sy, cy, sp, cp] = [Math.sin(this.yaw), Math.cos(this.yaw), Math.sin(this.pitch), Math.cos(this.pitch)];
    return [[sy * cp, sp, cy * cp], [cy, 0, -sy], [-sy * sp, cp, -cy * sp]];
  }
  get lens() {
    const wide = 0.52; // half the height of the picture at distance one
    return [this.element.clientHeight / this.element.clientWidth / wide, 1 / wide];
  }
  /** How far away things are that one looks at, roughly. */
  get scale() { return clamp(this.eye[1] - this.ground, 4 * TILE, 100 * TILE); }

  look(yaw, pitch) {
    this.yaw = (this.yaw + yaw) % (2 * Math.PI);
    this.pitch = clamp(this.pitch + pitch, -1.55, 1.2);
  }
  /** Along the view, without turning. */
  forward(distance) { this.axes[0].forEach((v, i) => { this.eye[i] += v * distance; }); this.stay(); }
  /** Over the ground, as if it was dragged by so many pixels. */
  drag(x, y) {
    const step = 2 * this.scale / this.lens[1] / this.element.clientHeight / Math.max(0.35, Math.sin(-this.pitch));
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    this.eye[0] += (-x * cos + y * sin) * step;
    this.eye[2] += (x * sin + y * cos) * step;
  }
  stay() { this.eye[1] = clamp(this.eye[1], LOWEST, HIGHEST); }

  /** Moves on by some seconds. */
  step(seconds) {
    const wish = [0, 0, 0];
    let turn = 0;
    for (const key of this.keys) {
      MOVES[key]?.forEach((v, i) => { wish[i] += v; });
      turn += TURNS[key] ?? 0;
    }
    this.look(turn * seconds * 1.6, 0);
    // Faster high above the ground, where everything looks slower.
    const fast = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 4 : 1;
    const pace = (6 * TILE + this.scale * 1.1) * fast;
    const soft = 1 - Math.exp(-seconds * 9);
    this.speed = this.speed.map((v, i) => v + (wish[i] * pace - v) * soft);
    if (Math.hypot(...this.speed) < 1) return;
    const [side, high, ahead] = this.speed.map((v) => v * seconds);
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    this.eye[0] += ahead * sin + side * cos;
    this.eye[1] += high;
    this.eye[2] += ahead * cos - side * sin;
    this.stay();
  }
  stop() { this.speed = [0, 0, 0]; this.keys.clear(); }

  listen(element) {
    // Keys count everywhere on the page, but not while someone types or uses a control.
    const busy = (event) => event.ctrlKey || event.metaKey || event.altKey
      || event.target.closest?.("input, select, dialog, [popover]") || (event.code === "Space" && event.target.closest?.("button, a"));
    addEventListener("keydown", (event) => {
      if (busy(event)) return;
      if (event.code in MOVES || event.code in TURNS) event.preventDefault();
      this.keys.add(event.code);
    });
    addEventListener("keyup", (event) => this.keys.delete(event.code));
    addEventListener("blur", () => this.keys.clear());

    const fingers = new Map();
    let moved = 0;
    const two = () => {
      const [a, b] = [...fingers.values()];
      return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], apart: Math.hypot(a[0] - b[0], a[1] - b[1]), angle: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    };
    element.addEventListener("pointerdown", (event) => {
      element.setPointerCapture(event.pointerId);
      element.focus({ preventScroll: true });
      if (fingers.size === 0) moved = 0;
      fingers.set(event.pointerId, [event.clientX, event.clientY]);
    });
    element.addEventListener("pointermove", (event) => {
      const last = fingers.get(event.pointerId);
      if (!last) return;
      const now = [event.clientX, event.clientY];
      const [x, y] = [now[0] - last[0], now[1] - last[1]];
      moved += Math.hypot(x, y);
      if (fingers.size === 2) {
        const before = two();
        fingers.set(event.pointerId, now);
        const after = two();
        this.forward(Math.log(after.apart / Math.max(1, before.apart)) * this.scale * 1.5);
        let angle = after.angle - before.angle;
        if (Math.abs(angle) > Math.PI) angle -= Math.sign(angle) * 2 * Math.PI;
        this.look(-angle, (before.at[1] - after.at[1]) * -0.004);
        return;
      }
      fingers.set(event.pointerId, now);
      if (event.pointerType === "touch" || event.buttons & 6 || event.shiftKey) this.drag(x, y);
      else this.look(-x * 0.004, y * 0.004);
    });
    element.addEventListener("pointerup", (event) => {
      if (fingers.size === 1 && moved < 6 && event.button === 0) this.touched(event.clientX, event.clientY);
    });
    for (const name of ["pointerup", "pointercancel"]) {
      element.addEventListener(name, (event) => fingers.delete(event.pointerId));
    }
    element.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.forward(-clamp(event.deltaY, -150, 150) * this.scale * 0.0022);
    }, { passive: false });
    element.addEventListener("contextmenu", (event) => event.preventDefault());
  }
}
