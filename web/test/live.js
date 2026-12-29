// Looks at the map viewer where it is online: node test/live.js https://world.example.com/
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const address = process.argv[2];
const browser = await chromium.launch(process.env.BROWSER ? { executablePath: process.env.BROWSER } : { channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
const problems = [];
for (const [name, options, places] of [
  ["computer", { viewport: { width: 1280, height: 800 } }, ["#3222,3218", "#2200,3350", "#3237,9866"]],
  ["phone", { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, ["#3222,3218"]],
]) {
  for (const place of places) {
    const context = await browser.newContext(options), page = await context.newPage();
    let bytes = 0, requests = 0, kept = 0;
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("requestfinished", async (r) => {
      const [sizes, answer] = await Promise.all([r.sizes(), r.response()]).catch(() => []);
      if (!answer) return;
      requests++;
      bytes += sizes.responseBodySize;
      if (answer.headers()["cf-cache-status"] === "HIT") kept++;
      // Not every square and picture exists.
      if (answer.status() >= 400 && !/\/(idle|map|far|square)\//.test(r.url())) problems.push(`${answer.status()} ${r.url()}`);
    });
    const begin = Date.now();
    await page.goto(address + place);
    await page.waitForTimeout(300);
    await page.locator("#loading").waitFor({ state: "hidden", timeout: 60000 });
    const ready = Date.now() - begin;
    await page.waitForLoadState("networkidle", { timeout: 40000 }).catch(() => {});
    const whole = Date.now() - begin;
    await page.waitForTimeout(1000);
    assert.notEqual(await page.locator("#where").textContent(), "");
    const file = new URL(`../../build/live-${name}-${place.slice(1).replace(",", "-")}.png`, import.meta.url).pathname;
    await page.screenshot({ path: decodeURI(process.platform === "win32" ? file.slice(1) : file) });
    console.log(`${name} ${place}: there after ${ready} ms, whole after ${whole} ms, ${requests} requests, ${(bytes / 1e6).toFixed(1)} MB, ${kept} from Cloudflare's cache`);
    await context.close();
  }
}
await browser.close();
problems.slice(0, 10).forEach((p) => console.log(p));
process.exit(problems.length > 0 ? 1 : 0);
