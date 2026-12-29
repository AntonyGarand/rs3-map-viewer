// Finds out what is at a point of the picture: draws only that pixel, with
// numbers instead of colours.

import { makePrograms, UNITS } from "./brush.ts";
import type { Brush, Programs } from "./brush.ts";
import type { Program } from "./gl.ts";
import { PICK_PIXEL, WORLD_VERTEX } from "./shaders.ts";
import type { Square } from "./squares.ts";
import type { Found } from "./things.ts";
import { dot, minus, plus, times, unit } from "./vectors.ts";
import type { Vec2, Vec3 } from "./vectors.ts";
import type { Sight, View } from "./view.ts";

// Objects have the numbers of their matrices.
const NOTHING = -1;
const LAND = 1e6;
const PEOPLE = 2e6;

const GROUND = ["soil", "solid"] as const;
const ANY = ["soil", "solid", "glass"] as const;

export type Hit =
  | { readonly kind: "ground"; readonly at: Vec3 }
  | { readonly kind: "person"; readonly at: Vec3; readonly number: number }
  | ({ readonly kind: "thing"; readonly at: Vec3 } & Found);

function start(program: Program, { axes: [ahead, right, up], lens, far }: View): Program {
  program.use();
  program.setAll({ ahead, right, up, lens, range: [24, far * 1.5] });
  program.unit("textures", UNITS.textures);
  program.unit("materials", UNITS.materials);
  program.unit("skeleton", UNITS.skeleton);
  return program;
}

/** What the line from the eye through a pixel comes near. */
function sightAlong(view: View, [x, y]: Vec2): Sight {
  const { axes, lens, size } = view;
  const across = ((x + 0.5) / size[0]) * 2 - 1;
  const high = ((y + 0.5) / size[1]) * 2 - 1;
  const side = times(axes[1], across / lens[0]);
  const up = times(axes[2], high / lens[1]);
  const line = unit(plus(axes[0], plus(side, up)));
  return (at, radius) => {
    const along = dot(at, line);
    const apart = Math.hypot(...minus(at, times(line, along)));
    return along > -radius && apart < radius ? along : null;
  };
}

export class Picker {
  private readonly gl: WebGL2RenderingContext;
  private readonly brush: Brush;
  private readonly programs: Programs;
  /** A picture of one pixel. */
  private readonly frame: WebGLFramebuffer;

  /** Null where the graphics card cannot do it. */
  static make(gl: WebGL2RenderingContext, brush: Brush): Picker | null {
    return gl.getExtension("EXT_color_buffer_float") === null ? null : new Picker(gl, brush);
  }

  private constructor(gl: WebGL2RenderingContext, brush: Brush) {
    this.gl = gl;
    this.brush = brush;
    this.programs = makePrograms(gl, WORLD_VERTEX, PICK_PIXEL);
    this.frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
    for (const [to, format] of [
      [gl.COLOR_ATTACHMENT0, gl.RGBA32F],
      [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24],
    ] as const) {
      const store = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, store);
      gl.renderbufferStorage(gl.RENDERBUFFER, format, 1, 1);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, to, gl.RENDERBUFFER, store);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** The point is in pixels from the bottom left. Null for the sky. */
  pick(view: View, squares: readonly Square[], point: Vec2): Hit | null {
    const [number = NOTHING, x = 0, y = 0, z = 0] = this.read(view, squares, point);
    if (number === NOTHING) {
      return null;
    }
    const at = plus([x, y, z], view.eye);
    if (number >= PEOPLE) {
      return { kind: "person", at, number: number - PEOPLE };
    }
    const found = number >= LAND ? null : this.brush.things.at(number);
    return found === null ? { kind: "ground", at } : { kind: "thing", at, ...found };
  }

  // The number and the place of what is at the point.
  private read(view: View, squares: readonly Square[], point: Vec2): Float32Array {
    const { gl, brush } = this;
    brush.centre = view.eye;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
    gl.viewport(-point[0], -point[1], ...view.size); // Only this pixel falls on the picture.
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, [NOTHING, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    this.draw(view, squares, sightAlong(view, point));
    const answer = new Float32Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, answer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    return answer;
  }

  private draw(view: View, squares: readonly Square[], sight: Sight): void {
    const { brush, programs } = this;
    const draws = brush.things.gather(squares, view.eye, view.top, sight);
    const stiff = start(programs.stiff, view);
    stiff.set("first", LAND);
    for (const square of squares) {
      brush.drawLand(stiff, square, GROUND, ({ level }) => level <= view.top);
    }
    brush.drawThings(
      stiff,
      draws.filter(({ thing }) => thing.move === null),
      ANY,
    );
    const alive = start(programs.alive, view);
    brush.drawThings(
      alive,
      draws.filter(({ thing }) => thing.move !== null),
      ANY,
    );
    const person = start(programs.person, view);
    for (const [i, figure] of view.people.entries()) {
      person.set("first", PEOPLE + i);
      brush.drawFigure(person, figure, ANY);
    }
  }
}
