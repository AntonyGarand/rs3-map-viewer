// The map of the whole world: drag, zoom, and click where you want to go.

import { loadPicture } from "../world/assets.js";

const PICTURE = 256;             // pixels of a picture, which shows 64 tiles at zoom 0
const NEAREST = 8, FARTHEST = 0.06; // pixels for a tile
const LAST = 4;                  // the pictures with the most squares: 16 by 16
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export class WorldMap {
  constructor(canvas, chosen) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.pictures = new Map();
    this.scale = 1.2;
    this.middle = [3222, 3218];
    this.towns = [];
    this.here = null; // { x, z, yaw }
    new ResizeObserver(() => this.draw()).observe(canvas);

    const fingers = new Map();
    let moved = 0;
    const apart = () => {
      const [a, b] = [...fingers.values()];
      return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
    };
    canvas.addEventListener("pointerdown", (event) => {
      canvas.setPointerCapture(event.pointerId);
      if (fingers.size === 0) moved = 0;
      fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
    });
    canvas.addEventListener("pointermove", (event) => {
      const last = fingers.get(event.pointerId);
      if (!last) return;
      const before = apart();
      fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
      const [x, y] = [event.offsetX - last[0], event.offsetY - last[1]];
      moved += Math.hypot(x, y);
      const share = fingers.size;
      this.middle[0] -= x / this.scale / share;
      this.middle[1] += y / this.scale / share;
      if (before > 0) this.zoom(apart() / before, event.offsetX, event.offsetY);
      this.draw();
    });
    canvas.addEventListener("pointerup", (event) => {
      if (fingers.size === 1 && moved < 6) chosen(...this.tileAt(event.offsetX, event.offsetY).map(Math.floor));
    });
    for (const name of ["pointerup", "pointercancel"]) canvas.addEventListener(name, (event) => fingers.delete(event.pointerId));
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.zoom(Math.exp(-clamp(event.deltaY, -100, 100) * 0.003), event.offsetX, event.offsetY);
    }, { passive: false });
    canvas.addEventListener("keydown", (event) => {
      const step = 80 / this.scale;
      const keys = {
        ArrowLeft: () => { this.middle[0] -= step; }, ArrowRight: () => { this.middle[0] += step; },
        ArrowUp: () => { this.middle[1] += step; }, ArrowDown: () => { this.middle[1] -= step; },
        "+": () => this.zoom(1.4), "=": () => this.zoom(1.4), "-": () => this.zoom(1 / 1.4),
        Enter: () => chosen(...this.middle.map(Math.floor)),
      };
      if (!keys[event.key]) return;
      event.preventDefault();
      keys[event.key]();
      this.draw();
    });
  }

  tileAt(x, y) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    return [this.middle[0] + (x - w / 2) / this.scale, this.middle[1] - (y - h / 2) / this.scale];
  }
  /** Keeps the place under the pointer where it is. */
  zoom(factor, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2) {
    const before = this.tileAt(x, y);
    this.scale = clamp(this.scale * factor, FARTHEST, NEAREST);
    const after = this.tileAt(x, y);
    this.middle = this.middle.map((v, i) => clamp(v + before[i] - after[i], 0, [8192, 16384][i]));
    this.draw();
  }
  show(here) {
    this.here = here;
    this.middle = [here.x, here.z];
    this.draw();
  }

  picture(zoom, x, z) {
    const key = `map/${zoom}/${x}_${z}`;
    if (!this.pictures.has(key)) {
      this.pictures.set(key, null);
      loadPicture(key, { premultiplyAlpha: "default" })
        .then((picture) => { this.pictures.set(key, picture); this.draw(); }, () => {});
    }
    return this.pictures.get(key);
  }

  draw() {
    this.planned ??= requestAnimationFrame(() => { this.planned = undefined; this.paint(); });
  }
  paint() {
    const { canvas, context, scale } = this;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w === 0) return;
    const fine = Math.min(devicePixelRatio, 2);
    if (canvas.width !== Math.round(w * fine) || canvas.height !== Math.round(h * fine)) {
      [canvas.width, canvas.height] = [Math.round(w * fine), Math.round(h * fine)];
    }
    context.setTransform(fine, 0, 0, fine, 0, 0);
    context.fillStyle = "#0d1117";
    context.fillRect(0, 0, w, h);
    const [west, north] = this.tileAt(0, 0), [east, south] = this.tileAt(w, h);
    // Coarse pictures first, as they are there sooner; finer ones cover them.
    const fit = clamp(Math.floor(Math.log2(PICTURE / 64 / (scale * fine)) + 0.35), 0, LAST);
    for (const zoom of new Set([LAST, fit])) {
      const side = 64 << zoom;
      context.imageSmoothingEnabled = side * scale < PICTURE * 2;
      for (let x = Math.max(0, Math.floor(west / side)); x <= Math.min((128 >> zoom) - 1, east / side); x++) {
        for (let z = Math.max(0, Math.floor(south / side)); z <= Math.min((256 >> zoom) - 1, north / side); z++) {
          const picture = this.picture(zoom, x, z);
          if (!picture) continue;
          const left = Math.round((x * side - west) * scale), right = Math.round(((x + 1) * side - west) * scale);
          const top = Math.round((north - (z + 1) * side) * scale), bottom = Math.round((north - z * side) * scale);
          context.drawImage(picture, left, top, right - left, bottom - top);
        }
      }
    }
    this.names(west, north, w, h);
    if (this.here) this.arrow((this.here.x - west) * scale, (north - this.here.z) * scale, this.here.yaw * Math.PI / 180);
  }
  names(west, north, w, h) {
    const { context, scale } = this;
    const least = scale > 2 ? 0 : scale > 0.45 ? 1 : 2;
    const taken = [];
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    for (const [name, x, z, size] of this.towns) {
      if (size < least) continue;
      const [px, py] = [(x - west) * scale, (north - z) * scale];
      if (px < -80 || py < -20 || px > w + 80 || py > h + 20) continue;
      context.font = `600 ${11 + size * 2}px system-ui, sans-serif`;
      const half = context.measureText(name).width / 2 + 3;
      if (taken.some((b) => Math.abs(b.px - px) < b.half + half && Math.abs(b.py - py) < 16)) continue;
      taken.push({ px, py, half });
      context.lineWidth = 3;
      context.strokeStyle = "#000c";
      context.strokeText(name, px, py);
      context.fillStyle = size > 0 ? "#ffe9b8" : "#fff";
      context.fillText(name, px, py);
    }
  }
  arrow(x, y, turn) {
    const { context } = this;
    context.save();
    context.translate(x, y);
    context.rotate(turn);
    context.beginPath();
    for (const [px, py] of [[0, -11], [8, 9], [0, 4], [-8, 9]]) context.lineTo(px, py);
    context.closePath();
    context.fillStyle = "#4fc3f7";
    context.strokeStyle = "#062433";
    context.lineWidth = 2;
    context.stroke();
    context.fill();
    context.restore();
  }
}
