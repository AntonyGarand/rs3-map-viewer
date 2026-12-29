// Puts a whole recording inside a link, after the "#". Browsers do not send
// that part to any server, so sharing such a link uploads nothing.

/** Letters; longer links get cut off by chat programs. */
export const MAX_LINK = 30_000;
/** Bytes; stops a bad link from filling the memory. */
const MAX_TEXT = 20 * 1024 * 1024;

/** The recording as letters that are safe in a link. */
export async function pack(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const binary = Array.from(bytes, (byte) => String.fromCodePoint(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function inflate(letters: string): Promise<string> {
  const binary = atob(letters.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (letter) => letter.codePointAt(0) ?? 0);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const piece of stream) {
    size += piece.length;
    if (size > MAX_TEXT) {
      throw new Error("too big");
    }
    text += decoder.decode(piece, { stream: true });
  }
  return text + decoder.decode();
}

export async function unpack(letters: string): Promise<string> {
  try {
    return await inflate(letters);
  } catch (error) {
    throw new Error("This link is damaged. Perhaps the end of it was cut off.", { cause: error });
  }
}
