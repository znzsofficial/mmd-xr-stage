import { mix, sRGBTransferEOTF, uniform } from 'three/tsl';

// Relight the neutral PMX pigment using the same texture morphs as the loader.
// Room light, toon ramp, sphere map and highlights stay in the MMD composite.
export function mmdStylePigment(material) {
  const u = material.userData.mmdTslMaterialUniforms;
  const textureFactor = material.userData.mmdTslDiffuse?.factor;
  const d = uniform(u.diffuse), neutral = d.add(uniform(u.ambient)).clamp();
  const paint = sRGBTransferEOTF((textureFactor ? neutral.mul(textureFactor) : neutral).clamp());
  // Don't relight the entire neutral colour as if it all came from diffuse.
  // Where diffuse cannot account for it, retain that share of the displayed
  // MMD composite. Zero pigment likewise cannot establish a style colour.
  const directShare = d.div(neutral.max(1e-6)).clamp();
  return { paint, resolve:(styled, mmd) => mix(mmd, styled, directShare) };
}
