// Reads the text of a recording and tells where everyone was at any moment.
//
// This is the same format and the same maths as src/codec.lua and
// src/track.lua of the plugin: change them together. test/clip.test.js checks
// that both give the same answers.
//
// Times are game logic ticks, 50 per second. Positions are fine units, 512
// per tile: x is east, y is up, z is north.

import { TILE } from "../world/units.js";

export const TICKS_PER_SECOND = 50;
export { TILE };

const VERSION = 1;
const JUMP_DISTANCE = 6 * TILE; // further between two samples is a teleport

const number = (text) => {
  const value = text === undefined || text === "" || text === "-" ? NaN : Number(text);
  return Number.isFinite(value) ? value : null;
};

function readSamples(text) {
  const samples = { t: [], x: [], y: [], z: [], facing: [], level: [] };
  let t = 0, x = 0, y = 0, z = 0;
  for (const part of text.split(";")) {
    const values = part.split(",").map(Number);
    if (values.length !== 6 || !values.every(Number.isFinite)) continue;
    samples.t.push((t += values[0]));
    samples.x.push((x += values[1]));
    samples.y.push((y += values[2]));
    samples.z.push((z += values[3]));
    samples.facing.push(values[4]);
    samples.level.push(values[5]);
  }
  return samples;
}

/** Turns the text of a recording into a clip. Throws an Error with a readable reason. */
export function decodeClip(text) {
  const lines = text.split(/\r?\n/);
  const header = lines[0].split("\t");
  if (header[0] !== "RS3REPLAY") throw new Error("This is not a replay.");
  if (number(header[1]) !== VERSION) {
    throw new Error("This replay was made by another version of the plugin.");
  }
  const clip = {
    duration: number(header[2]),
    mark: number(header[3]),
    region: header[4] === "1",
    title: header[5] || "Replay",
    date: header[6] || "",
    actors: [],
    events: [],
  };

  let actor = null;
  for (const line of lines.slice(1)) {
    const f = line.split("\t");
    if (f[0] === "A") {
      actor = {
        kind: f[1], id: number(f[2]), size: number(f[3]) ?? 1, height: number(f[4]),
        region: f[5] === "1", first: number(f[6]), last: number(f[7]), name: f[8] ?? "",
      };
    } else if (f[0] === "S" && actor) {
      Object.assign(actor, readSamples(f[1] ?? ""));
      if (actor.t.length > 0 && actor.first !== null && actor.last !== null) {
        actor.walked = walkedDistances(actor);
        clip.actors.push(actor);
      }
      actor = null;
    } else if (f[0] === "E" && number(f[1]) !== null) {
      clip.events.push({
        t: number(f[1]), kind: f[2], x: number(f[3]), z: number(f[4]),
        level: number(f[5]), text: f[6] ?? "",
      });
    }
  }
  if (!(clip.duration > 0) || clip.actors.length === 0) {
    throw new Error("This replay is damaged.");
  }
  return clip;
}

const segmentLength = (actor, i) =>
  Math.hypot(actor.x[i + 1] - actor.x[i], actor.z[i + 1] - actor.z[i]);

function walkedDistances(actor) {
  const walked = [0];
  for (let i = 0; i < actor.t.length - 1; i++) {
    const length = segmentLength(actor, i);
    walked.push(walked[i] + (length <= JUMP_DISTANCE ? length : 0));
  }
  return walked;
}

/** Index of the last sample at or before t, at least 0. */
export function indexAt(actor, t) {
  let low = 0, high = actor.t.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (actor.t[middle] <= t) low = middle;
    else high = middle - 1;
  }
  return low;
}

const modulo = (value, by) => ((value % by) + by) % by;

/** Where the actor was at time t. speed is in fine units per second. */
export function positionAt(actor, t) {
  const i = indexAt(actor, t);
  const at = {
    x: actor.x[i], y: actor.y[i], z: actor.z[i], facing: actor.facing[i],
    level: actor.level[i], speed: 0, walked: actor.walked[i],
  };
  if (i === actor.t.length - 1 || t < actor.t[i]) return at;
  const length = segmentLength(actor, i);
  if (length > JUMP_DISTANCE || actor.level[i + 1] !== at.level) return at;

  const span = actor.t[i + 1] - actor.t[i];
  if (span <= 0) return at;
  const ratio = (t - actor.t[i]) / span;
  const turn = modulo(actor.facing[i + 1] - at.facing + 180, 360) - 180;
  at.x += (actor.x[i + 1] - at.x) * ratio;
  at.y += (actor.y[i + 1] - at.y) * ratio;
  at.z += (actor.z[i + 1] - at.z) * ratio;
  at.facing = modulo(at.facing + turn * ratio, 360);
  at.speed = (length / span) * TICKS_PER_SECOND;
  at.walked += length * ratio;
  return at;
}

export const isPresent = (actor, t) => t >= actor.first && t <= actor.last;

/**
 * The path of an actor between two times: a list of lines, each a list of
 * { x, y, z }. It is broken where the actor teleported.
 */
export function pathBetween(actor, from, to) {
  from = Math.max(from, actor.first);
  to = Math.min(to, actor.last);
  if (to <= from) return [];
  const times = [from];
  for (let i = indexAt(actor, from); i < actor.t.length && actor.t[i] < to; i++) {
    if (actor.t[i] > from) times.push(actor.t[i]);
  }
  times.push(to);

  const lines = [[]];
  let previous = null;
  for (const t of times) {
    const at = positionAt(actor, t);
    const jumped = previous && (previous.level !== at.level ||
      Math.hypot(at.x - previous.x, at.z - previous.z) > JUMP_DISTANCE);
    if (jumped) lines.push([]);
    lines.at(-1).push(at);
    previous = at;
  }
  return lines.filter((line) => line.length >= 2);
}

/** 75.4 seconds in ticks → "1:15". */
export function formatTime(ticks) {
  const seconds = Math.floor(ticks / TICKS_PER_SECOND);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
