// Dragging with a mouse or with fingers, for everything that can be moved.

import type { Vec2 } from "./world/vectors.ts";

/** Whoever moves less than so many pixels wants to click. */
const STILL = 6;

/** Where the fingers are: their middle, and how the first two lie. */
interface Grip {
  readonly middle: Vec2;
  readonly apart: number;
  readonly angle: number;
}

export interface Drag {
  readonly event: PointerEvent;
  readonly fingers: number;
  /** One finger, or only the main button of a mouse. */
  readonly isPlain: boolean;
  /** How far the finger moved that moved. */
  readonly by: Vec2;
  readonly before: Grip;
  readonly after: Grip;
}

interface Reactions {
  readonly dragged: (drag: Drag) => void;
  /** Something was clicked or tapped, without dragging. */
  readonly tapped?: (event: PointerEvent) => void;
  readonly pressed?: () => void;
}

function gripOf(fingers: readonly Vec2[]): Grip {
  const [first = [0, 0], second] = fingers;
  if (second === undefined) {
    return { middle: first, apart: 0, angle: 0 };
  }
  const x = fingers.reduce((sum, finger) => sum + finger[0], 0) / fingers.length;
  const y = fingers.reduce((sum, finger) => sum + finger[1], 0) / fingers.length;
  const [across, down] = [second[0] - first[0], second[1] - first[1]];
  return { middle: [x, y], apart: Math.hypot(across, down), angle: Math.atan2(down, across) };
}

/** Calls the reactions when someone uses the element. Places are in pixels from its corner. */
export function followFingers(element: HTMLElement, { dragged, tapped, pressed }: Reactions): void {
  const fingers = new Map<number, Vec2>();
  let moved = 0;
  element.addEventListener("pointerdown", (event) => {
    element.setPointerCapture(event.pointerId);
    pressed?.();
    if (fingers.size === 0) {
      moved = 0;
    }
    fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
  });
  element.addEventListener("pointermove", (event) => {
    const last = fingers.get(event.pointerId);
    if (last === undefined) {
      return;
    }
    const by: Vec2 = [event.offsetX - last[0], event.offsetY - last[1]];
    const before = gripOf([...fingers.values()]);
    fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
    const after = gripOf([...fingers.values()]);
    moved += Math.hypot(...by);
    const isPlain = fingers.size === 1 && event.buttons === 1 && !event.shiftKey;
    dragged({ event, fingers: fingers.size, isPlain, by, before, after });
  });
  element.addEventListener("pointerup", (event) => {
    if (fingers.size === 1 && moved < STILL && event.button === 0) {
      tapped?.(event);
    }
    fingers.delete(event.pointerId);
  });
  element.addEventListener("pointercancel", (event) => {
    fingers.delete(event.pointerId);
  });
}
