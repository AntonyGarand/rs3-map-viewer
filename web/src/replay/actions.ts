// The list of what the player did, and the marks for it on the timeline.

import { find, makeButton, makeItem, makeText } from "../page.ts";
import { formatTime } from "./clip.ts";
import type { Clip, ClipEvent } from "./clip.ts";

interface Action {
  readonly t: number;
  readonly button: HTMLButtonElement;
}

function classOf({ kind }: ClipEvent): string {
  return kind === "xp" || kind === "item" ? kind : "";
}

function makeTick(event: ClipEvent, duration: number): HTMLElement {
  const tick = document.createElement("i");
  tick.className = classOf(event);
  tick.style.left = `${(event.t / duration) * 100}%`;
  return tick;
}

export class ActionList {
  private readonly list = find("actions", HTMLOListElement);
  private readonly none = find("no-actions", HTMLParagraphElement);
  private readonly ticks = find("ticks", HTMLDivElement);
  private readonly chosen: (time: number) => void;
  private actions: readonly Action[] = [];
  private current: HTMLButtonElement | null = null;

  constructor(chosen: (time: number) => void) {
    this.chosen = chosen;
  }

  show({ events, duration }: Clip): void {
    const shown = events.filter(({ kind }) => kind !== "walk");
    this.actions = shown.map((event) => ({ t: event.t, button: this.makeAction(event) }));
    this.current = null;
    this.list.replaceChildren(...this.actions.map(({ button }) => makeItem(button)));
    this.list.hidden = shown.length === 0;
    this.none.hidden = shown.length > 0;
    this.ticks.replaceChildren(...shown.map((event) => makeTick(event, duration)));
  }

  private makeAction(event: ClipEvent): HTMLButtonElement {
    const what = makeText("span", event.text);
    what.className = classOf(event);
    const button = makeButton(makeText("time", formatTime(event.t)), what);
    button.addEventListener("click", () => {
      this.chosen(event.t);
    });
    return button;
  }

  /** Marks the last action before a time. */
  mark(time: number): void {
    const button = this.actions.findLast(({ t }) => t <= time)?.button ?? null;
    if (button === this.current) {
      return;
    }
    this.current?.removeAttribute("aria-current");
    this.current = button;
    if (button !== null) {
      button.setAttribute("aria-current", "true");
      this.scrollTo(button);
    }
  }

  // Scrolls only the list. scrollIntoView() would move the page on a phone.
  private scrollTo({ offsetTop: top, offsetHeight: height }: HTMLElement): void {
    const { list } = this;
    if (top < list.scrollTop) {
      list.scrollTop = top;
    } else if (top + height > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + height - list.clientHeight;
    }
  }
}
