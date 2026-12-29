// The page: opening replays, and going from the start to the viewer and back.

import { find, makeButton, makeItem, makeText, say, wantsLessMotion } from "../page.ts";
import { decodeClip, formatTime } from "./clip.ts";
import type { Clip } from "./clip.ts";
import { openAddress, openFile } from "./opening.ts";
import type { Library, Recording } from "./opening.ts";
import type { Player } from "./player.ts";
import { copyLink, copyText, saveFile } from "./sharing.ts";

const PAGE_TITLE = document.title;

/** The replay on the screen. */
interface Opened extends Recording {
  /** Its name, when it came from this website. */
  readonly id: string | null;
}

function describe({ date, duration }: Clip): string {
  return [date, formatTime(duration)].filter((text) => text !== "").join(" · ");
}

function tell(message: string): void {
  // Longer messages stay longer.
  say(message, 3000 + message.length * 60);
}

/** Does something, and tells if it fails. */
async function attempt(action: () => Promise<void>): Promise<void> {
  say("");
  try {
    await action();
  } catch (error) {
    console.warn(error);
    tell(error instanceof Error ? error.message : String(error));
  }
}

// The address must not name another replay than the one on screen.
function forgetAddress(): void {
  history.replaceState(null, "", location.pathname);
}

async function listOutfits(player: Player): Promise<void> {
  await attempt(async () => {
    try {
      await player.listOutfits();
    } catch (error) {
      const reason =
        "The game world cannot be reached right now, so this shows only the way that was walked.";
      throw new Error(reason, { cause: error });
    }
  });
}

class Page {
  private readonly home = find("home", HTMLDivElement);
  private readonly viewer = find("viewer", HTMLDivElement);
  private readonly back = find("back", HTMLButtonElement);
  private readonly title = find("title", HTMLHeadingElement);
  private readonly list = find("recording-list", HTMLUListElement);
  private readonly file = find("file", HTMLInputElement);
  private readonly drop = find("drop", HTMLDivElement);
  /** Made when the first replay opens. */
  private player: Player | null = null;
  private opened: Opened | null = null;

  constructor() {
    this.listenToFiles();
    this.listenToButtons();
    addEventListener("hashchange", () => {
      void this.openLinked();
    });
  }

  async openLinked(): Promise<void> {
    await attempt(async () => {
      const linked = await openAddress(location);
      if (linked !== null) {
        const { text, id, startAt } = linked;
        await this.open({ text, clip: decodeClip(text), id }, startAt);
      }
    });
  }

  private listenToFiles(): void {
    const open = (file: File | undefined): void => {
      if (file !== undefined) {
        void attempt(async () => this.openFile(file));
      }
    };
    this.file.addEventListener("change", () => {
      open(this.file.files?.[0]);
      this.file.value = ""; // The same file can be chosen again, after a new recording.
    });
    addEventListener("dragover", (event) => {
      event.preventDefault();
      this.drop.classList.add("over");
    });
    addEventListener("dragleave", (event) => {
      if (event.relatedTarget === null) {
        this.drop.classList.remove("over");
      }
    });
    addEventListener("drop", (event) => {
      event.preventDefault();
      this.drop.classList.remove("over");
      open(event.dataTransfer?.files[0]);
    });
  }

  private listenToButtons(): void {
    this.back.addEventListener("click", () => {
      this.goHome();
      forgetAddress();
      this.home.querySelector("h1")?.focus();
    });
    find("link", HTMLButtonElement).addEventListener("click", () => {
      void attempt(async () => {
        if (this.opened !== null) {
          tell(await copyLink(this.opened.text, this.opened.id));
        }
      });
    });
    find("save", HTMLButtonElement).addEventListener("click", () => {
      if (this.opened !== null) {
        saveFile(this.opened.text, this.opened.clip.title);
      }
    });
    for (const button of document.querySelectorAll(".copy")) {
      const path = button.parentElement?.querySelector("code")?.textContent ?? "";
      button.addEventListener("click", () => {
        void attempt(async () => {
          await copyText(path);
          tell("Location copied.");
        });
      });
    }
  }

  private async openFile(file: File): Promise<void> {
    const content = await openFile(file);
    if (typeof content === "string") {
      await this.open({ text: content, clip: decodeClip(content), id: null });
    } else {
      this.showLibrary(content);
    }
    forgetAddress();
  }

  private showLibrary({ recordings, damaged }: Library): void {
    const buttons = recordings.map((recording) => {
      const button = makeButton(recording.clip.title, makeText("small", describe(recording.clip)));
      button.addEventListener("click", () => {
        void attempt(async () => {
          await this.open({ ...recording, id: null });
          forgetAddress();
        });
      });
      return button;
    });
    this.list.replaceChildren(...buttons.map((button) => makeItem(button)));
    find("recordings", HTMLElement).hidden = false;
    this.goHome();
    buttons.at(0)?.focus();
    if (damaged > 0) {
      tell(`${damaged} of the recordings could not be read.`);
    }
  }

  // The 3D graphics are only loaded when somebody needs them.
  private async makePlayer(): Promise<Player> {
    const { Player: Kind } = await import("./player.ts");
    try {
      this.player ??= new Kind();
    } catch (error) {
      console.error(error);
      throw new Error("Your browser could not start 3D graphics (WebGL), which replays need.", {
        cause: error,
      });
    }
    return this.player;
  }

  private async open(replay: Opened, startAt = 0): Promise<void> {
    const isFirst = this.player === null;
    const player = await this.makePlayer();
    if (isFirst) {
      void listOutfits(player);
    }
    const { clip } = replay;
    this.opened = replay;
    this.home.hidden = true;
    this.viewer.hidden = false;
    this.back.hidden = false;
    this.title.textContent = clip.title;
    find("details", HTMLParagraphElement).textContent = describe(clip);
    document.title = `${clip.title} – ${PAGE_TITLE}`;
    player.open(clip, startAt);
    // People who asked for less motion start the replay themselves.
    player.play(!wantsLessMotion().matches);
    // The button that was pressed is gone now: keyboards and screen readers go on here.
    this.title.focus({ preventScroll: true });
    scrollTo(0, 0);
  }

  private goHome(): void {
    this.player?.play(false);
    this.viewer.hidden = true;
    this.back.hidden = true;
    this.home.hidden = false;
    document.title = PAGE_TITLE;
  }
}

await new Page().openLinked();
