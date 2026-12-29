// Puts the map viewer and the whole world on Cloudflare R2, as plain files.
//
//   node host.js setup    makes the bucket, its address and the cache rules
//   node host.js          uploads what is not there yet, and the page last
//   node host.js clean    deletes the worlds of older game versions
//
// Run the asset service with --all first. Needs host.config.json next to this file:
//   { "account": "id", "zone": "id", "bucket": "world", "domain": "world.example.com",
//     "tokenFile": "~/token" }
// The token needs: R2 Storage edit, DNS edit, Cache Rules edit, Transform Rules edit
// and, so that a new page appears at once, Cache Purge.

import { AwsClient } from "aws4fetch";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const made = path.join(here, "../assets/store/made");
const config = JSON.parse(fs.readFileSync(path.join(here, "host.config.json"), "utf8"));
const token = fs.readFileSync(config.tokenFile.replace(/^~/, os.homedir()), "utf8").trim();

const FOREVER = "public, max-age=31536000, immutable";
const AT_ONCE = 48;

async function cloudflare(method, address, body) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/${address}`, {
    method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
  });
  const answer = await response.json();
  if (!answer.success) throw new Error(`${method} ${address.replace(/[0-9a-f]{32}/g, "…")}: ${answer.errors.map((e) => `${e.code} ${e.message}`).join(", ")}`);
  return answer.result;
}

// ------------------------------------------------------------------- setup

/** Adds one rule to a phase of the zone, or changes the one with the same description. Others stay. */
async function setRule(phase, rule) {
  const base = `zones/${config.zone}/rulesets`;
  const set = (await cloudflare("GET", base)).find((r) => r.phase === phase && r.kind === "zone");
  if (!set) return cloudflare("PUT", `${base}/phases/${phase}/entrypoint`, { rules: [rule] });
  const { rules = [] } = await cloudflare("GET", `${base}/${set.id}`);
  const old = rules.find((r) => r.description === rule.description);
  return old ? cloudflare("PATCH", `${base}/${set.id}/rules/${old.id}`, rule) : cloudflare("POST", `${base}/${set.id}/rules`, rule);
}

async function setup() {
  const { account, bucket, domain, zone } = config;
  const r2 = `accounts/${account}/r2/buckets`;
  const { buckets } = await cloudflare("GET", r2);
  if (!buckets.some((b) => b.name === bucket)) await cloudflare("POST", r2, { name: bucket });
  console.log(`bucket ${bucket}`);

  const expression = `(http.host eq "${domain}")`;
  await setRule("http_request_cache_settings", {
    description: `${domain}: cache everything as long as the files say`, expression, action: "set_cache_settings",
    action_parameters: {
      cache: true,
      browser_ttl: { mode: "respect_origin" },
      edge_ttl: { mode: "respect_origin", status_code_ttl: [{ status_code: 404, value: 86400 }, { status_code_range: { from: 500, to: 599 }, value: -1 }] },
    },
  });
  console.log("cache rule");
  await setRule("http_request_transform", {
    description: `${domain}: start page`, expression: `(http.host eq "${domain}" and http.request.uri.path eq "/")`, action: "rewrite",
    action_parameters: { uri: { path: { value: "/index.html" } } },
  });
  console.log("start page rule");

  const { domains } = await cloudflare("GET", `${r2}/${bucket}/domains/custom`);
  if (!domains.some((d) => d.domain === domain)) {
    await cloudflare("POST", `${r2}/${bucket}/domains/custom`, { domain, zoneId: zone, enabled: true, minTLS: "1.2" });
  }
  console.log(`https://${domain}/ (a new address takes some minutes)`);
}

// ------------------------------------------------------------------ upload

async function openBucket() {
  const { id } = await cloudflare("GET", "user/tokens/verify");
  // How R2 makes the keys of its S3 interface from a token.
  const s3 = new AwsClient({ accessKeyId: id, secretAccessKey: createHash("sha256").update(token).digest("hex"), service: "s3", region: "auto", retries: 5 });
  const base = `https://${config.account}.r2.cloudflarestorage.com/${config.bucket}`;
  const ask = async (address, options) => {
    for (let turn = 1; ; turn++) {
      try {
        const response = await s3.fetch(base + address, options);
        if (response.ok) return response;
        throw new Error(`${options?.method ?? "GET"} ${address.split("?")[0]}: ${response.status} ${(await response.text()).slice(0, 200)}`);
      } catch (error) {
        if (turn === 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** turn));
      }
    }
  };
  return {
    put: (key, body, headers) => ask(`/${key}`, { method: "PUT", body, headers }),
    delete: (key) => ask(`/${key}`, { method: "DELETE" }),
    /** Every key that starts like this, with its size. */
    async list(prefix) {
      const all = new Map();
      for (let from = ""; ;) {
        const text = await (await ask(`?list-type=2&prefix=${encodeURIComponent(prefix)}${from}`)).text();
        for (const [, key, size] of text.matchAll(/<Contents>.*?<Key>(.*?)<\/Key>.*?<Size>(\d+)<\/Size>.*?<\/Contents>/gs)) all.set(key, Number(size));
        const next = /<NextContinuationToken>(.*?)<\/NextContinuationToken>/.exec(text);
        if (!next) return all;
        from = `&continuation-token=${encodeURIComponent(next[1])}`;
      }
    },
  };
}

