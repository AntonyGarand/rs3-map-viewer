// The map of the whole world: drag, zoom, and click where you want to go.

import { followFingers } from "../fingers.ts";
import { clamp, toRadians } from "../numbers.ts";
import { loadPicture } from "../world/assets.ts";
import type { Town } from "../world/formats.ts";
import { SIDE } from "../world/units.ts";
import type { Vec2 } from "../world/vectors.ts";
import { TALL, WIDE } from "./link.ts";
import type { Tile } from "./link.ts";

/** Pixels along the side of a picture, which shows one map square at zoom 0. */
const PICTURE = 256;
/** The pictures with the most squares: 16 by 16. */
const COARSEST = 4;
/** Pixels for a tile. */
const NEAREST = 8;
const FARTHEST = 0.06;
const LUMBRIDGE: Vec2 = [3222, 3218];
/** How much a key zooms, and by how many pixels it moves. */
const KEY_ZOOM = 1.4;
const KEY_STEP = 80;
/** Pixels between names. */
const MARGIN = 80;
const LINE = 16;
const ARROW: readonly Vec2[] = [
  [0, -11],
  [8, 9],
  [0, 4],
  [-8, 9],
];

/** Where the camera is, and where it looks in degrees. */
interface Here extends Tile {
  readonly yaw: number;
}
/** The part of the world on the screen, in tiles. */
interface Part {
  readonly west: number;
  readonly north: number;
  readonly east: number;
  readonly south: number;
}

// The names of small places are only there from nearby.
function smallestTown(scale: number): number {
  if (scale > 2) {
    return 0;
  }
  return scale > 0.45 ? 1 : 2;
}

export class WorldMap {
  towns: readonly Town[] = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly chosen: (tile: Tile) => void;
  /** Null while a picture is loading, or when there is none. */
  private readonly pictures = new Map<string, ImageBitmap | null>();
  private scale = 1.2;
  private middle: Vec2 = LUMBRIDGE;
  private here: Here | null = null;
  private isPlanned = false;

