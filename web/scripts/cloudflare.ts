// What Cloudflare can do for a site: its settings, and the files in a bucket.

import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

import { AwsClient } from "aws4fetch";
import { array, boolean, number, object, optional, parse, string, unknown } from "valibot";
import type { GenericSchema, InferOutput } from "valibot";

const API = "https://api.cloudflare.com/client/v4";
const TRIES = 5;

const Problem = object({ code: number(), message: string() });
const Answer = object({
  success: boolean(),
  errors: array(Problem),
  result: optional(unknown()),
});
const OldRule = object({ id: string(), description: optional(string()) });
const OldRules = array(OldRule);
const Rules = object({ rules: optional(OldRules, []) });
const RuleSet = object({ id: string(), phase: string(), kind: string() });
const RuleSets = array(RuleSet);

function readTag(xml: string, tag: string): string | null {
  const start = xml.indexOf(`<${tag}>`);
  const end = xml.indexOf(`</${tag}>`, start);
  return start === -1 || end === -1 ? null : xml.slice(start + tag.length + 2, end);
}

interface Request {
  readonly method: "DELETE" | "GET" | "PUT";
  readonly body?: Uint8Array<ArrayBuffer> | string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** The files in a bucket of R2. */
export class Bucket {
  private readonly client: AwsClient;
  private readonly base: string;

  constructor(client: AwsClient, base: string) {
    this.client = client;
    this.base = base;
  }

  private async request(address: string, options: Request, turn = 1): Promise<Response> {
    try {
      const response = await this.client.fetch(this.base + address, options);
      if (response.ok) {
        return response;
      }
      const reason = await response.text();
      const [name = ""] = address.split("?");
      throw new Error(`${options.method} ${name}: ${response.status} ${reason.slice(0, 200)}`);
    } catch (error) {
      if (turn === TRIES) {
        throw error;
      }
    }
    await pause(500 * 2 ** turn);
    return this.request(address, options, turn + 1);
  }

  async put(
    key: string,
    body: Uint8Array<ArrayBuffer> | string,
    headers: Readonly<Record<string, string>>,
  ): Promise<void> {
    await this.request(`/${key}`, { method: "PUT", body, headers });
  }

  async delete(key: string): Promise<void> {
    await this.request(`/${key}`, { method: "DELETE" });
  }

  /** Every key that starts like this, with its size. */
  async list(prefix: string): Promise<Map<string, number>> {
    const all = new Map<string, number>();
    const query = `?list-type=2&prefix=${encodeURIComponent(prefix)}`;
    let next: string | null = "";
    while (next !== null) {
      // oxlint-disable-next-line no-await-in-loop -- Every answer tells where the next one starts.
      const response = await this.request(query + next, { method: "GET" });
      // oxlint-disable-next-line no-await-in-loop -- The same.
      const text = await response.text();
      for (const [entry] of text.matchAll(/<Contents>.*?<\/Contents>/gsu)) {
        all.set(readTag(entry, "Key") ?? "", Number(readTag(entry, "Size")));
      }
      const token = readTag(text, "NextContinuationToken");
      next = token === null ? null : `&continuation-token=${encodeURIComponent(token)}`;
    }
    return all;
  }
}

/** A rule of a zone. The description tells it from the others. */
export interface Rule {
  readonly description: string;
  readonly expression: string;
  readonly action: string;
  readonly action_parameters: unknown;
}

export class Cloudflare {
  private readonly token: string;

  constructor(token: string) {
    this.token = token;
  }

  private async request(method: string, address: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`${API}/${address}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const { success, errors, result } = parse(Answer, await response.json());
    if (!success) {
      const reasons = errors.map(({ code, message }) => `${code} ${message}`).join(", ");
      throw new Error(`${method} ${address.replaceAll(/[0-9a-f]{32}/gu, "…")}: ${reasons}`);
    }
    return result;
  }

  async get<const Schema extends GenericSchema>(
    address: string,
    schema: Schema,
  ): Promise<InferOutput<Schema>> {
    return parse(schema, await this.request("GET", address));
  }
  async post(address: string, body: unknown): Promise<void> {
    await this.request("POST", address, body);
  }

  /** Adds one rule to a phase of a zone, or changes the one with the same description. Others stay. */
  async setRule(zone: string, phase: string, rule: Rule): Promise<void> {
    const base = `zones/${zone}/rulesets`;
    const sets = await this.get(base, RuleSets);
    const set = sets.find((one) => one.phase === phase && one.kind === "zone");
    if (set === undefined) {
      await this.request("PUT", `${base}/phases/${phase}/entrypoint`, { rules: [rule] });
      return;
    }
    const { rules } = await this.get(`${base}/${set.id}`, Rules);
    const old = rules.find(({ description }) => description === rule.description);
    await (old === undefined
      ? this.request("POST", `${base}/${set.id}/rules`, rule)
      : this.request("PATCH", `${base}/${set.id}/rules/${old.id}`, rule));
  }

  async openBucket(account: string, name: string): Promise<Bucket> {
    const { id } = await this.get("user/tokens/verify", object({ id: string() }));
    // How R2 makes the keys of its S3 interface from a token.
    const secret = createHash("sha256").update(this.token).digest("hex");
    const client = new AwsClient({
      accessKeyId: id,
      secretAccessKey: secret,
      service: "s3",
      region: "auto",
      retries: 5,
    });
    return new Bucket(client, `https://${account}.r2.cloudflarestorage.com/${name}`);
  }
}
