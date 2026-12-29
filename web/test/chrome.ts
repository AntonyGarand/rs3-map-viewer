// Starts Chrome for the tests that use the pages. Set BROWSER to the path of a
// Chrome or Chromium program if playwright-core does not find one by itself.

import path from "node:path";

import { chromium } from "playwright-core";
import type { Browser, BrowserContextOptions } from "playwright-core";

export const COMPUTER: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };

export async function startChrome(): Promise<Browser> {
  const program = process.env["BROWSER"];
  return chromium.launch(
    program === undefined
      ? { channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist"] }
      : { executablePath: program },
  );
}

/** Where pictures of the pages go. */
export function pictureFile(name: string): string {
  return path.join(import.meta.dirname, "../../build", name);
}
