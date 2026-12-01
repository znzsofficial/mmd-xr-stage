import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat } from 'three';
import { azurFaceStem } from '../../src/mmdVrShowcase/mmdRuntime/azurPromiliaSlots.js';
import { mapDirectory, matchingPack, stylePngRows } from './endfieldClothMaps.js';

async function faceFile(diffuse, stem, files) {
  const matches = files.filter(f => azurFaceStem(f.name, 'sdf__r0y0') === stem);
  const siblings = matches.filter(f => mapDirectory(f) === mapDirectory(diffuse));
  if (siblings.length) return siblings.length === 1 ? siblings[0] : undefined;
  if (matches.length !== 1) return;

  // Some native packs separate the exact-stem field from the diffuse. Use
  // the unique field in this already-scoped pack, or require the usual
  // byte-identical diffuse beside it if there is more than one possible owner.
  const [candidate] = matches;
  if (!files.some(f => f !== diffuse && azurFaceStem(f.name, 'd__y0a3') === stem)) return candidate;
  return matchingPack(diffuse, files, f => mapDirectory(f) === mapDirectory(candidate) ? candidate : null);
}

function redField(rows, width, height, channels) {
  const data = new Uint8Array(width * height), histogram = new Uint32Array(256);
  let across = 0, down = 0, abrupt = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, red = rows[channels * i + y + 1];
    data[i] = red;
    histogram[red]++;
    const dx = x ? Math.abs(red - data[i - 1]) : 0;
    const dy = y ? Math.abs(red - data[i - width]) : 0;
    if (dx > 0 && dx <= 32) across++;
    if (dy > 0 && dy <= 32) down++;
    abrupt += Number(dx > 32) + Number(dy > 32);
  }
  // The azimuth field must be graded across the atlas, not a solid, binary
  // mask, ramp strip, or noise. Only R participates in this check.
  const minimum = Math.max(1, Math.floor(data.length / 512));
  if (across < minimum || down < minimum || abrupt > across + down) return;
  const levels = [...histogram.keys()].filter(i => histogram[i] >= minimum);
  if (levels.length >= 4 && levels.at(-1) - levels[0] >= 16) return data;
}

async function readField(slot, diffuse, stem, files) {
  const file = await faceFile(diffuse, stem, files);
  if (!file) return;
  const header = new DataView(await file.slice(0, 26).arrayBuffer());
  if (header.byteLength !== 26) return;
  const width = header.getUint32(16), height = header.getUint32(20), color = header.getUint8(25);
  if (width < 2 || height < 2 || width > 4096 || height > 4096 ||
    !(slot.width > 0 && slot.height > 0) || width * slot.height !== height * slot.width || (color !== 2 && color !== 6)) return;
  const channels = color === 2 ? 3 : 4;
  const rows = await stylePngRows(file, width, height, channels);
  const data = rows && redField(rows, width, height, channels);
  if (!data) return;
  const field = new DataTexture(data, width, height, RedFormat);
  const { wrapS, wrapT, flipY } = slot;
  Object.assign(field, { wrapS, wrapT, flipY, magFilter:LinearFilter, minFilter:LinearMipmapLinearFilter, generateMipmaps:true });
  return { field, ramp:undefined };
}

export async function loadAzurFaceMaps(inputs, files) {
  const bySlot = new Map(), cache = new Map();
  for (const slot of inputs) {
    if (slot.role !== 'azurFace') continue;
    const diffuse = files[slot.file], stem = azurFaceStem(diffuse?.name, 'd__y0a3');
    if (!stem || stem !== azurFaceStem(slot.ref, 'd__y0a3')) continue;
    const key = [slot.file, slot.width, slot.height, slot.wrapS, slot.wrapT, slot.flipY].join(':');
    if (!cache.has(key)) {
      let set;
      try { set = await readField(slot, diffuse, stem, files); } catch { /* an optional field can fall back to facial lighting */ }
      cache.set(key, set);
    }
    const set = cache.get(key);
    if (set) bySlot.set(slot.i, set);
  }
  return bySlot;
}
