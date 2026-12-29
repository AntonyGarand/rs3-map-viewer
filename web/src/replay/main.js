// The page: opening replays, the playback controls and the action list.

import sqlWasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { decodeClip, formatTime, TICKS_PER_SECOND } from "./clip.js";
import { isDatabase, readRecordings } from "./database.js";
import { MAX_LINK, pack, unpack } from "./link.js";

const $ = (id) => document.getElementById(id);
const PAGE_TITLE = document.title;
const SKIP = 5 * TICKS_PER_SECOND;

let stage = null;      // made when the first replay opens
let clip = null;       // the replay on screen
let text = "";         // the same replay as text, to share or save it
let sharedId = null;   // its name when it came from this website
let time = 0;
let playing = false;
let actionButtons = [];

// Messages -----------------------------------------------------------------

let messageTimer = 0;
function say(message) {
  $("message").textContent = message;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { $("message").textContent = ""; },
    3000 + message.length * 60);
}

async function attempt(action) {
  say("");
  try {
    await action();
  } catch (error) {
    console.warn(error);
    say(error.message);
  }
}

// Opening ------------------------------------------------------------------

async function openFile(file) {
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error("The file could not be read. Close the game and try again.");
  }
  if (isDatabase(bytes)) return openDatabase(bytes);
  const content = new TextDecoder().decode(bytes);
  if (!content.startsWith("RS3REPLAY\t")) {
    throw new Error("There is no replay in this file. Choose PluginData.db or a saved .rs3replay file.");
  }
  await openReplay(content);
  forgetAddress();
}

async function openDatabase(bytes) {
  const { default: initSqlJs } = await import("sql.js");
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl });
  let texts;
  try {
    texts = readRecordings(SQL, bytes);
  } catch (error) {
    console.error(error);
    throw new Error("This database could not be read. Close the game and try again.");
  }

  const recordings = [];
  let damaged = 0;
  for (const recording of texts) {
    try {
      recordings.push({ text: recording, clip: decodeClip(recording) });
    } catch {
      damaged++;
    }
  }
  if (recordings.length === 0) {
    throw new Error(damaged > 0
      ? "The recordings in this file are damaged or were made by another version of the plugin."
      : "There are no recordings in this file yet. Save one in the game first.");
  }
  $("recording-list").replaceChildren(...recordings.map((recording) => {
    const button = document.createElement("button");
    button.type = "button";
    const details = document.createElement("small");
    details.textContent = describe(recording.clip);
    button.append(recording.clip.title, details);
    button.addEventListener("click", () => attempt(async () => {
      await openReplay(recording.text);
      forgetAddress();
    }));
    const item = document.createElement("li");
    item.append(button);
    return item;
  }));
  $("recordings").hidden = false;
  goHome();
  forgetAddress();
  $("recording-list").querySelector("button").focus();
  if (damaged > 0) say(`${damaged} of the recordings could not be read.`);
}

const describe = (some) =>
  [some.date, formatTime(some.duration)].filter(Boolean).join(" · ");

