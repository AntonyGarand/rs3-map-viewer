// Which animation someone shows at a moment. The plugin cannot record
// animations, so they are worked out: walking and running from the movement,
// fights from "Attack" clicks, and skills from the XP that came in.

import { TICKS_PER_SECOND, TILE, isPresent, positionAt } from "./clip.js";

const WALKING = 60, RUNNING = 1250; // game units per second
const AROUND = 10;                  // ticks before and after, to measure the speed
const BLOW = 90;                    // ticks between blows in a fight
const LONGEST_FIGHT = 90 * TICKS_PER_SECOND;
const ARM = 3 * TILE, SHOT = 12 * TILE; // how far blows reach
const COMBAT = new Set(["attack", "strength", "defence", "constitution", "ranged", "magic", "necromancy"]);
const OWN_BLOW = new Set(["ranged", "magic", "necromancy"]);
// Work that goes on for a while, with XP now and then.
const LASTING = new Set(["woodcutting", "mining", "fishing", "cooking", "smithing", "crafting", "herblore", "fletching"]);

const skillOf = ({ kind, text }) => (kind === "xp" ? /([a-z]+) xp$/i.exec(text)?.[1].toLowerCase() : undefined);

/** What the player did with a skill, and when: { move, from, to } in ticks. */
export function findDeeds(clip) {
  const deeds = [];
  for (const event of clip.events) {
    const { kind, t, text } = event;
    const skill = skillOf(event);
    if (LASTING.has(skill)) deeds.push({ move: skill, from: t - 150, to: t + 100 });
    else if (skill && !COMBAT.has(skill)) deeds.push({ move: skill, from: t - 30, to: null });
    else if (kind === "item" && text.startsWith("+")) deeds.push({ move: "take", from: t - 25, to: null });
  }
  return deeds;
}

/** Who the player fought, and when. */
export function findFights(clip) {
  const fights = [];
  const { events } = clip;
  events.forEach((event, i) => {
    if (event.kind === "walk" || event.x === null || !event.text.startsWith("Attack ")) return;
    let target = null, nearest = 3 * TILE;
    for (const actor of clip.actors) {
      if (actor.kind !== "npc" || !isPresent(actor, event.t) || !event.text.startsWith(`Attack ${actor.name}`)) continue;
      const at = positionAt(actor, event.t);
      const distance = Math.hypot(at.x - event.x, at.z - event.z);
      if (distance < nearest) [target, nearest] = [actor, distance];
    }
    if (!target) return;
    // Until the next click, or until the other one is gone.
    const next = events.slice(i + 1).find(({ kind }) => kind === "walk" || kind === "click");
    const to = Math.min(next?.t ?? Infinity, target.last, event.t + LONGEST_FIGHT);
    const gains = events.filter((e) => e.t >= event.t && e.t <= to && COMBAT.has(skillOf(e)));
    const style = gains.map(skillOf).find((skill) => OWN_BLOW.has(skill)) ?? "melee";
    // XP just before it disappears means that it was beaten.
    const last = gains.at(-1)?.t;
    const death = to === target.last && last >= to - 5 * TICKS_PER_SECOND ? last : null;
    const player = clip.actors.find((actor) => actor.kind === "player" && isPresent(actor, event.t));
    if (player) fights.push({ player, target, style, from: event.t, to, death });
  });
  return fights;
}

function inReach({ player, target, style }, t) {
  if (!isPresent(player, t)) return false;
  const a = positionAt(player, t), b = positionAt(target, t);
  return Math.hypot(a.x - b.x, a.z - b.z) < (OWN_BLOW.has(style) ? SHOT : ARM);
}

function speedAt(actor, t) {
  const from = Math.max(actor.first, t - AROUND), to = Math.min(actor.last, t + AROUND);
  if (to <= from) return 0;
  const a = positionAt(actor, from), b = positionAt(actor, to);
  const way = Math.hypot(b.x - a.x, b.z - a.z);
  return way > 6 * TILE ? 0 : way / (to - from) * TICKS_PER_SECOND;
}

// One blow after the other, each from the start of the animation.
function blow(move, ticks) {
  const seconds = (ticks % BLOW) / TICKS_PER_SECOND;
  return move && ticks >= 0 && seconds < move.seconds ? { move, seconds } : null;
}

/** The animation of a model for this moment: { move, seconds }. */
export function moveAt(moves, actor, t, deeds = [], fights = []) {
  const seconds = t / TICKS_PER_SECOND;
  const speed = speedAt(actor, t);
  if (speed > RUNNING && moves.Run) return { move: moves.Run, seconds };
  if (speed > WALKING && (moves.Walk || moves.Run)) return { move: moves.Walk ?? moves.Run, seconds };

  const isPlayer = actor.kind === "player";
  const fight = fights.findLast(({ target, from, to }) => (isPlayer || target === actor) && t >= from && t <= to);
  if (fight) {
    const { style, from, death } = fight;
    if (death !== null && t >= death) {
      // It stays down.
      if (!isPlayer && moves.Death) {
        return { move: moves.Death, seconds: Math.min((t - death) / TICKS_PER_SECOND, moves.Death.seconds * 0.98) };
      }
    } else {
      // Both take turns.
      const hit = inReach(fight, t)
        && blow(isPlayer ? moves[style] ?? moves.melee : moves.Attack, t - from + (isPlayer ? 0 : BLOW / 2));
      if (hit) return hit;
    }
  }
  const deed = deeds.findLast(({ move, from, to }) => moves[move] && t >= from
    && t < (to ?? from + moves[move].seconds * TICKS_PER_SECOND));
  if (deed) return { move: moves[deed.move], seconds: (t - deed.from) / TICKS_PER_SECOND };
  // Not everybody breathes at the same time.
  return { move: moves.Stand ?? moves.Animation ?? null, seconds: seconds + (actor.id ?? 0) % 7 * 0.4 };
}
