// Small helpers around WebGL 2.

import type { Vec2, Vec3, Vec4 } from "./vectors.ts";

export type Uniform = Vec2 | Vec3 | Vec4 | number;

export function openContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext("webgl2", {
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  if (gl === null) {
    throw new Error("no WebGL2");
  }
  return gl;
}

export class Program {
  private readonly gl: WebGL2RenderingContext;
  private readonly id: WebGLProgram;
  private readonly uniforms = new Map<string, WebGLUniformLocation>();

  constructor(
    gl: WebGL2RenderingContext,
    vertex: string,
    fragment: string,
    attributes: readonly string[],
  ) {
    this.gl = gl;
    this.id = gl.createProgram();
    const shaders = [
      this.compile(gl.VERTEX_SHADER, vertex),
      this.compile(gl.FRAGMENT_SHADER, fragment),
    ];
    for (const [i, name] of attributes.entries()) {
      gl.bindAttribLocation(this.id, i, name);
    }
    gl.linkProgram(this.id);
    if (gl.getProgramParameter(this.id, gl.LINK_STATUS) !== true && !gl.isContextLost()) {
      const reasons = [
        ...shaders.map((shader) => gl.getShaderInfoLog(shader)),
        gl.getProgramInfoLog(this.id),
      ];
      throw new Error(reasons.join("\n"));
    }
    this.findUniforms();
  }

  private compile(kind: number, text: string): WebGLShader {
    const { gl } = this;
    const shader = gl.createShader(kind);
    if (shader === null) {
      throw new Error("no shader");
    }
    gl.shaderSource(
      shader,
      `#version 300 es\nprecision highp float; precision highp int;\n${text}`,
    );
    gl.compileShader(shader);
    gl.attachShader(this.id, shader);
    return shader;
  }

  private findUniforms(): void {
    const { gl } = this;
    const count = Number(gl.getProgramParameter(this.id, gl.ACTIVE_UNIFORMS));
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(this.id, i)?.name ?? "";
      const at = gl.getUniformLocation(this.id, name);
      if (at !== null) {
        this.uniforms.set(name, at);
      }
    }
  }

  use(): void {
    this.gl.useProgram(this.id);
  }

  /** Names that the shader does not use are left out. */
  set(name: string, value: Uniform): void {
    const { gl } = this;
    const at = this.uniforms.get(name);
    if (at === undefined) {
      return;
    }
    if (typeof value === "number") {
      gl.uniform1f(at, value);
    } else if (value.length === 2) {
      gl.uniform2f(at, ...value);
    } else if (value.length === 3) {
      gl.uniform3f(at, ...value);
    } else {
      gl.uniform4f(at, ...value);
    }
  }

  setAll(values: Readonly<Record<string, Uniform>>): void {
    for (const [name, value] of Object.entries(values)) {
      this.set(name, value);
    }
  }

  /** Tells which texture unit a name reads. */
  unit(name: string, number: number): void {
    const at = this.uniforms.get(name);
    if (at !== undefined) {
      this.gl.uniform1i(at, number);
    }
  }
}

export function makeBuffer(
  gl: WebGL2RenderingContext,
  kind: number,
  data: ArrayBuffer,
): WebGLBuffer {
  const buffer = gl.createBuffer();
  gl.bindBuffer(kind, buffer);
  gl.bufferData(kind, data, gl.STATIC_DRAW);
  return buffer;
}

/** A texture that is read by place, without any smoothing. Four numbers of 32 or 16 bits for each place. */
export function makeTable(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  data: Float32Array | Uint16Array,
): WebGLTexture {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  const [internal, type] =
    data instanceof Float32Array ? [gl.RGBA32F, gl.FLOAT] : [gl.RGBA16F, gl.HALF_FLOAT];
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, gl.RGBA, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return texture;
}
