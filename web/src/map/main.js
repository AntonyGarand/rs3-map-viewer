// The page of the map viewer: buttons, dialogs and the address.

import { assetInfo } from "../world/assets.js";
import { readView, writeView } from "./link.js";
import { makeIndex, nameOf, search } from "./places.js";

const $ = (id) => document.getElementById(id);
const HOME = { x: 3222, z: 3222 }; // Lumbridge
const FLOORS = ["Ground floor", "First floor", "Second floor", "Third floor"];

// Links to replays from before there was a map.
if (new URLSearchParams(location.search).has("r") || location.hash.startsWith("#d=")) {
  location.replace(`replay.html${location.search}${location.hash}`);
}

let stage, atlas, index = [], worldMap;
const { MapStage } = await import("./stage.js");
try {
  stage = new MapStage($("canvas"), $("labels"), showFound);
} catch (error) {
  console.error(error);
  say("Your browser could not start 3D graphics (WebGL), which the map needs.", true);
}

async function start() {
  try {
    await assetInfo();
  } catch {
    say("The game world cannot be reached right now. Try again in a moment.", true);
    return;
  }
  goToAddress();
  addEventListener("hashchange", goToAddress);
  requestAnimationFrame(frame);
  readOptions();
  try {
    atlas = await stage.atlas();
    index = makeIndex(atlas);
    if (worldMap) worldMap.towns = atlas.towns;
  } catch (error) {
    console.warn(error);
    say("The list of places could not be loaded: search does not work.");
  }
}

function goToAddress() {
  const view = readView(location.hash) ?? HOME;
  if (view.height === undefined) stage.travel(view.x, view.z);
  else stage.place(view);
}

let previous = 0, saved = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const passed = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  stage.draw(passed);
  $("loading").hidden = !stage.loading;
  if (now - saved < 400) return;
  saved = now;
  // The address always leads back to this view.
  const { position } = stage;
  const address = writeView(position);
  if (!stage.loading && location.hash !== address) history.replaceState(null, "", address);
  const [x, z] = [Math.floor(position.x), Math.floor(position.z)];
  $("where").textContent = `${x}, ${z}`;
  $("place").textContent = atlas ? nameOf(atlas, x, z) : "";
  $("compass").style.rotate = `${-position.yaw}deg`;
}

let quiet;
function say(text, stays = false) {
  clearTimeout(quiet);
  $("message").textContent = text;
  if (!stays) quiet = setTimeout(() => { $("message").textContent = ""; }, 4000);
}

function travel({ x, z, level = 0 }) {
  // Upper floors and roofs would hide someone inside a house.
  setFloor(level > 0 ? level : 3);
  $("found").hidden = true;
  stage.travel(x, z, level);
  $("canvas").focus({ preventScroll: true });
}

// What was clicked ----------------------------------------------------------

function showFound(found) {
  $("found").hidden = !found;
  if (!found) return;
  const { name, kind, id, x, z, level } = found;
  $("found-name").textContent = name ?? (kind === "Ground" ? "Ground" : `${kind} without a name`);
  $("found-details").textContent = [
    kind !== "Ground" && `${kind} ${id}`, `tile ${x}, ${z}`, level > 0 && FLOORS[level].toLowerCase(),
  ].filter(Boolean).join(" · ");
}
$("found-close").addEventListener("click", () => { $("found").hidden = true; });

// Search --------------------------------------------------------------------

