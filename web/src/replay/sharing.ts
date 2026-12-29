// Ways to give a replay to someone else.

import { MAX_LINK, pack } from "./link.ts";

/** Some chat programs refuse links with more letters. */
const LONG_LINK = 2000;
/** Milliseconds that a browser may need to save a file. */
const SAVING = 10_000;

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    throw new Error("The browser did not allow copying.", { cause: error });
  }
}

/** Copies a link to a replay and returns what to tell about it. `id` is its name on this website. */
export async function copyLink(text: string, id: string | null): Promise<string> {
  const page = location.origin + location.pathname;
  if (id !== null) {
    await copyText(`${page}?r=${id}`);
    return "Link copied.";
  }
  const link = `${page}#d=${await pack(text)}`;
  if (link.length > MAX_LINK) {
    throw new Error("This recording is too long for a link. Use “Save file” and send the file.");
  }
  await copyText(link);
  const length = link.length.toLocaleString("en");
  const advice = link.length > LONG_LINK ? " If your chat refuses it, use “Save file”." : "";
  return `Link copied. The whole replay is inside it, so it is long: ${length} letters.${advice}`;
}

export function saveFile(text: string, title: string): void {
  const name = title
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-|-$/gu, "")
    .toLowerCase();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = `${name === "" ? "replay" : name}.rs3replay`;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
  }, SAVING);
}
