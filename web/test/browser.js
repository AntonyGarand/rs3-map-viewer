// Opens the built page in a real browser, uses it, and saves pictures to
// ../build/. Run "npm run build" and the asset service (../assets) first. Set BROWSER to the path of a Chrome or
// Chromium program if playwright-core does not find one by itself.

import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright-core";
import initSqlJs from "sql.js";
import { preview } from "vite";

const out = new URL("../../build/", import.meta.url);
const demo = fs.readFileSync(new URL("../public/replays/demo.rs3replay", import.meta.url), "utf8");

const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: "error" });
const address = "http://localhost:4179/";
const browser = await chromium.launch(process.env.BROWSER
  ? { executablePath: process.env.BROWSER }
  : { channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist"] });

const problems = [];
async function open(options, path = "") {
  const context = await browser.newContext({ acceptDownloads: true,
    permissions: ["clipboard-read", "clipboard-write"], ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/404/.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  await page.goto(address + path);
  return page;
}
const picture = (page, name) => page.screenshot({ path: decodeURI(new URL(name, out).pathname.slice(process.platform === "win32" ? 1 : 0)) });
const clock = (page) => page.locator("#clock").textContent();
const sidewaysScroll = (page) => page.evaluate(() =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function desktop() {
  const page = await open({ viewport: { width: 1280, height: 800 } }, "replay.html?r=demo&t=14");
  await page.locator("#play", { hasText: "Pause" }).waitFor();
  await page.locator("#loading").waitFor({ state: "hidden" });
  await page.waitForTimeout(1500);
  assert.notEqual(await clock(page), "0:14 / 0:35", "it plays");
  await page.keyboard.press("Space");
  await page.locator("#play", { hasText: "Play" }).waitFor();
  await page.waitForLoadState("networkidle");
  await page.locator("#actions button", { hasText: "Attack" }).click();
  assert.match(await clock(page), /^0:10/);
  assert.ok(await page.locator("#outfit option").count() > 5);
  await page.locator("#outfit").selectOption({ index: 3 });
  await page.waitForTimeout(1500);
  await picture(page, "web-desktop.png");
  await page.keyboard.press("ArrowRight");
  assert.match(await clock(page), /^0:15/);
  await page.locator("#time").focus();
  await page.keyboard.press("End");
  assert.match(await clock(page), /^0:35 \/ 0:35/);
  assert.equal(await page.locator("#time").getAttribute("aria-valuetext"), "0:35 of 0:35");
  await page.locator("#link").click();
  await page.locator("#message", { hasText: "Link copied." }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${address}replay.html?r=demo`);
}

async function phone() {
  const page = await open({ viewport: { width: 320, height: 640 }, hasTouch: true,
    isMobile: true, deviceScaleFactor: 2, reducedMotion: "reduce" }, "replay.html?r=demo&t=8");
  await page.locator("#play", { hasText: "Play" }).waitFor(); // less motion: waits for you
  await page.waitForLoadState("networkidle");
  await page.locator("#loading").waitFor({ state: "hidden" });
  await page.waitForTimeout(500);
  await picture(page, "web-phone.png");
  assert.equal(await sidewaysScroll(page), 0);
  await page.locator("#back").tap();
  await picture(page, "web-phone-home.png");
  assert.equal(await sidewaysScroll(page), 0);
}

async function database() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run("CREATE TABLE DataStore(PluginID TEXT NOT NULL, Key TEXT NOT NULL, Type INTEGER, Value BLOB, PRIMARY KEY(PluginID, Key))");
  const second = demo.replace("Demo: a walk in Lumbridge", "<b>Second</b> one").replace("made up, not a real recording", "28 Dec, 20:15");
  db.run("INSERT INTO DataStore VALUES ('Replay Recorder', 'clip.1.1', 3, ?), ('Replay Recorder', 'clip.2.1', 3, ?)", [demo, second]);
  const file = { name: "PluginData.db", mimeType: "", buffer: Buffer.from(db.export()) };

  const page = await open({ viewport: { width: 1280, height: 800 } }, "replay.html");
  await page.locator("#file").setInputFiles({ name: "x.txt", mimeType: "", buffer: Buffer.from("hello") });
  await page.locator("#message", { hasText: "no replay in this file" }).waitFor();
  await page.locator("#file").setInputFiles(file);
  const list = page.locator("#recording-list button");
  await list.first().waitFor();
  assert.equal(await list.count(), 2);
  await picture(page, "web-list.png");
  await list.first().click();
  await page.locator("#title", { hasText: "<b>Second</b> one" }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "title");

  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#save").click()]);
  assert.equal(fs.readFileSync(await download.path(), "utf8"), second);
  assert.equal(download.suggestedFilename(), "b-second-b-one.rs3replay");

  await page.locator("#link").click();
  await page.locator("#message", { hasText: "Link copied." }).waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const friend = await open({}, link.slice(address.length));
  await friend.locator("#title", { hasText: "<b>Second</b> one" }).waitFor();
  await friend.goto(`${address}replay.html?r=missing`);
  await friend.locator("#message", { hasText: "does not exist" }).waitFor();
}

async function withoutWorld() {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route(/\/game\//, (route) => route.abort());
  await page.goto(`${address}?r=demo&t=10`);
  await page.locator("#play", { hasText: "Pause" }).waitFor();
  await page.locator("#message", { hasText: "cannot be reached" }).waitFor();
  await page.waitForTimeout(1500);
  assert.notEqual(await clock(page), "0:10 / 0:35", "it plays without the world");
  await picture(page, "web-no-world.png");
}

async function map() {
  const page = await open({ viewport: { width: 1280, height: 800 } }, "#3222,3218");
  const ready = () => page.locator("#loading").waitFor({ state: "hidden", timeout: 40000 });
  await page.waitForTimeout(300);
  await ready();
  await page.waitForFunction(() => /^#3222(\.5)?,3\d{3}(\.\d)?,.+,.+,/.test(location.hash));
  await page.locator("#place", { hasText: "Lumbridge" }).waitFor();

  await page.keyboard.press("/");
  await page.locator("#query").fill("falador");
  await page.keyboard.press("Enter");
  await page.locator("#place", { hasText: "Falador" }).waitFor();
  assert.equal(await page.locator("#search").evaluate((d) => d.open), false);
  await page.keyboard.press("/");
  await page.locator("#query").fill("3222 3222");
  assert.equal(await page.locator("#results button").count(), 1);
  await page.keyboard.press("Enter");
  await page.locator("#place", { hasText: "Lumbridge" }).waitFor();
  await page.waitForTimeout(300);
  await ready();

  await page.mouse.click(640, 500);
  await page.locator("#found-details", { hasText: "tile 32" }).waitFor();
  const before = await page.evaluate(() => location.hash);
  await page.keyboard.down("w");
  await page.waitForTimeout(600);
  await page.keyboard.up("w");
  await page.waitForFunction((old) => location.hash !== old, before);
  await page.locator("#copy").click();
  await page.locator("#message", { hasText: "Link copied" }).waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(`${address}#32`));

  await page.keyboard.press("m");
  await page.locator("#world-canvas").waitFor();
  await page.waitForTimeout(1500);
  await picture(page, "web-world.png");
  await page.keyboard.press("Escape");
  await page.locator("#open-options").click();
  await page.locator("#floor").selectOption("0");
  await page.locator("#people").uncheck();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await picture(page, "web-map.png");
}

async function mapPhone() {
  const page = await open({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, "#3222,3218");
  await page.waitForTimeout(300);
  await page.locator("#loading").waitFor({ state: "hidden", timeout: 40000 });
  await page.waitForTimeout(3000);
  assert.equal(await sidewaysScroll(page), 0);
  await picture(page, "web-map-phone.png");
  await page.locator("#open-search").tap();
  await page.locator("#query").fill("hans");
  await picture(page, "web-map-phone-search.png");
}

const parts = { desktop, phone, database, withoutWorld, map, mapPhone };
const results = await Promise.allSettled(Object.values(parts).map((part) => part()));
results.forEach((result, i) => {
  console.log(`${result.status === "fulfilled" ? "ok  " : "FAIL"} ${Object.keys(parts)[i]}`);
  if (result.status === "rejected") console.log(result.reason);
});
for (const problem of problems) console.log(problem);
await browser.close();
await server.close();
process.exit(problems.length > 0 || results.some((r) => r.status === "rejected") ? 1 : 0);
