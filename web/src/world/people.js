// The models of NPCs and players, and which of their animations to show.

import { loadFile } from "./assets.js";
import { table } from "./gl.js";
import { Mesh } from "./mesh.js";

export class People {
  constructor(gl, textures, changed) {
    this.gl = gl;
    this.textures = textures;
    this.changed = changed;
    this.all = new Map();
    this.turn = 0;
  }

  /** The model with this name, such as "npc/3264", or null while it is loading or missing. */
  get(name) {
    if (!this.all.has(name)) {
      this.all.set(name, null);
      this.load(name).catch((error) => console.warn(`${name}: ${error.message}`));
    }
    const model = this.all.get(name);
    if (model) model.used = this.turn;
    return model;
  }
  /** Forgets models that nobody asked for lately, if there are too many. Call it for every picture. */
  tidy(most) {
    this.turn++;
    if (this.all.size <= most || this.turn % 60 !== 0) return;
    for (const [name, model] of this.all) {
      if (model && model.used < this.turn - 300) {
        this.drop(model);
        this.all.delete(name);
      }
    }
  }
  async load(name) {
    const { gl } = this;
    const file = await loadFile(name);
    if (!this.all.has(name)) return; // another replay was opened meanwhile
    const model = { ...file, mesh: new Mesh(gl, file.mesh, file.materials, this.textures), moves: {}, used: this.turn };
    for (const animation of file.animations) model.moves[animation.name] ??= moveOf(gl, animation);
    this.all.set(name, model);
    this.changed();
  }
  clear() {
    for (const model of this.all.values()) if (model) this.drop(model);
    this.all.clear();
  }
  drop(model) {
    model.mesh.delete();
    Object.values(model.moves).forEach((m) => this.gl.deleteTexture(m.skeleton));
  }
}

/** An animation on the graphics card. */
export function moveOf(gl, { data, seconds, frames, bones, skin = 0 }) {
  return { skeleton: table(gl, gl.RGBA16F, frames * 3, bones, gl.RGBA, gl.HALF_FLOAT, data), seconds, frames, skin };
}

/** The two pictures of an animation around a time in seconds, and how far it is between them. */
export function framesAt(move, seconds) {
  const at = (((seconds / move.seconds) % 1) + 1) % 1 * move.frames;
  const first = Math.floor(at) % move.frames;
  return [first, (first + 1) % move.frames, at - Math.floor(at)];
}
