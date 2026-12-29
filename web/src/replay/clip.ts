// Reads the text of a recording and tells where everyone was at any moment.
//
// This is the same format and the same maths as src/codec.lua and
// src/track.lua of the plugin: change them together. test/clip.test.ts checks
// that both give the same answers.
//
// Times are game logic ticks, 50 per second. Positions are fine units, 512
// per tile: x is east, y is up, z is north.

import { modulo } from "../numbers.ts";
import { TILE } from "../world/units.ts";

export const TICKS_PER_SECOND = 50;

const VERSION = 1;
/** Further between two samples is a teleport. */
const JUMP_DISTANCE = 6 * TILE;

/** What the plugin noted at one moment. */
interface Sample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facing: number;
  readonly level: number;
  /** How far the actor walked until then. */
  readonly walked: number;
}

/** Someone in the recording. */
export interface Actor {
  readonly kind: string;
  readonly id: number | null;
  readonly name: string;
  /** When they were there first and last. */
  readonly first: number;
  readonly last: number;
  /** At least one. */
  readonly samples: readonly [Sample, ...Sample[]];
}

/** Something that happened, such as a click. */
export interface ClipEvent {
  readonly t: number;
  readonly kind: string;
  readonly x: number | null;
  readonly z: number | null;
  readonly level: number | null;
  readonly text: string;
}

export interface Clip {
  readonly duration: number;
  /** Whether it was recorded in a place that is not a part of the map. */
  readonly region: boolean;
  readonly title: string;
  readonly date: string;
  readonly actors: readonly [Actor, ...Actor[]];
  readonly events: readonly ClipEvent[];
}

export interface Location {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly level: number;
}

/** Where someone is, and how fast they are in fine units per second. */
export interface Position extends Location {
  readonly facing: number;
  readonly speed: number;
  readonly walked: number;
}

function readNumber(text: string | undefined): number | null {
  const value = text === undefined || text === "" ? Number.NaN : Number(text);
  return Number.isFinite(value) ? value : null;
}

function stepLength(from: Location, to: Location): number {
  return Math.hypot(to.x - from.x, to.z - from.z);
}

// Every sample but the first is the difference to the one before.
function readSamples(text: string): Sample[] {
  const samples: Sample[] = [];
  let last: Sample = { t: 0, x: 0, y: 0, z: 0, facing: 0, level: 0, walked: 0 };
  for (const part of text.split(";")) {
    const values = part.split(",").map(Number);
    const [t = 0, x = 0, y = 0, z = 0, facing = 0, level = 0] = values;
    if (values.length === 6 && values.every((value) => Number.isFinite(value))) {
      const next = { t: last.t + t, x: last.x + x, y: last.y + y, z: last.z + z, facing, level };
      const length = samples.length === 0 ? 0 : stepLength(last, next);
      last = { ...next, walked: last.walked + (length <= JUMP_DISTANCE ? length : 0) };
      samples.push(last);
    }
  }
  return samples;
}

// The line with the samples comes after the one that describes the actor.
function readActor(about: readonly string[], text: string): Actor | null {
  const [, kind = "", id] = about;
  const [first, last, name = ""] = about.slice(6);
  const [sample, ...samples] = readSamples(text);
  const [from, to] = [readNumber(first), readNumber(last)];
  if (sample === undefined || from === null || to === null) {
    return null;
  }
  return { kind, id: readNumber(id), name, first: from, last: to, samples: [sample, ...samples] };
}

function readEvent([
  ,
  time,
  kind = "",
  x,
  z,
  level,
  text = "",
]: readonly string[]): ClipEvent | null {
  const t = readNumber(time);
  if (t === null) {
    return null;
  }
  return { t, kind, x: readNumber(x), z: readNumber(z), level: readNumber(level), text };
}

function readLines(lines: readonly string[]): { actors: Actor[]; events: ClipEvent[] } {
  const actors: Actor[] = [];
  const events: ClipEvent[] = [];
  let about: readonly string[] | null = null;
  for (const line of lines) {
    const fields = line.split("\t");
    const [what] = fields;
    if (what === "A") {
      about = fields;
    } else if (what === "S" && about !== null) {
      const actor = readActor(about, fields[1] ?? "");
      if (actor !== null) {
        actors.push(actor);
      }
      about = null;
    } else if (what === "E") {
      const event = readEvent(fields);
      if (event !== null) {
        events.push(event);
      }
    }
  }
  return { actors, events };
}

/** Turns the text of a recording into a clip. Throws an Error with a readable reason. */
export function decodeClip(text: string): Clip {
  const [header = "", ...lines] = text.split(/\r?\n/u);
  const [what, version, time, , region, title = "", date = ""] = header.split("\t");
  if (what !== "RS3REPLAY") {
    throw new Error("This is not a replay.");
  }
  if (readNumber(version) !== VERSION) {
    throw new Error("This replay was made by another version of the plugin.");
  }
  const duration = readNumber(time) ?? 0;
  const { actors, events } = readLines(lines);
  const [actor, ...others] = actors;
  if (duration <= 0 || actor === undefined) {
    throw new Error("This replay is damaged.");
  }
  return {
    duration,
    region: region === "1",
    title: title === "" ? "Replay" : title,
    date,
    actors: [actor, ...others],
    events,
  };
}

/** Index of the last sample at or before t, at least 0. */
function indexAt({ samples }: Actor, t: number): number {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((samples[middle]?.t ?? Infinity) <= t) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** Where the actor was at time t. */
export function positionAt(actor: Actor, t: number): Position {
  const i = indexAt(actor, t);
  const { samples } = actor;
  const from = samples[i] ?? samples[0];
  const to = samples[i + 1];
  const { x, y, z, facing, level, walked } = from;
  const still = { x, y, z, facing, level, walked, speed: 0 };
  if (to === undefined || t < from.t || to.t <= from.t) {
    return still;
  }
  const length = stepLength(from, to);
  if (length > JUMP_DISTANCE || to.level !== level) {
    return still;
  }
  const span = to.t - from.t;
  const ratio = (t - from.t) / span;
  const turn = modulo(to.facing - facing + 180, 360) - 180;
  return {
    x: x + (to.x - x) * ratio,
    y: y + (to.y - y) * ratio,
    z: z + (to.z - z) * ratio,
    facing: modulo(facing + turn * ratio, 360),
    level,
    speed: (length / span) * TICKS_PER_SECOND,
    walked: walked + length * ratio,
  };
}

export function isPresent(actor: Actor, t: number): boolean {
  return t >= actor.first && t <= actor.last;
}

/** The path of an actor between two times: a list of lines. It is broken where the actor teleported. */
export function pathBetween(actor: Actor, start: number, end: number): Position[][] {
  const from = Math.max(start, actor.first);
  const to = Math.min(end, actor.last);
  if (to <= from) {
    return [];
  }
  const between = actor.samples.map(({ t }) => t).filter((t) => t > from && t < to);
  let line: Position[] = [];
  const lines = [line];
  for (const t of [from, ...between, to]) {
    const at = positionAt(actor, t);
    const previous = line.at(-1);
    if (
      previous !== undefined &&
      (previous.level !== at.level || stepLength(previous, at) > JUMP_DISTANCE)
    ) {
      line = [];
      lines.push(line);
    }
    line.push(at);
  }
  return lines.filter(({ length }) => length >= 2);
}

/** 75.4 seconds in ticks → "1:15". */
export function formatTime(ticks: number): string {
  const seconds = Math.floor(ticks / TICKS_PER_SECOND);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
