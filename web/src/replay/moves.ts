// Which animation someone shows at a moment. The plugin cannot record
// animations, so they are worked out: walking and running from the movement,
// fights from "Attack" clicks, and skills from the XP that came in.

import { TILE } from "../world/units.ts";
import { isPresent, positionAt, TICKS_PER_SECOND } from "./clip.ts";
import type { Actor, Clip, ClipEvent } from "./clip.ts";

// Game units per second.
const WALKING = 60;
const RUNNING = 1250;
/** Ticks before and after, to measure the speed. */
const AROUND = 10;
/** Ticks between blows in a fight. */
const BLOW = 90;
const LONGEST_FIGHT = 90 * TICKS_PER_SECOND;
/** XP so close to the end means that someone was beaten. */
const LAST_BLOW = 5 * TICKS_PER_SECOND;
// How far blows reach.
const ARM = 3 * TILE;
const SHOT = 12 * TILE;
/** How far the click may be from the one who is attacked. */
const CLOSE = 3 * TILE;

const COMBAT: ReadonlySet<string> = new Set([
  "attack",
  "strength",
  "defence",
  "constitution",
  "ranged",
  "magic",
  "necromancy",
]);
const OWN_BLOW: ReadonlySet<string> = new Set(["ranged", "magic", "necromancy"]);
/** Work that goes on for a while, with XP now and then. */
const LASTING: ReadonlySet<string> = new Set([
  "woodcutting",
  "mining",
  "fishing",
  "cooking",
  "smithing",
  "crafting",
  "herblore",
  "fletching",
]);

/** What the player did with a skill, and when in ticks. Without an end, it is done once. */
interface Deed {
  readonly move: string;
  readonly from: number;
  readonly to: number | null;
}

interface Fight {
  readonly player: Actor;
  readonly target: Actor;
  readonly style: string;
  readonly from: number;
  readonly to: number;
  /** When the target was beaten. */
  readonly death: number | null;
}

/** What happens in a recording besides walking. */
export interface Story {
  readonly deeds: readonly Deed[];
  readonly fights: readonly Fight[];
}

interface Timed {
  readonly seconds: number;
}
/** An animation, and how many seconds of it have passed. */
export interface Playing<Move> {
  readonly move: Move;
  readonly seconds: number;
}

function skillOf({ kind, text }: ClipEvent): string {
  const { groups } = (kind === "xp" ? /(?<skill>[a-z]+) xp$/iu.exec(text) : null) ?? {};
  return groups?.["skill"]?.toLowerCase() ?? "";
}

function deedOf(event: ClipEvent): Deed | null {
  const { kind, t, text } = event;
  const skill = skillOf(event);
  if (LASTING.has(skill)) {
    return { move: skill, from: t - 150, to: t + 100 };
  }
  if (skill !== "" && !COMBAT.has(skill)) {
    return { move: skill, from: t - 30, to: null };
  }
  return kind === "item" && text.startsWith("+") ? { move: "take", from: t - 25, to: null } : null;
}

export function findDeeds({ events }: Clip): Deed[] {
  return events.flatMap((event) => deedOf(event) ?? []);
}

function distanceAt(a: Actor, b: Actor, t: number): number {
  const [from, to] = [positionAt(a, t), positionAt(b, t)];
  return Math.hypot(from.x - to.x, from.z - to.z);
}

// The nearest NPC of the name that was clicked.
function targetOf({ actors }: Clip, { t, x, z, text }: ClipEvent): Actor | null {
  if (x === null || z === null) {
    return null;
  }
  let target: Actor | null = null;
  let nearest = CLOSE;
  for (const actor of actors) {
    if (actor.kind === "npc" && isPresent(actor, t) && text.startsWith(`Attack ${actor.name}`)) {
      const at = positionAt(actor, t);
      const distance = Math.hypot(at.x - x, at.z - z);
      if (distance < nearest) {
        target = actor;
        nearest = distance;
      }
    }
  }
  return target;
}

