// Fetches and unpacks the files of the asset service, away from the page so
// that playback does not stutter. assets/src/pack.rs describes the files.

import { MeshoptDecoder } from "meshoptimizer/decoder";
import { layOut } from "./layout.js";

const CORNER = 20, SKIN = 12, BONE = 24, SPOT = 64, SOIL = 8; // bytes

async function load(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  if (url.endsWith("/atlas")) return [await response.json(), []];
  const bytes = new Uint8Array(await response.arrayBuffer());
  await MeshoptDecoder.ready;

  const headLength = new DataView(bytes.buffer).getUint32(0, true);
  const file = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLength)));
  const data = bytes.subarray(4 + headLength);
  const moved = [];
  const part = ([first, length]) => data.subarray(first, first + length);
  const plain = (place) => {
    const { buffer } = part(place).slice();
    moved.push(buffer);
    return buffer;
  };
  const vertices = (place, size) => {
    const target = new Uint8Array(place[2] * size);
    MeshoptDecoder.decodeVertexBuffer(target, place[2], size, part(place));
    moved.push(target.buffer);
    return target.buffer;
  };

  for (const name of ["mesh", "bending"]) {
    const mesh = file[name];
    if (!mesh) continue;
    const index = new Uint8Array(mesh.index[2] * 4);
    MeshoptDecoder.decodeIndexBuffer(index, mesh.index[2], 4, part(mesh.index));
    moved.push(index.buffer);
    file[name] = {
      corners: vertices(mesh.corners, CORNER),
      skins: mesh.skins.map((place) => vertices(place, SKIN)),
      index: index.buffer,
    };
  }
  if (file.laid?.pieces.length > 0) {
    const { laid, models } = file;
    const unpacked = (place, size) => {
      const target = new Uint8Array(place[2] * size);
      MeshoptDecoder.decodeVertexBuffer(target, place[2], size, part(place));
      return target;
    };
    const index = new Uint8Array(models.index[2] * 4);
    MeshoptDecoder.decodeIndexBuffer(index, models.index[2], 4, part(models.index));
    const { land, mesh } = layOut({
      ...laid, corners: unpacked(models.corners, CORNER), index: new Uint32Array(index.buffer), materials: file.materials,
      spots: unpacked(laid.spots, SPOT), ground: unpacked(laid.ground, SOIL),
    }, file.mesh);
    moved.splice(0, moved.length, ...moved.filter((b) => b !== file.mesh.corners && b !== file.mesh.index), mesh.corners, mesh.index);
    file.land.push(...land);
    file.mesh = { ...file.mesh, ...mesh };
  }
  delete file.laid;
  delete file.models;
  if (file.mats) file.mats = new Float32Array(plain(file.mats));
  if (file.heights) file.heights = new Float32Array(plain(file.heights));
  if (file.tiles) file.tiles = new Uint8Array(plain(file.tiles));
  for (const animation of [...file.animations ?? [], ...(file.alive ?? []).map((form) => form.animation)]) {
    animation.data = new Uint16Array(vertices(animation.data, BONE));
  }
  return [file, moved];
}

onmessage = async ({ data: { id, url } }) => {
  try {
    const [file, moved] = await load(url);
    postMessage({ id, file }, moved);
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
