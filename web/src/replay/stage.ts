// Shows one moment of a clip in the game world.

import { Labels } from "../labels.ts";
import { toRadians } from "../numbers.ts";
import { isPhone } from "../page.ts";
import { assetInfo } from "../world/assets.ts";
import { openContext } from "../world/gl.ts";
import { People } from "../world/people.ts";
import { Renderer } from "../world/renderer.ts";
import { NearSquares } from "../world/squares.ts";
import { Textures } from "../world/textures.ts";
import { TILE } from "../world/units.ts";
import { minus, plus, times } from "../world/vectors.ts";
import type { Vec3 } from "../world/vectors.ts";
import type { Eye, Figure, Paint } from "../world/view.ts";
import { Camera } from "./camera.ts";
import { isPresent, pathBetween, positionAt, TICKS_PER_SECOND } from "./clip.ts";
import type { Actor, Clip, Location, Position } from "./clip.ts";
import { makeFloor, makeTarget, makeTrail } from "./marks.ts";
import { findDeeds, findFights, moveAt } from "./moves.ts";
import type { Story } from "./moves.ts";

const TRAIL_TICKS = 8 * TICKS_PER_SECOND;
/** How long a clicked tile lights up. */
const MARKER_TICKS = 60;
/** How long an action or XP text stays. */
const LABEL_TICKS = 100;
/** Pixels between those texts. */
const LINE = 18;
/** No names further away than this. */
const NAMES = 30 * TILE;
/** Roofs are not higher above the ground than this. */
const ROOFS = 11 * TILE;
/** Milliseconds to wait for the first textures. */
const PATIENCE = 4000;
/** Above the feet, where the camera looks. */
const HEAD = 1.1 * TILE;
/** How tall people without a model are, and how far a name is above a head. */
const TALL = 800;
const ABOVE = 60;
/** How many tiles one sees where there is no map. */
const EMPTY = 60;
const ALL_FLOORS = 3;

/** Someone to draw, with their place on the ground. */
interface Shown {
  readonly actor: Actor;
  readonly isPlayer: boolean;
  readonly at: Position;
  readonly place: Vec3;
  readonly distance: number;
}

/** The replay that is open. */
interface Showing {
  readonly clip: Clip;
  readonly story: Story;
  /** Where the recorded player was seen last, and the height of their feet. */
  at: Position;
  feet: number;
}

export class Stage {
  private readonly canvas: HTMLCanvasElement;
  private readonly frame: HTMLElement;
  /** Tiles. */
  private readonly reach: number;
  private readonly textures: Textures;
  private readonly squares: NearSquares;
  private readonly people: People;
  private readonly renderer: Renderer;
  private readonly camera: Camera;
  private readonly labels: Labels;
  private showing: Showing | null = null;
  private outfit = "0/m";
  private time = 0;
  private isFollowing = true;
  /** Whether the picture on the screen is old. */
  private isDirty = true;
  /** When the place on the screen was still missing. */
  private loadedAt = 0;

  /** The picture fills the frame. */
  constructor(canvas: HTMLCanvasElement, frame: HTMLElement, labels: HTMLElement) {
    const gl = openContext(canvas);
    const small = isPhone();
    const changed = (): void => {
      this.isDirty = true;
    };
    this.canvas = canvas;
    this.frame = frame;
    this.reach = small ? 24 : 40;
    this.textures = new Textures(gl, small ? 128 : 256, changed);
    this.squares = new NearSquares(gl, this.textures, changed, 6);
    this.people = new People(gl, this.textures, changed);
    this.renderer = new Renderer(
      gl,
      { textures: this.textures, squares: this.squares },
      small ? 2048 : 4096,
      changed,
    );
    this.camera = new Camera(canvas, changed);
    this.labels = new Labels(labels);
    new ResizeObserver(() => {
      this.resize();
    }).observe(frame);
    this.resize();
  }

  resize(): void {
    const { clientWidth: width, clientHeight: height } = this.frame;
    if (width === 0 || height === 0) {
      return;
    }
    const fine = Math.min(devicePixelRatio, 2);
    this.canvas.width = Math.round(width * fine);
    this.canvas.height = Math.round(height * fine);
    this.camera.resize(width, height);
    this.isDirty = true;
  }

