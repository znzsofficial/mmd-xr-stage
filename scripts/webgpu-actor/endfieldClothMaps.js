import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat } from 'three';
import { unzlibSync } from 'three/addons/libs/fflate.module.js';

export const normalStrength = .82;
export const varianceLimit = .25;

// Decode data, not display pixels. Canvas can premultiply packed material data.
export async function stylePngRows(file, w, h, channels) {
  const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer);
  const colorType = channels === 3 ? 2 : 6;
  if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(16) !== w || view.getUint32(20) !== h || bytes[24] !== 8 || bytes[25] !== colorType || bytes[26] || bytes[27] || bytes[28]) return;
  const parts = []; let size = 0;
  for (let i = 8; i + 12 <= bytes.length;) {
    const n = view.getUint32(i), type = view.getUint32(i + 4);
    if (i + 12 + n > bytes.length) return;
    if (type === 0x49444154) { parts.push(bytes.subarray(i + 8, i + 8 + n)); size += n; }
    if (type === 0x49454e44) break;
    i += n + 12;
  }
  const compressed = new Uint8Array(size); let offset = 0;
  for (const part of parts) { compressed.set(part, offset); offset += part.length; }
  const stride = w * channels, length = h * (stride + 1);
  const rows = unzlibSync(compressed, { out: new Uint8Array(length + 1) });
  if (rows.length !== length) return;
  for (let y = 0; y < h; y++) {
    const i = y * (stride + 1), mode = rows[i];
    if (mode > 4) return;
    if (mode) for (let x = 0; x < stride; x++) {
      const j = i + 1 + x;
      const a = x >= channels ? rows[j - channels] : 0;
      const b = y ? rows[j - stride - 1] : 0;
      const c = y && x >= channels ? rows[j - stride - 1 - channels] : 0;
      const da = Math.abs(b-c), db = Math.abs(a-c), dc = Math.abs(a+b-2*c);
      rows[j] += mode === 1 ? a : mode === 2 ? b : mode === 3 ? (a+b) >>> 1 : da <= db && da <= dc ? a : db <= dc ? b : c;
    }
  }
  return rows;
}

export const rgba8 = (file, w, h) => stylePngRows(file, w, h, 4);

const path = f => (f.webkitRelativePath || f.name).replaceAll('\\','/').toLowerCase();
export const mapDirectory = f => path(f).slice(0,-f.name.length);

// Map packs may reside beside a byte-identical second copy of the diffuse.
// Never pair files on a basename shared by unrelated actor directories.
export async function matchingPack(diffuse, files, pair) {
  const local = pair(diffuse); if (local) return local;
  const twins = files.filter(f => f.name.toLowerCase() === diffuse.name.toLowerCase() && f.size === diffuse.size && mapDirectory(f) !== mapDirectory(diffuse) && pair(f));
  if (twins.length !== 1) return;
  const [a,b] = await Promise.all([diffuse,twins[0]].map(async f => new Uint8Array(await f.arrayBuffer())));
  if (a.every((v,i) => b[i] === v)) return pair(twins[0]);
}

async function packedData(diffuse, files, w, h) {
  if (!diffuse || !/_D\.png$/i.test(diffuse.name) || !w || !h || w*h > 4096**2) return;
  function pair(d) {
    const sibling = suffix => files.filter(f => path(f) === path(d).replace(/_d\.png$/,suffix));
    const n = sibling('_n.png'), p = sibling('_p.png');
    return n.length === 1 && p.length === 1 ? [n[0],p[0]] : null;
  }
  const companions = await matchingPack(diffuse,files,pair);
  if (!companions) return;
  const [normal,params] = await Promise.all(companions.map(f => rgba8(f,w,h)));
  if (!normal || !params) return;
  const packed = new Uint8Array(w*h*4);
  for (let y=0;y<h;y++) for (let j=y*w*4;j<(y+1)*w*4;j+=4) {
    const i = j+y+1;
    if (normal[i+2] !== 0 || normal[i+3] !== 255) return; // RG-packed tangent normal, not an RGB detail map
    packed[j] = normal[i]; packed[j+1] = normal[i+1]; packed[j+2] = params[i]; packed[j+3] = params[i+3];
  }
  return packed;
}

