// The triangles and materials of one file on the graphics card.

import type { Group, Material, MeshData } from "./formats.ts";
import { makeBuffer, makeTable } from "./gl.ts";
import type { Program } from "./gl.ts";
import { CORNER } from "./layout.ts";
import type { Textures } from "./textures.ts";
import type { Vec3 } from "./vectors.ts";

const SKIN = 12; // Bytes: 4 x u16 bones, 4 x u8 shares.
const GREY: Vec3 = [107, 102, 92];

// See shaders.ts for these numbers.
const NO_LAYER = -1;
const GLOWS = 1;
const SEE_THROUGH = 2;

/** Places of the inputs in the shaders, see INPUTS in shaders.ts. */
const BONES = 8;
const SHARES = 9;

/** A colour as one number, 7 bits for each part. */
function packColour([red, green, blue]: Vec3): number {
  return ((red >> 1) << 14) | ((green >> 1) << 7) | (blue >> 1);
}

export class Mesh {
  /** The numbers of all materials, as a texture. */
  table: WebGLTexture;
  /** Whether all textures are there. */
  complete = false;
  private readonly gl: WebGL2RenderingContext;
  private readonly textures: Textures;
  private readonly materials: ReadonlyArray<{
    readonly material: Material;
    readonly layer: number | null;
  }>;
  private readonly buffers: readonly WebGLBuffer[];
  /** One for each way to hang on bones, or a single one. */
  private readonly arrays: readonly WebGLVertexArrayObject[];

  constructor(
    gl: WebGL2RenderingContext,
    { corners, skins, index }: MeshData,
    materials: readonly Material[],
    textures: Textures,
  ) {
    this.gl = gl;
    this.textures = textures;
    this.materials = materials.map((material) => ({
      material,
      layer: material.texture ? textures.take(material.id) : null,
    }));
    this.table = this.makeTable();
    textures.users.add(this);

    // An index would become a part of whatever array is bound.
    gl.bindVertexArray(null);
    const places = makeBuffer(gl, gl.ARRAY_BUFFER, corners);
    const bones = skins.map((skin) => makeBuffer(gl, gl.ARRAY_BUFFER, skin));
    const order = makeBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, index);
    this.buffers = [places, ...bones, order];
    this.arrays =
      bones.length === 0
        ? [this.makeArray(places, order, null)]
        : bones.map((skin) => this.makeArray(places, order, skin));
    gl.bindVertexArray(null);
  }

  private makeArray(
    places: WebGLBuffer,
    order: WebGLBuffer,
    bones: WebGLBuffer | null,
  ): WebGLVertexArrayObject {
    const { gl } = this;
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
    gl.bindBuffer(gl.ARRAY_BUFFER, places);
    const inputs = [
      [3, gl.SHORT, false, 0],
      [1, gl.UNSIGNED_SHORT, false, 6],
      [4, gl.BYTE, true, 8],
      [4, gl.UNSIGNED_BYTE, true, 12],
      [2, gl.SHORT, false, 16],
    ] as const;
    for (const [i, [size, type, normal, at]] of inputs.entries()) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, type, normal, CORNER, at);
    }
    if (bones !== null) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bones);
      gl.enableVertexAttribArray(BONES);
      gl.vertexAttribPointer(BONES, 4, gl.UNSIGNED_SHORT, false, SKIN, 0);
      gl.enableVertexAttribArray(SHARES);
      gl.vertexAttribPointer(SHARES, 4, gl.UNSIGNED_BYTE, true, SKIN, 8);
    }
    return array;
  }

  // Four numbers for each material, see MATERIAL in shaders.ts.
  private makeTable(): WebGLTexture {
    const numbers = new Float32Array(Math.max(1, this.materials.length) * 4);
    this.complete = true;
    for (const [i, { material, layer }] of this.materials.entries()) {
      const { id, tint, alpha, cutoff, glow, texture, mean } = material;
      let picture = layer ?? NO_LAYER;
      if (layer !== null && !this.textures.isReady(id)) {
        this.complete = false;
        picture = -2 - packColour(mean ?? GREY);
      }
      const holes = alpha === 1 && texture ? cutoff / 255 : -1;
      const flags = (glow ? GLOWS : 0) + (alpha === 2 ? SEE_THROUGH : 0);
      numbers.set([picture, tint, holes, flags], i * 4);
    }
    return makeTable(this.gl, numbers.length / 4, 1, numbers);
  }

  /** Again, when more textures are there. */
  fillTable(): void {
    this.gl.deleteTexture(this.table);
    this.table = this.makeTable();
  }

  bind(skin = 0): void {
    this.gl.bindVertexArray(this.arrays[skin] ?? null);
  }

  /** Sets what differs between the groups and draws one. */
  draw(program: Program, group: Group, copies = 1): void {
    const { gl } = this;
    program.set("grid", [...group.offset, group.scale]);
    program.set("uvGrid", group.uv);
    gl.drawElementsInstanced(gl.TRIANGLES, group.count, gl.UNSIGNED_INT, group.first * 4, copies);
  }

  delete(): void {
    const { gl } = this;
    this.textures.users.delete(this);
    for (const { material, layer } of this.materials) {
      if (layer !== null) {
        this.textures.release(material.id);
      }
    }
    for (const buffer of this.buffers) {
      gl.deleteBuffer(buffer);
    }
    for (const array of this.arrays) {
      gl.deleteVertexArray(array);
    }
    gl.deleteTexture(this.table);
  }
}
