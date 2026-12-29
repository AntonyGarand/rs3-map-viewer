// Draws one picture of the world: shadows, ground and objects, people, sky,
// water, glass, and the marks on the ground.

import { TILE } from "./units.js";
import { loadPicture } from "./assets.js";
import { Program, cross, dot, minus, unit } from "./gl.js";
import { framesAt } from "./people.js";
import * as shaders from "./shaders.js";

const DETAIL = 60 * TILE;      // small plants are left out behind this
const SHADOW_REACH = 36 * TILE;
const SHADOW_DEPTH = 80 * TILE;
const SHADOW_STEP = 4 * TILE;  // the shadows of still things are drawn anew after this
const PLACE = 48;              // bytes of a matrix

/** The light where a place has none of its own. */
export const DAY = { sun: [1, 1, 0.96], around: [0, 0, 0], way: [-0.41, -0.82, -0.41], fog: [0.54, 0.61, 0.8], thick: 850, sky: null };
const KINDS = { soil: 0, solid: 0, fading: 1, glass: 2, water: 3, light: 4 };

export class Renderer {
  constructor(gl, textures, squares, { shadowSize }, changed) {
    Object.assign(this, { gl, textures, squares, shadowSize, changed });
    // For stiff things, for people, and for objects that move by themselves.
    const three = (vertex, pixel) => ["", "#define SKINNED\n", "#define SKINNED\n#define MANY\n"]
      .map((start) => new Program(gl, start + vertex, pixel, shaders.INPUTS));
    this.world = three(shaders.WORLD_VERTEX, shaders.WORLD_PIXEL);
    this.dark = three(shaders.SHADOW_VERTEX, shaders.SHADOW_PIXEL);
    this.shadowReach = SHADOW_REACH;
    this.skyProgram = new Program(gl, shaders.SKY_VERTEX, shaders.SKY_PIXEL, []);
    this.paint = new Program(gl, shaders.PAINT_VERTEX, shaders.PAINT_PIXEL, ["pos", "colour"]);
    this.nothing = gl.createVertexArray();
    this.places = gl.createBuffer();
    this.matrices = new Float32Array(12 * 1024);
    this.paintArray = gl.createVertexArray();
    this.paintData = gl.createBuffer();
    gl.bindVertexArray(this.paintArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.paintData);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
    this.still = this.depths();  // shadows of what stands still
    this.shadow = this.depths(); // and of everything
    this.skies = new Map();
  }

