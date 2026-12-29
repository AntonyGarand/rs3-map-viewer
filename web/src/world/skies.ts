// Pictures of the sky, all around.

import { loadPicture } from "./assets.ts";
import { UNITS } from "./brush.ts";
import type { Brush } from "./brush.ts";
import { Program } from "./gl.ts";
import type { Uniform } from "./gl.ts";
import { SKY_PIXEL, SKY_VERTEX } from "./shaders.ts";

const SIDES = 6;

export class Skies {
  private readonly gl: WebGL2RenderingContext;
  private readonly brush: Brush;
  private readonly program: Program;
  private readonly changed: () => void;
  private readonly nothing: WebGLVertexArrayObject;
  /** Null while a sky is loading, or when there is none. */
  private readonly all = new Map<number, WebGLTexture | null>();

  constructor(gl: WebGL2RenderingContext, brush: Brush, changed: () => void) {
    this.gl = gl;
    this.brush = brush;
    this.changed = changed;
    this.program = new Program(gl, SKY_VERTEX, SKY_PIXEL, []);
    this.nothing = gl.createVertexArray();
  }

  private get(id: number): WebGLTexture | null {
    const sky = this.all.get(id);
    if (sky === undefined) {
      this.all.set(id, null);
      void this.load(id);
      return null;
    }
    return sky;
  }

  private async load(id: number): Promise<void> {
    try {
      const picture = await loadPicture(`sky/${id}`);
      this.all.set(id, this.makeTexture(picture));
      picture.close();
      this.changed();
    } catch (error) {
      console.warn(`sky ${id}`, error); // It keeps the colour of the mist.
    }
  }

  // The picture has the six sides below each other.
  private makeTexture(picture: ImageBitmap): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    const side = picture.width;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA8, side, side);
    for (let i = 0; i < SIDES; i++) {
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, i * side);
      const target = gl.TEXTURE_CUBE_MAP_POSITIVE_X + i;
      gl.texSubImage2D(target, 0, 0, 0, side, side, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    }
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return texture;
  }

  /** Fills what is still empty. */
  draw(id: number | null, common: Readonly<Record<string, Uniform>>): void {
    const { gl, program } = this;
    const sky = id === null ? null : this.get(id);
    program.use();
    program.setAll(common);
    this.brush.useTexture(UNITS.sky, gl.TEXTURE_CUBE_MAP, sky);
    program.unit("sky", UNITS.sky);
    program.set("has", sky === null ? 0 : 1);
    gl.bindVertexArray(this.nothing);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
