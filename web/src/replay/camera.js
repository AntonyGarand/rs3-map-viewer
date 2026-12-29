// A camera that circles around a place, moved by mouse, touch or keys.

import { TILE } from "./clip.js";

const NEAREST = 2.5 * TILE, FARTHEST = 45 * TILE;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export class Camera {
  constructor(element, changed) {
    this.changed = changed;
    this.focus = [0, 0, 0]; // game units
    this.width = this.height = 1;
    this.canPan = false;
    this.reset();
    this.listen(element);
  }

  reset() {
    this.yaw = 0; // 0 looks north, a quarter turn looks east
    this.pitch = -0.62;
    this.distance = (this.width < this.height ? 15 : 11) * TILE;
    this.changed();
  }
  turn(yaw, pitch = 0) {
    this.yaw += yaw;
    this.pitch = clamp(this.pitch + pitch, -1.5, 0.15);
    this.changed();
  }
  zoom(factor) {
    this.distance = clamp(this.distance * factor, NEAREST, FARTHEST);
    this.changed();
  }
  pan(x, y) {
    if (!this.canPan) return;
    const step = this.distance / this.height;
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    this.focus[0] += (-x * cos + y * sin) * step;
    this.focus[2] += (x * sin + y * cos) * step;
    this.changed();
  }

  /** What the renderer needs. groundAt(x, z) keeps the eye above the ground. */
  view(groundAt) {
    const [sy, cy, sp, cp] = [Math.sin(this.yaw), Math.cos(this.yaw), Math.sin(this.pitch), Math.cos(this.pitch)];
    const ahead = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = [-sy * sp, cp, -cy * sp];
    const eye = this.focus.map((v, i) => v - ahead[i] * this.distance);
    const ground = groundAt(eye[0], eye[2]);
    if (ground !== null) eye[1] = Math.max(eye[1], ground + 0.4 * TILE);
    const wide = 0.42; // half the height of the picture at distance one
    const lens = [this.height / this.width / wide, 1 / wide];
    return { eye, axes: [ahead, right, up], lens, focus: [...this.focus] };
  }

  listen(element) {
    const fingers = new Map();
    const middle = () => {
      const all = [...fingers.values()];
      const at = [0, 1].map((i) => all.reduce((sum, f) => sum + f[i], 0) / all.length);
      const apart = all.length > 1 ? Math.hypot(all[0][0] - all[1][0], all[0][1] - all[1][1]) : 0;
      return { at, apart };
    };
    element.addEventListener("pointerdown", (event) => {
      element.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, [event.clientX, event.clientY]);
    });
    element.addEventListener("pointermove", (event) => {
      if (!fingers.has(event.pointerId)) return;
      const before = middle();
      fingers.set(event.pointerId, [event.clientX, event.clientY]);
      const after = middle();
      const [x, y] = [after.at[0] - before.at[0], after.at[1] - before.at[1]];
      if (fingers.size > 1) {
        if (before.apart > 0 && after.apart > 0) this.zoom(before.apart / after.apart);
        this.pan(x, y);
      } else if (event.buttons & 2 || event.shiftKey) this.pan(x, y);
      else this.turn(x * 0.006, -y * 0.006);
    });
    for (const name of ["pointerup", "pointercancel"]) {
      element.addEventListener(name, (event) => fingers.delete(event.pointerId));
    }
    element.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.zoom(Math.exp(clamp(event.deltaY, -100, 100) * 0.0015));
    }, { passive: false });
    element.addEventListener("contextmenu", (event) => event.preventDefault());
  }
}
