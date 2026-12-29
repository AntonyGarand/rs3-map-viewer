// Finding places: what a search text means, and what a place is called.

/** North of this row of tiles there are only caves and the like. */
export const SURFACE = 4160;

const plain = (text) => text.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "");

/** What can be searched: { name, kind, x, z, level, key }, made from the atlas of the asset service. */
export function makeIndex({ towns, areas, people }) {
  const all = [];
  const seen = new Set();
  const names = new Set();
  const add = (name, kind, x, z, level, weight) => {
    const key = plain(name);
    // The same name close by is the same place.
    const near = `${key} ${x >> 6} ${z >> 6}`;
    if (!key || seen.has(near)) return;
    seen.add(near);
    names.add(key);
    all.push({ name, kind, x, z, level, key, weight });
  };
  for (const [name, x, z, size] of [...towns].sort((a, b) => b[3] - a[3])) add(name, size > 0 ? "Town or region" : "Place", x, z, 0, 30 + size * 10);
  // Several maps of the game show the same area, or a town.
  for (const [name, x, z, level] of areas) if (!names.has(plain(name))) add(name, "Area", Math.round(x), Math.round(z), level, 25);
  for (const [name, spots] of Object.entries(people)) {
    const [x, z, level] = spots[0];
    all.push({ name, kind: spots.length > 1 ? `NPC, ${spots.length} places` : "NPC", x, z, level, key: plain(name), weight: 0, spots });
  }
  return all;
}

/** The best matches for a text. "3222, 3218" and "3222 3218 1" are places as well. */
export function search(index, text, most = 30) {
  const numbers = /^\s*(\d{1,5})[\s,]+(\d{1,5})(?:[\s,]+([0-3]))?\s*$/.exec(text);
  if (numbers) {
    const [x, z, level] = numbers.slice(1).map((v) => Number(v ?? 0));
    if (x >= 128 * 64 || z >= 256 * 64) return [];
    return [{ name: `${x}, ${z}`, kind: "Coordinates", x, z, level }];
  }
  const wanted = plain(text).trim();
  if (!wanted) return [];
  const words = wanted.split(/\s+/);
  const score = ({ key, weight }) => {
    if (!words.every((word) => key.includes(word))) return 0;
    const start = key === wanted ? 1000 : key.startsWith(wanted) ? 300 : (` ${key}`).includes(` ${wanted}`) ? 150 : 50;
    return start + weight - key.length * 0.5;
  };
  return index.map((place) => [score(place), place]).filter(([points]) => points > 0)
    .sort(([a], [b]) => b - a).slice(0, most).map(([, place]) => place);
}

/** What the map calls a place, or an empty text. */
export function nameOf({ towns, areas }, x, z) {
  // Below ground, and in places apart from the world, the smallest map around the spot.
  let best = "", least = Infinity;
  if (z >= SURFACE) {
    for (const [name, , , , size, parts] of areas) {
      if (size < least && parts.some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1)) [best, least] = [name, size];
    }
    return best;
  }
  // The building one stands in, then the town, then what is close, then the region.
  const near = (kind, reach) => {
    let name = "", least = reach;
    for (const [town, tx, tz, size] of towns) {
      const far = Math.max(Math.abs(tx - x), Math.abs(tz - z));
      if (Math.min(size, 2) === kind && far <= least) [name, least] = [town, far];
    }
    return name;
  };
  return near(0, 10) || near(1, 60) || near(0, 40) || near(2, 160);
}
