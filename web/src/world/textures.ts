// All textures of the world in one array, so that a whole map square can be
// drawn at once. Layers are given to materials while something uses them.

import { loadPicture } from "./assets.ts";

const UPLOADS_PER_FRAME = 12;
const FIRST_CAPACITY = 256;
const MOST = 2048;
const SMOOTH = 8;

interface Slot {
  readonly layer: number;
  users: number;
  ready: boolean;
}
interface Arrival {
  readonly slot: Slot;
  readonly material: number;
  readonly picture: ImageBitmap;
}
/** Something that uses textures and wants to know when they are there. */
interface User {
  readonly complete: boolean;
  readonly fillTable: () => void;
}

export class Textures {
  /** How many pictures are still on their way. */
  pending = 0;
  readonly users = new Set<User>();
  private readonly gl: WebGL2RenderingContext;
  private readonly size: number;
  private readonly levels: number;
  private readonly most: number;
  private readonly changed: () => void;
  private readonly slots = new Map<number, Slot>();
  private readonly free: number[] = [];
  private readonly arrived: Arrival[] = [];
  private readonly frame: WebGLFramebuffer;
  private readonly scratch: WebGLTexture;
  private used = 0;
  private capacity = FIRST_CAPACITY;
  private layers: WebGLTexture;

  /** `size` is the side of a texture; `changed` is called when one is ready. */
  constructor(gl: WebGL2RenderingContext, size: number, changed: () => void) {
    this.gl = gl;
    this.size = size;
    this.levels = Math.log2(size) + 1;
    this.changed = changed;
    this.most = Math.min(MOST, Number(gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)));
    this.frame = gl.createFramebuffer();
    this.scratch = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.texStorage2D(gl.TEXTURE_2D, this.levels, gl.RGBA8, size, size);
    this.layers = this.makeLayers();
  }

  get array(): WebGLTexture {
    return this.layers;
  }

  private makeLayers(): WebGLTexture {
    const { gl, size } = this;
    const array = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, array);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, this.levels, gl.RGBA8, size, size, this.capacity);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const smooth = gl.getExtension("EXT_texture_filter_anisotropic");
    if (smooth !== null) {
      const most = Number(gl.getParameter(smooth.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
      gl.texParameterf(
        gl.TEXTURE_2D_ARRAY,
        smooth.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(SMOOTH, most),
      );
    }
    return array;
  }

  // Copies what the frame shows, one size of a texture, into the array.
  private copyInto(level: number, layer: number): void {
    const { gl } = this;
    const side = this.size >> level;
    gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, 0, 0, side, side);
  }

  // A larger array with everything of the old one.
  private grow(): void {
    const { gl, layers: old } = this;
    this.capacity = Math.min(this.most, this.capacity * 2);
    this.layers = this.makeLayers();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.frame);
    for (let layer = 0; layer < this.used; layer++) {
      for (let level = 0; level < this.levels; level++) {
        gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, old, level, layer);
        this.copyInto(level, layer);
      }
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.deleteTexture(old);
  }

  private freeLayer(): number | null {
    const free = this.free.pop();
    if (free !== undefined) {
      return free;
    }
    if (this.used === this.most) {
      return null;
    }
    if (this.used === this.capacity) {
      this.grow();
    }
    this.used += 1;
    return this.used - 1;
  }

  /** The layer for a material, or null when there is no room. Call release() later. */
  take(material: number): number | null {
    let slot = this.slots.get(material);
    if (slot === undefined) {
      const layer = this.freeLayer();
      if (layer === null) {
        return null;
      }
      slot = { layer, users: 0, ready: false };
      this.slots.set(material, slot);
      void this.load(material, slot);
    }
    slot.users += 1;
    return slot.layer;
  }

  private async load(material: number, slot: Slot): Promise<void> {
    const { size } = this;
    this.pending += 1;
    try {
      const options = { resizeWidth: size, resizeHeight: size, resizeQuality: "high" } as const;
      const picture = await loadPicture(`texture/${material}`, options);
      this.arrived.push({ slot, material, picture });
    } catch {
      this.pending -= 1; // It keeps its plain colour.
    }
    this.changed();
  }

  isReady(material: number): boolean {
    return this.slots.get(material)?.ready ?? false;
  }

  release(material: number): void {
    const slot = this.slots.get(material);
    if (slot === undefined) {
      return;
    }
    slot.users -= 1;
    if (slot.users === 0) {
      this.slots.delete(material);
      this.free.push(slot.layer);
    }
  }

  /** Brings pictures that arrived to the graphics card. */
  upload(): void {
    const { gl } = this;
    const some = this.arrived.splice(0, UPLOADS_PER_FRAME);
    if (some.length === 0) {
      return;
    }
    this.pending -= some.length;
    if (this.arrived.length > 0) {
      this.changed(); // The others come with the next picture.
    }
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.layers);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.frame);
    for (const { slot, material, picture } of some) {
      // Nobody may want it any more.
      if (this.slots.get(material) === slot) {
        this.fill(slot, picture);
      }
      picture.close();
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    for (const user of this.users) {
      if (!user.complete) {
        user.fillTable();
      }
    }
  }

  private fill(slot: Slot, picture: ImageBitmap): void {
    const { gl } = this;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (let level = 0; level < this.levels; level++) {
      gl.framebufferTexture2D(
        gl.READ_FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.scratch,
        level,
      );
      this.copyInto(level, slot.layer);
    }
    slot.ready = true;
  }
}