async function openReplay(content, { id = null, startAt = 0 } = {}) {
  const opened = decodeClip(content);
  if (!stage) {
    const { Stage } = await import("./stage.js");
    try {
      stage = new Stage($("canvas"), $("labels"));
    } catch (error) {
      console.error(error);
      throw new Error("Your browser could not start 3D graphics (WebGL), which replays need.");
    }
    requestAnimationFrame(frame);
    attempt(listOutfits);
  }
  clip = opened;
  text = content;
  sharedId = id;

  $("home").hidden = true;
  $("viewer").hidden = false;
  $("back").hidden = false;
  $("title").textContent = clip.title;
  $("details").textContent = describe(clip);
  document.title = `${clip.title} – ${PAGE_TITLE}`;
  $("time").max = clip.duration;
  $("follow").checked = true;
  showActions();
  stage.resize();
  stage.setClip(clip);
  seek(startAt);
  // People who asked for less motion start the replay themselves.
  setPlaying(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  // The button that was pressed is gone now: keyboards and screen readers go on here.
  $("title").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function goHome() {
  setPlaying(false);
  $("viewer").hidden = true;
  $("back").hidden = true;
  $("home").hidden = false;
  document.title = PAGE_TITLE;
}

// The address must not name another replay than the one on screen.
const forgetAddress = () => history.replaceState(null, "", location.pathname);

/** Opens the replay that the address names: ?r=<name> or #d=<the replay itself>. */
async function openAddress() {
  const inside = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const seconds = Number(inside.get("t") ?? query.get("t"));
  const startAt = Number.isFinite(seconds) ? seconds * TICKS_PER_SECOND : 0;
  if (inside.has("d")) {
    return openReplay(await unpack(inside.get("d")), { startAt });
  }
  const id = query.get("r");
  if (id === null) return;
  if (!/^[\w-]+$/.test(id)) throw new Error("This link is not right.");
  const response = await fetch(`replays/${id}.rs3replay`).catch(() => null);
  if (!response) throw new Error("The replay could not be loaded. Check your connection.");
  const content = response.ok ? await response.text() : "";
  if (!content.startsWith("RS3REPLAY\t")) throw new Error("This replay does not exist (any more).");
  await openReplay(content, { id, startAt });
}

// Playing ------------------------------------------------------------------

function setPlaying(value) {
  playing = value;
  $("play").textContent = playing ? "Pause" : "Play";
}

function togglePlay() {
  if (!playing && time >= clip.duration) seek(0); // play at the end starts over
  setPlaying(!playing);
}

function seek(to) {
  time = Math.min(clip.duration, Math.max(0, to));
  stage.show(time);
  $("time").value = time;
  const clock = `${formatTime(time)} / ${formatTime(clip.duration)}`;
  if ($("clock").textContent !== clock) {
    $("clock").textContent = clock;
    $("time").setAttribute("aria-valuetext", `${formatTime(time)} of ${formatTime(clip.duration)}`);
  }
  markAction();
}

let previousFrame = 0;
function frame(now) {
  requestAnimationFrame(frame);
  // A tab in the background stops drawing: do not jump ahead afterwards.
  const seconds = Math.min(0.25, (now - previousFrame) / 1000);
  previousFrame = now;
  if ($("viewer").hidden) return;
  // Like a film, it waits while the place is still loading.
  $("loading").hidden = !stage.loading;
  if (playing && !stage.loading) {
    const next = time + seconds * TICKS_PER_SECOND * Number($("speed").value);
    if (next < clip.duration) seek(next);
    else if ($("loop").checked) seek(0);
    else {
      seek(clip.duration);
      setPlaying(false);
    }
  }
  stage.draw();
}

async function listOutfits() {
  const outfits = await stage.outfits().catch((error) => {
    console.warn(error);
    throw new Error("The game world cannot be reached right now, so this shows only the way that was walked.");
  });
  $("outfit").replaceChildren(...outfits.map((name, i) => new Option(name, i)));
  $("look").hidden = false;
}
const changeOutfit = () => stage.setOutfit(`${$("outfit").value}/${$("body").value}`);

// Action list --------------------------------------------------------------

function showActions() {
  const actions = clip.events.filter((event) => event.kind !== "walk");
  actionButtons = actions.map((event) => {
    const button = document.createElement("button");
    button.type = "button";
    const when = document.createElement("time");
    when.textContent = formatTime(event.t);
    const what = document.createElement("span");
    what.textContent = event.text;
    if (event.kind === "xp" || event.kind === "item") what.className = event.kind;
    button.append(when, what);
    button.addEventListener("click", () => seek(event.t));
    return { t: event.t, button };
  });
  $("actions").replaceChildren(...actionButtons.map(({ button }) => {
    const item = document.createElement("li");
    item.append(button);
    return item;
  }));
  $("actions").hidden = actions.length === 0;
  $("no-actions").hidden = actions.length > 0;
  $("ticks").replaceChildren(...actions.map((event) => {
    const tick = document.createElement("i");
    if (event.kind === "xp" || event.kind === "item") tick.className = event.kind;
    tick.style.left = `${(event.t / clip.duration) * 100}%`;
    return tick;
  }));
}

function markAction() {
  const current = actionButtons.findLast(({ t }) => t <= time)?.button;
  const marked = $("actions").querySelector("[aria-current]");
  if (marked === (current ?? null)) return;
  marked?.removeAttribute("aria-current");
  if (!current) return;
  current.setAttribute("aria-current", "true");
  // Scroll only the list. scrollIntoView() would move the page on a phone.
  const list = $("actions");
  const top = current.offsetTop, bottom = top + current.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

// Sharing ------------------------------------------------------------------

async function copy(value, done) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    throw new Error("The browser did not allow copying.");
  }
  say(done);
}

async function copyLink() {
  const page = location.origin + location.pathname;
  if (sharedId) return copy(`${page}?r=${sharedId}`, "Link copied.");
  const link = `${page}#d=${await pack(text)}`;
  if (link.length > MAX_LINK) {
    throw new Error("This recording is too long for a link. Use “Save file” and send the file.");
  }
  await copy(link, `Link copied. The whole replay is inside it, so it is long: ${
    link.length.toLocaleString("en")} letters.${
    link.length > 2000 ? " If your chat refuses it, use “Save file”." : ""}`);
}

function saveFile() {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const name = clip.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase();
  link.download = `${name || "replay"}.rs3replay`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// Page events --------------------------------------------------------------

$("file").addEventListener("change", () => {
  const [file] = $("file").files;
  if (file) attempt(() => openFile(file));
  $("file").value = ""; // the same file can be chosen again, after a new recording
});
addEventListener("dragover", (event) => {
  event.preventDefault();
  $("drop").classList.add("over");
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) $("drop").classList.remove("over");
});
addEventListener("drop", (event) => {
  event.preventDefault();
  $("drop").classList.remove("over");
  const [file] = event.dataTransfer.files;
  if (file) attempt(() => openFile(file));
});
for (const button of document.querySelectorAll(".copy")) {
  const path = button.parentElement.querySelector("code").textContent;
  button.addEventListener("click", () => attempt(() => copy(path, "Location copied.")));
}

$("back").addEventListener("click", () => {
  goHome();
  forgetAddress();
  $("home").querySelector("h1").focus();
});
$("play").addEventListener("click", togglePlay);
$("backward").addEventListener("click", () => seek(time - SKIP));
$("forward").addEventListener("click", () => seek(time + SKIP));
$("time").addEventListener("input", () => seek(Number($("time").value)));
$("follow").addEventListener("change", () => stage.setFollow($("follow").checked));
$("reset").addEventListener("click", () => stage.resetView());
$("outfit").addEventListener("change", changeOutfit);
$("body").addEventListener("change", changeOutfit);
$("link").addEventListener("click", () => attempt(copyLink));
$("save").addEventListener("click", saveFile);

const KEYS = {
  ArrowLeft: () => seek(time - SKIP),
  ArrowRight: () => seek(time + SKIP),
  q: () => stage.turn(-15),
  e: () => stage.turn(15),
  "+": () => stage.zoom(1 / 1.2),
  "=": () => stage.zoom(1 / 1.2),
  "-": () => stage.zoom(1.2),
};
addEventListener("keydown", (event) => {
  if ($("viewer").hidden || event.ctrlKey || event.metaKey || event.altKey) return;
  const on = event.target;
  if (on.matches("select")) return;
  // Space already presses a focused button and ticks a focused box.
  if (event.key === " " && !on.matches("button, a, input[type=checkbox]")) {
    event.preventDefault();
    togglePlay();
  } else if (Object.hasOwn(KEYS, event.key)) {
    event.preventDefault();
    KEYS[event.key]();
  }
});
addEventListener("hashchange", () => attempt(openAddress));

attempt(openAddress);
