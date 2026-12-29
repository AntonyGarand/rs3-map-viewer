// All textures of the world in one array, so that a whole map square can be
// drawn at once. Layers are given to materials while something uses them.

import { loadPicture } from "./assets.js";

const UPLOADS_PER_FRAME = 12;

export class Textures {
  /** size is the side of a texture; changed is called when one is ready. */
  constructor(gl, size, changed) {
    this.gl = gl;
    this.size = size;
    this.levels = Math.log2(size) + 1;
    this.changed = changed;
    this.most = Math.min(2048, gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS));
    this.layers = new Map(); // material → { layer, users, ready }
    this.free = [];
    this.used = 0;
    this.arrived = [];
    this.pending = 0;         // how many are still on their way
    this.meshes = new Set();  // what uses them
    this.frame = gl.createFramebuffer();
    this.scratch = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.texStorage2D(gl.TEXTURE_2D, this.levels, gl.RGBA8, size, size);
    const smooth = gl.getExtension("EXT_texture_filter_anisotropic");
    this.smooth = smooth && [smooth.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(8, gl.getParameter(smooth.MAX_TEXTURE_MAX_ANISOTROPY_EXT))];
    this.grow(256);
  }

  // A larger array with everything of the old one.
  grow(capacity) {
    const { gl, size, levels } = this;
    const old = this.array;
    const array = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, array);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, size, size, capacity);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (this.smooth) gl.texParameterf(gl.TEXTURE_2D_ARRAY, ...this.smooth);
    if (old) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.frame);
      for (let layer = 0; layer < this.used; layer++) {
        for (let level = 0; level < levels; level++) {
          gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, old, level, layer);
          gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, 0, 0, size >> level, size >> level);
        }
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.deleteTexture(old);
    }
    this.array = array;
    this.capacity = capacity;
  }

  /** The layer for a material, or -1 when there is no room. Call release() later. */
  take(material) {
    let slot = this.layers.get(material);
    if (!slot) {
      let layer = this.free.pop();
      if (layer === undefined) {
        if (this.used === this.most) return -1;
        if (this.used === this.capacity) this.grow(Math.min(this.most, this.capacity * 2));
        layer = this.used++;
      }
      slot = { layer, users: 0, ready: false };
      this.layers.set(material, slot);
      const { size } = this;
      this.pending++;
      loadPicture(`texture/${material}`, { resizeWidth: size, resizeHeight: size, resizeQuality: "high" })
        .then((picture) => { this.arrived.push({ slot, material, picture }); this.changed(); })
        .catch(() => { this.pending--; this.changed(); }); // stays grey
    }
    slot.users++;
    return slot.layer;
  }
  ready(material) { return this.layers.get(material)?.ready ?? false; }
  release(material) {
    const slot = this.layers.get(material);
    if (!slot || --slot.users > 0) return;
    this.layers.delete(material);
    this.free.push(slot.layer);
  }

  /** Brings pictures that arrived to the graphics card. */
  upload() {
    const { gl, size } = this;
    const some = this.arrived.splice(0, UPLOADS_PER_FRAME);
    if (some.length === 0) return;
    this.pending -= some.length;
    if (this.arrived.length > 0) this.changed(); // the others with the next picture
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.array);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.frame);
    for (const { slot, material, picture } of some) {
      if (this.layers.get(material) === slot) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
        gl.generateMipmap(gl.TEXTURE_2D);
        for (let level = 0; level < this.levels; level++) {
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.scratch, level);
          gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, slot.layer, 0, 0, size >> level, size >> level);
        }
        slot.ready = true;
      }
      picture.close();
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    for (const mesh of this.meshes) if (!mesh.complete) mesh.fillTable();
  }
}
