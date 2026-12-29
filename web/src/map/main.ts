// The page of the map viewer: buttons, dialogs and the address.

import { prepareDialog } from "../dialogs.ts";
import { find, hasModifier, isFor, isPhone, say } from "../page.ts";
import { assetInfo } from "../world/assets.ts";
import type { Atlas } from "../world/formats.ts";
import { isPosition, readView, writeView } from "./link.ts";
import type { Tile } from "./link.ts";
import { makeIndex, nameOf } from "./places.ts";
import { SearchBox } from "./searchbox.ts";
import { Settings } from "./settings.ts";
import { MapStage } from "./stage.ts";
import type { Found } from "./stage.ts";
import type { WorldMap } from "./worldmap.ts";

const LUMBRIDGE: Tile = { x: 3222, z: 3222 };
const FLOORS = ["", "first floor", "second floor", "third floor"];
const MESSAGE = 4000; // Milliseconds.
/** Milliseconds between changes of the address. */
const ADDRESS = 400;
/** After a pause, time goes on by no more than so many seconds. */
const LONGEST = 0.1;
const ZOOM = 1.6;

const canvas = find("canvas", HTMLCanvasElement);
const found = find("found", HTMLElement);

function showFound(what: Found | null): void {
  found.hidden = what === null;
  if (what === null) {
    return;
  }
  const { name, kind, id, x, z, level } = what;
  const isGround = kind === "Ground";
  const nameless = isGround ? "Ground" : `${kind} without a name`;
  find("found-name", HTMLHeadingElement).textContent = name === "" ? nameless : name;
  const details = [isGround ? "" : `${kind} ${id}`, `tile ${x}, ${z}`, FLOORS[level] ?? ""];
  find("found-details", HTMLParagraphElement).textContent = details
    .filter((text) => text !== "")
    .join(" · ");
}

function onClick(id: string, action: () => void): void {
  find(id, HTMLButtonElement).addEventListener("click", action);
}

class Page {
  private readonly stage: MapStage;
  private readonly settings: Settings;
  private readonly search: SearchBox;
  private readonly world = prepareDialog("world");
  private readonly loading = find("loading", HTMLParagraphElement);
  private readonly where = find("where", HTMLSpanElement);
  private readonly place = find("place", HTMLSpanElement);
  private readonly compass = find("compass", SVGElement);
  private atlas: Atlas | null = null;
  private worldMap: WorldMap | null = null;
  /** When the last picture was drawn, and when the address was changed. */
  private previous = 0;
  private saved = 0;

  constructor(stage: MapStage) {
    this.stage = stage;
    this.settings = new Settings(stage, isPhone());
    prepareDialog("search");
    this.search = new SearchBox((place) => {
      this.travel(place, place.level);
    });
    this.listen();
  }

  /** Shows the world and then loads the names of places. */
  async start(): Promise<void> {
    this.goToAddress();
    addEventListener("hashchange", () => {
      this.goToAddress();
    });
    requestAnimationFrame(this.frame);
    try {
      this.atlas = await this.stage.atlas();
      this.search.index = makeIndex(this.atlas);
      if (this.worldMap !== null) {
        this.worldMap.towns = this.atlas.towns;
      }
    } catch (error) {
      console.warn(error);
      say("The list of places could not be loaded: search does not work.", MESSAGE);
    }
  }

  private listen(): void {
    onClick("open-search", () => {
      this.search.open();
    });
    onClick("open-map", () => {
      void this.openMap();
    });
    onClick("map-in", () => {
      this.worldMap?.zoom(ZOOM);
    });
    onClick("map-out", () => {
      this.worldMap?.zoom(1 / ZOOM);
    });
    onClick("north", () => {
      this.stage.lookNorth();
    });
    onClick("copy", () => {
      void this.copyLink();
    });
    onClick("found-close", () => {
      showFound(null);
    });
    addEventListener("keydown", (event) => {
      if (hasModifier(event) || isFor(event, "input, select, dialog, [popover]")) {
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        this.search.open();
      } else if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        void this.openMap();
      }
    });
  }

  private goToAddress(): void {
    const view = readView(location.hash) ?? LUMBRIDGE;
    if (isPosition(view)) {
      this.stage.place(view);
    } else {
      this.stage.travel(view);
    }
  }

  private travel(tile: Tile, level = 0): void {
    this.settings.showLevel(level);
    showFound(null);
    this.stage.travel(tile, level);
    canvas.focus({ preventScroll: true });
  }

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const passed = Math.min(LONGEST, (now - this.previous) / 1000);
    this.previous = now;
    this.stage.draw(passed);
    this.loading.hidden = !this.stage.isLoading;
    if (now - this.saved >= ADDRESS) {
      this.saved = now;
      this.showPosition();
    }
  };

  private showPosition(): void {
    const { position, isLoading } = this.stage;
    // The address always leads back to this view.
    const address = writeView(position);
    if (!isLoading && location.hash !== address) {
      history.replaceState(null, "", address);
    }
    const tile = { x: Math.floor(position.x), z: Math.floor(position.z) };
    this.where.textContent = `${tile.x}, ${tile.z}`;
    this.place.textContent = this.atlas === null ? "" : nameOf(this.atlas, tile);
    this.compass.style.rotate = `${-position.yaw}deg`;
  }

  private async openMap(): Promise<void> {
    this.world.showModal();
    if (this.worldMap === null) {
      const { WorldMap: Kind } = await import("./worldmap.ts");
      this.worldMap ??= new Kind(find("world-canvas", HTMLCanvasElement), (tile) => {
        this.world.close();
        this.travel(tile);
      });
      this.worldMap.towns = this.atlas?.towns ?? [];
    }
    this.worldMap.show(this.stage.position);
  }

  private async copyLink(): Promise<void> {
    history.replaceState(null, "", writeView(this.stage.position));
    try {
      await navigator.clipboard.writeText(location.href);
      say("Link copied. It leads to exactly this view.", MESSAGE);
    } catch {
      say("Copy the address of this page: it leads to exactly this view.", MESSAGE);
    }
  }
}

function makeStage(): MapStage | null {
  try {
    return new MapStage(canvas, find("labels", HTMLDivElement), showFound);
  } catch (error) {
    console.error(error);
    say("Your browser could not start 3D graphics (WebGL), which the map needs.");
    return null;
  }
}

async function start(): Promise<void> {
  const stage = makeStage();
  if (stage === null) {
    return;
  }
  const page = new Page(stage);
  try {
    await assetInfo();
  } catch {
    say("The game world cannot be reached right now. Try again in a moment.");
    return;
  }
  await page.start();
}

// Links to replays from before there was a map.
if (new URLSearchParams(location.search).has("r") || location.hash.startsWith("#d=")) {
  location.replace(`replay.html${location.search}${location.hash}`);
} else {
  await start();
}
