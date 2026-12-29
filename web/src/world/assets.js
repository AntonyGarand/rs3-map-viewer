// The asset service: which build of the game it has, and its files.

export const ASSETS = new URL("game/", document.baseURI).href;

// A site of plain files says it in the page, see host.js.
const told = document.getElementById("game-info")?.textContent;
let info = told ? Promise.resolve(JSON.parse(told)) : null;
/** { build, outfits } */
export function assetInfo() {
  info ??= fetch(`${ASSETS}info`).then((response) => {
    if (!response.ok) throw new Error(`answer ${response.status}`);
    return response.json();
  }).catch((error) => {
    info = null; // ask again next time
    console.warn(error);
    throw new Error("The game world could not be loaded. Try again in a moment.");
  });
  return info;
}

// Three workers: while one unpacks a big map square, the others get what is far away, and people.
const waiting = new Map();
let next = 0, workers = null;
function startWorkers() {
  return [0, 1, 2].map(() => {
    const worker = new Worker(new URL("./loader.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: { id, file, error } }) => {
      const { resolve, reject } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(error));
      else resolve(file);
    };
    return worker;
  });
}

/** Runs tasks in order, only some at the same time. */
function makeQueue(most) {
  const tasks = [];
  let running = 0;
  const next = () => {
    if (running >= most || tasks.length === 0) return;
    running++;
    const { task, resolve, reject } = tasks.shift();
    task().then(resolve, reject).finally(() => { running--; next(); });
  };
  return (task) => new Promise((resolve, reject) => {
    tasks.push({ task, resolve, reject });
    next();
  });
}
// Browsers open only six connections to a server without HTTPS, and one for everything with it.
const more = location.protocol === "https:" ? 3 : 1;
const queues = [makeQueue(6 * more), makeQueue(2 * more), makeQueue(4 * more)]; // one for each worker
const pictures = makeQueue(12 * more), mapPictures = makeQueue(8 * more);

/**
 * An unpacked file, such as "square/50_50". Null if isWanted says no when its
 * turn has come: someone who flies fast leaves places before they are loaded.
 */
export async function loadFile(name, isWanted = () => true) {
  const { build } = await assetInfo();
  workers ??= startWorkers();
  const which = ["square", "far"].indexOf(name.split("/")[0]) + 1;
  return queues[which](async () => {
    if (!isWanted()) return null;
    return new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      workers[which].postMessage({ id, url: `${ASSETS}${build}/${name}` });
    });
  });
}

async function fetchPicture(url) {
  for (let turn = 0; ; turn++) {
    try {
      const response = await fetch(url);
      if (response.ok || response.status === 404) return response;
      throw new Error(`answer ${response.status}`);
    } catch (error) {
      if (turn === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** turn));
    }
  }
}

export async function loadPicture(name, options) {
  const { build } = await assetInfo();
  const queue = name.startsWith("map/") ? mapPictures : pictures;
  return queue(async () => {
    const response = await fetchPicture(`${ASSETS}${build}/${name}`);
    if (!response.ok) throw new Error(`no ${name}`);
    return createImageBitmap(await response.blob(),
      { premultiplyAlpha: "none", colorSpaceConversion: "none", ...options });
  });
}
