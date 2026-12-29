// Puts a whole recording inside a link, after the "#". Browsers do not send
// that part to any server, so sharing such a link uploads nothing.

export const MAX_LINK = 30000;        // letters; longer links get cut off by chat programs
const MAX_TEXT = 20 * 1024 * 1024;    // bytes; stops a bad link from filling the memory

/** The recording as letters that are safe in a link. */
export async function pack(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function unpack(letters) {
  try {
    const binary = atob(letters.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (letter) => letter.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const decoder = new TextDecoder();
    let text = "", size = 0;
    for (const reader = stream.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > MAX_TEXT) {
        await reader.cancel();
        throw new Error("too big");
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    throw new Error("This link is damaged. Perhaps the end of it was cut off.");
  }
}
