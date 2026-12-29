// Puts the map viewer and the whole world on Cloudflare R2, as plain files.
//
//   node scripts/host.ts setup    makes the bucket, its address and the cache rules
//   node scripts/host.ts          uploads what is not there yet, and the page last
//   node scripts/host.ts clean    deletes the worlds of older game versions
//
// Run the asset service with --all first. Needs host.config.json in the folder web/:
//   { "account": "id", "zone": "id", "bucket": "world", "domain": "world.example.com",
//     "tokenFile": "~/token" }
// The token needs: R2 Storage edit, DNS edit, Cache Rules edit, Transform Rules edit
// and, so that a new page appears at once, Cache Purge.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { array, object, string } from "valibot";
import type { InferOutput } from "valibot";

import { Cloudflare } from "./cloudflare.ts";
import type { Bucket as BucketFiles } from "./cloudflare.ts";
import { buildPages, filesUnder, readJson, WEB } from "./files.ts";

const MADE = path.join(WEB, "../assets/store/made");
const PICTURE = path.join(WEB, "../docs/map.jpg");
const YEAR = 31_536_000; // Seconds.
const FOREVER = `public, max-age=${YEAR}, immutable`;
const AT_ONCE = 48;
/** Milliseconds between lines about how far it is. */
const REPORT = 15_000;

const TYPES: ReadonlyMap<string, string> = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".jpg", "image/jpeg"],
  [".svg", "image/svg+xml"],
]);

const Config = object({
  account: string(),
  zone: string(),
  bucket: string(),
  domain: string(),
  tokenFile: string(),
});
const InfoSchema = object({ build: string(), outfits: array(string()) });
type Info = InferOutput<typeof InfoSchema>;

const Bucket = object({ name: string() });
const Buckets = object({ buckets: array(Bucket) });
const Domain = object({ domain: string() });
const Domains = object({ domains: array(Domain) });

const config = readJson(path.join(WEB, "host.config.json"), Config);
const tokenFile = config.tokenFile.replace(/^~/u, os.homedir());
const cloudflare = new Cloudflare(readFileSync(tokenFile, "utf8").trim());

// Setup ----------------------------------------------------------------------

async function setUp(): Promise<void> {
  const { account, bucket, domain, zone } = config;
  const base = `accounts/${account}/r2/buckets`;
  const { buckets } = await cloudflare.get(base, Buckets);
  if (!buckets.some(({ name }) => name === bucket)) {
    await cloudflare.post(base, { name: bucket });
  }
  console.log(`bucket ${bucket}`);

  await cloudflare.setRule(zone, "http_request_cache_settings", {
    description: `${domain}: cache everything as long as the files say`,
    expression: `(http.host eq "${domain}")`,
    action: "set_cache_settings",
    action_parameters: {
      cache: true,
      browser_ttl: { mode: "respect_origin" },
      edge_ttl: {
        mode: "respect_origin",
        status_code_ttl: [
          { status_code: 404, value: 86_400 },
          { status_code_range: { from: 500, to: 599 }, value: -1 },
        ],
      },
    },
  });
  console.log("cache rule");
  await cloudflare.setRule(zone, "http_request_transform", {
    description: `${domain}: start page`,
    expression: `(http.host eq "${domain}" and http.request.uri.path eq "/")`,
    action: "rewrite",
    action_parameters: { uri: { path: { value: "/index.html" } } },
  });
  console.log("start page rule");

  const custom = `${base}/${bucket}/domains/custom`;
  const { domains } = await cloudflare.get(custom, Domains);
  if (!domains.some((one) => one.domain === domain)) {
    await cloudflare.post(custom, { domain, zoneId: zone, enabled: true, minTLS: "1.2" });
  }
  console.log(`https://${domain}/ (a new address takes some minutes)`);
}

// Upload ---------------------------------------------------------------------

