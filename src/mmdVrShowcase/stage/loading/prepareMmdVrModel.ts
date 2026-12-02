import {MeshDepthMaterial,RGBADepthPacking,type Object3D,type SkinnedMesh} from 'three';
import {useRigSpaceSkinning} from './rigSpaceSkinning';

/** Animated MMD bounds can be stale after morphs, causing incorrect per-eye culling in VR. */
export function prepareMmdVrModel(root: Object3D) {
  root.traverse((object) => {
    object.frustumCulled = false;
    const mesh = object as SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const g = mesh.geometry;
    // The loader gives the logical source an empty range when proxies or split
    // bodies draw the authored faces. r187 prepares each eligible group per eye
    // before checking that range. Layers exclude only the source, not its children.
    if (mesh.userData.mmdModel && g.drawRange.start === 0 && g.drawRange.count === 0) {
      mesh.layers.disableAll();
    }
    if(g.attributes.matricesSdefEnabled||g.attributes.matricesQdefEnabled){
      // Stage enables cast-only directional shadows even for source materials
      // without an authored depth material. The renderer default uses LBS.
      if(!mesh.userData.mmdOutlineProxy&&!mesh.customDepthMaterial)mesh.customDepthMaterial=new MeshDepthMaterial({depthPacking:RGBADepthPacking});
      for(const m of [...[mesh.material].flat(),mesh.customDepthMaterial,mesh.customDistanceMaterial])if(m)useRigSpaceSkinning(m);
    }
  });
}
