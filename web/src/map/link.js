// The address of a view: #x,z,height,yaw,pitch in tiles and degrees, or #x,z.

export function writeView({ x, z, height, yaw, pitch }) {
  return `#${[x.toFixed(1), z.toFixed(1), height.toFixed(1), yaw, pitch].join(",")}`;
}

export function readView(hash) {
  const numbers = hash.replace(/^#/, "").split(",").map((v) => (v.trim() === "" ? NaN : Number(v)));
  if (numbers.some((v) => !Number.isFinite(v))) return null;
  const [x, z, height, yaw, pitch] = numbers;
  if (!(x >= 0 && x < 128 * 64 && z >= 0 && z < 256 * 64)) return null;
  if (numbers.length === 2) return { x: Math.floor(x), z: Math.floor(z) };
  if (numbers.length !== 5 || Math.abs(height) > 1000 || Math.abs(pitch) > 90) return null;
  return { x, z, height, yaw, pitch };
}
