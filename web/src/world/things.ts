// Which objects are in a picture, and the matrices of all places where they stand.

import type { Spot } from "./formats.ts";
import type { Square, Thing } from "./squares.ts";
import { minus, plus } from "./vectors.ts";
import type { Vec3 } from "./vectors.ts";
import type { Sight } from "./view.ts";

const NUMBERS = 12; // Of a matrix.
const BYTES = NUMBERS * 4;
const FIRST_ROOM = 1024;

/** Places of the matrix in the shaders, see INPUTS in shaders.ts. */
const ROWS = [5, 6, 7] as const;

/** One kind of object in one square, wherever it is in the picture. */
export interface Draw {
  readonly square: Square;
  readonly thing: Thing;
  /** How far away the nearest is. */
  readonly near: number;
  /** Where its matrices start, and how many there are. */
  readonly first: number;
  readonly count: number;
}
export interface Found {
  readonly square: Square;
  readonly spot: Spot;
}

export class Things {
  private readonly gl: WebGL2RenderingContext;
  private readonly buffer: WebGLBuffer;
  private matrices = new Float32Array(NUMBERS * FIRST_ROOM);
  private count = 0;
  /** What stands at each of the matrices. */
  private found: Found[] = [];

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.buffer = gl.createBuffer();
  }

  /** Finds the objects up to a floor that can be seen from the centre. */
  gather(squares: readonly Square[], centre: Vec3, top: number, sight: Sight): Draw[] {
    this.count = 0;
    this.found = [];
    const draws: Draw[] = [];
    for (const square of squares) {
      const from = minus(square.base, centre);
      for (const thing of square.things) {
        const draw = this.add(square, thing, from, top, sight);
        if (draw.count > 0) {
          draws.push(draw);
        }
      }
    }
    this.upload();
    return draws;
  }

  private add(square: Square, thing: Thing, from: Vec3, top: number, sight: Sight): Draw {
    const first = this.count;
    let near = Infinity;
    for (const [i, spot] of thing.spots.entries()) {
      const [level, , x, y, z, radius] = spot;
      const distance = level > top ? null : sight(plus(from, [x, y, z]), radius);
      if (distance !== null) {
        near = Math.min(near, distance);
        const matrix = (thing.first + i) * NUMBERS;
        this.push(square.mats.subarray(matrix, matrix + NUMBERS));
        this.found.push({ square, spot });
      }
    }
    return { square, thing, near, first, count: this.count - first };
  }

  private push(matrices: Float32Array): void {
    const at = this.count * NUMBERS;
    if (at + matrices.length > this.matrices.length) {
      const larger = new Float32Array(Math.max(this.matrices.length * 2, at + matrices.length));
      larger.set(this.matrices);
      this.matrices = larger;
    }
    this.matrices.set(matrices, at);
    this.count += matrices.length / NUMBERS;
  }

  private upload(): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.matrices.subarray(0, this.count * NUMBERS), gl.STREAM_DRAW);
  }

  /** What stands at a matrix of the last gather(). */
  at(matrix: number): Found | null {
    return this.found[matrix] ?? null;
  }

  /** A copy of the matrices, for replace(). */
  copy({ first, count }: Draw): Float32Array {
    return this.matrices.slice(first * NUMBERS, (first + count) * NUMBERS);
  }

  /** Puts copied matrices in the place of the others. */
  replace(kept: ReadonlyArray<{ readonly draw: Draw; readonly matrices: Float32Array }>): Draw[] {
    this.count = 0;
    this.found = [];
    const draws = kept.map(({ draw, matrices }) => {
      const first = this.count;
      this.push(matrices);
      return { ...draw, first };
    });
    this.upload();
    return draws;
  }

  /** The bound mesh is drawn at these matrices, or once where it is. */
  bind(first: number | null): void {
    const { gl } = this;
    if (first !== null) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    }
    for (const [i, place] of ROWS.entries()) {
      if (first === null) {
        gl.disableVertexAttribArray(place);
        gl.vertexAttrib4f(place, i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0);
      } else {
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place, 4, gl.FLOAT, false, BYTES, first * BYTES + i * 16);
        gl.vertexAttribDivisor(place, 1);
      }
    }
  }
}
