import { DataTexture, LinearFilter, LinearMipmapLinearFilter } from 'three';
import { mapDirectory, matchingPack, rgba8 } from './endfieldClothMaps.js';

const only = a => a.length === 1 ? a[0] : null;
async function pixels(file) {
  const head = new DataView(await file.slice(0,24).arrayBuffer());
  if (head.byteLength < 24) return;
  const w = head.getUint32(16), h = head.getUint32(20);
  if (!w || !h || w>4096 || h>4096) return;
  const rows = await rgba8(file,w,h);
  return rows && {rows,w,h};
}
function surface(data,w,h,d,mips) {
  const t = new DataTexture(data,w,h);
  t.wrapS = d.wrapS; t.wrapT = d.wrapT; t.flipY = d.flipY;
  t.magFilter = LinearFilter; t.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
  t.generateMipmaps = mips; t.needsUpdate = true; return t;
}

async function readFaceSet(diffuse, map, files) {
  // An opt-in face slot plus one unambiguous, same-atlas data set. Generic
  // PMX faces without these maps keep the procedural head-relative lighting.
  const family = diffuse.name.toLowerCase().match(/(face_\d+)_d\.png$/)?.[1];
  if (!family) return;
  const pack = await matchingPack(diffuse,files,d=>{
    const siblings = files.filter(f=>mapDirectory(f)===mapDirectory(d));
    const get = suffix=>only(siblings.filter(f=>f.name.toLowerCase().endsWith('_'+family+suffix)));
    const a = [get('_sdf.png'),get('_cm_m.png'),get('_rd.png')]; return a.every(Boolean) ? a : null;
  });
  if (!pack) return;
  const [s,m,r] = await Promise.all(pack.map(pixels));
  if (!s || !m || !r || r.h!==1 || r.w<8 || s.w!==map.image.width || s.h!==map.image.height || m.w*s.h!==m.h*s.w) return;
  const data = new Uint8Array(s.w*s.h*4);
  for(let y=0,k=0;y<s.h;y++) for(let x=0;x<s.w;x++,k+=4) {
    const i=k+y+1, j=(Math.floor((y+.5)*m.h/s.h)*(m.w*4+1))+1+4*Math.floor((x+.5)*m.w/s.w);
    data[k]=s.rows[i]; data[k+1]=s.rows[i+1]; data[k+2]=m.rows[j+1]; data[k+3]=m.rows[j];
  }
  return { field:surface(data,s.w,s.h,map,true), ramp:surface(r.rows.slice(1),r.w,1,map,false) };
}

export async function loadFaceDetails(model,indices,resolver,files) {
  const bySlot = new Map(), cache = new Map();
  for (const i of indices) {
    const material=[model.mesh.material].flat()[i], ref=material?.userData.mmdMaterial?.texturePath;
    if (!material?.map?.image || !ref) continue;
    const diffuse=await resolver.resolve(ref); if (!diffuse) continue;
    if (!cache.has(diffuse)) {
      let set; try { set=await readFaceSet(diffuse,material.map,files); } catch { /* missing/invalid optional face data */ }
      cache.set(diffuse,set);
    }
    if(cache.get(diffuse))bySlot.set(i,cache.get(diffuse));
  }
  return bySlot;
}
