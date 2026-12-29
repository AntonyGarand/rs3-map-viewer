// Shows one moment of a clip in the game world.

import { Camera } from "./camera.js";
import { TILE, TICKS_PER_SECOND, positionAt, isPresent, pathBetween } from "./clip.js";
import { Labels } from "../labels.js";
import { findDeeds, findFights, moveAt } from "./moves.js";
import { assetInfo } from "../world/assets.js";
import { People } from "../world/people.js";
import { Renderer } from "../world/renderer.js";
import { Squares } from "../world/squares.js";
import { Textures } from "../world/textures.js";

const TRAIL_TICKS = 8 * TICKS_PER_SECOND;
const MARKER_TICKS = 60;   // how long a clicked tile lights up
const LABEL_TICKS = 100;   // how long an action or XP text stays
const NAMES = 30 * TILE;   // no names further away than this
const ROOFS = 11 * TILE;   // roofs are not higher above the ground than this
const PATIENCE = 4000;     // milliseconds to wait for the first textures
const HEAD = 1.1 * TILE;   // above the feet, where the camera looks
const BLUE = [0.31, 0.76, 0.97, 0.55], YELLOW = [1, 0.92, 0.23, 0.9], RED = [1, 0.32, 0.32, 0.9];

export class Stage {
  constructor(canvas, labelContainer) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no WebGL2");
    this.canvas = canvas;
    // Phones have less memory and slower connections.
    const small = matchMedia("(pointer: coarse)").matches;
    this.reach = small ? 24 : 40; // tiles
    const changed = () => { this.dirty = true; };
    this.textures = new Textures(gl, small ? 128 : 256, changed);
    const { textures } = this;
    this.squares = new Squares(gl, textures, changed);
    this.people = new People(gl, textures, changed);
    this.renderer = new Renderer(gl, textures, this.squares, { shadowSize: small ? 2048 : 4096 }, changed);
    this.camera = new Camera(canvas, changed);
    this.labels = new Labels(labelContainer);
    this.outfit = "0/m";
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas.parentElement;
    if (width === 0 || height === 0) return;
    const fine = Math.min(window.devicePixelRatio, 2);
    [this.canvas.width, this.canvas.height] = [width, height].map((v) => Math.round(v * fine));
    [this.camera.width, this.camera.height] = [width, height];
    this.dirty = true;
  }

  /** The outfits to choose from. Fails when the game world cannot be reached. */
  async outfits() {
    return (await assetInfo()).outfits;
  }
  /** Such as "0/m": a number from outfits(), and m or f. */
  setOutfit(outfit) {
    this.outfit = outfit;
    this.dirty = true;
  }

  setClip(clip) {
    this.clip = clip;
    this.deeds = findDeeds(clip);
    this.fights = findFights(clip);
    this.people.clear();
    this.time = 0;
    this.hasFocus = false;
    this.loadedAt = performance.now();
    this.setFollow(true);
    this.moveFocus();
    this.camera.reset();
  }

  setFollow(follow) {
    this.follow = follow;
    this.camera.canPan = !follow;
    this.dirty = true;
  }
  resetView() { this.camera.reset(); }
  turn(degrees) { this.camera.turn(degrees * Math.PI / 180); }
  zoom(factor) { this.camera.zoom(factor); }

  show(time) {
    this.time = time;
    this.dirty = true;
  }

  /** Whether the place on screen is still on its way: time should wait for it. */
  get loading() {
    if (!this.clip || this.clip.region) return false;
    const [x, , z] = this.camera.focus;
    const now = performance.now();
    if (this.squares.state(x, z) === "loading") {
      this.loadedAt = now;
      return true;
    }
    // Do not start with a grey world, but do not wait forever for a slow connection.
    if (this.textures.pending > 0 && now - this.loadedAt < PATIENCE) return true;
    this.loadedAt = -Infinity;
    return false;
  }

  // Whether a roof or an upper floor is above the player or between them and the camera.
  isHidden(view) {
    if (!this.at) return false;
    const from = this.placeOf(this.at);
    from[1] += HEAD;
    const way = view.eye.map((v, i) => v - from[i]);
    const steps = Math.ceil(Math.hypot(way[0], way[2]) / (TILE / 2));
    for (let i = 0; i <= steps; i++) {
      const [x, y, z] = from.map((v, k) => v + way[k] * i / Math.max(1, steps));
      const ground = this.squares.height(x, z, this.level);
      if (ground === null || y - ground > ROOFS) return false;
      if (this.squares.covered(x, z, this.level)) return true;
    }
    return false;
  }

  // Someone's place, on the ground of the map where that is known.
  placeOf(at) {
    const ground = this.clip.region ? null : this.squares.height(at.x, at.z, at.level);
    return [at.x, ground ?? at.y, at.z];
  }

  // Keeps the camera on the recorded player.
  moveFocus() {
    const { clip, time } = this;
    const you = clip.actors.find((actor) => actor.kind === "player" && isPresent(actor, time));
    // During a loading screen nobody is there: keep looking at the same place.
    if ((you || !this.hasFocus) && (this.follow || !this.hasFocus)) {
      const at = positionAt(you ?? clip.actors[0], time);
      const [x, y, z] = this.placeOf(at);
      this.camera.focus = [x, y + HEAD, z];
      this.feet = y;
      this.hasFocus = true;
    }
    if (you) this.at = positionAt(you, time);
    this.level = this.at?.level ?? 0;
  }

  /** Draws the picture if something changed. */
  draw() {
    if (!this.dirty || !this.clip) return;
    this.dirty = false;
    this.moveFocus();
    const { clip, camera, squares, time } = this;
    const [x, , z] = camera.focus;
    if (!clip.region) squares.want(x, z, this.reach);
    else squares.near = [];
    // The ground may have arrived just now.
    this.moveFocus();

    const view = camera.view((ex, ez) => squares.height(ex, ez, 0));
    view.far = camera.distance + (clip.region ? 60 : this.reach + 6) * TILE;
    view.size = [this.canvas.width, this.canvas.height];
    view.seconds = time / TICKS_PER_SECOND;
    // Without what is above the player, who would be hidden by it.
    view.top = this.isHidden(view) ? this.level : 3;
    view.people = [];
    view.paint = this.at && !squares.at(x, z) && !this.loading ? [this.floor()] : [];

    this.labels.begin(view);
    const names = [];
    for (const actor of clip.actors) {
      if (!isPresent(actor, time)) continue;
      const at = positionAt(actor, time);
      const position = this.placeOf(at);
      const isPlayer = actor.kind === "player";
      const distance = Math.hypot(at.x - x, at.z - z);
      if (distance > this.reach * TILE || at.level > view.top) continue;
      const model = this.people.get(isPlayer ? `player/${this.outfit}` : `npc/${actor.id}`);
      if (model) {
        view.people.push({
          model, position, facing: (at.facing + 180) * Math.PI / 180, // models look south
          ...moveAt(model.moves, actor, time, isPlayer ? this.deeds : [], this.fights),
        });
      }
      const head = [position[0], position[1] + (model?.height ?? 800) + 60, position[2]];
      if (isPlayer) {
        view.paint.push(this.trail(actor), this.markers(at));
        this.labels.add(actor.name, head, "player");
        this.addEvents(head);
      } else if (distance < NAMES) {
        names.push({ name: actor.name, head, distance });
      }
    }
    names.sort((a, b) => a.distance - b.distance);
    for (const { name, head } of names) this.labels.add(name, head, "npc", 0, true);
    this.labels.finish();
    view.paint = view.paint.filter(({ data }) => data.length > 0);
    this.renderer.draw(view);
  }

  // Marks on the ground are lists of triangles: place and colour of each corner.

  /** A plain floor for places without a map. */
  floor() {
    const place = [Math.round(this.at.x / TILE) * TILE, this.feet - 4, Math.round(this.at.z / TILE) * TILE];
    const far = 128 * TILE, colour = [0.22, 0.27, 0.19, 1];
    const corner = (x, z) => [x * far, 0, z * far, ...colour];
    return { place, tiles: true, data: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, -1), corner(1, 1), corner(-1, 1)].flat() };
  }

  /** The way of the last seconds. */
  trail(actor) {
    const place = this.camera.focus, data = [];
    for (const path of pathBetween(actor, this.time - TRAIL_TICKS, this.time)) {
      // Enough points to follow the slopes.
      const points = [];
      path.forEach((to, i) => {
        const from = path[i - 1] ?? to;
        const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / (TILE / 2)));
        for (let n = i === 0 ? steps : 1; n <= steps; n++) {
          const mix = (key) => from[key] + (to[key] - from[key]) * n / steps;
          points.push(this.placeOf({ x: mix("x"), y: mix("y"), z: mix("z"), level: to.level }));
        }
      });
      const sides = points.map((p, i) => {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const length = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
        const [sx, sz] = [(b[2] - a[2]) / length * 28, -(b[0] - a[0]) / length * 28];
        return [1, -1].map((k) => [p[0] + sx * k - place[0], p[1] + 16 - place[1], p[2] + sz * k - place[2], ...BLUE]);
      });
      for (let i = 1; i < sides.length; i++) {
        const [a, b, c, d] = [...sides[i - 1], ...sides[i]];
        data.push(...a, ...b, ...c, ...b, ...d, ...c);
      }
    }
    return { place, data };
  }

  /** Lights up clicked tiles: yellow for walking, red for actions. */
  markers(at) {
    const place = this.camera.focus, data = [];
    for (const event of this.clip.events) {
      const age = this.time - event.t;
      if (event.x === null || event.z === null || age < 0 || age > MARKER_TICKS) continue;
      const size = 250 * (1 - 0.5 * age / MARKER_TICKS);
      const corner = ([sx, sz], much) => {
        const x = event.x + sx * size * much, z = event.z + sz * size * much;
        const y = this.placeOf({ x, y: at.y, z, level: event.level ?? at.level })[1];
        return [x - place[0], y + 20 - place[1], z - place[2], ...(event.kind === "walk" ? YELLOW : RED)];
      };
      const around = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      around.forEach((a, i) => {
        const b = around[(i + 1) % 4];
        const [p, q, r, s] = [corner(a, 1), corner(b, 1), corner(a, 0.82), corner(b, 0.82)];
        data.push(...p, ...q, ...r, ...q, ...s, ...r);
      });
    }
    return { place, data };
  }

  // Actions and gains stack up above the recorded player's name.
  addEvents(head) {
    let lift = 20;
    for (const event of [...this.clip.events].reverse()) {
      const age = this.time - event.t;
      if (age < 0 || age > LABEL_TICKS || event.kind === "walk") continue;
      const gain = event.kind === "xp" || event.kind === "item";
      this.labels.add(event.text, head, gain ? "gain" : "action", lift);
      lift += 18;
    }
  }
}