/** Does the work for all items, for some of them at the same time. */
async function forAll<Item>(
  items: readonly Item[],
  work: (item: Item) => Promise<void>,
): Promise<void> {
  const waiting = items.values();
  const worker = async (): Promise<void> => {
    for (const item of waiting) {
      // oxlint-disable-next-line no-await-in-loop -- Others work at the same time.
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

/** What a browser must know about a file of the world. */
function worldHeaders(data: Buffer): Record<string, string> {
  if (data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))) {
    return { "content-type": "image/jpeg", "cache-control": FOREVER };
  }
  if (data.toString("latin1", 8, 12) === "WEBP") {
    return { "content-type": "image/webp", "cache-control": FOREVER };
  }
  return {
    "content-type": "application/octet-stream",
    "content-encoding": "br",
    "cache-control": FOREVER,
  };
}

async function uploadWorld(bucket: BucketFiles, build: string): Promise<void> {
  const folder = path.join(MADE, build);
  const there = await bucket.list(`game/${build}/`);
  const todo = filesUnder(folder).filter(
    (name) => there.get(`game/${build}/${name}`) !== statSync(path.join(folder, name)).size,
  );
  console.log(`world ${build}: ${there.size} files are there, ${todo.length} to upload`);
  const begin = Date.now();
  let done = 0;
  let bytes = 0;
  let shown = begin;
  await forAll(todo, async (name) => {
    const data = await readFile(path.join(folder, name));
    await bucket.put(`game/${build}/${name}`, data, worldHeaders(data));
    done += 1;
    bytes += data.length;
    if (Date.now() - shown > REPORT) {
      shown = Date.now();
      const speed = bytes / 1000 / (shown - begin);
      console.log(`${done} of ${todo.length}, ${speed.toFixed(1)} MB/s`);
    }
  });
}

function pageHeaders(name: string): Record<string, string> {
  const type = TYPES.get(path.extname(name)) ?? "application/octet-stream";
  return { "content-type": type, "cache-control": FOREVER };
}

/** Uploads the picture for links to the site, and returns what the page says about it. */
async function uploadPicture(bucket: BucketFiles, address: string): Promise<string> {
  if (!existsSync(PICTURE)) {
    return "";
  }
  const data = await readFile(PICTURE);
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 8);
  const name = `assets/map-${hash}.jpg`;
  await bucket.put(name, data, pageHeaders(name));
  return `  <meta property="og:image" content="${address}${name}">
  <meta name="twitter:card" content="summary_large_image">
`;
}

/** Tells Cloudflare to forget the page. False when the token may not. */
async function purge(address: string): Promise<boolean> {
  try {
    await cloudflare.post(`zones/${config.zone}/purge_cache`, {
      files: [address, `${address}index.html`],
    });
    return true;
  } catch {
    return false;
  }
}

async function uploadPage(bucket: BucketFiles, info: Info): Promise<void> {
  buildPages({ MAP_ONLY: "1" });
  const folder = path.join(WEB, "dist-map");
  const address = `https://${config.domain}/`;
  const names = filesUnder(folder).filter((name) => name !== "index.html");
  await forAll(names, async (name) => {
    await bucket.put(name, await readFile(path.join(folder, name)), pageHeaders(name));
  });

  const picture = await uploadPicture(bucket, address);
  const head = `  <link rel="canonical" href="${address}">
  <meta property="og:title" content="RuneScape 3 map viewer">
  <meta property="og:description" content="Fly through the world of RuneScape 3 in your browser.">
  <meta property="og:url" content="${address}">
  <script type="application/json" id="game-info">${JSON.stringify(info).replaceAll("<", String.raw`\u003c`)}</script>
${picture}`;
  const page = await readFile(path.join(folder, "index.html"), "utf8");
  const html = page.replace("</head>", () => `${head}</head>`);

  // The one file that changes: browsers ask each time, Cloudflare keeps it until it is told.
  const canPurge = await purge(address);
  const age = `public, max-age=0, must-revalidate, s-maxage=${canPurge ? YEAR : 300}`;
  await bucket.put("index.html", html, { ...pageHeaders("index.html"), "cache-control": age });
  if (canPurge) {
    await purge(address);
  }
  console.log(
    `page: ${address}${canPurge ? "" : " (the token may not purge, so changes take 5 minutes)"}`,
  );
}

async function upload(): Promise<void> {
  const info = readJson(path.join(MADE, "info"), InfoSchema);
  const bucket = await cloudflare.openBucket(config.account, config.bucket);
  await uploadWorld(bucket, info.build);
  await uploadPage(bucket, info);
}

async function clean(): Promise<void> {
  const { build } = readJson(path.join(MADE, "info"), InfoSchema);
  const bucket = await cloudflare.openBucket(config.account, config.bucket);
  const all = await bucket.list("game/");
  const old = [...all.keys()].filter((key) => !key.startsWith(`game/${build}/`));
  console.log(`${old.length} files of older versions`);
  await forAll(old, async (key) => bucket.delete(key));
}

const [task = "upload"] = process.argv.slice(2);
switch (task) {
  case "setup": {
    await setUp();
    break;
  }
  case "upload": {
    await upload();
    break;
  }
  case "clean": {
    await clean();
    break;
  }
  default: {
    throw new Error("setup, clean, or nothing");
  }
}
