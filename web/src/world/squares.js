// The map squares around the camera, and the height of the ground.

import { loadFile } from "./assets.js";
import { TILE } from "./units.js";
import { Mesh } from "./mesh.js";
import { moveOf } from "./people.js";

const SIDE = 64;                    // tiles
export const SQUARE = SIDE * TILE;  // game units
const BRIDGE = 1, ROOF = 2, GROUND = 4;

export class Squares {
  /** kind is "square", or "far" for simple ones; keep is how many stay in memory after use. */
  constructor(gl, textures, changed, { kind = "square", keep = 6 } = {}) {
    Object.assign(this, { kind, keep });
    this.gl = gl;
    this.textures = textures;
    this.changed = changed;
    this.all = new Map();
    this.order = 0;
    this.known = null; // the squares that exist, once that is known
  }

  /** Asks for the squares within some tiles of a place, the nearest first. */
  want(x, z, tiles) {
    const reach = tiles * TILE;
    const wanted = [];
    for (let i = Math.floor((x - reach) / SQUARE); i <= Math.floor((x + reach) / SQUARE); i++) {
      for (let j = Math.floor((z - reach) / SQUARE); j <= Math.floor((z + reach) / SQUARE); j++) {
        if (i < 0 || j < 0 || i > 127 || j > 255) continue;
        const beside = (at, first) => Math.max(first * SQUARE - at, at - (first + 1) * SQUARE, 0);
        const distance = Math.hypot(beside(x, i), beside(z, j));
        if (distance < reach) wanted.push({ key: `${i}_${j}`, i, j, distance });
      }
    }
    wanted.sort((a, b) => a.distance - b.distance);
    this.order++;
    for (const { key, i, j } of wanted) {
      if (!this.all.has(key)) this.load(key, i, j);
      this.all.get(key).order = this.order;
    }
    this.near = wanted.map(({ key }) => this.all.get(key));

    const old = [...this.all].filter(([, s]) => s.order !== this.order)
      .sort(([, a], [, b]) => a.order - b.order);
    for (const [key, square] of old.slice(0, Math.max(0, old.length - this.keep))) {
      this.drop(square);
      square.gone = true;
      this.all.delete(key);
    }
  }
  drop(square) {
    square.mesh?.delete();
    square.bending?.delete();
    for (const { move } of square.alive ?? []) this.gl.deleteTexture(move.skeleton);
  }

  async load(key, i, j) {
    const square = { key, base: [i * SQUARE, 0, j * SQUARE], state: "loading" };
    this.all.set(key, square);
    if (this.known && !this.known.has(key)) {
      square.state = "missing"; // the sea around the world, for example
      return;
    }
    try {
      const file = await loadFile(`${this.kind}/${key}`, () => !square.gone);
      if (!file || square.gone) return;
      const mesh = new Mesh(this.gl, file.mesh, file.materials, this.textures);
      const alive = (file.alive ?? []).map((form) => ({ ...form, move: moveOf(this.gl, form.animation), animation: null }));
      const bending = alive.length > 0 ? new Mesh(this.gl, file.bending, file.materials, this.textures) : null;
      Object.assign(square, file, { mesh, bending, alive, state: "ready" });
    } catch (error) {
      console.warn(`map square ${key}: ${error.message}`);
      square.state = "missing";
    }
    this.changed(true);
  }

  at(x, z) {
    const square = this.all.get(`${Math.floor(x / SQUARE)}_${Math.floor(z / SQUARE)}`);
    return square?.state === "ready" ? square : null;
  }
  /** "loading", "ready" or "missing" */
  state(x, z) {
    return this.all.get(`${Math.floor(x / SQUARE)}_${Math.floor(z / SQUARE)}`)?.state ?? "loading";
  }

  /** Height of the ground where someone stands, or null when it is not known. */
  height(x, z, level) {
    const square = this.at(x, z);
    if (!square) return null;
    const tx = (x - square.base[0]) / TILE, tz = (z - square.base[2]) / TILE;
    const i = Math.floor(tx), j = Math.floor(tz), fx = tx - i, fz = tz - j;
    // Bridges are stored one floor higher than they are walked on.
    const bridge = square.tiles[(SIDE + i) * SIDE + j] & BRIDGE;
    const floor = Math.min(3, level + bridge) * (SIDE + 1) ** 2;
    const at = (a, b) => square.heights[floor + (i + a) * (SIDE + 1) + j + b];
    // Two triangles, as they are drawn.
    return fx + fz < 1
      ? at(0, 0) + (at(1, 0) - at(0, 0)) * fx + (at(0, 1) - at(0, 0)) * fz
      : at(1, 1) + (at(0, 1) - at(1, 1)) * (1 - fx) + (at(1, 0) - at(1, 1)) * (1 - fz);
  }

  /** Whether something is above a person here, so that roofs must be left out. */
  covered(x, z, level) {
    const square = this.at(x, z);
    if (!square) return false;
    const tile = Math.floor((x - square.base[0]) / TILE) * SIDE + Math.floor((z - square.base[2]) / TILE);
    if (square.tiles[level * SIDE * SIDE + tile] & ROOF) return true;
    const bridge = square.tiles[SIDE * SIDE + tile] & BRIDGE;
    for (let l = level + 1 + bridge; l < 4; l++) {
      if (square.tiles[l * SIDE * SIDE + tile] & GROUND) return true;
    }
    return false;
  }
}
