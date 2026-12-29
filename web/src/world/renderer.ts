// Draws one picture of the world: shadows, ground and objects, people, sky,
// water, glass, and the marks on the ground.

import { clamp } from "../numbers.ts";
import { Brush, makePrograms, UNITS } from "./brush.ts";
import type { LandFilter, Programs } from "./brush.ts";
import type { Air } from "./formats.ts";
import type { Program, Uniform } from "./gl.ts";
import { Painter } from "./painter.ts";
import { Picker } from "./picker.ts";
import type { Hit } from "./picker.ts";
import { WORLD_PIXEL, WORLD_VERTEX } from "./shaders.ts";
import { middleFrom, Shadows } from "./shadows.ts";
import { Skies } from "./skies.ts";
import type { Land, NearSquares, Square } from "./squares.ts";
import type { Textures } from "./textures.ts";
import type { Draw } from "./things.ts";
import { TILE } from "./units.ts";
import { dot, minus, plus } from "./vectors.ts";
import type { Vec2 } from "./vectors.ts";
import { DAY, sightOf } from "./view.ts";
import type { Figure, Sight, View } from "./view.ts";

/** Small plants are left out behind this. */
const DETAIL = 60 * TILE;
/** Objects that would be smaller than this part of the picture are left out. */
const SMALLEST = 0.0022;

const GROUND = ["soil", "solid"] as const;
const SOLID = ["solid"] as const;
const FADING = ["fading"] as const;
const WATER = ["water"] as const;
const CLEAR = ["glass", "light"] as const;

/** Everything that a picture shows. */
interface Scene {
  readonly view: View;
  readonly air: Air;
  readonly squares: readonly Square[];
  /** The squares, and simple ones where there are no good ones. */
  readonly land: readonly Land[];
  readonly isSeen: LandFilter;
  /** Objects from near to far: those that stand still, and those that move by themselves. */
  readonly stiff: readonly Draw[];
  readonly alive: readonly Draw[];
  /** People from far to near. */
  readonly people: readonly Figure[];
  /** What all shaders want to know. */
  readonly common: Readonly<Record<string, Uniform>>;
}

function makeLandFilter({ eye, top }: View, sight: Sight): LandFilter {
  return ({ box, level, small }, { base }) => {
    if (level > top) {
      return false;
    }
    const radius = Math.hypot(...minus(box[1], box[0])) / 2;
    const deep = sight(middleFrom(box, base, eye), radius);
    return deep !== null && !(small && deep - radius > DETAIL);
  };
}

function peopleIn({ eye, axes, people }: View, sight: Sight): Figure[] {
  const seen: Array<{ figure: Figure; deep: number }> = [];
  for (const figure of people) {
    const { height, radius } = figure.model;
    const from = minus(figure.position, eye);
    if (sight(plus(from, [0, height / 2, 0]), Math.max(radius, height)) !== null) {
      seen.push({ figure, deep: dot(from, axes[0]) });
    }
  }
  return seen.toSorted((a, b) => b.deep - a.deep).map(({ figure }) => figure);
}

