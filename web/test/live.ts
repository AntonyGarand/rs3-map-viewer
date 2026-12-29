// Looks at the map viewer where it is online: node test/live.ts https://world.example.com/

import assert from "node:assert/strict";

import type { Browser, BrowserContextOptions, Page, Request } from "playwright-core";

import { COMPUTER, pictureFile, startChrome } from "./chrome.ts";

const PHONE: BrowserContextOptions = {
  viewport: { width: 390, height: 780 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
};
const VISITS = [
  { name: "computer", options: COMPUTER, place: "#3222,3218" },
  { name: "computer", options: COMPUTER, place: "#2200,3350" },
  { name: "computer", options: COMPUTER, place: "#3237,9866" },
  { name: "phone", options: PHONE, place: "#3222,3218" },
] as const;
type Visit = (typeof VISITS)[number];

/** Counts what a page loads. */
class Traffic {
  readonly problems: string[] = [];
  requests = 0;
  bytes = 0;
  /** How many answers came from Cloudflare's cache. */
  kept = 0;

  constructor(page: Page) {
    page.on("pageerror", ({ message }) => {
      this.problems.push(message);
    });
    page.on("requestfinished", (request) => {
      void this.count(request);
    });
  }

  private async count(request: Request): Promise<void> {
    const answer = await request.response().catch(() => null);
    if (answer === null) {
      return;
    }
    const { responseBodySize } = await request.sizes();
    this.requests += 1;
    this.bytes += responseBodySize;
    this.kept += answer.headers()["cf-cache-status"] === "HIT" ? 1 : 0;
    // Not every square and picture exists.
    if (answer.status() >= 400 && !/\/(?:idle|map|far|square)\//u.test(request.url())) {
      this.problems.push(`${answer.status()} ${request.url()}`);
    }
  }
}

async function visit(
  browser: Browser,
  address: string,
  { name, options, place }: Visit,
): Promise<string[]> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const traffic = new Traffic(page);
  const begin = Date.now();
  await page.goto(address + place);
  await page.waitForTimeout(300);
  await page.locator("#loading").waitFor({ state: "hidden", timeout: 60_000 });
  const ready = Date.now() - begin;
  await page.waitForLoadState("networkidle", { timeout: 40_000 }).catch(() => null);
  const whole = Date.now() - begin;
  await page.waitForTimeout(1000);
  assert.notEqual(await page.locator("#where").textContent(), "");
  await page.screenshot({
    path: pictureFile(`live-${name}-${place.slice(1).replace(",", "-")}.png`),
  });
  await context.close();
  const { requests, bytes, kept, problems } = traffic;
  const size = (bytes / 1e6).toFixed(1);
  console.log(`${name} ${place}: there after ${ready} ms, whole after ${whole} ms`);
  console.log(`  ${requests} requests, ${size} MB, ${kept} from Cloudflare's cache`);
  return problems;
}

const [address] = process.argv.slice(2);
assert.ok(address !== undefined, "Which address?");
const browser = await startChrome();
const problems: string[] = [];
for (const one of VISITS) {
  // oxlint-disable-next-line no-await-in-loop -- At the same time they would slow each other down.
  problems.push(...(await visit(browser, address, one)));
}
await browser.close();
for (const problem of problems.slice(0, 10)) {
  console.log(problem);
}
process.exitCode = problems.length > 0 ? 1 : 0;
