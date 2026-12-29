// The map squares around the camera, and the height of the ground.

import { loadFar, loadSquare } from "./assets.ts";
import type { Air, Form, LandGroup, SquareFile } from "./formats.ts";
import { Mesh } from "./mesh.ts";
import { makeMove } from "./people.ts";
import type { Move } from "./people.ts";
import type { Textures } from "./textures.ts";
import { SIDE, SQUARE, TILE } from "./units.ts";
import type { Vec3 } from "./vectors.ts";

// What is on a tile.
const BRIDGE = 1;
const ROOF = 2;
const GROUND = 4;

const FLOORS = 4;
/** How many squares the world is wide and long. */
const EAST = 128;
const NORTH = 256;

/** A map square that can be drawn, at least its ground. */
export interface Land {
  readonly key: string;
  /** Its south-west corner. */
  readonly base: Vec3;
  readonly air: Air;
  readonly land: readonly LandGroup[];
  readonly mesh: Mesh;
}

/** An object; those that move by themselves have an animation. */
export interface Thing extends Form {
  readonly move: Move | null;
}

export interface Square
  extends Land, Pick<SquareFile, "heights" | "mats" | "named" | "names" | "people" | "tiles"> {
  readonly things: readonly Thing[];
  /** The triangles of things that move, which have bones. */
  readonly bending: Mesh;
}

type State = "loading" | "missing" | "ready";

/** A square that somebody asked for. */
interface Slot<Content> {
  readonly key: string;
  readonly base: Vec3;
  state: State;
  content: Content | null;
  /** When it was last asked for. */
  order: number;
  gone: boolean;
}

interface Wanted {
  readonly key: string;
  readonly base: Vec3;
  readonly distance: number;
}

function keyOf(i: number, j: number): string {
  return `${i}_${j}`;
}

function squareAt(x: number, z: number): string {
  return keyOf(Math.floor(x / SQUARE), Math.floor(z / SQUARE));
}

// How far a place is from a square, along one axis.
function beside(at: number, first: number): number {
  return Math.max(first * SQUARE - at, at - (first + 1) * SQUARE, 0);
}

/** The squares within some game units of a place, the nearest first. */
function squaresAround(x: number, z: number, reach: number): Wanted[] {
  const wanted: Wanted[] = [];
  const east = Math.min(EAST - 1, Math.floor((x + reach) / SQUARE));
  const north = Math.min(NORTH - 1, Math.floor((z + reach) / SQUARE));
  for (let i = Math.max(0, Math.floor((x - reach) / SQUARE)); i <= east; i++) {
    for (let j = Math.max(0, Math.floor((z - reach) / SQUARE)); j <= north; j++) {
      const distance = Math.hypot(beside(x, i), beside(z, j));
      if (distance < reach) {
        wanted.push({ key: keyOf(i, j), base: [i * SQUARE, 0, j * SQUARE], distance });
      }
    }
  }
  return wanted.toSorted((a, b) => a.distance - b.distance);
}

abstract class Squares<Content extends Land> {
  /** The squares that exist, once that is known. */
  known: ReadonlySet<string> | null = null;
  protected readonly gl: WebGL2RenderingContext;
  protected readonly textures: Textures;
  private readonly changed: () => void;
  private readonly keep: number;
  private readonly all = new Map<string, Slot<Content>>();
  private near: ReadonlyArray<Slot<Content>> = [];
  private order = 0;

  /** `keep` is how many stay in memory after use. */
  constructor(gl: WebGL2RenderingContext, textures: Textures, changed: () => void, keep: number) {
    this.gl = gl;
    this.textures = textures;
    this.changed = changed;
    this.keep = keep;
  }

  /** Loads a square. Null if it is not wanted any more. */
  protected abstract open(
    key: string,
    base: Vec3,
    isWanted: () => boolean,
  ): Promise<Content | null>;

  /** Takes a square from the graphics card. */
  protected abstract drop(square: Content): void;

  /** The squares that were asked for last and are there, the nearest first. */
  get ready(): Content[] {
    return this.near.flatMap(({ content }) => content ?? []);
  }

  /** Asks for the squares within some tiles of a place, and for no others. */
  want(x: number, z: number, tiles: number): void {
    this.order += 1;
    this.near = squaresAround(x, z, tiles * TILE).map(({ key, base }) => {
      const slot = this.all.get(key) ?? this.add(key, base);
      slot.order = this.order;
      return slot;
    });
    this.tidy();
  }

  wantNone(): void {
    this.near = [];
  }

  // Forgets the squares that were not asked for since the longest time.
  private tidy(): void {
    const old = [...this.all.values()].filter(({ order }) => order !== this.order);
    if (old.length <= this.keep) {
      return;
    }
    for (const slot of old.toSorted((a, b) => a.order - b.order).slice(0, old.length - this.keep)) {
      if (slot.content !== null) {
        this.drop(slot.content);
      }
      slot.gone = true;
      this.all.delete(slot.key);
    }
  }

