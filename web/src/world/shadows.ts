// The shadows around the place that one looks at: a picture of how far
// everything is from the sun.

import { makePrograms, UNITS } from "./brush.ts";
import type { Brush, LandFilter, Programs } from "./brush.ts";
import type { Air, Box } from "./formats.ts";
import type { Program } from "./gl.ts";
import { SHADOW_PIXEL, SHADOW_VERTEX } from "./shaders.ts";
import type { Square } from "./squares.ts";
import type { Draw } from "./things.ts";
import { TILE } from "./units.ts";
import { cross, dot, minus, plus, times, unit } from "./vectors.ts";
import type { Vec3, Vec4 } from "./vectors.ts";
import type { Axes, Figure, Sight, View } from "./view.ts";

const REACH = 36 * TILE;
const DEPTH = 80 * TILE;
/** The shadows of still things are drawn anew after the camera moved this far. */
const STEP = 4 * TILE;
/** Smaller things have no shadow. */
const SMALLEST = 40;

const SOLID = ["solid"] as const;
const GROUND = ["soil", "solid"] as const;

interface Target {
  readonly frame: WebGLFramebuffer;
  readonly texture: WebGLTexture;
}

/** The rows of the matrix from the world to the picture of the shadows. */
type Rows = readonly [Vec4, Vec4, Vec4];

/** Directions as the sun sees them. */
function axesOfSun({ way }: Air): Axes {
  const right = unit(cross(Math.abs(way[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0], way));
  return [way, right, cross(way, right)];
}

function rowsFrom([ahead, right, up]: Axes, middle: Vec3, from: Vec3): Rows {
  const way = minus(middle, from);
  const row = (axis: Vec3, reach: number): Vec4 => [
    ...times(axis, 1 / reach),
    -dot(axis, way) / reach,
  ];
  return [row(right, REACH), row(up, REACH), row(ahead, DEPTH)];
}

function setRows(program: Program, rows: Rows): void {
  for (const [i, row] of rows.entries()) {
    program.set(`s${i}`, row);
  }
}

function start(program: Program, rows: Rows): Program {
  program.use();
  setRows(program, rows);
  program.unit("textures", UNITS.textures);
  program.unit("materials", UNITS.materials);
  program.unit("skeleton", UNITS.skeleton);
  return program;
}

function roundPlace([x, y, z]: Vec3): Vec3 {
  return [Math.round(x / STEP) * STEP, Math.round(y / STEP) * STEP, Math.round(z / STEP) * STEP];
}

/** Whether something is near enough to have a shadow in the picture. */
function sightOfSun([ahead, right, up]: Axes): Sight {
  return (at, radius) =>
    Math.abs(dot(at, right)) < REACH + radius &&
    Math.abs(dot(at, up)) < REACH + radius &&
    Math.abs(dot(at, ahead)) < DEPTH
      ? 0
      : null;
}

/** The middle of a box whose square starts at `base`, seen from a place. */
export function middleFrom([low, high]: Box, base: Vec3, from: Vec3): Vec3 {
  const middle = times(plus(low, high), 0.5);
  return minus(plus(middle, base), from);
}

export class Shadows {
  private readonly gl: WebGL2RenderingContext;
  private readonly brush: Brush;
  private readonly size: number;
  private readonly programs: Programs;
  /** Of what stands still. */
  private readonly still: Target;
  /** Of everything. */
  private readonly all: Target;
  /** What the picture of still things was made for. */
  private key = "";
  /** What moves gets a new shadow in every picture. */
  private alive: ReadonlyArray<{ readonly draw: Draw; readonly matrices: Float32Array }> = [];
  private rows: Rows | null = null;

  constructor(gl: WebGL2RenderingContext, brush: Brush, size: number) {
    this.gl = gl;
    this.brush = brush;
    this.size = size;
    this.programs = makePrograms(gl, SHADOW_VERTEX, SHADOW_PIXEL);
    this.still = this.makeTarget();
    this.all = this.makeTarget();
  }

  private makeTarget(): Target {
    const { gl, size } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
      [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
    ] as const) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { frame, texture };
  }

  private prepare(): void {
    const { gl, size } = this;
    gl.viewport(0, 0, size, size);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
  }

  /** Lets a program of the picture read the shadows. */
  apply(program: Program): void {
    if (this.rows !== null) {
      setRows(program, this.rows);
    }
    program.set("texel", 1.2 / this.size);
    this.brush.useTexture(UNITS.dark, this.gl.TEXTURE_2D, this.all.texture);
  }

  draw(view: View, squares: readonly Square[], air: Air): void {
    const { gl, brush, programs } = this;
    const middle = roundPlace(view.focus);
    const axes = axesOfSun(air);
    this.rows = rowsFrom(axes, middle, view.eye);
    brush.centre = middle;
    const own = rowsFrom(axes, middle, middle);
    this.prepare();

    const key = JSON.stringify([
      middle,
      view.top,
      air.way,
      squares.map(({ base, mesh }) => [base, mesh.complete]),
    ]);
    if (key !== this.key) {
      this.key = key;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.still.frame);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.drawStill(start(programs.stiff, own), squares, view.top, sightOfSun(axes));
    }
    this.copyStill();
    this.drawMoving(view.people, own);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private drawMoving(people: readonly Figure[], rows: Rows): void {
    const { brush, programs } = this;
    if (this.alive.length > 0) {
      const draws = brush.things.replace(this.alive);
      brush.drawThings(start(programs.alive, rows), draws, SOLID);
    }
    const person = start(programs.person, rows);
    for (const figure of people) {
      brush.drawFigure(person, figure, SOLID);
    }
  }

  private drawStill(program: Program, squares: readonly Square[], top: number, sight: Sight): void {
    const { brush } = this;
    const { things, centre } = brush;
    const draws = things.gather(squares, centre, top, (at, radius) =>
      radius > SMALLEST ? sight(at, radius) : null,
    );
    const isNear: LandFilter = ({ box, level }, { base }) => {
      const radius = Math.max(...minus(box[1], box[0]));
      return level <= top && sight(middleFrom(box, base, centre), radius) !== null;
    };
    for (const square of squares) {
      brush.drawLand(program, square, GROUND, isNear);
    }
    const stiff = draws.filter(({ thing }) => thing.move === null);
    brush.drawThings(program, stiff, SOLID);
    this.alive = draws
      .filter(({ thing }) => thing.move !== null)
      .map((draw) => ({ draw, matrices: things.copy(draw) }));
  }

  // Everything else is drawn into a copy.
  private copyStill(): void {
    const { gl, size } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.still.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.all.frame);
    gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.all.frame);
  }
}