export class Renderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly textures: Textures;
  private readonly squares: NearSquares;
  private readonly brush: Brush;
  private readonly programs: Programs;
  private readonly shadows: Shadows;
  private readonly skies: Skies;
  private readonly painter: Painter;
  /** Made when somebody clicks for the first time. */
  private picker: Picker | null | undefined;

  constructor(
    gl: WebGL2RenderingContext,
    { textures, squares }: { textures: Textures; squares: NearSquares },
    shadowSize: number,
    changed: () => void,
  ) {
    this.gl = gl;
    this.textures = textures;
    this.squares = squares;
    this.brush = new Brush(gl);
    this.programs = makePrograms(gl, WORLD_VERTEX, WORLD_PIXEL);
    this.shadows = new Shadows(gl, this.brush, shadowSize);
    this.skies = new Skies(gl, this.brush, changed);
    this.painter = new Painter(gl, this.brush);
  }

  draw(view: View): void {
    const { gl, brush, textures } = this;
    textures.upload();
    brush.useTexture(UNITS.textures, gl.TEXTURE_2D_ARRAY, textures.array);
    brush.seconds = view.seconds;
    const squares = this.squares.ready;
    const air = view.air ?? this.squares.at(view.focus[0], view.focus[2])?.air ?? DAY;
    this.shadows.draw(view, squares, air);

    brush.centre = view.eye;
    const scene = this.arrange(view, squares, air);
    gl.viewport(0, 0, ...view.size);
    gl.clearColor(...air.fog, 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.depthFunc(gl.LEQUAL);
    this.drawSolid(scene);
    this.drawFading(scene);
    this.skies.draw(air.sky, scene.common);
    this.drawWater(scene);
    this.drawClear(scene);
    gl.bindVertexArray(null);
  }

  private arrange(view: View, squares: readonly Square[], air: Air): Scene {
    const { eye, axes, lens, far, top } = view;
    const sight = sightOf(view);
    const least = SMALLEST / lens[1];
    const draws = this.brush.things.gather(squares, eye, top, (at, radius) => {
      const deep = sight(at, radius);
      const isLarge = deep !== null && radius / Math.max(deep, 1) > least * (deep < DETAIL ? 1 : 3);
      return isLarge ? deep : null;
    });
    const sorted = draws.toSorted((a, b) => a.near - b.near);
    // Good squares that are only kept in memory are not drawn, so simple ones take their place.
    const drawn = new Set(squares.map(({ key }) => key));
    const distant = view.distant.filter(({ key }) => !drawn.has(key));
    return {
      view,
      air,
      squares,
      land: [...squares, ...distant],
      isSeen: makeLandFilter(view, sight),
      stiff: sorted.filter(({ thing }) => thing.move === null),
      alive: sorted.filter(({ thing }) => thing.move !== null),
      people: peopleIn(view, sight),
      common: {
        ahead: axes[0],
        right: axes[1],
        up: axes[2],
        lens,
        range: [24, far * 1.5],
        fog: air.fog,
        reach: [far * clamp(0.8 - air.thick / 8000, 0.3, 0.75), far],
      },
    };
  }

  private start(program: Program, { view, air, common }: Scene): Program {
    program.use();
    program.setAll(common);
    program.setAll({
      sun: air.sun,
      around: air.around,
      way: air.way,
      seconds: view.seconds,
      shaded: 1,
    });
    this.shadows.apply(program);
    for (const name of ["textures", "materials", "dark", "skeleton"] as const) {
      program.unit(name, UNITS[name]);
    }
    return program;
  }

  private drawSolid(scene: Scene): void {
    const { gl, brush, programs } = this;
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); // Smooth edges of leaves.
    const stiff = this.start(programs.stiff, scene);
    stiff.set("kind", 0);
    for (const land of scene.land) {
      brush.drawLand(stiff, land, GROUND, scene.isSeen);
    }
    brush.drawThings(stiff, scene.stiff, SOLID);
    if (scene.alive.length > 0) {
      brush.drawThings(this.start(programs.alive, scene), scene.alive, SOLID);
    }
    const person = this.start(programs.person, scene);
    for (const figure of scene.people.toReversed()) {
      brush.drawFigure(person, figure, SOLID);
    }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }

  // Where one kind of soil becomes another.
  private drawFading(scene: Scene): void {
    const { gl, brush } = this;
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    const program = this.start(this.programs.stiff, scene);
    brush.mix(program, "fading");
    for (const land of scene.land) {
      brush.drawLand(program, land, FADING, scene.isSeen);
    }
    this.painter.draw(
      scene.view.paint.filter(({ isFloor }) => isFloor),
      scene.common,
    );
    gl.disable(gl.BLEND);
  }

  private drawWater(scene: Scene): void {
    const { gl, brush } = this;
    gl.enable(gl.BLEND);
    const program = this.start(this.programs.stiff, scene);
    brush.mix(program, "water");
    for (const land of scene.land) {
      brush.drawLand(program, land, WATER, scene.isSeen);
    }
    this.painter.draw(
      scene.view.paint.filter(({ isFloor }) => !isFloor),
      scene.common,
    );
  }

  // See-through things, from far to near.
  private drawClear(scene: Scene): void {
    const { gl, brush, programs } = this;
    const stiff = this.start(programs.stiff, scene);
    for (const square of scene.squares) {
      for (const how of CLEAR) {
        brush.mix(stiff, how);
        brush.drawLand(stiff, square, [how], scene.isSeen);
      }
    }
    brush.drawThings(stiff, scene.stiff.toReversed(), CLEAR);
    if (scene.alive.length > 0) {
      brush.drawThings(this.start(programs.alive, scene), scene.alive.toReversed(), CLEAR);
    }
    const person = this.start(programs.person, scene);
    gl.depthMask(true); // Hair and clothes hide what is behind them.
    for (const figure of scene.people) {
      brush.drawFigure(person, figure, CLEAR);
    }
    gl.disable(gl.BLEND);
  }

  /** What is at a point of the picture, in pixels from the bottom left. Null for the sky. */
  pick(view: View, point: Vec2): Hit | null {
    this.picker ??= Picker.make(this.gl, this.brush);
    if (this.picker === null) {
      return null;
    }
    this.brush.useTexture(UNITS.textures, this.gl.TEXTURE_2D_ARRAY, this.textures.array);
    return this.picker.pick(view, this.squares.ready, point);
  }
}