  depths() {
    const { gl, shadowSize: size } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    for (const [name, value] of [["MIN_FILTER", gl.LINEAR], ["MAG_FILTER", gl.LINEAR],
      ["WRAP_S", gl.CLAMP_TO_EDGE], ["WRAP_T", gl.CLAMP_TO_EDGE],
      ["COMPARE_MODE", gl.COMPARE_REF_TO_TEXTURE], ["COMPARE_FUNC", gl.LEQUAL]]) {
      gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${name}`], value);
    }
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { frame, texture };
  }

  sky(id) {
    if (id === null) return null;
    if (!this.skies.has(id)) {
      this.skies.set(id, null);
      loadPicture(`sky/${id}`).then((picture) => {
        const { gl } = this;
        const texture = gl.createTexture();
        const side = picture.width;
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
        gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA8, side, side);
        for (let i = 0; i < 6; i++) {
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, i * side);
          gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, 0, 0, side, side, gl.RGBA, gl.UNSIGNED_BYTE, picture);
        }
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        picture.close();
        this.skies.set(id, texture);
        this.changed();
      }).catch(() => {});
    }
    return this.skies.get(id);
  }

  /** The objects of these squares for which seen() gives a distance, and where they are. */
  gather(squares, top, seen, which = null) {
    const draws = [];
    let count = 0;
    for (const square of squares) {
      const rel = minus(square.base, this.centre);
      for (const form of [...square.forms, ...square.alive]) {
        let near = Infinity;
        const first = count;
        form.spots.forEach(([level, , x, y, z, radius], i) => {
          if (level > top) return;
          const distance = seen(x + rel[0], y + rel[1], z + rel[2], radius);
          if (distance === null) return;
          near = Math.min(near, distance);
          if ((count + 1) * 12 > this.matrices.length) {
            const larger = new Float32Array(this.matrices.length * 2);
            larger.set(this.matrices);
            this.matrices = larger;
          }
          const from = (form.first + i) * 12;
          this.matrices.set(square.mats.subarray(from, from + 12), count++ * 12);
          which?.push({ square, form, spot: form.spots[i] });
        });
        if (count > first) draws.push({ square, form, near, first, count: count - first });
      }
    }
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.places);
    gl.bufferData(gl.ARRAY_BUFFER, this.matrices.subarray(0, count * 12), gl.STREAM_DRAW);
    return draws;
  }

  // The array of a square, for something that stands once or in many places.
  bind(mesh, first) {
    const { gl } = this;
    gl.bindVertexArray(mesh.arrays[0]);
    if (first !== null) gl.bindBuffer(gl.ARRAY_BUFFER, this.places);
    for (let i = 0; i < 3; i++) {
      if (first === null) {
        gl.disableVertexAttribArray(5 + i);
        gl.vertexAttrib4f(5 + i, +(i === 0), +(i === 1), +(i === 2), 0);
      } else {
        gl.enableVertexAttribArray(5 + i);
        gl.vertexAttribPointer(5 + i, 4, gl.FLOAT, false, PLACE, first * PLACE + i * 16);
        gl.vertexAttribDivisor(5 + i, 1);
      }
    }
  }
  use(unitNumber, kind, texture) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unitNumber);
    gl.bindTexture(kind, texture);
  }
  enter(program, square) {
    program.set("rel", minus(square.base, this.centre));
    this.use(1, this.gl.TEXTURE_2D, square.mesh.table);
  }

  drawLand(program, square, top, hows, seen) {
    this.enter(program, square);
    this.bind(square.mesh, null);
    for (const group of square.land) {
      if (!hows.includes(group.how) || group.level > top || !seen(group, square)) continue;
      square.mesh.draw(program, group);
    }
  }
  drawForms(program, draws, hows) {
    let last = null;
    for (const { square, form, first, count } of draws) {
      const groups = form.groups.filter(({ how }) => hows.includes(how));
      if (groups.length === 0) continue;
      if (last !== square) this.enter(program, square);
      last = square;
      const mesh = form.move ? square.bending : square.mesh;
      this.bind(mesh, first);
      if (form.move) {
        this.use(1, this.gl.TEXTURE_2D, mesh.table);
        this.use(3, this.gl.TEXTURE_2D, form.move.skeleton);
        program.set("frames", framesAt(form.move, this.seconds));
      }
      program.set("first", first);
      for (const group of groups) {
        this.mixing(program, group.how);
        mesh.draw(program, group, count);
      }
    }
  }
  drawPerson(program, person, hows) {
    const { model, position, facing, move, seconds } = person;
    const groups = model.groups.filter(({ how }) => hows.includes(how));
    if (groups.length === 0) return;
    const { gl } = this;
    this.use(1, gl.TEXTURE_2D, model.mesh.table);
    if (move) this.use(3, gl.TEXTURE_2D, move.skeleton);
    program.set("frames", move ? framesAt(move, seconds) : [-1, -1, 0]);
    program.set("size", model.scale);
    program.set("turn", [Math.sin(facing), Math.cos(facing)]);
    program.set("rel", minus(position, this.centre));
    gl.bindVertexArray(model.mesh.arrays[move?.skin ?? 0]);
    for (const group of groups) {
      this.mixing(program, group.how);
      model.mesh.draw(program, group);
    }
  }
  // Light comes on top of what is behind it.
  mixing(program, how) {
    const { gl } = this;
    program.set("kind", KINDS[how]);
    if (how === "light") gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
    else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  }

  // ------------------------------------------------------------- shadows

  drawShadows(view, squares, air) {
    const { gl } = this;
    const mid = view.focus.map((v) => Math.round(v / SHADOW_STEP) * SHADOW_STEP);
    const ahead = air.way;
    const right = unit(cross(Math.abs(ahead[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0], ahead));
    const up = cross(ahead, right);
    const rows = (from) => [[right, SHADOW_REACH], [up, SHADOW_REACH], [ahead, SHADOW_DEPTH]]
      .map(([axis, reach]) => [...axis.map((v) => v / reach), -dot(axis, minus(mid, from)) / reach]);
    this.shadowRows = rows(view.eye);
    this.centre = mid;
    const own = rows(mid);
    const near = (x, y, z, radius) => {
      const d = [x, y, z];
      return Math.abs(dot(d, right)) < SHADOW_REACH + radius && Math.abs(dot(d, up)) < SHADOW_REACH + radius
        && Math.abs(dot(d, ahead)) < SHADOW_DEPTH ? 0 : null;
    };
    const start = (program) => {
      program.use();
      own.forEach((row, i) => program.set(`s${i}`, row));
      program.unit("textures", 0);
      program.unit("materials", 1);
      program.unit("skeleton", 3);
    };
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);

    const key = JSON.stringify([mid, view.top, ahead, squares.map((s) => [s.base, s.version])]);
    if (key !== this.shadowKey) {
      this.shadowKey = key;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.still.frame);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const [program] = this.dark;
      start(program);
      const draws = this.gather(squares, view.top, (x, y, z, r) => (r > 40 ? near(x, y, z, r) : null));
      const seen = ({ box: [low, high] }, { base }) => {
        const at = low.map((v, i) => (v + high[i]) / 2 + base[i] - mid[i]);
        return near(...at, Math.max(...low.map((v, i) => high[i] - v))) !== null;
      };
      for (const square of squares) this.drawLand(program, square, view.top, ["soil", "solid"], seen);
      const alive = draws.filter(({ form }) => form.move);
      this.drawForms(program, draws.filter(({ form }) => !form.move), ["solid"]);
      // What moves gets a new shadow in every picture.
      this.shadowAlive = alive.map((draw) => ({ ...draw, places: this.matrices.slice(draw.first * 12, (draw.first + draw.count) * 12) }));
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.still.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.shadow.frame);
    const size = this.shadowSize;
    gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.frame);
    if (this.shadowAlive.length > 0) {
      let count = 0;
      const all = this.shadowAlive.map((draw) => {
        this.matrices.set(draw.places, count * 12);
        count += draw.count;
        return { ...draw, first: count - draw.count };
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, this.places);
      gl.bufferData(gl.ARRAY_BUFFER, this.matrices.subarray(0, count * 12), gl.STREAM_DRAW);
      start(this.dark[2]);
      this.drawForms(this.dark[2], all, ["solid"]);
    }
    start(this.dark[1]);
    for (const person of view.people) this.drawPerson(this.dark[1], person, ["solid"]);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---------------------------------------------------------- the picture

  /**
   * view: eye, focus, axes [ahead, right, up], lens, far, top (highest floor),
   * seconds, people [{ model, position, facing, move, seconds }], paint
   * [{ data, rel, tiles }], size [width, height].
   */
  draw(view) {
    const { gl } = this;
    const { eye, axes: [ahead, right, up], lens, far } = view;
    this.textures.upload();
    this.use(0, gl.TEXTURE_2D_ARRAY, this.textures.array);
    const squares = (this.squares.near ?? []).filter((s) => s.state === "ready");
    for (const s of squares) s.version = s.mesh.complete;
    const air = view.air ?? this.squares.at(view.focus[0], view.focus[2])?.air ?? DAY;
    // Simple squares where there are no good ones (yet).
    // Good ones that are only kept in memory are not drawn, so they do not count.
    const drawn = new Set(squares.map((s) => s.key));
    const distant = (view.distant ?? []).filter((s) => s.state === "ready" && !drawn.has(s.key));
    this.seconds = view.seconds;
    this.drawShadows(view, squares, air);
    this.centre = eye;

    const sides = [Math.hypot(1, lens[0]), Math.hypot(1, lens[1])];
    const seen = (x, y, z, radius) => {
      const d = [x, y, z];
      const deep = dot(d, ahead);
      if (deep < -radius || deep > far + radius
        || (Math.abs(dot(d, right)) * lens[0] - deep) / sides[0] > radius
        || (Math.abs(dot(d, up)) * lens[1] - deep) / sides[1] > radius) return null;
      return deep;
    };
    const least = 0.0022 / lens[1];
    const draws = this.gather(squares, view.top, (x, y, z, radius) => {
      const deep = seen(x, y, z, radius);
      return deep !== null && radius / Math.max(deep, 1) > least * (deep < DETAIL ? 1 : 3) ? deep : null;
    });
    draws.sort((a, b) => a.near - b.near);
    const seenLand = ({ small, box: [low, high] }, { base }) => {
      const at = low.map((v, i) => (v + high[i]) / 2 + base[i] - eye[i]);
      const radius = Math.hypot(...low.map((v, i) => high[i] - v)) / 2;
      const deep = seen(...at, radius);
      return deep !== null && !(small && deep - radius > DETAIL);
    };
    const people = view.people.map((person) => ({ ...person, deep: dot(minus(person.position, eye), ahead) }))
      .filter(({ position: [x, y, z], model: { radius, height } }) =>
        seen(x - eye[0], y + height / 2 - eye[1], z - eye[2], Math.max(radius, height)) !== null);
    const [stiff, alive] = [draws.filter(({ form }) => !form.move), draws.filter(({ form }) => form.move)];
    const land = [...squares, ...distant];

    const reach = [far * Math.min(0.75, Math.max(0.3, 0.8 - air.thick / 8000)), far];
    const common = { ahead, right, up, lens, range: [24, far * 1.5], fog: air.fog, reach };
    const start = (program) => {
      program.use();
      Object.entries(common).forEach(([name, value]) => program.set(name, value));
      this.shadowRows.forEach((row, i) => program.set(`s${i}`, row));
      program.set("sun", air.sun);
      program.set("around", air.around);
      program.set("way", air.way);
      program.set("seconds", view.seconds);
      program.set("shaded", 1);
      program.set("texel", 1.2 / this.shadowSize);
      ["textures", "materials", "dark", "skeleton"].forEach((name, i) => program.unit(name, i));
      return program;
    };
    this.use(2, gl.TEXTURE_2D, this.shadow.texture);
    const [still, bending, many] = this.world;
    gl.viewport(0, 0, ...view.size);
    gl.clearColor(...air.fog, 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.depthFunc(gl.LEQUAL);

    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); // smooth edges of leaves
    start(still).set("kind", 0);
    for (const square of land) this.drawLand(still, square, view.top, ["soil", "solid"], seenLand);
    this.drawForms(still, stiff, ["solid"]);
    if (alive.length > 0) this.drawForms(start(many), alive, ["solid"]);
    start(bending);
    for (const person of people) this.drawPerson(bending, person, ["solid"]);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    start(still);
    this.mixing(still, "fading");
    for (const square of land) this.drawLand(still, square, view.top, ["fading"], seenLand);
    this.drawPaint(view.paint.filter((p) => p.tiles), common);

    gl.disable(gl.BLEND);
    this.skyProgram.use();
    Object.entries(common).forEach(([name, value]) => this.skyProgram.set(name, value));
    const sky = this.sky(air.sky);
    this.use(4, gl.TEXTURE_CUBE_MAP, sky);
    this.skyProgram.unit("sky", 4);
    this.skyProgram.set("has", sky ? 1 : 0);
    gl.bindVertexArray(this.nothing);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    start(still);
    this.mixing(still, "water");
    for (const square of land) this.drawLand(still, square, view.top, ["water"], seenLand);
    this.drawPaint(view.paint.filter((p) => !p.tiles), common);

    // See-through things, from far to near.
    const clear = ["glass", "light"];
    start(still);
    for (const square of squares) {
      for (const how of clear) {
        this.mixing(still, how);
        this.drawLand(still, square, view.top, [how], seenLand);
      }
    }
    this.drawForms(still, stiff.reverse(), clear);
    if (alive.length > 0) this.drawForms(start(many), alive.reverse(), clear);
    start(bending);
    people.sort((a, b) => b.deep - a.deep);
    gl.depthMask(true); // hair and clothes hide what is behind them
    for (const person of people) this.drawPerson(bending, person, clear);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /**
   * What is at a point of the picture (in pixels, from the bottom left):
   * { at, spot, square } for an object, { at, person }, { at } for the ground,
   * or null for the sky.
   */
  pick(view, x, y) {
    const { gl } = this;
    if (this.picking === undefined) {
      this.picking = null;
      if (gl.getExtension("EXT_color_buffer_float")) {
        const frame = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        [[gl.COLOR_ATTACHMENT0, gl.RGBA32F], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]].forEach(([to, format]) => {
          const store = gl.createRenderbuffer();
          gl.bindRenderbuffer(gl.RENDERBUFFER, store);
          gl.renderbufferStorage(gl.RENDERBUFFER, format, 1, 1);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, to, gl.RENDERBUFFER, store);
        });
        const programs = ["", "#define SKINNED\n", "#define SKINNED\n#define MANY\n"]
          .map((start) => new Program(gl, start + shaders.WORLD_VERTEX, shaders.PICK_PIXEL, shaders.INPUTS));
        this.picking = { frame, programs };
      }
    }
    if (!this.picking) return null;
    const { frame, programs } = this.picking;
    const { eye, axes: [ahead, right, up], lens, far } = view;
    this.centre = eye;
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.viewport(-x, -y, ...view.size); // only this pixel falls on the picture
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, [-1, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    this.use(0, gl.TEXTURE_2D_ARRAY, this.textures.array);
    const start = (program) => {
      program.use();
      Object.entries({ ahead, right, up, lens, range: [24, far * 1.5] }).forEach(([k, v]) => program.set(k, v));
      ["textures", "materials", "dark", "skeleton"].forEach((name, i) => program.unit(name, i));
      return program;
    };
    // Only what the line from the eye through this pixel comes near.
    const [px, py] = [(x + 0.5) / view.size[0] * 2 - 1, (y + 0.5) / view.size[1] * 2 - 1];
    const line = unit(ahead.map((v, i) => v + right[i] * px / lens[0] + up[i] * py / lens[1]));
    const near = (dx, dy, dz, radius) => {
      const along = dot([dx, dy, dz], line);
      return along > -radius && Math.hypot(dx - line[0] * along, dy - line[1] * along, dz - line[2] * along) < radius ? along : null;
    };
    const squares = (this.squares.near ?? []).filter((s) => s.state === "ready");
    const which = [];
    const draws = this.gather(squares, view.top, near, which);
    const all = ["soil", "solid", "glass"];
    const still = start(programs[0]);
    still.set("first", 1e6);
    for (const square of squares) this.drawLand(still, square, view.top, ["soil", "solid"], () => true);
    this.drawForms(still, draws.filter(({ form }) => !form.move), all);
    this.drawForms(start(programs[2]), draws.filter(({ form }) => form.move), all);
    const bending = start(programs[1]);
    view.people.forEach((person, i) => {
      bending.set("first", 2e6 + i);
      this.drawPerson(bending, person, all);
    });
    const [number, ...hit] = gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, this.answer ??= new Float32Array(4)) ?? this.answer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    if (number < 0) return null;
    const at = hit.map((v, i) => v + eye[i]);
    if (number >= 2e6) return { at, person: view.people[number - 2e6] };
    return number >= 1e6 ? { at } : { at, ...which[number] };
  }

  drawPaint(list, common) {
    if (list.length === 0) return;
    const { gl, paint } = this;
    paint.use();
    Object.entries(common).forEach(([name, value]) => paint.set(name, value));
    gl.bindVertexArray(this.paintArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.paintData);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const { data, place, tiles } of list) {
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
      paint.set("rel", minus(place, this.centre));
      paint.set("tiles", tiles ? 1 : 0);
      gl.depthMask(Boolean(tiles));
      gl.drawArrays(gl.TRIANGLES, 0, data.length / 7);
    }
    gl.depthMask(false);
  }
}
