// The people and monsters around the camera.

import type { Labels } from "../labels.ts";
import { toRadians } from "../numbers.ts";
import type { People, Person } from "../world/people.ts";
import type { NearSquares, Square } from "../world/squares.ts";
import { TILE } from "../world/units.ts";
import { dot, minus, plus } from "../world/vectors.ts";
import type { Vec3 } from "../world/vectors.ts";
import type { Eye, Figure } from "../world/view.ts";

/** No people further away than so many tiles, and no names further away than this. */
const FARTHEST = 56;
const NAMES = 18 * TILE;
/** How much further than the good squares people are seen. */
const BEYOND = 12;
/** Models kept in memory. */
const MODELS = 200;
/** How far a name is above a head. */
const ABOVE = 60;

interface Neighbour {
  readonly id: number;
  readonly name: string;
  readonly level: number;
  readonly at: Vec3;
  readonly facing: number;
  /** Seconds, so that not all of them breathe at the same time. */
  readonly shift: number;
}
interface Shown {
  readonly neighbour: Neighbour;
  readonly model: Person;
  readonly distance: number;
}

function figureOf({ neighbour, model }: Shown, seconds: number): Figure {
  const [first = null] = model.moves.values();
  return {
    model,
    position: neighbour.at,
    facing: neighbour.facing,
    move: model.moves.get("Stand") ?? first,
    seconds: seconds + neighbour.shift,
  };
}

export class Neighbours {
  private readonly squares: NearSquares;
  private readonly people: People;
  private readonly living = new WeakMap<Square, readonly Neighbour[]>();
  private shown: readonly Shown[] = [];

  constructor(squares: NearSquares, people: People) {
    this.squares = squares;
    this.people = people;
  }

  private livingIn(square: Square): readonly Neighbour[] {
    const known = this.living.get(square);
    if (known !== undefined) {
      return known;
    }
    const all = square.people.map(([id, name, x, z, level, turn, size]): Neighbour => {
      const middle = plus(square.base, [(x + size / 2) * TILE, 0, (z + size / 2) * TILE]);
      const height = this.squares.height(middle[0], middle[2], level) ?? 0;
      return {
        id,
        name: name ?? "",
        level,
        at: [middle[0], height, middle[2]],
        facing: toRadians(turn),
        shift: ((x * 7 + z * 13) % 11) * 0.37,
      };
    });
    this.living.set(square, all);
    return all;
  }

  /** Those in front of the eye up to a floor, as far as there are good squares. Call it for every picture. */
  near(
    { eye, axes }: Eye,
    { detail, top }: { detail: number; top: number },
    seconds: number,
  ): Figure[] {
    const reach = Math.min(detail + BEYOND, FARTHEST) * TILE;
    const shown: Shown[] = [];
    for (const neighbour of this.squares.ready.flatMap((square) => this.livingIn(square))) {
      const way = minus(neighbour.at, eye);
      const distance = Math.hypot(...way);
      if (neighbour.level <= top && distance <= reach && dot(way, axes[0]) >= -2 * TILE) {
        const model = this.people.get(`idle/${neighbour.id}`);
        if (model !== null) {
          shown.push({ neighbour, model, distance });
        }
      }
    }
    this.shown = shown;
    this.people.tidy(MODELS);
    return shown.map((one) => figureOf(one, seconds));
  }

  /** The one with this number among those that near() found last. */
  at(number: number): Neighbour | null {
    return this.shown[number]?.neighbour ?? null;
  }

  /** The names of those that near() found last. */
  addNames(labels: Labels): void {
    const named = this.shown.filter(
      ({ neighbour, distance }) => neighbour.name !== "" && distance < NAMES,
    );
    for (const { neighbour, model } of named.toSorted((a, b) => a.distance - b.distance)) {
      const position = plus(neighbour.at, [0, model.height + ABOVE, 0]);
      labels.add({ text: neighbour.name, position, kind: "npc", isOptional: true });
    }
  }
}