  constructor(canvas: HTMLCanvasElement, chosen: (tile: Tile) => void) {
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("no 2D graphics");
    }
    this.canvas = canvas;
    this.context = context;
    this.chosen = chosen;
    new ResizeObserver(() => {
      this.draw();
    }).observe(canvas);
    this.listen();
  }

  private listen(): void {
    const { canvas } = this;
    followFingers(canvas, {
      dragged: ({ before, after }) => {
        this.move(
          (before.middle[0] - after.middle[0]) / this.scale,
          (after.middle[1] - before.middle[1]) / this.scale,
        );
        if (before.apart > 0) {
          this.zoom(after.apart / before.apart, after.middle);
        }
      },
      tapped: (event) => {
        this.choose(this.tileAt([event.offsetX, event.offsetY]));
      },
    });
    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoom(Math.exp(-clamp(event.deltaY, -100, 100) * 0.003), [
          event.offsetX,
          event.offsetY,
        ]);
      },
      { passive: false },
    );
    canvas.addEventListener("keydown", (event) => {
      if (this.press(event.key)) {
        event.preventDefault();
      }
    });
  }

  // False for keys without a meaning.
  private press(key: string): boolean {
    const step = KEY_STEP / this.scale;
    switch (key) {
      case "ArrowLeft": {
        this.move(-step, 0);
        return true;
      }
      case "ArrowRight": {
        this.move(step, 0);
        return true;
      }
      case "ArrowUp": {
        this.move(0, step);
        return true;
      }
      case "ArrowDown": {
        this.move(0, -step);
        return true;
      }
      case "+":
      case "=": {
        this.zoom(KEY_ZOOM);
        return true;
      }
      case "-": {
        this.zoom(1 / KEY_ZOOM);
        return true;
      }
      case "Enter": {
        this.choose(this.middle);
        return true;
      }
      default: {
        return false;
      }
    }
  }

  private choose([x, z]: Vec2): void {
    this.chosen({ x: Math.floor(x), z: Math.floor(z) });
  }

  private get center(): Vec2 {
    return [this.canvas.clientWidth / 2, this.canvas.clientHeight / 2];
  }

  private tileAt([x, y]: Vec2): Vec2 {
    const [cx, cy] = this.center;
    return [this.middle[0] + (x - cx) / this.scale, this.middle[1] - (y - cy) / this.scale];
  }

  private move(east: number, north: number): void {
    this.middle = [clamp(this.middle[0] + east, 0, WIDE), clamp(this.middle[1] + north, 0, TALL)];
    this.draw();
  }

  /** Keeps the place under the pointer where it is. */
  zoom(factor: number, pointer: Vec2 = this.center): void {
    const before = this.tileAt(pointer);
    this.scale = clamp(this.scale * factor, FARTHEST, NEAREST);
    const after = this.tileAt(pointer);
    this.move(before[0] - after[0], before[1] - after[1]);
  }

  show(here: Here): void {
    this.here = here;
    this.middle = [here.x, here.z];
    this.draw();
  }

  private picture(key: string): ImageBitmap | null {
    const picture = this.pictures.get(key);
    if (picture === undefined) {
      this.pictures.set(key, null);
      void this.load(key);
      return null;
    }
    return picture;
  }

  private async load(key: string): Promise<void> {
    try {
      this.pictures.set(key, await loadPicture(key, { premultiplyAlpha: "default" }));
      this.draw();
    } catch {
      // There is no picture of the sea around the world.
    }
  }

  /** Draws with the next picture of the screen. */
  private draw(): void {
    if (this.isPlanned) {
      return;
    }
    this.isPlanned = true;
    requestAnimationFrame(() => {
      this.isPlanned = false;
      this.paint();
    });
  }

  // Returns how many pixels of the screen are one of the page.
  private resize(): number {
    const { canvas } = this;
    const fine = Math.min(devicePixelRatio, 2);
    const [width, height] = [
      Math.round(canvas.clientWidth * fine),
      Math.round(canvas.clientHeight * fine),
    ];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    return fine;
  }

  private paint(): void {
    const { canvas, context, here, scale } = this;
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth === 0) {
      return;
    }
    const fine = this.resize();
    context.setTransform(fine, 0, 0, fine, 0, 0);
    context.fillStyle = "#0d1117";
    context.fillRect(0, 0, clientWidth, clientHeight);
    const [west, north] = this.tileAt([0, 0]);
    const [east, south] = this.tileAt([clientWidth, clientHeight]);
    const part = { west, north, east, south };
    // Coarse pictures first, as they are there sooner; finer ones cover them.
    const best = Math.floor(Math.log2(PICTURE / SIDE / (scale * fine)) + 0.35);
    for (const zoom of new Set([COARSEST, clamp(best, 0, COARSEST)])) {
      this.paintPictures(zoom, part);
    }
    this.paintNames(part);
    if (here !== null) {
      this.paintArrow((here.x - west) * scale, (north - here.z) * scale, toRadians(here.yaw));
    }
  }

  private paintPictures(zoom: number, { west, north, east, south }: Part): void {
    const { context, scale } = this;
    const side = SIDE * 2 ** zoom;
    context.imageSmoothingEnabled = side * scale < PICTURE * 2;
    const lastX = Math.min(WIDE / side - 1, east / side);
    const lastZ = Math.min(TALL / side - 1, north / side);
    for (let x = Math.max(0, Math.floor(west / side)); x <= lastX; x++) {
      for (let z = Math.max(0, Math.floor(south / side)); z <= lastZ; z++) {
        const picture = this.picture(`map/${zoom}/${x}_${z}`);
        if (picture !== null) {
          const left = Math.round((x * side - west) * scale);
          const right = Math.round(((x + 1) * side - west) * scale);
          const top = Math.round((north - (z + 1) * side) * scale);
          const bottom = Math.round((north - z * side) * scale);
          context.drawImage(picture, left, top, right - left, bottom - top);
        }
      }
    }
  }

  private paintNames({ west, north, east, south }: Part): void {
    const { context, scale } = this;
    const least = smallestTown(scale);
    const taken: Array<{ x: number; y: number; half: number }> = [];
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    const margin = MARGIN / scale;
    for (const [name, tx, tz, size] of this.towns) {
      const isThere =
        tx > west - margin && tx < east + margin && tz > south - margin && tz < north + margin;
      if (size >= least && isThere) {
        const [x, y] = [(tx - west) * scale, (north - tz) * scale];
        context.font = `600 ${11 + size * 2}px system-ui, sans-serif`;
        const half = context.measureText(name).width / 2 + 3;
        if (
          !taken.some(
            (other) => Math.abs(other.x - x) < other.half + half && Math.abs(other.y - y) < LINE,
          )
        ) {
          taken.push({ x, y, half });
          context.lineWidth = 3;
          context.strokeStyle = "#000c";
          context.strokeText(name, x, y);
          context.fillStyle = size > 0 ? "#ffe9b8" : "#fff";
          context.fillText(name, x, y);
        }
      }
    }
  }

  private paintArrow(x: number, y: number, turn: number): void {
    const { context } = this;
    context.save();
    context.translate(x, y);
    context.rotate(turn);
    context.beginPath();
    for (const point of ARROW) {
      context.lineTo(...point);
    }
    context.closePath();
    context.fillStyle = "#4fc3f7";
    context.strokeStyle = "#062433";
    context.lineWidth = 2;
    context.stroke();
    context.fill();
    context.restore();
  }
}
