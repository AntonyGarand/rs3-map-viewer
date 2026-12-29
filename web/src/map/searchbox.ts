// The dialog to search for places.

import { find, makeButton, makeItem, makeText, say } from "../page.ts";
import { search } from "./places.ts";
import type { Index, Place } from "./places.ts";

const MESSAGE = 4000; // Milliseconds.

function countText(text: string, count: number): string {
  if (text.trim() === "") {
    return "";
  }
  if (count === 0) {
    return "Nothing found.";
  }
  return count === 1 ? "1 result" : `${count} results`;
}

export class SearchBox {
  index: Index = [];
  private readonly dialog = find("search", HTMLDialogElement);
  private readonly query = find("query", HTMLInputElement);
  private readonly results = find("results", HTMLUListElement);
  private readonly count = find("result-count", HTMLParagraphElement);
  private readonly chosen: (place: Place) => void;

  constructor(chosen: (place: Place) => void) {
    this.chosen = chosen;
    this.query.addEventListener("input", () => {
      this.showResults();
    });
    this.query.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        this.buttons.at(0)?.focus();
      }
    });
    this.results.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        this.moveFocus(event.key === "ArrowDown" ? 1 : -1);
      }
    });
    find("search-form", HTMLFormElement).addEventListener("submit", (event) => {
      event.preventDefault();
      this.buttons.at(0)?.click();
    });
  }

  open(): void {
    this.dialog.showModal();
    this.query.select();
  }

  private get buttons(): HTMLButtonElement[] {
    return [...this.results.querySelectorAll("button")];
  }

  private moveFocus(step: number): void {
    const { buttons } = this;
    const { activeElement } = document;
    const current =
      activeElement instanceof HTMLButtonElement ? buttons.indexOf(activeElement) : -1;
    const next = current + step;
    if (next < 0) {
      this.query.focus();
    } else {
      buttons[next]?.focus();
    }
  }

  private showResults(): void {
    const text = this.query.value;
    const places = search(this.index, text);
    this.results.replaceChildren(...places.map((place) => makeItem(this.makeResult(place))));
    this.count.textContent = countText(text, places.length);
  }

  private makeResult(place: Place): HTMLButtonElement {
    const button = makeButton(place.name, makeText("small", place.kind));
    const spots = place.spots ?? [];
    let turn = 0;
    button.addEventListener("click", () => {
      // An NPC in many places: every click on it leads to the next.
      const number = turn % Math.max(1, spots.length);
      const [x, z, level] = spots[number] ?? [place.x, place.z, place.level];
      turn += 1;
      this.chosen({ ...place, x, z, level });
      if (spots.length > 1) {
        say(`Place ${number + 1} of ${spots.length}`, MESSAGE);
      } else {
        this.dialog.close();
      }
    });
    return button;
  }
}
