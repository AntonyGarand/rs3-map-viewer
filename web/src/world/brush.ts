// Draws the ground, objects and people with a program. Shadows, the picture
// itself and picking share this.

import type { Group, How, LandGroup } from "./formats.ts";
import { Program } from "./gl.ts";
import type { Mesh } from "./mesh.ts";
import { framesAt } from "./people.ts";
import { INPUTS } from "./shaders.ts";
import type { Land } from "./squares.ts";
import { Things } from "./things.ts";
import type { Draw } from "./things.ts";
import { minus } from "./vectors.ts";
import type { Vec3 } from "./vectors.ts";
import type { Figure } from "./view.ts";

/** Which texture unit holds what. */
export const UNITS = { textures: 0, materials: 1, dark: 2, skeleton: 3, sky: 4 } as const;

/** What the shaders call the ways of drawing. */
const KINDS = { soil: 0, solid: 0, fading: 1, glass: 2, water: 3, light: 4 } as const;

const NO_FRAMES: Vec3 = [-1, -1, 0];

/** Whether a part of the ground is worth drawing. */
export type LandFilter = (group: LandGroup, land: Land) => boolean;

/** The same program for stiff things, for people, and for objects that move by themselves. */
export interface Programs {
  readonly stiff: Program;
  readonly person: Program;
  readonly alive: Program;
}

export function makePrograms(gl: WebGL2RenderingContext, vertex: string, pixel: string): Programs {
  return {
    stiff: new Program(gl, vertex, pixel, INPUTS),
    person: new Program(gl, `#define SKINNED\n${vertex}`, pixel, INPUTS),
    alive: new Program(gl, `#define SKINNED\n#define MANY\n${vertex}`, pixel, INPUTS),
  };
}

function groupsOf(groups: readonly Group[], hows: readonly How[]): Group[] {
  return groups.filter(({ how }) => hows.includes(how));
}

export class Brush {
  readonly things: Things;
  /** Everything is drawn relative to this place. */
  centre: Vec3 = [0, 0, 0];
  /** The time for objects that move by themselves. */
  seconds = 0;
  private readonly gl: WebGL2RenderingContext;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.things = new Things(gl);
  }

  useTexture(unit: number, kind: number, texture: WebGLTexture | null): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(kind, texture);
  }

  private useMaterials(mesh: Mesh): void {
    this.useTexture(UNITS.materials, this.gl.TEXTURE_2D, mesh.table);
  }

  drawLand(program: Program, land: Land, hows: readonly How[], filter: LandFilter): void {
    program.set("rel", minus(land.base, this.centre));
    this.useMaterials(land.mesh);
    land.mesh.bind();
    this.things.bind(null);
    for (const group of land.land) {
      if (hows.includes(group.how) && filter(group, land)) {
        land.mesh.draw(program, group);
      }
    }
  }

  drawThings(program: Program, draws: readonly Draw[], hows: readonly How[]): void {
    for (const { square, thing, first, count } of draws) {
      const groups = groupsOf(thing.groups, hows);
      if (groups.length > 0) {
        const mesh = thing.move === null ? square.mesh : square.bending;
        program.set("rel", minus(square.base, this.centre));
        this.useMaterials(mesh);
        mesh.bind();
        this.things.bind(first);
        if (thing.move !== null) {
          this.useTexture(UNITS.skeleton, this.gl.TEXTURE_2D, thing.move.skeleton);
          program.set("frames", framesAt(thing.move, this.seconds));
        }
        program.set("first", first);
        for (const group of groups) {
          this.mix(program, group.how);
          mesh.draw(program, group, count);
        }
      }
    }
  }

  drawFigure(program: Program, figure: Figure, hows: readonly How[]): void {
    const { model, position, facing, move, seconds } = figure;
    const groups = groupsOf(model.groups, hows);
    if (groups.length === 0) {
      return;
    }
    this.useMaterials(model.mesh);
    if (move !== null) {
      this.useTexture(UNITS.skeleton, this.gl.TEXTURE_2D, move.skeleton);
    }
    program.set("frames", move === null ? NO_FRAMES : framesAt(move, seconds));
    program.set("size", model.scale);
    program.set("turn", [Math.sin(facing), Math.cos(facing)]);
    program.set("rel", minus(position, this.centre));
    model.mesh.bind(move?.skin);
    for (const group of groups) {
      this.mix(program, group.how);
      model.mesh.draw(program, group);
    }
  }

  /** Sets how the next triangles mix with what is behind them. Light comes on top of it. */
  mix(program: Program, how: How): void {
    const { gl } = this;
    program.set("kind", KINDS[how]);
    const rest = how === "light" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA;
    gl.blendFuncSeparate(gl.SRC_ALPHA, rest, gl.ZERO, gl.ONE);
  }
}
