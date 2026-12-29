// Fetches and unpacks the files of the asset service, away from the page so
// that playback does not stutter. assets/src/pack.rs describes the files.

import { MeshoptDecoder } from "meshoptimizer/decoder";

import type {
  Animation,
  AnimationData,
  Atlas,
  FarHead,
  LandGroup,
  LoadAnswer,
  LoadedFile,
  LoadRequest,
  Mesh,
  MeshData,
  PersonHead,
  Place,
  SquareHead,
} from "./formats.ts";
import { CORNER, layOut, SPOT } from "./layout.ts";
import { SOIL } from "./terrain.ts";

// Bytes of a corner's bones, and of a bone in one picture of an animation.
const SKIN = 12;
const BONE = 24;

interface Heads {
  readonly atlas: Atlas;
  readonly far: FarHead;
  readonly person: PersonHead;
  readonly square: SquareHead;
}

/** The files are our own and large: checking every number of them would take longer than loading. */
function trust<Kind extends keyof Heads>(_kind: Kind, text: string): Heads[Kind] {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The one place where files get their type.
  return JSON.parse(text) as Heads[Kind];
}

/** A file: JSON that describes what is in the data behind it. */
class Parts {
  readonly head: string;
  private readonly data: Uint8Array<ArrayBuffer>;

  constructor(bytes: Uint8Array<ArrayBuffer>) {
    const length = new DataView(bytes.buffer).getUint32(0, true);
    this.head = new TextDecoder().decode(bytes.subarray(4, 4 + length));
    this.data = bytes.subarray(4 + length);
  }

  private packed([first, length]: Place): Uint8Array<ArrayBuffer> {
    return this.data.subarray(first, first + length);
  }
  plain(place: Place): ArrayBuffer {
    return new Uint8Array(this.packed(place)).buffer;
  }
  vertices(place: Place, size: number): ArrayBuffer {
    const target = new Uint8Array(place[2] * size);
    MeshoptDecoder.decodeVertexBuffer(target, place[2], size, this.packed(place));
    return target.buffer;
  }
  index(place: Place): ArrayBuffer {
    const target = new Uint8Array(place[2] * 4);
    MeshoptDecoder.decodeIndexBuffer(target, place[2], 4, this.packed(place));
    return target.buffer;
  }
  mesh({ corners, skins, index }: Mesh<Place>): MeshData {
    return {
      corners: this.vertices(corners, CORNER),
      skins: skins.map((place) => this.vertices(place, SKIN)),
      index: this.index(index),
    };
  }
  animation(packed: Animation<Place>): AnimationData {
    return { ...packed, data: new Uint16Array(this.vertices(packed.data, BONE)) };
  }
}

/** A file, and its memory: that goes to the page instead of being copied. */
interface Result {
  readonly file: LoadedFile;
  readonly moved: readonly ArrayBuffer[];
}

function buffersOf({ corners, skins, index }: MeshData): ArrayBuffer[] {
  return [corners, ...skins, index];
}

function readAtlas(text: string): Result {
  return { file: { kind: "atlas", atlas: trust("atlas", text) }, moved: [] };
}

function readFar(parts: Parts): Result {
  const { air, materials, land, mesh: packed } = trust("far", parts.head);
  const mesh = parts.mesh(packed);
  return { file: { kind: "far", air, materials, land, mesh }, moved: buffersOf(mesh) };
}

function readPerson(parts: Parts): Result {
  const head = trust("person", parts.head);
  const mesh = parts.mesh(head.mesh);
  const animations = head.animations.map((animation) => parts.animation(animation));
  return {
    file: { ...head, kind: "person", mesh, animations },
    moved: [...buffersOf(mesh), ...animations.map(({ data }) => data.buffer)],
  };
}

/** The ground and what stands on it, with everything that follows its slope. */
function readLand(parts: Parts, head: SquareHead): { land: readonly LandGroup[]; mesh: MeshData } {
  const { laid, models, materials } = head;
  const mesh = parts.mesh(head.mesh);
  if (laid.pieces.length === 0) {
    return { land: head.land, mesh };
  }
  const input = {
    ...laid,
    materials,
    corners: parts.vertices(models.corners, CORNER),
    index: parts.index(models.index),
    spots: parts.vertices(laid.spots, SPOT),
    ground: parts.vertices(laid.ground, SOIL),
  };
  const added = layOut(input, mesh);
  return { land: [...head.land, ...added.land], mesh: added.mesh };
}

function readSquare(parts: Parts): Result {
  const head = trust("square", parts.head);
  const { air, materials, forms, names, named, people } = head;
  const { land, mesh } = readLand(parts, head);
  const alive = head.alive.map(({ first, spots, groups, animation }) => {
    const unpacked = parts.animation(animation);
    return { first, spots, groups, animation: unpacked };
  });
  const bending = parts.mesh(head.bending);
  const mats = new Float32Array(parts.plain(head.mats));
  const heights = new Float32Array(parts.plain(head.heights));
  const tiles = new Uint8Array(parts.plain(head.tiles));
  return {
    file: {
      kind: "square",
      air,
      materials,
      land,
      mesh,
      forms,
      names,
      named,
      people,
      alive,
      bending,
      mats,
      heights,
      tiles,
    },
    moved: [
      ...buffersOf(mesh),
      ...buffersOf(bending),
      mats.buffer,
      heights.buffer,
      tiles.buffer,
      ...alive.map(({ animation }) => animation.data.buffer),
    ],
  };
}

const READERS = { far: readFar, person: readPerson, square: readSquare } as const;

async function load({ kind, url }: LoadRequest): Promise<Result> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text()}`);
  }
  if (kind === "atlas") {
    return readAtlas(await response.text());
  }
  const parts = new Parts(new Uint8Array(await response.arrayBuffer()));
  await MeshoptDecoder.ready;
  return READERS[kind](parts);
}

function answer(message: LoadAnswer, moved: readonly ArrayBuffer[] = []): void {
  postMessage(message, { transfer: [...moved] });
}

async function work(request: LoadRequest): Promise<void> {
  const { id } = request;
  try {
    const { file, moved } = await load(request);
    answer({ id, file }, moved);
  } catch (error) {
    answer({ id, error: error instanceof Error ? error.message : String(error) });
  }
}

addEventListener("message", ({ data }: MessageEvent<LoadRequest>) => {
  void work(data);
});
