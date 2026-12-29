// Plays a replay: the picture, the time and the buttons for both.

import { find, hasModifier, isFor } from "../page.ts";
import { ActionList } from "./actions.ts";
import { formatTime, TICKS_PER_SECOND } from "./clip.ts";
import type { Clip } from "./clip.ts";
import { loadOutfits, Stage } from "./stage.ts";

const SKIP = 5 * TICKS_PER_SECOND;
/** Degrees for each press of a key, and how much it zooms. */
const TURN = 15;
const ZOOM = 1.2;
/** A tab in the background stops drawing: it does not jump ahead by more seconds afterwards. */
const LONGEST = 0.25;

export class Player {
  private readonly stage: Stage;
  private readonly actions: ActionList;
  private readonly viewer = find("viewer", HTMLDivElement);
  private readonly loading = find("loading", HTMLParagraphElement);
  private readonly playButton = find("play", HTMLButtonElement);
  private readonly timeline = find("time", HTMLInputElement);
  private readonly clock = find("clock", HTMLSpanElement);
  private readonly speed = find("speed", HTMLSelectElement);
  private readonly loop = find("loop", HTMLInputElement);
  private readonly follow = find("follow", HTMLInputElement);
  private readonly outfit = find("outfit", HTMLSelectElement);
  private readonly body = find("body", HTMLSelectElement);
  private readonly keys: ReadonlyMap<string, () => void>;
  private duration = 0;
  private time = 0;
  private isPlaying = false;
  private previous = 0;

  constructor() {
    const canvas = find("canvas", HTMLCanvasElement);
    this.stage = new Stage(canvas, find("stage", HTMLDivElement), find("labels", HTMLDivElement));
    this.actions = new ActionList((time) => {
      this.seek(time);
    });
    this.keys = this.makeKeys();
    this.listen();
    requestAnimationFrame(this.frame);
  }

  open(clip: Clip, startAt: number): void {
    this.duration = clip.duration;
    this.timeline.max = String(clip.duration);
    this.follow.checked = true;
    this.actions.show(clip);
    this.stage.resize();
    this.stage.setClip(clip);
    this.seek(startAt);
  }

  play(isPlaying: boolean): void {
    this.isPlaying = isPlaying;
    this.playButton.textContent = isPlaying ? "Pause" : "Play";
  }

  /** Fails when the game world cannot be reached. */
  async listOutfits(): Promise<void> {
    const outfits = await loadOutfits();
    this.outfit.replaceChildren(...outfits.map((name, i) => new Option(name, String(i))));
    find("look", HTMLDivElement).hidden = false;
  }

  private makeKeys(): ReadonlyMap<string, () => void> {
    const { stage } = this;
    const closer = (): void => {
      stage.zoom(1 / ZOOM);
    };
    return new Map([
      ["ArrowLeft", this.skipBack],
      ["ArrowRight", this.skipAhead],
      [
        "q",
        (): void => {
          stage.turn(-TURN);
        },
      ],
      [
        "e",
        (): void => {
          stage.turn(TURN);
        },
      ],
      ["+", closer],
      ["=", closer],
      [
        "-",
        (): void => {
          stage.zoom(ZOOM);
        },
      ],
    ]);
  }

  private listen(): void {
    const { stage } = this;
    this.playButton.addEventListener("click", () => {
      this.toggle();
    });
    find("backward", HTMLButtonElement).addEventListener("click", this.skipBack);
    find("forward", HTMLButtonElement).addEventListener("click", this.skipAhead);
    find("reset", HTMLButtonElement).addEventListener("click", () => {
      stage.resetView();
    });
    this.timeline.addEventListener("input", () => {
      this.seek(Number(this.timeline.value));
    });
    this.follow.addEventListener("change", () => {
      stage.setFollow(this.follow.checked);
    });
    for (const choice of [this.outfit, this.body]) {
      choice.addEventListener("change", () => {
        stage.setOutfit(`${this.outfit.value}/${this.body.value}`);
      });
    }
    addEventListener("keydown", (event) => {
      if (this.viewer.hidden === false && !hasModifier(event) && !isFor(event, "select")) {
        this.press(event);
      }
    });
  }

  private press(event: KeyboardEvent): void {
    // Space already presses a focused button and ticks a focused box.
    if (event.key === " " && !isFor(event, "button, a, input[type=checkbox]")) {
      event.preventDefault();
      this.toggle();
      return;
    }
    const action = this.keys.get(event.key);
    if (action !== undefined) {
      event.preventDefault();
      action();
    }
  }

  private readonly skipBack = (): void => {
    this.seek(this.time - SKIP);
  };
  private readonly skipAhead = (): void => {
    this.seek(this.time + SKIP);
  };

  private toggle(): void {
    if (!this.isPlaying && this.time >= this.duration) {
      this.seek(0); // Play at the end starts over.
    }
    this.play(!this.isPlaying);
  }

  private seek(time: number): void {
    this.time = Math.min(this.duration, Math.max(0, time));
    this.stage.show(this.time);
    this.timeline.value = String(this.time);
    const [now, end] = [formatTime(this.time), formatTime(this.duration)];
    const clock = `${now} / ${end}`;
    if (this.clock.textContent !== clock) {
      this.clock.textContent = clock;
      this.timeline.setAttribute("aria-valuetext", `${now} of ${end}`);
    }
    this.actions.mark(this.time);
  }

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const seconds = Math.min(LONGEST, (now - this.previous) / 1000);
    this.previous = now;
    if (this.viewer.hidden !== false) {
      return;
    }
    // Like a film, it waits while the place is still loading.
    const isLoading = this.stage.isLoading();
    this.loading.hidden = !isLoading;
    if (this.isPlaying && !isLoading) {
      this.advance(seconds * TICKS_PER_SECOND * Number(this.speed.value));
    }
    this.stage.draw();
  };

  private advance(ticks: number): void {
    const next = this.time + ticks;
    if (next < this.duration) {
      this.seek(next);
    } else if (this.loop.checked) {
      this.seek(0);
    } else {
      this.seek(this.duration);
      this.play(false);
    }
  }
}
