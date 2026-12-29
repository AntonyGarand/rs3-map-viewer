// The options of the map, which the browser keeps for the next time.

import { boolean, object, optional, parse, picklist, string } from "valibot";
import type { InferOutput } from "valibot";

import { find } from "../page.ts";
import type { MapStage } from "./stage.ts";

const NAME = "map options";
const ALL_FLOORS = 3;

/** For how many tiles there are good squares. */
const DETAIL = { low: 12, middle: 44, high: 90 } as const;
const Detail = picklist(["low", "middle", "high"]);

const KeptSchema = object({
  distance: optional(string()),
  detail: optional(Detail),
  people: optional(boolean()),
  names: optional(boolean()),
});
type Kept = InferOutput<typeof KeptSchema>;

/** Null when nothing was kept, or when that is not allowed. */
function readKept(): Kept | null {
  try {
    const text = localStorage.getItem(NAME);
    return text === null ? null : parse(KeptSchema, JSON.parse(text));
  } catch {
    return null;
  }
}

export class Settings {
  private readonly stage: MapStage;
  private readonly floor = find("floor", HTMLSelectElement);
  private readonly distance = find("distance", HTMLInputElement);
  private readonly detail = find("detail", HTMLSelectElement);
  private readonly people = find("people", HTMLInputElement);
  private readonly names = find("names", HTMLInputElement);

  constructor(stage: MapStage, isSmall: boolean) {
    this.stage = stage;
    const kept = readKept();
    this.distance.value = kept?.distance ?? String(stage.options.distance);
    this.detail.value = kept?.detail ?? (isSmall ? "low" : "middle");
    this.people.checked = kept?.people ?? true;
    this.names.checked = kept?.names ?? true;
    this.apply();
    for (const control of [this.distance, this.detail, this.people, this.names]) {
      control.addEventListener("input", () => {
        this.apply();
        this.keep();
      });
    }
    this.floor.addEventListener("change", () => {
      stage.options.top = Number(this.floor.value);
    });
  }

  /** Upper floors and roofs would hide someone inside a house. */
  showLevel(level: number): void {
    const top = level > 0 ? level : ALL_FLOORS;
    this.floor.value = String(top);
    this.stage.options.top = top;
  }

  private apply(): void {
    const { options } = this.stage;
    options.distance = Number(this.distance.value);
    options.detail = DETAIL[parse(Detail, this.detail.value)];
    options.people = this.people.checked;
    options.names = this.names.checked;
    find("distance-value", HTMLOutputElement).textContent = `${this.distance.value} tiles`;
  }

  private keep(): void {
    const kept: Kept = {
      distance: this.distance.value,
      detail: parse(Detail, this.detail.value),
      people: this.people.checked,
      names: this.names.checked,
    };
    try {
      localStorage.setItem(NAME, JSON.stringify(kept));
    } catch {
      // It is not allowed: they are good for this visit.
    }
  }
}
