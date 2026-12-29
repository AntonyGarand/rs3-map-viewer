// The asset service: which build of the game it has, and its files.

import { array, object, parse, string } from "valibot";

import type { Atlas, FarFile, LoadAnswer, LoadedFile, PersonFile, SquareFile } from "./formats.ts";
import { Queue } from "./queue.ts";

const ASSETS = new URL("game/", document.baseURI).href;
const TRIES = 3;
const NOT_FOUND = 404;

interface Info {
  readonly build: string;
  readonly outfits: readonly string[];
}
const InfoSchema = object({ build: string(), outfits: array(string()) });

async function fetchInfo(): Promise<Info> {
  // A site of plain files says it in the page, see scripts/host.ts.
  const told = document.querySelector("#game-info")?.textContent;
  if (told !== undefined) {
    return parse(InfoSchema, JSON.parse(told));
  }
  const response = await fetch(`${ASSETS}info`);
  if (!response.ok) {
    throw new Error(`answer ${response.status}`);
  }
  return parse(InfoSchema, await response.json());
}

let info: Promise<Info> | null = null;

export async function assetInfo(): Promise<Info> {
  info ??= fetchInfo();
  try {
    return await info;
  } catch (error) {
    info = null; // Ask again next time.
    console.warn(error);
    throw new Error("The game world could not be loaded. Try again in a moment.", { cause: error });
  }
}

/** Gets and unpacks files away from the page. */
class Loader {
  private readonly queue: Queue;
  private readonly waiting = new Map<number, PromiseWithResolvers<LoadedFile>>();
  private worker: Worker | null = null;
  private next = 0;

  constructor(most: number) {
    this.queue = new Queue(most);
  }

  private start(): Worker {
    const worker = new Worker(new URL("loader.worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", ({ data }: MessageEvent<LoadAnswer>) => {
      const waiting = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if ("error" in data) {
        waiting?.reject(new Error(data.error));
      } else {
        waiting?.resolve(data.file);
      }
    });
    return worker;
  }

  /** Null if isWanted says no when its turn has come. */
  async load(
    kind: LoadedFile["kind"],
    name: string,
    isWanted: () => boolean,
  ): Promise<LoadedFile | null> {
    const { build } = await assetInfo();
    return this.queue.run(async () => {
      if (!isWanted()) {
        return null;
      }
      this.worker ??= this.start();
      const id = this.next;
      this.next += 1;
      const answer = Promise.withResolvers<LoadedFile>();
      this.waiting.set(id, answer);
      this.worker.postMessage({ id, kind, url: `${ASSETS}${build}/${name}` });
      return answer.promise;
    });
  }
}

// Browsers open only six connections to a server without HTTPS, and one for everything with it.
const more = location.protocol === "https:" ? 3 : 1;
// Three workers: while one unpacks a big map square, the others get what is far away, and people.
const others = new Loader(6 * more);
const squares = new Loader(2 * more);
const distant = new Loader(4 * more);
const pictures = new Queue(12 * more);
const mapPictures = new Queue(8 * more);

const always = (): boolean => true;

/** Null if isWanted says no: someone who flies fast leaves places before they are loaded. */
export async function loadSquare(key: string, isWanted: () => boolean): Promise<SquareFile | null> {
  const file = await squares.load("square", `square/${key}`, isWanted);
  return file?.kind === "square" ? file : null;
}

export async function loadFar(key: string, isWanted: () => boolean): Promise<FarFile | null> {
  const file = await distant.load("far", `far/${key}`, isWanted);
  return file?.kind === "far" ? file : null;
}

/** An NPC or a player, such as "npc/3264". */
export async function loadPerson(name: string): Promise<PersonFile> {
  const file = await others.load("person", name, always);
  if (file?.kind !== "person") {
    throw new Error(`${name} is not a person`);
  }
  return file;
}

export async function loadAtlas(): Promise<Atlas> {
  const file = await others.load("atlas", "atlas", always);
  if (file?.kind !== "atlas") {
    throw new Error("no atlas");
  }
  return file.atlas;
}

async function pause(milliseconds: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<null>();
  setTimeout(resolve, milliseconds, null);
  await promise;
}

async function fetchPicture(url: string, turn = 1): Promise<Response> {
  try {
    const response = await fetch(url);
    if (response.ok || response.status === NOT_FOUND) {
      return response;
    }
    throw new Error(`answer ${response.status}`);
  } catch (error) {
    if (turn === TRIES) {
      throw error;
    }
  }
  await pause(500 * 2 ** turn);
  return fetchPicture(url, turn + 1);
}

export async function loadPicture(
  name: string,
  options: ImageBitmapOptions = {},
): Promise<ImageBitmap> {
  const { build } = await assetInfo();
  const queue = name.startsWith("map/") ? mapPictures : pictures;
  return queue.run(async () => {
    const response = await fetchPicture(`${ASSETS}${build}/${name}`);
    if (!response.ok) {
      throw new Error(`no ${name}`);
    }
    const picture = await response.blob();
    return createImageBitmap(picture, {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
      ...options,
    });
  });
}
