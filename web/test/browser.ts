// Opens the built pages in a real browser, uses them, and saves pictures to
// ../build/. Run "npm run build" and the asset service (../assets) first.
// "node test/browser.ts map replay" only runs these parts.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { BrowserContextOptions, Page } from "playwright-core";
import initSqlJs from "sql.js";

import { COMPUTER, pictureFile, startChrome } from "./chrome.ts";
import { DEMO, TABLE } from "./recordings.ts";

const ADDRESS = "http://localhost:4179/";
/** Milliseconds to wait for something, enough for a busy computer. */
const PATIENCE = 90_000;
const PHONE: BrowserContextOptions = {
  viewport: { width: 320, height: 640 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
};

// The server gets its own process: in one with playwright-core, Node.js 24 on
// Windows sometimes stopped in the middle, without a message.
const server = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "preview", "--port", "4179", "--strictPort"],
  { cwd: path.join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "inherit"] },
);
await Promise.race([once(server.stdout, "data"), once(server, "exit")]);
assert.equal(server.exitCode, null, "the server runs");
const browser = await startChrome();
const problems: string[] = [];

async function open(options: BrowserContextOptions, address = ""): Promise<Page> {
  const context = await browser.newContext({
    acceptDownloads: true,
    permissions: ["clipboard-read", "clipboard-write"],
    ...options,
  });
  context.setDefaultTimeout(PATIENCE);
  const page = await context.newPage();
  page.on("pageerror", ({ message }) => {
    problems.push(`page error: ${message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("404")) {
      problems.push(`console: ${message.text()}`);
    }
  });
  await page.goto(ADDRESS + address);
  return page;
}

async function takePicture(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: pictureFile(name) });
}
async function clockOf(page: Page): Promise<string> {
  return (await page.locator("#clock").textContent()) ?? "";
}
/** Waits until the time goes on. */
async function untilPlaying(page: Page): Promise<void> {
  const before = await clockOf(page);
  await page.waitForFunction(
    (old) => document.querySelector("#clock")?.textContent !== old,
    before,
  );
}

/** The parts run at the same time but share a clipboard, so they take turns. */
let turn: Promise<unknown> = Promise.resolve();

async function copyAfter(before: Promise<unknown>, page: Page, button: string): Promise<string> {
  await Promise.allSettled([before]);
  await page.locator(button).click();
  await untilText(page, "#message", "Link copied");
  return page.evaluate(async () => navigator.clipboard.readText());
}

/** Presses a button that copies a link, and gives that link. */
async function copyLink(page: Page, button: string): Promise<string> {
  const link = copyAfter(turn, page, button);
  turn = link;
  return link;
}
/** How many pixels one could scroll to the side, which nobody should have to. */
async function sidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
}
async function untilLoaded(page: Page): Promise<void> {
  await page.waitForTimeout(300);
  await page.locator("#loading").waitFor({ state: "hidden" });
}
async function untilText(page: Page, selector: string, text: string): Promise<void> {
  await page.locator(selector, { hasText: text }).waitFor();
}

async function replay(): Promise<void> {
  const page = await open(COMPUTER, "replay.html?r=demo&t=14");
  await untilText(page, "#play", "Pause");
  await page.locator("#loading").waitFor({ state: "hidden" });
  await untilPlaying(page);
  await page.keyboard.press("Space");
  await untilText(page, "#play", "Play");
  await page.waitForLoadState("networkidle");
  await page.locator("#actions button", { hasText: "Attack" }).click();
  assert.match(await clockOf(page), /^0:10/u);
  assert.equal(await page.locator("#actions [aria-current]").count(), 1);
  assert.ok((await page.locator("#outfit option").count()) > 5);
  await page.locator("#outfit").selectOption({ index: 3 });
  await page.waitForTimeout(1500);
  await takePicture(page, "web-desktop.png");
  await page.keyboard.press("ArrowRight");
  assert.match(await clockOf(page), /^0:15/u);
  await page.locator("#time").focus();
  await page.keyboard.press("End");
  assert.match(await clockOf(page), /^0:35 \/ 0:35/u);
  assert.equal(await page.locator("#time").getAttribute("aria-valuetext"), "0:35 of 0:35");
  assert.equal(await copyLink(page, "#link"), `${ADDRESS}replay.html?r=demo`);
}

async function replayOnPhone(): Promise<void> {
  const page = await open({ ...PHONE, reducedMotion: "reduce" }, "replay.html?r=demo&t=8");
  await untilText(page, "#play", "Play"); // Less motion: it waits for you.
  await page.waitForLoadState("networkidle");
  await page.locator("#loading").waitFor({ state: "hidden" });
  await page.waitForTimeout(500);
  await takePicture(page, "web-phone.png");
  assert.equal(await sidewaysScroll(page), 0);
  await page.locator("#back").tap();
  await takePicture(page, "web-phone-home.png");
  assert.equal(await sidewaysScroll(page), 0);
}

/** A database like that of the game client, with two recordings. */
async function makeDatabase(second: string): Promise<Buffer> {
  const sql = await initSqlJs();
  const made = new sql.Database();
  made.run(TABLE);
  made.run(
    "INSERT INTO DataStore VALUES ('Replay Recorder', 'clip.1.1', 3, ?), ('Replay Recorder', 'clip.2.1', 3, ?)",
    [DEMO, second],
  );
  return Buffer.from(made.export());
}

async function database(): Promise<void> {
  const second = DEMO.replace("Demo: a walk in Lumbridge", "<b>Second</b> one").replace(
    "made up, not a real recording",
    "28 Dec, 20:15",
  );
  const page = await open(COMPUTER, "replay.html");
  const input = page.locator("#file");
  await input.setInputFiles({ name: "x.txt", mimeType: "", buffer: Buffer.from("hello") });
  await untilText(page, "#message", "no replay in this file");
  await input.setInputFiles({
    name: "PluginData.db",
    mimeType: "",
    buffer: await makeDatabase(second),
  });
  const list = page.locator("#recording-list button");
  await list.first().waitFor();
  assert.equal(await list.count(), 2);
  await takePicture(page, "web-list.png");
  await list.first().click();
  await untilText(page, "#title", "<b>Second</b> one");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "title");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#save").click(),
  ]);
  assert.equal(readFileSync(await download.path(), "utf8"), second);
  assert.equal(download.suggestedFilename(), "b-second-b-one.rs3replay");

  const link = await copyLink(page, "#link");
  const friend = await open({}, link.slice(ADDRESS.length));
  await untilText(friend, "#title", "<b>Second</b> one");
  await friend.goto(`${ADDRESS}replay.html?r=missing`);
  await untilText(friend, "#message", "does not exist");
}

async function withoutWorld(): Promise<void> {
  const context = await browser.newContext();
  context.setDefaultTimeout(PATIENCE);
  const page = await context.newPage();
  await page.route(/\/game\//u, async (route) => route.abort());
  await page.goto(`${ADDRESS}?r=demo&t=10`);
  await untilText(page, "#play", "Pause");
  await untilText(page, "#message", "cannot be reached");
  await untilPlaying(page);
  await takePicture(page, "web-no-world.png");
}

async function searchFor(page: Page, text: string, place: string): Promise<void> {
  await page.keyboard.press("/");
  await page.locator("#query").fill(text);
  await page.keyboard.press("Enter");
  await untilText(page, "#place", place);
  assert.equal(await page.locator("#search").isVisible(), false);
}

async function map(): Promise<void> {
  const page = await open(COMPUTER, "#3222,3218");
  await untilLoaded(page);
  await page.waitForFunction(() => /^#3222(?:\.5)?,3\d{3}(?:\.\d)?,.+,.+,/u.test(location.hash));
  await untilText(page, "#place", "Lumbridge");

  await searchFor(page, "falador", "Falador");
  await searchFor(page, "3222 3222", "Lumbridge");
  await untilLoaded(page);

  await page.mouse.click(640, 500);
  await untilText(page, "#found-details", "tile 32");
  const before = await page.evaluate(() => location.hash);
  await page.keyboard.down("w");
  await page.waitForFunction((old) => location.hash !== old, before);
  await page.keyboard.up("w");
  const link = await copyLink(page, "#copy");
  assert.ok(link.startsWith(`${ADDRESS}#32`));

  await page.keyboard.press("m");
  await page.locator("#world-canvas").waitFor();
  await page.waitForTimeout(1500);
  await takePicture(page, "web-world.png");
  await page.locator("#world .close").click();
  assert.equal(await page.locator("#world").isVisible(), false);
  await page.locator("#open-options").click();
  await page.locator("#floor").selectOption("0");
  await page.locator("#people").uncheck();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await takePicture(page, "web-map.png");
  await page.reload();
  assert.equal(await page.locator("#people").isChecked(), false, "it keeps the options");
}

async function mapOnPhone(): Promise<void> {
  const page = await open(PHONE, "#3222,3218");
  await untilLoaded(page);
  await page.waitForTimeout(3000);
  assert.equal(await sidewaysScroll(page), 0);
  await takePicture(page, "web-map-phone.png");
  await page.locator("#open-search").tap();
  await page.locator("#query").fill("hans");
  assert.ok((await page.locator("#results button").count()) > 0);
  await takePicture(page, "web-map-phone-search.png");
}

const chosen = process.argv.slice(2);
const parts = [replay, replayOnPhone, database, withoutWorld, map, mapOnPhone].filter(
  ({ name }) => chosen.length === 0 || chosen.includes(name),
);
const results = await Promise.allSettled(parts.map(async (part) => part()));
for (const [i, result] of results.entries()) {
  const isOk = result.status === "fulfilled";
  console.log(`${isOk ? "ok  " : "FAIL"} ${parts[i]?.name}`);
  if (!isOk) {
    console.log(result.reason);
  }
}
for (const problem of problems) {
  console.log(problem);
}
await browser.close();
server.kill();
process.exitCode =
  problems.length > 0 || results.some(({ status }) => status === "rejected") ? 1 : 0;
