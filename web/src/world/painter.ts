// Marks on the ground, and the floor of places without a map.

import type { Brush } from "./brush.ts";
import { Program } from "./gl.ts";
import type { Uniform } from "./gl.ts";
import { PAINT_PIXEL, PAINT_VERTEX } from "./shaders.ts";
import { minus } from "./vectors.ts";
import type { Paint } from "./view.ts";

const NUMBERS = 7; // Of a corner: place and colour.

export class Painter {
  private readonly gl: WebGL2RenderingContext;
  private readonly brush: Brush;
  private readonly program: Program;
  private readonly array: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;

  constructor(gl: WebGL2RenderingContext, brush: Brush) {
    this.gl = gl;
    this.brush = brush;
    this.program = new Program(gl, PAINT_VERTEX, PAINT_PIXEL, ["pos", "colour"]);
    this.array = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, NUMBERS * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, NUMBERS * 4, 12);
    gl.bindVertexArray(null);
  }

  draw(paints: readonly Paint[], common: Readonly<Record<string, Uniform>>): void {
    if (paints.length === 0) {
      return;
    }
    const { gl, program } = this;
    program.use();
    program.setAll(common);
    gl.bindVertexArray(this.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const { data, place, isFloor } of paints) {
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
      program.set("rel", minus(place, this.brush.centre));
      program.set("tiles", isFloor ? 1 : 0);
      gl.depthMask(isFloor);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / NUMBERS);
    }
    gl.depthMask(false);
  }
}