function normalVarianceMips(packed, width, height) {
  const mips = [];
  let means, hasVariance = false;
  while (width > 1 || height > 1) {
    const w = Math.max(1, Math.floor(width / 2)), h = Math.max(1, Math.floor(height / 2));
    const data = new Uint8Array(w * h), next = new Float32Array(w * h * 3);
    const inverseArea = (w * h) / (width * height);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const top = y * height / h, bottom = (y + 1) * height / h;
      const left = x * width / w, right = (x + 1) * width / w;
      let mx = 0, my = 0, mz = 0;
      // Area weights include the edge texels of odd and rectangular maps.
      for (let sy = Math.floor(top); sy < bottom; sy++) for (let sx = Math.floor(left); sx < right; sx++) {
        const wy = Math.min(bottom, sy + 1) - Math.max(top, sy);
        const j = sy * width + sx;
        const weight = wy * (Math.min(right, sx + 1) - Math.max(left, sx));
        if (means) {
          mx += means[j * 3] * weight;
          my += means[j * 3 + 1] * weight;
          mz += means[j * 3 + 2] * weight;
        } else {
          // Reconstruct and scale each unit normal before averaging, as
          // in NormalRGPacking. Filtered RG alone cannot recover mean Z.
          const tx = packed[j * 4] * (2 / 255) - 1, ty = packed[j * 4 + 1] * (2 / 255) - 1;
          const nx = tx * normalStrength, ny = -ty * normalStrength;
          const z2 = Math.max(0, 1 - tx * tx - ty * ty);
          const scale = weight / Math.sqrt(nx * nx + ny * ny + z2);
          mx += nx * scale; my += ny * scale; mz += Math.sqrt(z2) * scale;
        }
      }
      mx *= inverseArea; my *= inverseArea; mz *= inverseArea;
      // Carry the unnormalized mean to the next level: averaging child
      // variances alone would miss a footprint spanning different folds.
      next[i * 3] = mx; next[i * 3 + 1] = my; next[i * 3 + 2] = mz;
      const variance = Math.max(0, 1 - (mx * mx + my * my + mz * mz));
      data[i] = Math.round(Math.min(1, variance / varianceLimit) * 255);
      hasVariance ||= data[i] > 0;
    }
    mips.push({data, width:w, height:h});
    means = next; width = w; height = h;
  }
  return hasVariance ? mips : [];
}

export function attachClothNormalVariance(dataMap, mips) {
  if (!mips?.length) return;
  const {data, width, height} = mips[0];
  const t = new DataTexture(data, width, height, RedFormat);
  t.name = 'Endfield cloth normal variance';
  t.wrapS = dataMap.wrapS; t.wrapT = dataMap.wrapT;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
  t.mipmaps = mips; t.needsUpdate = true;
  dataMap.userData.normalVariance = t;
  dataMap.addEventListener('dispose', () => t.dispose());
}

export async function loadClothDetails(model, indices, resolver, files) {
  const maps = new Map(), cache = new Map();
  for (const i of indices) {
    const m = [model.mesh.material].flat()[i], d = m?.map, ref = m?.userData.mmdMaterial?.texturePath;
    if (!d?.image || !ref) continue;
    const file = await resolver.resolve(ref), w = d.image.width, h = d.image.height;
    if (!cache.has(file)) {
      let data;
      try { data = await packedData(file,files,w,h); } catch { /* unsupported optional pair: keep original grade */ }
      const t = data ? new DataTexture(data,w,h) : null;
      if (t) {
        t.wrapS = d.wrapS; t.wrapT = d.wrapT; t.flipY = d.flipY;
        t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
        try { attachClothNormalVariance(t, normalVarianceMips(data, w, h)); }
        catch { /* keep the validated RG/P pair if the optional mip bake fails */ }
      }
      cache.set(file,t);
    }
    const t = cache.get(file); if (t) maps.set(i,t);
  }
  return maps;
}