function fightAfter(clip: Clip, click: ClipEvent, later: readonly ClipEvent[]): Fight | null {
  const { t: from } = click;
  const target = targetOf(clip, click);
  const player = clip.actors.find((actor) => actor.kind === "player" && isPresent(actor, from));
  if (target === null || player === undefined) {
    return null;
  }
  // Until the next click, or until the other one is gone.
  const next = later.find(({ kind }) => kind === "walk" || kind === "click");
  const to = Math.min(next?.t ?? Infinity, target.last, from + LONGEST_FIGHT);
  const gains = clip.events
    .filter(({ t }) => t >= from && t <= to)
    .map((event) => ({ t: event.t, skill: skillOf(event) }))
    .filter(({ skill }) => COMBAT.has(skill));
  const style = gains.find(({ skill }) => OWN_BLOW.has(skill))?.skill ?? "melee";
  // XP just before it disappears means that it was beaten.
  const last = gains.at(-1)?.t;
  const death = last !== undefined && to === target.last && last >= to - LAST_BLOW ? last : null;
  return { player, target, style, from, to, death };
}

/** Who the player fought, and when. */
export function findFights(clip: Clip): Fight[] {
  return clip.events.flatMap((event, i) =>
    event.kind !== "walk" && event.text.startsWith("Attack ")
      ? (fightAfter(clip, event, clip.events.slice(i + 1)) ?? [])
      : [],
  );
}

function speedAt(actor: Actor, t: number): number {
  const from = Math.max(actor.first, t - AROUND);
  const to = Math.min(actor.last, t + AROUND);
  if (to <= from) {
    return 0;
  }
  const [a, b] = [positionAt(actor, from), positionAt(actor, to)];
  const way = Math.hypot(b.x - a.x, b.z - a.z);
  return way > 6 * TILE ? 0 : (way / (to - from)) * TICKS_PER_SECOND;
}

// One blow after the other, each from the start of the animation.
function blow<Move extends Timed>(move: Move | undefined, ticks: number): Playing<Move> | null {
  const seconds = (ticks % BLOW) / TICKS_PER_SECOND;
  return move !== undefined && ticks >= 0 && seconds < move.seconds ? { move, seconds } : null;
}

function fightingAt<Move extends Timed>(
  moves: ReadonlyMap<string, Move>,
  { player, target, style, from, death }: Fight,
  isPlayer: boolean,
  t: number,
): Playing<Move> | null {
  if (death !== null && t >= death) {
    const move = isPlayer ? undefined : moves.get("Death");
    // It stays down.
    return move === undefined
      ? null
      : { move, seconds: Math.min((t - death) / TICKS_PER_SECOND, move.seconds * 0.98) };
  }
  const reach = OWN_BLOW.has(style) ? SHOT : ARM;
  if (!isPresent(player, t) || distanceAt(player, target, t) >= reach) {
    return null;
  }
  // Both take turns.
  return isPlayer
    ? blow(moves.get(style) ?? moves.get("melee"), t - from)
    : blow(moves.get("Attack"), t - from + BLOW / 2);
}

function workingAt<Move extends Timed>(
  moves: ReadonlyMap<string, Move>,
  deeds: readonly Deed[],
  t: number,
): Playing<Move> | null {
  for (const { move: name, from, to } of deeds.toReversed()) {
    const move = moves.get(name);
    if (move !== undefined && t >= from && t < (to ?? from + move.seconds * TICKS_PER_SECOND)) {
      return { move, seconds: (t - from) / TICKS_PER_SECOND };
    }
  }
  return null;
}

// Nothing for someone who stands still.
function goingAt<Move>(moves: ReadonlyMap<string, Move>, speed: number): Move | undefined {
  if (speed <= WALKING) {
    return undefined;
  }
  const [walk, run] = [moves.get("Walk"), moves.get("Run")];
  return speed > RUNNING ? (run ?? walk) : (walk ?? run);
}

/** The animation of a model for this moment, or null if it has none. */
export function moveAt<Move extends Timed>(
  moves: ReadonlyMap<string, Move>,
  actor: Actor,
  t: number,
  { deeds, fights }: Story,
): Playing<Move> | null {
  const seconds = t / TICKS_PER_SECOND;
  const going = goingAt(moves, speedAt(actor, t));
  if (going !== undefined) {
    return { move: going, seconds };
  }

  const isPlayer = actor.kind === "player";
  const fight = fights.findLast(
    ({ target, from, to }) => (isPlayer || target === actor) && t >= from && t <= to,
  );
  const busy =
    (fight === undefined ? null : fightingAt(moves, fight, isPlayer, t)) ??
    (isPlayer ? workingAt(moves, deeds, t) : null);
  if (busy !== null) {
    return busy;
  }
  const move = moves.get("Stand") ?? moves.get("Animation");
  // Not everybody breathes at the same time.
  return move === undefined ? null : { move, seconds: seconds + ((actor.id ?? 0) % 7) * 0.4 };
}
