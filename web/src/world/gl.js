// Small helpers around WebGL2.

export class Program {
  constructor(gl, vertex, fragment, attributes) {
    this.gl = gl;
    this.id = gl.createProgram();
    const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([kind, text]) => {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, `#version 300 es\nprecision highp float; precision highp int;\n${text}`);
      gl.compileShader(shader);
      gl.attachShader(this.id, shader);
      return shader;
    });
    attributes.forEach((name, i) => gl.bindAttribLocation(this.id, i, name));
    gl.linkProgram(this.id);
    if (!gl.getProgramParameter(this.id, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(shaders.map((s) => gl.getShaderInfoLog(s)).join("\n") + gl.getProgramInfoLog(this.id));
    }
    this.uniforms = {};
    const count = gl.getProgramParameter(this.id, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(this.id, i);
      this.uniforms[name] = gl.getUniformLocation(this.id, name);
    }
  }
  use() { this.gl.useProgram(this.id); }
  /** A number, or a list of up to four. Names that the shader does not use are left out. */
  set(name, value) {
    const at = this.uniforms[name];
    if (at === undefined) return;
    if (typeof value === "number") this.gl.uniform1f(at, value);
    else this.gl[`uniform${value.length}fv`](at, value);
  }
  unit(name, number) {
    if (this.uniforms[name] !== undefined) this.gl.uniform1i(this.uniforms[name], number);
  }
}

export function buffer(gl, kind, data) {
  const made = gl.createBuffer();
  gl.bindBuffer(kind, made);
  gl.bufferData(kind, data, gl.STATIC_DRAW);
  return made;
}

/** A texture that is read by place, without any smoothing. */
export function table(gl, internal, width, height, format, type, data) {
  const made = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return made;
}

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const unit = (a) => {
  const length = Math.hypot(...a) || 1;
  return a.map((v) => v / length);
};
