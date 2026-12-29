// Finding places: what a search text means, and what a place is called.

import type { Atlas, Stand } from "../world/formats.ts";
import { SIDE } from "../world/units.ts";
import { isInWorld } from "./link.ts";
import type { Tile } from "./link.ts";

/** North of this row of tiles there are only caves and the like. */
export const SURFACE = 4160;

// How much sooner towns and areas are found than people.
const TOWN = 30;
const LARGE_TOWN = 10;
const AREA = 25;

const RESULTS = 30;

export interface Place extends Tile {
  readonly name: string;
  readonly kind: string;
  readonly level: number;
  /** Everywhere that an NPC stands. */
  readonly spots?: readonly Stand[];
}
interface Entry extends Place {
  /** The name as one types it. */
  readonly key: string;
  readonly weight: number;
}
export type Index = readonly Entry[];

/** How near something of a kind must be to give its name to a place. */
type Kind = readonly [size: number, reach: number];
const CLOSEST: readonly Kind[] = [
  [0, 10], // The building one stands in.
  [1, 60], // The town.
  [0, 40], // What is close.
  [2, 160], // The region.
];

function plainText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/[^a-z0-9 ]/gu, "");
}

/** What can be searched. */
export function makeIndex({
  towns,
  areas,
  people,
}: Pick<Atlas, "areas" | "people" | "towns">): Index {
  const all: Entry[] = [];
  const seen = new Set<string>();
  const add = (entry: Omit<Entry, "key">): void => {
    const key = plainText(entry.name);
    // The same name close by is the same place.
    const near = `${key} ${Math.floor(entry.x / SIDE)} ${Math.floor(entry.z / SIDE)}`;
    if (key !== "" && !seen.has(near)) {
      seen.add(near);
      all.push({ ...entry, key });
    }
  };
  for (const [name, x, z, size] of towns.toSorted((a, b) => b[3] - a[3])) {
    const kind = size > 0 ? "Town or region" : "Place";
    add({ name, kind, x, z, level: 0, weight: TOWN + size * LARGE_TOWN });
  }
  // Several maps of the game show the same area, or a town.
  const names = new Set(all.map(({ key }) => key));
  for (const [name, x, z, level] of areas) {
    const key = plainText(name);
    if (!names.has(key)) {
      names.add(key);
      add({ name, kind: "Area", x: Math.round(x), z: Math.round(z), level, weight: AREA });
    }
  }
  for (const [name, spots] of Object.entries(people)) {
    const [x, z, level] = spots[0] ?? [0, 0, 0];
    const kind = spots.length > 1 ? `NPC, ${spots.length} places` : "NPC";
    all.push({ name, kind, x, z, level, key: plainText(name), weight: 0, spots });
  }
  return all;
}

/** "3222, 3218" and "3222 3218 1" are places as well. */
function readCoordinates(text: string): Place | null {
  const { groups } =
    /^\s*(?<x>\d{1,5})[\s,]+(?<z>\d{1,5})(?:[\s,]+(?<level>[0-3]))?\s*$/u.exec(text) ?? {};
  if (groups === undefined) {
    return null;
  }
  const [x, z, level] = [Number(groups["x"]), Number(groups["z"]), Number(groups["level"] ?? 0)];
  return { name: `${x}, ${z}`, kind: "Coordinates", x, z, level };
}

/** How well a place matches, or 0 if it does not. */
function scoreOf({ key, weight }: Entry, wanted: string, words: readonly string[]): number {
  if (!words.every((word) => key.includes(word))) {
    return 0;
  }
  let start = 50;
  if (key === wanted) {
    start = 1000;
  } else if (key.startsWith(wanted)) {
    start = 300;
  } else if (key.includes(` ${wanted}`)) {
    start = 150;
  }
  return start + weight - key.length * 0.5;
}

/** The best matches for a text. */
export function search(index: Index, text: string): readonly Place[] {
  const coordinates = readCoordinates(text);
  if (coordinates !== null) {
    return isInWorld(coordinates) ? [coordinates] : [];
  }
  const wanted = plainText(text).trim();
  if (wanted === "") {
    return [];
  }
  const words = wanted.split(/\s+/u);
  return index
    .map((place) => ({ place, score: scoreOf(place, wanted, words) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, RESULTS)
    .map(({ place }) => place);
}

// The smallest map around a spot.
function areaAround(areas: Atlas["areas"], { x, z }: Tile): string {
  let best = "";
  let least = Infinity;
  for (const area of areas) {
    const [name] = area;
    const [size, parts] = [area[4], area[5]];
    const isInside = parts.some(
      ([west, south, east, north]) => x >= west && x <= east && z >= south && z <= north,
    );
    if (size < least && isInside) {
      best = name;
      least = size;
    }
  }
  return best;
}

function nearestTown(towns: Atlas["towns"], { x, z }: Tile, [kind, reach]: Kind): string {
  let best = "";
  let least = reach;
  for (const [name, tx, tz, size] of towns) {
    const far = Math.max(Math.abs(tx - x), Math.abs(tz - z));
    if (Math.min(size, 2) === kind && far <= least) {
      best = name;
      least = far;
    }
  }
  return best;
}

/** What the map calls a place, or an empty text. */
export function nameOf({ towns, areas }: Pick<Atlas, "areas" | "towns">, tile: Tile): string {
  // Below ground, and in places apart from the world, there are only areas.
  if (tile.z >= SURFACE) {
    return areaAround(areas, tile);
  }
  for (const kind of CLOSEST) {
    const name = nearestTown(towns, tile, kind);
    if (name !== "") {
      return name;
    }
  }
  return "";
}