  /** Such as "0/m": a number from the outfits of the asset service, and m or f. */
  setOutfit(outfit: string): void {
    this.outfit = outfit;
    this.isDirty = true;
  }

  setClip(clip: Clip): void {
    const [first] = clip.actors;
    const you =
      clip.actors.find((actor) => actor.kind === "player" && isPresent(actor, 0)) ?? first;
    this.showing = {
      clip,
      story: { deeds: findDeeds(clip), fights: findFights(clip) },
      at: positionAt(you, 0),
      feet: 0,
    };
    this.people.clear();
    this.time = 0;
    this.loadedAt = performance.now();
    this.setFollow(true);
    this.follow(this.showing);
    this.camera.reset();
  }

  setFollow(isFollowing: boolean): void {
    this.isFollowing = isFollowing;
    this.camera.canPan = !isFollowing;
    this.isDirty = true;
  }
  resetView(): void {
    this.camera.reset();
  }
  turn(degrees: number): void {
    this.camera.turn(toRadians(degrees));
  }
  zoom(factor: number): void {
    this.camera.zoom(factor);
  }

  show(time: number): void {
    this.time = time;
    this.isDirty = true;
  }

  /** Whether the place on screen is still on its way: time should wait for it. */
  isLoading(): boolean {
    if (this.showing === null || this.showing.clip.region) {
      return false;
    }
    const [x, , z] = this.camera.focus;
    const now = performance.now();
    if (this.squares.state(x, z) === "loading") {
      this.loadedAt = now;
      return true;
    }
    // Do not start with a grey world, but do not wait forever for a slow connection.
    if (this.textures.pending > 0 && now - this.loadedAt < PATIENCE) {
      return true;
    }
    this.loadedAt = -Infinity;
    return false;
  }

  // Someone's place, on the ground of the map where that is known.
  private placeOf({ x, y, z, level }: Location): Vec3 {
    const isOnMap = this.showing?.clip.region === false;
    return [x, (isOnMap ? this.squares.height(x, z, level) : null) ?? y, z];
  }

  // Whether a roof or an upper floor is above the player or between them and the camera.
  private isHidden({ at }: Showing, eye: Vec3): boolean {
    const from = plus(this.placeOf(at), [0, HEAD, 0]);
    const way = minus(eye, from);
    const steps = Math.max(1, Math.ceil(Math.hypot(way[0], way[2]) / (TILE / 2)));
    for (let i = 0; i <= steps; i++) {
      const [x, y, z] = plus(from, times(way, i / steps));
      const ground = this.squares.height(x, z, at.level);
      if (ground === null || y - ground > ROOFS) {
        return false;
      }
      if (this.squares.isCovered(x, z, at.level)) {
        return true;
      }
    }
    return false;
  }

  // Keeps the camera on the recorded player.
  private follow(showing: Showing): void {
    const { time } = this;
    const you = showing.clip.actors.find(
      (actor) => actor.kind === "player" && isPresent(actor, time),
    );
    // During a loading screen nobody is there: keep looking at the same place.
    if (you !== undefined) {
      showing.at = positionAt(you, time);
    }
    if (this.isFollowing) {
      const place = this.placeOf(showing.at);
      this.camera.focus = plus(place, [0, HEAD, 0]);
      const [, feet] = place;
      showing.feet = feet;
    }
  }

  /** Draws the picture if something changed. */
  draw(): void {
    const { camera, canvas, showing, squares } = this;
    if (!this.isDirty || showing === null) {
      return;
    }
    this.isDirty = false;
    const { region } = showing.clip;
    this.follow(showing);
    if (region) {
      squares.wantNone();
    } else {
      squares.want(camera.focus[0], camera.focus[2], this.reach);
      // The ground may have arrived just now.
      this.follow(showing);
    }

    const from = camera.view((x, z) => squares.height(x, z, 0));
    // Without what is above the player, who would be hidden by it.
    const top = this.isHidden(showing, from.eye) ? showing.at.level : ALL_FLOORS;
    const shown = this.actorsUpTo(showing.clip, top);
    this.addLabels(showing.clip, shown, from);
    this.renderer.draw({
      ...from,
      focus: camera.focus,
      far: camera.distance + (region ? EMPTY : this.reach + 6) * TILE,
      top,
      size: [canvas.width, canvas.height],
      seconds: this.time / TICKS_PER_SECOND,
      people: shown.flatMap((one) => this.figureOf(showing.story, one) ?? []),
      paint: this.marks(showing, shown).filter(({ data }) => data.length > 0),
      air: null,
      distant: [],
    });
  }