function showResults() {
  const text = $("query").value;
  const results = search(index, text);
  $("results").replaceChildren(...results.map((place) => {
    const button = document.createElement("button");
    button.type = "button";
    const kind = document.createElement("small");
    kind.textContent = place.kind;
    button.append(place.name, kind);
    let turn = 0;
    button.addEventListener("click", () => {
      // An NPC in many places: every click on it leads to the next.
      const [x, z, level] = place.spots?.[turn++ % place.spots.length] ?? [place.x, place.z, place.level];
      travel({ x, z, level });
      if (!(place.spots?.length > 1)) $("search").close();
      else say(`Place ${(turn - 1) % place.spots.length + 1} of ${place.spots.length}`);
    });
    const item = document.createElement("li");
    item.append(button);
    return item;
  }));
  $("result-count").textContent = text.trim() === "" ? "" : results.length === 0 ? "Nothing found." : results.length === 1 ? "1 result" : `${results.length} results`;
}
$("query").addEventListener("input", showResults);
$("query").addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    $("results").querySelector("button")?.focus();
  }
});
$("results").addEventListener("keydown", (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const all = [...$("results").querySelectorAll("button")];
  (all[all.indexOf(document.activeElement) + step] ?? (step < 0 ? $("query") : null))?.focus();
});
$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  $("results").querySelector("button")?.click();
});
function openSearch() {
  $("search").showModal();
  $("query").select();
}
$("open-search").addEventListener("click", openSearch);

// The map of the world -----------------------------------------------------

async function openMap() {
  $("world").showModal();
  if (!worldMap) {
    const { WorldMap } = await import("./worldmap.js");
    worldMap = new WorldMap($("world-canvas"), (x, z) => {
      $("world").close();
      travel({ x, z });
    });
    worldMap.towns = atlas?.towns ?? [];
  }
  worldMap.show(stage.position);
}
$("open-map").addEventListener("click", openMap);
$("map-in").addEventListener("click", () => worldMap?.zoom(1.6));
$("map-out").addEventListener("click", () => worldMap?.zoom(1 / 1.6));

// Browsers without closedby: a click beside the dialog closes it.
if (!("closedBy" in HTMLDialogElement.prototype)) {
  for (const dialog of document.querySelectorAll("dialog")) {
    const outside = ({ clientX: x, clientY: y }) => {
      const box = dialog.getBoundingClientRect();
      return x < box.left || x > box.right || y < box.top || y > box.bottom;
    };
    let pressed = false;
    dialog.addEventListener("pointerdown", (event) => { pressed = outside(event); });
    dialog.addEventListener("pointerup", (event) => { if (pressed && outside(event)) dialog.close(); });
  }
}

// Options ------------------------------------------------------------------

const DETAIL = { low: 12, middle: 44, high: 90 };
function setFloor(top) {
  $("floor").value = top;
  if (stage) stage.options.top = Number(top);
}
function readOptions() {
  try {
    const kept = JSON.parse(localStorage.getItem("map options")) ?? {};
    for (const [id, value] of Object.entries(kept)) {
      if (!$(id)) continue;
      if ($(id).type === "checkbox") $(id).checked = value;
      else $(id).value = value;
    }
  } catch { /* never saved, or not allowed */ }
  if (!localStorage.getItem("map options")) {
    $("distance").value = stage.options.distance;
    $("detail").value = stage.small ? "low" : "middle";
  }
  applyOptions();
}
function applyOptions() {
  Object.assign(stage.options, {
    distance: Number($("distance").value), detail: DETAIL[$("detail").value],
    people: $("people").checked, names: $("names").checked,
  });
  $("distance-value").textContent = `${$("distance").value} tiles`;
}
for (const id of ["distance", "detail", "people", "names"]) {
  $(id).addEventListener("input", () => {
    applyOptions();
    const kept = Object.fromEntries(["distance", "detail"].map((name) => [name, $(name).value]));
    for (const name of ["people", "names"]) kept[name] = $(name).checked;
    try { localStorage.setItem("map options", JSON.stringify(kept)); } catch { /* not allowed */ }
  });
}
$("floor").addEventListener("change", () => setFloor($("floor").value));
$("north").addEventListener("click", () => { stage.camera.yaw = 0; });
$("copy").addEventListener("click", async () => {
  history.replaceState(null, "", writeView(stage.position));
  try {
    await navigator.clipboard.writeText(location.href);
    say("Link copied. It leads to exactly this view.");
  } catch {
    say("Copy the address of this page: it leads to exactly this view.");
  }
});

addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest("input, select, dialog, [popover]")) return;
  const action = { "/": openSearch, m: openMap, M: openMap }[event.key];
  if (!action || !stage) return;
  event.preventDefault();
  action();
});

if (stage) await start();
