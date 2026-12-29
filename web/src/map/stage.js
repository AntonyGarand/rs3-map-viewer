// The world around a camera that flies through it.

import { Labels } from "../labels.js";
import { TILE } from "../world/units.js";
import { loadFile } from "../world/assets.js";
import { People } from "../world/people.js";
import { DAY, Renderer } from "../world/renderer.js";
import { Squares } from "../world/squares.js";
import { Textures } from "../world/textures.js";
import { FlyCamera } from "./camera.js";
import { SURFACE } from "./places.js";

const NAMES = 18 * TILE;  // no names further away than this
const PEOPLE = 200;       // models kept in memory
const HIGH = 45 * TILE;   // from up here one sees many places at once
const HIGHER = 0.75;      // how much farther one sees from high above, at most

export class MapStage {
  constructor(canvas, labelContainer, touched) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no WebGL2");
    this.canvas = canvas;
    const small = matchMedia("(pointer: coarse)").matches;
    this.small = small;
    this.options = { distance: small ? 96 : 192, detail: small ? 20 : 44, top: 3, people: true, names: true };
    const nothing = () => {};
    this.textures = new Textures(gl, small ? 128 : 256, nothing);
    this.squares = new Squares(gl, this.textures, nothing, { keep: small ? 1 : 4 });
    this.distant = new Squares(gl, this.textures, nothing, { kind: "far", keep: 20 });
    this.people = new People(gl, this.textures, nothing);
    this.renderer = new Renderer(gl, this.textures, this.squares, { shadowSize: small ? 2048 : 4096 }, nothing);
    this.camera = new FlyCamera(canvas, (x, y) => touched(this.find(x, y)));
    this.labels = new Labels(labelContainer);
    this.calm = matchMedia("(prefers-reduced-motion: reduce)");
    this.seconds = 0;
    this.air = null;
    canvas.addEventListener("webglcontextlost", () => { this.lost = true; });
  }

  async atlas() {
    const atlas = await loadFile("atlas");
    const known = new Set(atlas.squares.map(([i, j]) => `${i}_${j}`));
    Object.assign(this.squares, { known });
    Object.assign(this.distant, { known });
    return atlas;
  }

  /** Goes to a tile and looks at it from the south. The height follows when the ground is known. */
  travel(x, z, level = 0) {
    const { camera } = this;
    camera.stop();
    camera.yaw = 0;
    camera.pitch = -0.62;
    const ground = this.groundAt((x + 0.5) * TILE, (z + 0.5) * TILE, level);
    camera.eye = [(x + 0.5) * TILE, (ground ?? 1500) + 9.5 * TILE, (z + 0.5 - 12) * TILE];
    this.landing = ground === null ? { x: (x + 0.5) * TILE, z: (z + 0.5) * TILE, level } : null;
  }
  /** Puts the camera at an exact place: tiles and degrees. */
  place({ x, z, height, yaw, pitch }) {
    Object.assign(this.camera, { eye: [x * TILE, height * TILE, z * TILE], yaw: yaw * Math.PI / 180, pitch: pitch * Math.PI / 180 });
    this.landing = null;
  }
  get position() {
    const { eye, yaw, pitch } = this.camera;
    const degrees = Math.round(yaw * 180 / Math.PI);
    return { x: eye[0] / TILE, z: eye[2] / TILE, height: eye[1] / TILE, yaw: (degrees % 360 + 360) % 360, pitch: Math.round(pitch * 180 / Math.PI) };
  }

  // On the good squares, as only they have heights.
  groundAt(x, z, level = 0) { return this.squares.height(x, z, level); }

  /** What the camera looks at: a place on the ground, not too far away. */
  focus() {
    const { eye, axes: [ahead], ground } = this.camera;
    const flat = Math.hypot(ahead[0], ahead[2]) || 1e-3;
    const down = ahead[1] < -0.05 ? (eye[1] - ground) / -ahead[1] * flat : Infinity;
    const far = Math.min(down, 26 * TILE);
    const [x, z] = [eye[0] + ahead[0] / flat * far, eye[2] + ahead[2] / flat * far];
    return [x, this.groundAt(x, z) ?? ground, z];
  }

  get loading() {
    const state = this.squares.state(...this.spot());
    return state === "loading" || this.landing !== null && state !== "missing";
  }
  // Where the camera is, or where it is going to.
  spot() { return this.landing ? [this.landing.x, this.landing.z] : [this.camera.eye[0], this.camera.eye[2]]; }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const fine = Math.min(window.devicePixelRatio, this.small ? 1.75 : 2);
    const [w, h] = [Math.round(width * fine), Math.round(height * fine)];
    if (w === 0 || (this.canvas.width === w && this.canvas.height === h)) return;
    [this.canvas.width, this.canvas.height] = [w, h];
  }

  /** Moves on by some seconds and draws. */
  draw(passed) {
    if (this.lost || this.canvas.clientWidth === 0) return;
    this.resize();
    const { camera, options, squares } = this;
    if (this.landing) {
      const { x, z, level } = this.landing;
      const ground = this.groundAt(x, z, level);
      if (ground !== null) {
        camera.eye[1] = ground + 9.5 * TILE;
        this.landing = null;
      } else if (squares.state(x, z) === "missing") this.landing = null;
    } else camera.step(passed);
    camera.ground = this.groundAt(camera.eye[0], camera.eye[2]) ?? camera.ground;
    if (!this.calm.matches) this.seconds += passed;

    const focus = this.focus();
    const middle = this.landing ? this.spot() : [(camera.eye[0] + focus[0]) / 2, (camera.eye[2] + focus[2]) / 2];
    squares.want(...middle, options.detail);
    const height = Math.max(0, camera.eye[1] - camera.ground) / TILE;
    const distance = options.distance + Math.min(height, options.distance * HIGHER);
    this.distant.want(camera.eye[0], camera.eye[2], distance);
    this.view = {
      eye: [...camera.eye], focus, axes: camera.axes, lens: camera.lens,
      far: distance * TILE, top: options.top, size: [this.canvas.width, this.canvas.height],
      seconds: this.seconds, air: this.mixAir(passed, focus), distant: this.distant.near, people: [], paint: [],
    };
    this.labels.begin(this.view);
    if (options.people) this.addPeople();
    this.labels.finish();
    this.renderer.draw(this.view);
  }

  // The light of the place that one looks at, with a soft change from one to the next.
  mixAir(passed, [x, , z]) {
    let here = (this.squares.at(x, z) ?? this.distant.at(x, z))?.air;
    // Seen from high above, the mist of one swamp must not cover everything.
    if (here && this.camera.eye[1] - this.camera.ground > HIGH && z < SURFACE * TILE) here = { ...DAY, sky: null };
    if (!here) return this.air ?? undefined;
    if (!this.air) return this.air = structuredClone(here);
    const share = Math.min(1, passed * 1.5);
    for (const name of ["sun", "around", "way", "fog"]) {
      this.air[name] = this.air[name].map((v, i) => {
        const next = v + (here[name][i] - v) * share;
        return Math.abs(next - here[name][i]) < 1e-3 ? here[name][i] : next;
      });
    }
    this.air.thick += (here.thick - this.air.thick) * share;
    this.air.sky = here.sky;
    return this.air;
  }

  addPeople() {
    const { view, camera: { eye, axes: [ahead] }, options, people } = this;
    const reach = Math.min(options.detail + 12, 56) * TILE;
    const names = [];
    for (const square of this.squares.near ?? []) {
      if (square.state !== "ready") continue;
      square.folk ??= square.people.map(([id, name, x, z, level, turn, size]) => {
        const at = [square.base[0] + (x + size / 2) * TILE, 0, square.base[2] + (z + size / 2) * TILE];
        at[1] = this.squares.height(at[0], at[2], level) ?? 0;
        return { id, name, level, at, facing: turn * Math.PI / 180, shift: (x * 7 + z * 13) % 11 * 0.37 };
      });
      for (const person of square.folk) {
        const [x, y, z] = person.at.map((v, i) => v - eye[i]);
        const distance = Math.hypot(x, y, z);
        if (person.level > view.top || distance > reach || x * ahead[0] + y * ahead[1] + z * ahead[2] < -2 * TILE) continue;
        const model = people.get(`idle/${person.id}`);
        if (!model) continue;
        const move = model.moves.Stand ?? Object.values(model.moves)[0] ?? null;
        view.people.push({ model, position: person.at, facing: person.facing, move, seconds: this.seconds + person.shift, person });
        if (options.names && person.name && distance < NAMES) names.push({ person, model, distance });
      }
    }
    names.sort((a, b) => a.distance - b.distance);
    for (const { person: { name, at }, model } of names) this.labels.add(name, [at[0], at[1] + model.height + 60, at[2]], "npc", 0, true);
    people.tidy(PEOPLE);
  }

  /** What is at a point of the page: { name, kind, id, x, z, level } or null. */
  find(clientX, clientY) {
    if (!this.view) return null;
    const box = this.canvas.getBoundingClientRect();
    const [w, h] = this.view.size;
    const x = Math.floor((clientX - box.left) / box.width * w), y = Math.floor((1 - (clientY - box.top) / box.height) * h);
    const hit = this.renderer.pick(this.view, x, y);
    if (!hit) return null;
    const tile = { x: Math.floor(hit.at[0] / TILE), z: Math.floor(hit.at[2] / TILE) };
    if (hit.person) return { ...tile, kind: "NPC", id: hit.person.person.id, name: hit.person.person.name, level: hit.person.person.level };
    const square = hit.square ?? this.squares.at(hit.at[0], hit.at[2]);
    if (hit.spot) return { ...tile, kind: "Object", id: hit.spot[1], name: square.names[hit.spot[1]], level: hit.spot[0] };
    // Things that lean with the ground became a part of it: the nearest one that reaches so far.
    let best = null, least = 1;
    for (const [id, cx, cy, cz, radius] of square?.named ?? []) {
      const off = Math.hypot(cx + square.base[0] - hit.at[0], cy - hit.at[1], cz + square.base[2] - hit.at[2]) / radius;
      if (off < least) [best, least] = [id, off];
    }
    if (best !== null) return { ...tile, kind: "Object", id: best, name: square.names[best], level: 0 };
    return { ...tile, kind: "Ground", level: 0 };
  }
}

