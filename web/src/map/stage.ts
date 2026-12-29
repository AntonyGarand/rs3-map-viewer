// The world around a camera that flies through it.

import { Labels } from "../labels.ts";
import { modulo, toDegrees, toRadians } from "../numbers.ts";
import { isPhone, wantsLessMotion } from "../page.ts";
import { loadAtlas } from "../world/assets.ts";
import type { Air, Atlas } from "../world/formats.ts";
import { openContext } from "../world/gl.ts";
import { People } from "../world/people.ts";
import type { Hit } from "../world/picker.ts";
import { Renderer } from "../world/renderer.ts";
import { FarSquares, NearSquares } from "../world/squares.ts";
import type { Square } from "../world/squares.ts";
import { Textures } from "../world/textures.ts";
import { TILE } from "../world/units.ts";
import { between, minus, plus } from "../world/vectors.ts";
import type { Vec2, Vec3 } from "../world/vectors.ts";
import { DAY } from "../world/view.ts";
import type { View } from "../world/view.ts";
import { FlyCamera } from "./camera.ts";
import type { Position, Tile } from "./link.ts";
import { Neighbours } from "./neighbours.ts";
import { SURFACE } from "./places.ts";

/** From up here one sees many places at once. */
const HIGH = 45 * TILE;
/** How much farther one sees from high above, at most. */
const HIGHER = 0.75;
/** How high the camera is after a journey, and how many tiles south of the place. */
const ARRIVAL = 9.5 * TILE;
const SOUTH = 12;
const DOWNWARDS = -0.62;
/** The height to start at where the ground is not known yet. */
const UNKNOWN = 1500;
/** Shadows are best up to here. */
const FOCUS = 26 * TILE;
/** How much of the light changes in a second. */
const LIGHT = 1.5;

export interface Options {
  /** How many tiles one sees. */
  distance: number;
  /** For how many tiles there are good squares. */
  detail: number;
  /** The highest floor to show. */
  top: number;
  people: boolean;
  names: boolean;
}

/** What someone clicked. */
export interface Found extends Tile {
  readonly kind: "Ground" | "NPC" | "Object";
  readonly level: number;
  readonly id: number;
  readonly name: string;
}

/** Where a journey ends, in game units. */
interface Landing extends Tile {
  readonly level: number;
}

// Every picture is drawn anew, so nobody needs to hear about changes.
function ignore(): void {
  // Nothing to do.
}

function mixAir(from: Air, to: Air, share: number): Air {
  const mix = (a: Vec3, b: Vec3): Vec3 => {
    const next = between(a, b, share);
    return Math.hypot(...minus(b, next)) < 1e-3 ? b : next;
  };
  return {
    sun: mix(from.sun, to.sun),
    around: mix(from.around, to.around),
    way: mix(from.way, to.way),
    fog: mix(from.fog, to.fog),
    thick: from.thick + (to.thick - from.thick) * share,
    sky: to.sky,
  };
}

// Things that follow the ground became a part of it: the nearest one that reaches so far.
function thingAround(square: Square, at: Vec3): number | null {
  let best: number | null = null;
  let least = 1;
  for (const [id, x, y, z, radius] of square.named) {
    const off =
      Math.hypot(...minus(plus([square.base[0], 0, square.base[2]], [x, y, z]), at)) / radius;
    if (off < least) {
      best = id;
      least = off;
    }
  }
  return best;
}