  private actorsUpTo({ actors }: Clip, top: number): Shown[] {
    const [x, , z] = this.camera.focus;
    return actors
      .filter((actor) => isPresent(actor, this.time))
      .map((actor) => {
        const at = positionAt(actor, this.time);
        const distance = Math.hypot(at.x - x, at.z - z);
        return { actor, isPlayer: actor.kind === "player", at, place: this.placeOf(at), distance };
      })
      .filter(({ at, distance }) => distance <= this.reach * TILE && at.level <= top);
  }

  private modelName({ actor, isPlayer }: Shown): string {
    return isPlayer ? `player/${this.outfit}` : `npc/${actor.id}`;
  }

  // Null while the model is loading.
  private figureOf(story: Story, shown: Shown): Figure | null {
    const model = this.people.get(this.modelName(shown));
    if (model === null) {
      return null;
    }
    const playing = moveAt(model.moves, shown.actor, this.time, story);
    return {
      model,
      position: shown.place,
      facing: toRadians(shown.at.facing + 180), // Models look south.
      move: playing?.move ?? null,
      seconds: playing?.seconds ?? 0,
    };
  }

  private marks({ clip, at, feet }: Showing, shown: readonly Shown[]): Paint[] {
    const { focus } = this.camera;
    const onGround = (place: Location): Vec3 => this.placeOf(place);
    const marks: Paint[] = [];
    if (this.squares.at(focus[0], focus[2]) === null && !this.isLoading()) {
      marks.push(makeFloor(at, feet - 4));
    }
    for (const { actor, at: from } of shown.filter(({ isPlayer }) => isPlayer)) {
      marks.push(
        makeTrail(focus, pathBetween(actor, this.time - TRAIL_TICKS, this.time), onGround),
      );
      for (const event of clip.events) {
        const age = this.time - event.t;
        if (age >= 0 && age <= MARKER_TICKS) {
          marks.push(makeTarget(focus, event, from, age / MARKER_TICKS, onGround));
        }
      }
    }
    return marks;
  }

  private addLabels(clip: Clip, shown: readonly Shown[], view: Eye): void {
    const { labels } = this;
    const headOf = (one: Shown): Vec3 => {
      const height = this.people.get(this.modelName(one))?.height ?? TALL;
      return plus(one.place, [0, height + ABOVE, 0]);
    };
    labels.begin(view);
    for (const one of shown.filter(({ isPlayer }) => isPlayer)) {
      labels.add({ text: one.actor.name, position: headOf(one), kind: "player" });
      this.addEvents(clip, headOf(one));
    }
    const others = shown.filter(({ isPlayer, distance }) => !isPlayer && distance < NAMES);
    for (const one of others.toSorted((a, b) => a.distance - b.distance)) {
      labels.add({ text: one.actor.name, position: headOf(one), kind: "npc", isOptional: true });
    }
    labels.finish();
  }

  // Actions and gains stack up above the recorded player's name.
  private addEvents({ events }: Clip, position: Vec3): void {
    const recent = events.filter(
      ({ t, kind }) => t <= this.time && this.time - t <= LABEL_TICKS && kind !== "walk",
    );
    for (const [i, { kind, text }] of recent.toReversed().entries()) {
      const isGain = kind === "xp" || kind === "item";
      this.labels.add({ text, position, kind: isGain ? "gain" : "action", lift: 20 + i * LINE });
    }
  }
}

/** The outfits to choose from. Fails when the game world cannot be reached. */
export async function loadOutfits(): Promise<readonly string[]> {
  const { outfits } = await assetInfo();
  return outfits;
}
