import {Matrix4,type Object3D} from 'three';

/** Observe root edits without walking imported meshes on an actor-only update. */
export function trackPlanetPropRoots(){
  const matrices=new Map<Object3D,Matrix4>();
  function update(scene:Object3D,actorsChanged:boolean){
    const roots:Object3D[]=[],dirty:Object3D[]=[],removed:Object3D[]=[];
    for(const root of scene.children){
      if(!root.visible||!root.userData.stagePropSolid)continue;
      roots.push(root);
      // Stage placement, scale and yaw edit only the root.
      root.updateWorldMatrix(true,false);
      const before=matrices.get(root);
      if(before?.equals(root.matrixWorld))continue;
      dirty.push(root);
      matrices.set(root,(before??new Matrix4()).copy(root.matrixWorld));
    }
    for(const root of matrices.keys()){
      if(roots.includes(root))continue;
      removed.push(root);
      matrices.delete(root);
    }
    // With no identified edit, a roster publication can still explicitly
    // refresh CPU writes to geometry, child transforms or instance matrices.
    const audit=!actorsChanged&&!dirty.length&&!removed.length;
    return {roots,dirty:audit?roots:dirty,removed};
  }
  return {update,clear:()=>matrices.clear()};
}
