// What is inside the files of the asset service, and what the page gets of it.
// assets/src/bake.rs and assets/src/pack.rs write them: change them together.

import type { Vec3 } from "./vectors.ts";

/** How something is drawn. */
export type How = "fading" | "glass" | "light" | "soil" | "solid" | "water";

/** Where a part of the data is: its first byte, how many bytes, and how many things those are. */
export type Place = readonly [first: number, bytes: number, count: number];

/** The lowest and the highest corner. */
export type Box = readonly [low: Vec3, high: Vec3];

/** Triangles that are drawn with one call. */
export interface Group {
  readonly how: How;
  /** The first place in the index, and how many. */
  readonly first: number;
  readonly count: number;
  /** Corners are whole numbers: times the scale, plus the offset. */
  readonly offset: Vec3;
  readonly scale: number;
  /** The same for places on the texture: start, start, step. */
  readonly uv: Vec3;
}

export interface LandGroup extends Group {
  readonly level: number;
  /** Not worth drawing from far away. */
  readonly small: boolean;
  readonly box: Box;
}

export interface Material {
  readonly id: number;
  readonly tint: number;
  /** 0 opaque, 1 with holes, 2 see-through. */
  readonly alpha: number;
  readonly cutoff: number;
  readonly glow: boolean;
  readonly texture: boolean;
  /** Takes the colour of the ground. */
  readonly grass?: boolean;
  /** The colour to show until the texture has arrived. */
  readonly mean?: Vec3 | null;
}

/** The light of a place. */
export interface Air {
  readonly sun: Vec3;
  readonly around: Vec3;
  readonly way: Vec3;
  readonly fog: Vec3;
  readonly thick: number;
  readonly sky: number | null;
}

export type Spot = readonly [
  level: number,
  id: number,
  x: number,
  y: number,
  z: number,
  radius: number,
];

/** One kind of object, and everywhere it stands. */
export interface Form {
  /** The matrix of its first spot. */
  readonly first: number;
  readonly spots: readonly Spot[];
  readonly groups: readonly Group[];
}

/** An object that became a part of the ground. */
type Named = readonly [id: number, x: number, y: number, z: number, radius: number];

type Resident = readonly [
  id: number,
  name: string | null,
  x: number,
  z: number,
  level: number,
  turn: number,
  size: number,
];

export interface Mesh<Part> {
  readonly corners: Part;
  /** For each way to hang on bones. */
  readonly skins: readonly Part[];
  readonly index: Part;
}

export interface Animation<Part> {
  readonly name?: string;
  readonly seconds: number;
  readonly frames: number;
  readonly bones: number;
  /** Which of the skins it moves. */
  readonly skin?: number;
  readonly data: Part;
}

/** Things that follow the slope of the ground, see layout.ts. */
export interface Laid<Part> {
  readonly offset: Vec3;
  readonly scale: number;
  readonly forms: ReadonlyArray<readonly Group[]>;
  readonly pieces: ReadonlyArray<
    Pick<LandGroup, "box" | "level" | "small"> & { readonly count: number }
  >;
  readonly spots: Part;
  /** How many tiles of the neighbours are in `ground`. */
  readonly around: number;
  readonly ground: Part;
}

// The beginnings of the files ------------------------------------------------

export interface FarHead {
  readonly air: Air;
  readonly materials: readonly Material[];
  readonly land: readonly LandGroup[];
  readonly mesh: Mesh<Place>;
}

export interface SquareHead extends FarHead {
  readonly laid: Laid<Place>;
  readonly models: Mesh<Place>;
  readonly forms: readonly Form[];
  readonly alive: ReadonlyArray<Form & { readonly animation: Animation<Place> }>;
  readonly names: Readonly<Record<string, string>>;
  readonly named: readonly Named[];
  readonly people: readonly Resident[];
  readonly mats: Place;
  readonly heights: Place;
  readonly tiles: Place;
  readonly bending: Mesh<Place>;
}

export interface PersonHead {
  readonly materials: readonly Material[];
  readonly groups: readonly Group[];
  readonly scale: Vec3;
  readonly height: number;
  readonly radius: number;
  readonly animations: ReadonlyArray<Animation<Place>>;
  readonly mesh: Mesh<Place>;
}

// The same, unpacked ---------------------------------------------------------

export type MeshData = Mesh<ArrayBuffer>;
/** Numbers of 16 bits: three rows of four for each bone and picture. */
export type AnimationData = Animation<Uint16Array<ArrayBuffer>>;

export interface FarFile extends Omit<FarHead, "mesh"> {
  readonly kind: "far";
  readonly mesh: MeshData;
}

export interface SquareFile extends Omit<
  SquareHead,
  "alive" | "bending" | "heights" | "laid" | "mats" | "mesh" | "models" | "tiles"
> {
  readonly kind: "square";
  readonly mesh: MeshData;
  readonly bending: MeshData;
  readonly alive: ReadonlyArray<Form & { readonly animation: AnimationData }>;
  /** Twelve numbers for each spot of the forms. */
  readonly mats: Float32Array<ArrayBuffer>;
  /** Of the corners between tiles, floor by floor. */
  readonly heights: Float32Array<ArrayBuffer>;
  /** What is on each tile, floor by floor. */
  readonly tiles: Uint8Array<ArrayBuffer>;
}

export interface PersonFile extends Omit<PersonHead, "animations" | "mesh"> {
  readonly kind: "person";
  readonly mesh: MeshData;
  readonly animations: readonly AnimationData[];
}

/** Everything one can search for. */
export interface Atlas {
  readonly towns: readonly Town[];
  readonly areas: readonly Area[];
  readonly people: Readonly<Record<string, readonly Stand[]>>;
  /** The map squares that exist. */
  readonly squares: ReadonlyArray<readonly [x: number, z: number]>;
}
/** The size is 0 for a building, 1 for a town and 2 or more for a region. */
export type Town = readonly [name: string, x: number, z: number, size: number];
type Area = readonly [
  name: string,
  x: number,
  z: number,
  level: number,
  size: number,
  parts: ReadonlyArray<readonly [west: number, south: number, east: number, north: number]>,
];
export type Stand = readonly [x: number, z: number, level: number];

interface AtlasFile {
  readonly kind: "atlas";
  readonly atlas: Atlas;
}

export type LoadedFile = AtlasFile | FarFile | PersonFile | SquareFile;

// What the page and its workers tell each other ------------------------------

export interface LoadRequest {
  readonly id: number;
  readonly kind: LoadedFile["kind"];
  readonly url: string;
}
export type LoadAnswer =
  | { readonly id: number; readonly error: string }
  | { readonly id: number; readonly file: LoadedFile };
