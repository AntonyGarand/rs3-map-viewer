// Files and folders, for the programs in this folder.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { parse } from "valibot";
import type { GenericSchema, InferOutput } from "valibot";

/** The folder web/. */
export const WEB: string = path.join(import.meta.dirname, "..");

/** The names of all files under a folder, with slashes. */
export function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"),
    );
}

/** Reads JSON and checks that everything is there. */
export function readJson<const Schema extends GenericSchema>(
  file: string,
  schema: Schema,
): InferOutput<Schema> {
  return parse(schema, JSON.parse(readFileSync(file, "utf8")));
}

/** Builds the pages, optionally with more environment variables. */
export function buildPages(variables: Readonly<Record<string, string>> = {}): void {
  const vite = path.join(WEB, "node_modules/vite/bin/vite.js");
  execFileSync(process.execPath, [vite, "build", "--logLevel", "warn"], {
    cwd: WEB,
    stdio: "inherit",
    env: { ...process.env, ...variables },
  });
}