function filesUnder(folder, name = "") {
  return fs.readdirSync(path.join(folder, name), { withFileTypes: true })
    .flatMap((f) => (f.isDirectory() ? filesUnder(folder, `${name}${f.name}/`) : [`${name}${f.name}`]));
}
async function atOnce(items, work) {
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < items.length) await work(items[next++]); }));
}

/** What a browser must know about a file of the world. */
function worldHeaders(data) {
  const picture = data.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])) ? "image/jpeg"
    : data.subarray(8, 12).toString() === "WEBP" ? "image/webp" : null;
  return picture ? { "content-type": picture, "cache-control": FOREVER }
    : { "content-type": "application/octet-stream", "content-encoding": "br", "cache-control": FOREVER };
}

async function uploadWorld(bucket, build) {
  const folder = path.join(made, build);
  const there = await bucket.list(`game/${build}/`);
  const todo = filesUnder(folder).filter((name) => there.get(`game/${build}/${name}`) !== fs.statSync(path.join(folder, name)).size);
  console.log(`world ${build}: ${there.size} files are there, ${todo.length} to upload`);
  const begin = Date.now();
  let done = 0, bytes = 0, shown = begin;
  await atOnce(todo, async (name) => {
    const data = await fs.promises.readFile(path.join(folder, name));
    await bucket.put(`game/${build}/${name}`, data, worldHeaders(data));
    done++;
    bytes += data.length;
    if (Date.now() - shown > 15000) {
      shown = Date.now();
      const seconds = (shown - begin) / 1000;
      console.log(`${done} of ${todo.length}, ${(bytes / 1e6 / seconds).toFixed(1)} MB/s`);
    }
  });
}

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", wasm: "application/wasm", jpg: "image/jpeg", svg: "image/svg+xml" };

async function uploadPage(bucket, info) {
  const vite = path.join(here, "node_modules/vite/bin/vite.js");
  execFileSync(process.execPath, [vite, "build", "--logLevel", "warn"], { cwd: here, stdio: "inherit", env: { ...process.env, MAP_ONLY: "1" } });
  const dist = path.join(here, "dist-map");
  const address = `https://${config.domain}/`;
  const names = filesUnder(dist).filter((name) => name !== "index.html");
  await atOnce(names, (name) => bucket.put(name, fs.readFileSync(path.join(dist, name)), { "content-type": TYPES[name.split(".").pop()], "cache-control": FOREVER }));

  let head = `  <link rel="canonical" href="${address}">
  <meta property="og:title" content="RuneScape 3 map viewer">
  <meta property="og:description" content="Fly through the world of RuneScape 3 in your browser.">
  <meta property="og:url" content="${address}">
  <script type="application/json" id="game-info">${JSON.stringify(info).replaceAll("<", "\\u003c")}</script>
`;
  const picture = path.join(here, "../docs/map.jpg");
  if (fs.existsSync(picture)) {
    const data = fs.readFileSync(picture), name = `assets/map-${createHash("sha256").update(data).digest("hex").slice(0, 8)}.jpg`;
    await bucket.put(name, data, { "content-type": TYPES.jpg, "cache-control": FOREVER });
    head += `  <meta property="og:image" content="${address}${name}">\n  <meta name="twitter:card" content="summary_large_image">\n`;
  }
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8").replace("</head>", () => `${head}</head>`);

  // The one file that changes: browsers ask each time, Cloudflare keeps it until it is told.
  const files = [address, `${address}index.html`];
  const canPurge = await cloudflare("POST", `zones/${config.zone}/purge_cache`, { files }).then(() => true, () => false);
  await bucket.put("index.html", html, { "content-type": TYPES.html, "cache-control": `public, max-age=0, must-revalidate, s-maxage=${canPurge ? 31536000 : 300}` });
  if (canPurge) await cloudflare("POST", `zones/${config.zone}/purge_cache`, { files });
  console.log(`page: ${address}${canPurge ? "" : " (the token may not purge, so changes take 5 minutes)"}`);
}

async function upload() {
  const info = JSON.parse(fs.readFileSync(path.join(made, "info"), "utf8"));
  const bucket = await openBucket();
  await uploadWorld(bucket, info.build);
  await uploadPage(bucket, info);
}

async function clean() {
  const { build } = JSON.parse(fs.readFileSync(path.join(made, "info"), "utf8"));
  const bucket = await openBucket();
  const old = [...(await bucket.list("game/")).keys()].filter((key) => key.split("/")[1] !== build);
  console.log(`${old.length} files of older versions`);
  await atOnce(old, (key) => bucket.delete(key));
}

const task = { setup, clean, undefined: upload }[process.argv[2]];
if (!task) throw new Error("setup, clean, or nothing");
await task();
