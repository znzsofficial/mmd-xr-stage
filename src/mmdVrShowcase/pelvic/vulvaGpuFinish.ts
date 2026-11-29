import { MeshStandardNodeMaterial } from 'three/webgpu';
import { positionLocal, texture, uniform, vec2 } from 'three/tsl';
import { halfX, halfY } from './garmentPrint';
import type { TissueMaterialFactory } from './vulvaStageFinish';

// Imported only by the optional renderer. Local coordinates are world metres
// in both backends; the ordinary depth buffer still resolves the posed actor.
export const createGpuTissueMaterial: TissueMaterialFactory = (roughnessMap, cover) => {
  const material = new MeshStandardNodeMaterial({ name: 'pelvic:tissue', vertexColors: true, roughness: 1, roughnessMap });
  const scale = uniform(0).onRenderUpdate(() => cover.scale.value);
  const uv = vec2(.5).add(positionLocal.xy.mul(scale).div(vec2(2 * halfX, 2 * halfY)));
  material.maskNode = scale.lessThanEqual(0).or(texture(cover.field.value, uv).r.lessThanEqual(.5));
  return material;
};
