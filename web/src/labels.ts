// Names and events, written over the 3D picture as normal page text.

import { dot, minus } from "./world/vectors.ts";
import type { Vec3 } from "./world/vectors.ts";
import type { Eye } from "./world/view.ts";

/** Labels nearer than this are behind the eye, or too close. */
const NEAREST = 50;
/** About the width of a letter and the height of a line. */
const LETTER = 7.2;
const LINE = 15;

interface Label {
  readonly text: string;
  readonly position: Vec3;
  /** The class of the element. */
  readonly kind: string;
  /** How many pixels higher. */
  readonly lift?: number;
  /** Left out when it would cover another one. */
  readonly isOptional?: boolean;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly half: number;
}

export class Labels {
  private readonly container: HTMLElement;
  private readonly pool: HTMLElement[] = [];
  private boxes: Box[] = [];
  private view: Eye | null = null;
  private width = 0;
  private height = 0;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  begin(view: Eye): void {
    this.view = view;
    this.width = this.container.clientWidth;
    this.height = this.container.clientHeight;
    this.boxes = [];
  }

  add({ text, position, kind, lift = 0, isOptional = false }: Label): void {
    const place = this.placeOf(position);
    if (place === null) {
      return;
    }
    const box = { x: place.x, y: place.y - lift, half: (text.length * LETTER) / 2 + 4 };
    const covers = ({ x, y, half }: Box): boolean =>
      Math.abs(x - box.x) < half + box.half && Math.abs(y - box.y) < LINE;
    if (isOptional && this.boxes.some(covers)) {
      return;
    }
    const element = this.pool[this.boxes.length] ?? this.addElement();
    this.boxes.push(box);
    if (element.textContent !== text) {
      element.textContent = text;
    }
    element.className = kind;
    element.style.transform = `translate(${box.x}px, ${box.y}px) translate(-50%, -100%)`;
    element.hidden = false;
  }

  finish(): void {
    for (const element of this.pool.slice(this.boxes.length)) {
      element.hidden = true;
    }
  }

  private addElement(): HTMLElement {
    const element = document.createElement("span");
    this.container.append(element);
    this.pool.push(element);
    return element;
  }

  // In pixels, or null outside the picture.
  private placeOf(position: Vec3): { x: number; y: number } | null {
    if (this.view === null) {
      return null;
    }
    const { eye, axes, lens } = this.view;
    const way = minus(position, eye);
    const deep = dot(way, axes[0]);
    const across = (dot(way, axes[1]) * lens[0]) / deep;
    const high = (dot(way, axes[2]) * lens[1]) / deep;
    if (deep < NEAREST || Math.abs(across) > 1.1 || Math.abs(high) > 1.1) {
      return null;
    }
    return {
      x: Math.round(((across + 1) / 2) * this.width),
      y: Math.round(((1 - high) / 2) * this.height),
    };
  }
}
