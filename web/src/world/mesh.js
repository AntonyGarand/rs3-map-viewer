// The triangles and materials of one file on the graphics card.

import { buffer, table } from "./gl.js";

// A colour as one number, 7 bits for each part. See MATERIAL in shaders.js.
const packed = ([r, g, b] = [107, 102, 92]) => ((r >> 1) << 14) | ((g >> 1) << 7) | (b >> 1);

export class Mesh {
  constructor(gl, { corners, skins, index }, materials, textures) {
    this.gl = gl;
    this.textures = textures;
    this.materials = materials;
    this.layers = this.materials.map(({ id, texture }) => (texture ? textures.take(id) : -1));
    this.fillTable();
    textures.meshes.add(this);

    this.buffers = [
      buffer(gl, gl.ARRAY_BUFFER, corners),
      ...skins.map((skin) => buffer(gl, gl.ARRAY_BUFFER, skin)),
    ];
    // One vertex array for each way to hang on bones, or a single one.
    const own = this.buffers.slice(1);
    this.arrays = (own.length > 0 ? own : [null]).map((skin) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0]);
      const inputs = [[3, gl.SHORT, false, 0], [1, gl.UNSIGNED_SHORT, false, 6],
        [4, gl.BYTE, true, 8], [4, gl.UNSIGNED_BYTE, true, 12], [2, gl.SHORT, false, 16]];
      inputs.forEach(([size, type, normal, at], i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, type, normal, 20, at);
      });
      if (skin) {
        gl.bindBuffer(gl.ARRAY_BUFFER, skin);
        gl.enableVertexAttribArray(8);
        gl.vertexAttribPointer(8, 4, gl.UNSIGNED_SHORT, false, 12, 0);
        gl.enableVertexAttribArray(9);
        gl.vertexAttribPointer(9, 4, gl.UNSIGNED_BYTE, true, 12, 8);
      }
      return array;
    });
    this.index = gl.createBuffer();
    for (const array of this.arrays) {
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.index);
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  // See MATERIAL in shaders.js.
  fillTable() {
    const { gl } = this;
    const numbers = new Float32Array(Math.max(1, this.materials.length) * 4);
    this.complete = true;
    this.materials.forEach(({ id, tint, alpha, cutoff, glow, texture, mean }, i) => {
      const ready = !texture || this.layers[i] < 0 || this.textures.ready(id);
      if (!ready) this.complete = false;
      numbers.set([ready ? this.layers[i] : -2 - packed(mean), tint, alpha === 1 && texture ? cutoff / 255 : -1,
        (glow ? 1 : 0) + (alpha === 2 ? 2 : 0)], i * 4);
    });
    if (this.table) gl.deleteTexture(this.table);
    this.table = table(gl, gl.RGBA32F, numbers.length / 4, 1, gl.RGBA, gl.FLOAT, numbers);
  }

  /** Sets what differs between the groups and draws one. */
  draw(program, group, copies = 1) {
    const { gl } = this;
    program.set("grid", [...group.offset, group.scale]);
    program.set("uvGrid", group.uv);
    gl.drawElementsInstanced(gl.TRIANGLES, group.count, gl.UNSIGNED_INT, group.first * 4, copies);
  }

  delete() {
    const { gl } = this;
    this.textures.meshes.delete(this);
    this.materials.forEach(({ id }, i) => { if (this.layers[i] >= 0) this.textures.release(id); });
    this.buffers.forEach((b) => gl.deleteBuffer(b));
    gl.deleteBuffer(this.index);
    this.arrays.forEach((a) => gl.deleteVertexArray(a));
    gl.deleteTexture(this.table);
  }
}