  private add(key: string, base: Vec3): Slot<Content> {
    // The sea around the world is missing, for example.
    const isMissing = this.known !== null && !this.known.has(key);
    const state = isMissing ? "missing" : "loading";
    const slot: Slot<Content> = { key, base, state, content: null, order: this.order, gone: false };
    this.all.set(key, slot);
    if (!isMissing) {
      void this.load(slot);
    }
    return slot;
  }

  private async load(slot: Slot<Content>): Promise<void> {
    try {
      const content = await this.open(slot.key, slot.base, () => !slot.gone);
      if (content === null) {
        return;
      }
      slot.content = content;
      slot.state = "ready";
    } catch (error) {
      console.warn(`map square ${slot.key}`, error);
      slot.state = "missing";
    }
    this.changed();
  }

  at(x: number, z: number): Content | null {
    return this.all.get(squareAt(x, z))?.content ?? null;
  }

  state(x: number, z: number): State {
    return this.all.get(squareAt(x, z))?.state ?? "loading";
  }
}

/** Simple squares, for the distance. */
export class FarSquares extends Squares<Land> {
  protected override async open(
    key: string,
    base: Vec3,
    isWanted: () => boolean,
  ): Promise<Land | null> {
    const file = await loadFar(key, isWanted);
    if (file === null || !isWanted()) {
      return null;
    }
    const { air, land, materials } = file;
    return { key, base, air, land, mesh: new Mesh(this.gl, file.mesh, materials, this.textures) };
  }

  protected override drop({ mesh }: Land): void {
    mesh.delete();
  }
}

export class NearSquares extends Squares<Square> {
  protected override async open(
    key: string,
    base: Vec3,
    isWanted: () => boolean,
  ): Promise<Square | null> {
    const { gl, textures } = this;
    const file = await loadSquare(key, isWanted);
    if (file === null || !isWanted()) {
      return null;
    }
    const { kind: _, materials, forms, alive, ...rest } = file;
    return {
      ...rest,
      key,
      base,
      mesh: new Mesh(gl, file.mesh, materials, textures),
      bending: new Mesh(gl, file.bending, materials, textures),
      things: [
        ...forms.map(({ first, spots, groups }) => ({ first, spots, groups, move: null })),
        ...alive.map(({ first, spots, groups, animation }) => {
          const move = makeMove(gl, animation);
          return { first, spots, groups, move };
        }),
      ],
    };
  }

  protected override drop({ mesh, bending, things }: Square): void {
    mesh.delete();
    bending.delete();
    for (const { move } of things) {
      if (move !== null) {
        this.gl.deleteTexture(move.skeleton);
      }
    }
  }

  /** Height of the ground where someone stands, or null when it is not known. */
  height(x: number, z: number, level: number): number | null {
    const square = this.at(x, z);
    if (square === null) {
      return null;
    }
    const tx = (x - square.base[0]) / TILE;
    const tz = (z - square.base[2]) / TILE;
    const [i, j] = [Math.floor(tx), Math.floor(tz)];
    const [fx, fz] = [tx - i, tz - j];
    // Bridges are stored one floor higher than they are walked on.
    const bridge = (square.tiles[(SIDE + i) * SIDE + j] ?? 0) & BRIDGE;
    const floor = Math.min(FLOORS - 1, level + bridge) * (SIDE + 1) ** 2;
    const at = (a: number, b: number): number =>
      square.heights[floor + (i + a) * (SIDE + 1) + j + b] ?? 0;
    // Two triangles, as they are drawn.
    return fx + fz < 1
      ? at(0, 0) + (at(1, 0) - at(0, 0)) * fx + (at(0, 1) - at(0, 0)) * fz
      : at(1, 1) + (at(0, 1) - at(1, 1)) * (1 - fx) + (at(1, 0) - at(1, 1)) * (1 - fz);
  }

  /** Whether something is above a person here, so that roofs must be left out. */
  isCovered(x: number, z: number, level: number): boolean {
    const square = this.at(x, z);
    if (square === null) {
      return false;
    }
    const tile =
      Math.floor((x - square.base[0]) / TILE) * SIDE + Math.floor((z - square.base[2]) / TILE);
    const has = (floor: number, what: number): boolean =>
      ((square.tiles[floor * SIDE * SIDE + tile] ?? 0) & what) !== 0;
    if (has(level, ROOF)) {
      return true;
    }
    for (let floor = level + (has(1, BRIDGE) ? 2 : 1); floor < FLOORS; floor++) {
      if (has(floor, GROUND)) {
        return true;
      }
    }
    return false;
  }
}
