import type { Material, Mesh, SkinnedMesh } from 'three';

/** Outside a draw, shared geometry has the source or split body's range.
 * Older loader proxies keep their own range on a separate geometry. */
export function modelDrawRange(mesh:Mesh):Readonly<{start:number;count:number}>{
  const {mmdMaterialRenderProxy,mmdOutlineProxy}=mesh.userData;
  for(const proxy of [mmdMaterialRenderProxy,mmdOutlineProxy]){
    const start=proxy?.start,count=proxy?.count;
    if(Number.isSafeInteger(start)&&start>=0&&Number.isSafeInteger(count)&&count>=0)return {start,count};
  }
  return mesh.geometry.drawRange;
}

export function modelDrawBodies(source: SkinnedMesh): readonly SkinnedMesh[] {
  const splits: readonly SkinnedMesh[] | undefined = source.userData.mmdMorphSplitBodyMeshes;
  return splits?.length ? splits : [source];
}

type ColorDraw = { owner: SkinnedMesh; material: Material; slot: number; start: number; end: number };

/** Body supplies vertex indices and skinning. The owner supplies the actual
 * draw range and material; WebGL may put those on a separate shared proxy. */
export function modelColorDrawRanges(model: {mesh: SkinnedMesh; renderOrderMeshes: readonly SkinnedMesh[]},
  body: SkinnedMesh, vertexCount: number): ColorDraw[] {
  const total = body.geometry.index?.count ?? vertexCount;
  const bodyRange = modelDrawRange(body);
  const owners = body === model.mesh && bodyRange.count === 0 ? model.renderOrderMeshes : [body];
  const result: ColorDraw[] = [];
  for (const owner of owners) {
    const range = owner === body ? bodyRange : modelDrawRange(owner);
    const materials = owner.material;
    const add = (material: Material | undefined, slot: number, start: number, end: number) => {
      if (!material || end <= start || material.userData.mmdTslOutlineMaterial || material.userData.mmdShadowOnlyRenderProxy) return;
      result.push({ owner, material, slot, start, end });
    };
    if (!Array.isArray(materials)) {
      add(materials, 0, Math.max(0, range.start), Math.min(total, range.start + range.count));
      continue;
    }
    for (const group of owner.geometry.groups) {
      const slot = group.materialIndex ?? 0;
      const start = Math.max(0, group.start, range.start);
      const end = Math.min(total, group.start + group.count, range.start + range.count);
      add(materials[slot], slot, start, end);
    }
  }
  return result;
}