export class MapStage {
  readonly options: Options;
  private readonly canvas: HTMLCanvasElement;
  private readonly isSmall = isPhone();
  private readonly squares: NearSquares;
  private readonly distant: FarSquares;
  private readonly neighbours: Neighbours;
  private readonly renderer: Renderer;
  private readonly camera: FlyCamera;
  private readonly labels: Labels;
  private readonly calm = wantsLessMotion();
  private seconds = 0;
  private air: Air | null = null;
  private landing: Landing | null = null;
  private isLost = false;
  /** The last picture. */
  private view: View | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    labels: HTMLElement,
    touched: (found: Found | null) => void,
  ) {
    const gl = openContext(canvas);
    const { isSmall } = this;
    this.canvas = canvas;
    this.options = {
      distance: isSmall ? 96 : 192,
      detail: isSmall ? 20 : 44,
      top: 3,
      people: true,
      names: true,
    };
    const textures = new Textures(gl, isSmall ? 128 : 256, ignore);
    this.squares = new NearSquares(gl, textures, ignore, isSmall ? 1 : 4);
    this.distant = new FarSquares(gl, textures, ignore, 20);
    this.neighbours = new Neighbours(this.squares, new People(gl, textures, ignore));
    this.renderer = new Renderer(
      gl,
      { textures, squares: this.squares },
      isSmall ? 2048 : 4096,
      ignore,
    );
    this.camera = new FlyCamera(canvas, (event) => {
      touched(this.lookUp(event));
    });
    this.labels = new Labels(labels);
    canvas.addEventListener("webglcontextlost", () => {
      this.isLost = true;
    });
  }

  async atlas(): Promise<Atlas> {
    const atlas = await loadAtlas();
    const known = new Set(atlas.squares.map(([x, z]) => `${x}_${z}`));
    this.squares.known = known;
    this.distant.known = known;
    return atlas;
  }

  /** Goes to a tile and looks at it from the south. The height follows when the ground is known. */
  travel(tile: Tile, level = 0): void {
    const { camera } = this;
    camera.stop();
    camera.yaw = 0;
    camera.pitch = DOWNWARDS;
    const [x, z] = [(tile.x + 0.5) * TILE, (tile.z + 0.5) * TILE];
    const ground = this.squares.height(x, z, level);
    camera.eye = [x, (ground ?? UNKNOWN) + ARRIVAL, z - SOUTH * TILE];
    this.landing = ground === null ? { x, z, level } : null;
  }

  /** Puts the camera at an exact place. */
  place({ x, z, height, yaw, pitch }: Position): void {
    this.camera.eye = [x * TILE, height * TILE, z * TILE];
    this.camera.yaw = toRadians(yaw);
    this.camera.pitch = toRadians(pitch);
    this.landing = null;
  }

  get position(): Position {
    const { eye, yaw, pitch } = this.camera;
    return {
      x: eye[0] / TILE,
      z: eye[2] / TILE,
      height: eye[1] / TILE,
      yaw: modulo(Math.round(toDegrees(yaw)), 360),
      pitch: Math.round(toDegrees(pitch)),
    };
  }

  lookNorth(): void {
    this.camera.yaw = 0;
  }

  get isLoading(): boolean {
    const state = this.squares.state(...this.spot());
    return state === "loading" || (this.landing !== null && state !== "missing");
  }

  // Where the camera is, or where it is going to.
  private spot(): Vec2 {
    const { landing, camera } = this;
    return landing === null ? [camera.eye[0], camera.eye[2]] : [landing.x, landing.z];
  }

  /** What the camera looks at: a place on the ground, not too far away. */
  private focus(): Vec3 {
    const { eye, axes, ground } = this.camera;
    const [[x, y, z]] = axes;
    const flat = Math.max(1e-3, Math.hypot(x, z));
    const down = y < -0.05 ? ((eye[1] - ground) / -y) * flat : Infinity;
    const far = Math.min(down, FOCUS) / flat;
    const [fx, fz] = [eye[0] + x * far, eye[2] + z * far];
    return [fx, this.squares.height(fx, fz, 0) ?? ground, fz];
  }

  private resize(): void {
    const { canvas } = this;
    const fine = Math.min(devicePixelRatio, this.isSmall ? 1.75 : 2);
    const [width, height] = [
      Math.round(canvas.clientWidth * fine),
      Math.round(canvas.clientHeight * fine),
    ];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  }

  /** Moves on by some seconds and draws. */
  draw(passed: number): void {
    const { camera, canvas, squares } = this;
    if (this.isLost || canvas.clientWidth === 0) {
      return;
    }
    this.resize();
    this.move(passed);
    camera.ground = squares.height(camera.eye[0], camera.eye[2], 0) ?? camera.ground;
    if (!this.calm.matches) {
      this.seconds += passed;
    }
    const focus = this.focus();
    const distance = this.load(focus);
    this.view = this.look(focus, distance, this.lightAt(focus, passed));
    this.renderer.draw(this.view);
  }

  private move(passed: number): void {
    const { camera, landing, squares } = this;
    if (landing === null) {
      camera.step(passed);
      return;
    }
    const ground = squares.height(landing.x, landing.z, landing.level);
    if (ground !== null) {
      camera.eye = [camera.eye[0], ground + ARRIVAL, camera.eye[2]];
      this.landing = null;
    } else if (squares.state(landing.x, landing.z) === "missing") {
      this.landing = null;
    }
  }

  // Asks for the squares around, and returns how many tiles one sees.
  private load(focus: Vec3): number {
    const { camera, landing, options, squares } = this;
    const { eye, ground } = camera;
    const [x, z] =
      landing === null ? [(eye[0] + focus[0]) / 2, (eye[2] + focus[2]) / 2] : this.spot();
    squares.want(x, z, options.detail);
    const height = Math.max(0, eye[1] - ground) / TILE;
    const distance = options.distance + Math.min(height, options.distance * HIGHER);
    this.distant.want(eye[0], eye[2], distance);
    return distance;
  }

  private look(focus: Vec3, distance: number, air: Air | null): View {
    const { camera, canvas, labels, neighbours, options } = this;
    const { eye, axes, lens } = camera;
    const from = { eye, axes, lens };
    labels.begin(from);
    const people = options.people ? neighbours.near(from, options, this.seconds) : [];
    if (options.people && options.names) {
      neighbours.addNames(labels);
    }
    labels.finish();
    return {
      ...from,
      focus,
      far: distance * TILE,
      top: options.top,
      size: [canvas.width, canvas.height],
      seconds: this.seconds,
      people,
      paint: [],
      air,
      distant: this.distant.ready,
    };
  }

  // The light of the place that one looks at, with a soft change from one to the next.
  private lightAt([x, , z]: Vec3, passed: number): Air | null {
    const { eye, ground } = this.camera;
    let here = (this.squares.at(x, z) ?? this.distant.at(x, z))?.air;
    // Seen from high above, the mist of one swamp must not cover everything.
    if (here !== undefined && eye[1] - ground > HIGH && z < SURFACE * TILE) {
      here = DAY;
    }
    if (here !== undefined) {
      this.air = this.air === null ? here : mixAir(this.air, here, Math.min(1, passed * LIGHT));
    }
    return this.air;
  }

  /** What is at a point of the page, or null for the sky. */
  private lookUp({ clientX, clientY }: MouseEvent): Found | null {
    const { canvas, view } = this;
    if (view === null) {
      return null;
    }
    const box = canvas.getBoundingClientRect();
    const x = Math.floor(((clientX - box.left) / box.width) * view.size[0]);
    const y = Math.floor((1 - (clientY - box.top) / box.height) * view.size[1]);
    const hit = this.renderer.pick(view, [x, y]);
    if (hit === null) {
      return null;
    }
    const [east, , north] = hit.at;
    return { x: Math.floor(east / TILE), z: Math.floor(north / TILE), ...this.describe(hit) };
  }

  private describe(hit: Hit): Omit<Found, "x" | "z"> {
    if (hit.kind === "thing") {
      const [level, id] = hit.spot;
      return { kind: "Object", id, name: hit.square.names[id] ?? "", level };
    }
    const person = hit.kind === "person" ? this.neighbours.at(hit.number) : null;
    if (person !== null) {
      const { id, name, level } = person;
      return { kind: "NPC", id, name, level };
    }
    const square = this.squares.at(hit.at[0], hit.at[2]);
    const id = square === null ? null : thingAround(square, hit.at);
    return id === null
      ? { kind: "Ground", id: 0, name: "", level: 0 }
      : { kind: "Object", id, name: square?.names[id] ?? "", level: 0 };
  }
}
