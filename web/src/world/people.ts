// The models of NPCs and players, and which of their animations to show.

import { modulo } from "../numbers.ts";
import { loadPerson } from "./assets.ts";
import type { AnimationData, PersonFile } from "./formats.ts";
import { makeTable } from "./gl.ts";
import { Mesh } from "./mesh.ts";
import type { Textures } from "./textures.ts";
import type { Vec3 } from "./vectors.ts";

// Pictures: how often to look for models to forget, and how long nobody must have asked for them.
const TIDY_EVERY = 60;
const FORGET_AFTER = 300;

/** An animation on the graphics card. */
export interface Move {
  readonly skeleton: WebGLTexture;
  readonly seconds: number;
  readonly frames: number;
  readonly skin: number;
}

export interface Person extends Pick<PersonFile, "groups" | "height" | "radius" | "scale"> {
  readonly mesh: Mesh;
  readonly moves: ReadonlyMap<string, Move>;
  /** The picture in which somebody last asked for it. */
  used: number;
}

export function makeMove(gl: WebGL2RenderingContext, animation: AnimationData): Move {
  const { data, seconds, frames, bones, skin = 0 } = animation;
  return { skeleton: makeTable(gl, frames * 3, bones, data), seconds, frames, skin };
}

/** The two pictures of an animation around a time in seconds, and how far it is between them. */
export function framesAt(move: Move, seconds: number): Vec3 {
  const at = modulo(seconds / move.seconds, 1) * move.frames;
  const first = Math.floor(at) % move.frames;
  return [first, (first + 1) % move.frames, at - Math.floor(at)];
}

export class People {
  private readonly gl: WebGL2RenderingContext;
  private readonly textures: Textures;
  private readonly changed: () => void;
  /** Null while a model is loading, or when there is none. */
  private readonly all = new Map<string, Person | null>();
  private turn = 0;

  constructor(gl: WebGL2RenderingContext, textures: Textures, changed: () => void) {
    this.gl = gl;
    this.textures = textures;
    this.changed = changed;
  }

  /** The model with this name, such as "npc/3264", or null while it is loading or missing. */
  get(name: string): Person | null {
    const person = this.all.get(name);
    if (person === undefined) {
      this.all.set(name, null);
      void this.load(name);
      return null;
    }
    if (person !== null) {
      person.used = this.turn;
    }
    return person;
  }

  /** Forgets models that nobody asked for lately, if there are too many. Call it for every picture. */
  tidy(most: number): void {
    this.turn += 1;
    if (this.all.size <= most || this.turn % TIDY_EVERY !== 0) {
      return;
    }
    for (const [name, person] of this.all) {
      if (person !== null && person.used < this.turn - FORGET_AFTER) {
        this.drop(person);
        this.all.delete(name);
      }
    }
  }

  private async load(name: string): Promise<void> {
    const { gl } = this;
    try {
      const { mesh, materials, animations, ...rest } = await loadPerson(name);
      if (!this.all.has(name)) {
        return; // Another replay was opened meanwhile.
      }
      const moves = new Map<string, Move>();
      for (const animation of animations) {
        const { name: move = "" } = animation;
        if (!moves.has(move)) {
          moves.set(move, makeMove(gl, animation));
        }
      }
      this.all.set(name, {
        ...rest,
        mesh: new Mesh(gl, mesh, materials, this.textures),
        moves,
        used: this.turn,
      });
      this.changed();
    } catch (error) {
      console.warn(name, error);
    }
  }

  clear(): void {
    for (const person of this.all.values()) {
      if (person !== null) {
        this.drop(person);
      }
    }
    this.all.clear();
  }

  private drop(person: Person): void {
    person.mesh.delete();
    for (const move of person.moves.values()) {
      this.gl.deleteTexture(move.skeleton);
    }
  }
}
