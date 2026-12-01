import { Bone, BufferGeometry, DataTexture, Float32BufferAttribute, MeshToonMaterial,
  Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { fitSleeveClearance } from './sleeveClearance';

it('uses the opaque part of a mixed atlas, then restores both sleeve layers when it becomes a cutout', () => {
  const torso=new Bone(), left=new Bone(), right=new Bone();
  torso.name='上半身2';left.name='左腕';right.name='右腕';
  left.position.x=1;right.position.x=-1;torso.add(left,right);
  const sleeve=Array.from({length:4},(_,i)=>{
    const bone=new Bone();bone.name=`右Sleeve_${i}`;right.add(bone);return bone;
  });
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute([
    -.6,-.8,.3, .6,-.8,.3, .6,-.2,.3, -.6,-.2,.3,
    -.4,-.7,.22, .4,-.7,.22, .4,-.3,.34, -.4,-.3,.34,
    -.4,-.7,.21, .4,-.7,.21, .4,-.3,.33, -.4,-.3,.33,
  ],3));
  geometry.setAttribute('uv',new Float32BufferAttribute(Array(24).fill(.5),2));
  const ordinals=[0,0,0,0,3,4,5,6,3,4,5,6];
  geometry.setAttribute('skinIndex',new Uint16BufferAttribute(ordinals.flatMap(i=>[i,0,0,0]),4));
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(ordinals.flatMap(()=>[1,0,0,0]),4));
  geometry.setIndex([0,1,2,0,2,3,4,5,6,4,6,7,8,9,10,8,10,11]);
  for(let i=0;i<3;i++)geometry.addGroup(i*6,6,i);
  const panel=new DataTexture(new Uint8Array([200,200,200,255]),1,1);
  const cutout=new DataTexture(new Uint8Array([200,200,200,0]),1,1);
  const top=new MeshToonMaterial({name:'Upper',map:panel,transparent:true,alphaTest:.01});
  const outside=new MeshToonMaterial({name:'Cloth_Sleeve'});
  const lining=new MeshToonMaterial({name:'Cloth_Sleevein'});
  const mesh=new SkinnedMesh(geometry,[top,outside,lining]);
  mesh.add(torso);mesh.updateMatrixWorld(true);mesh.bind(new Skeleton([torso,left,right,...sleeve]));
  mesh.userData.mmdPhysics={rigidBodies:sleeve.map((b,i)=>({name:b.name,boneIndex:3+i,mode:'dynamic'})),
    joints:[{rigidBodyIndexA:0,rigidBodyIndexB:1},{rigidBodyIndexA:2,rigidBodyIndexB:3}]};
  const vertex=(i:number)=>mesh.getVertexPosition(i,new Vector3());
  const control=right.matrixWorld.toArray(),before=[vertex(0),vertex(4),vertex(8)];
  const fit=fitSleeveClearance({mesh,root:mesh,renderOrderMeshes:[]});
  expect(fit?.present(1/60,true)).toBe(true);
  expect(vertex(4).z).toBeGreaterThan(before[1].z+.025);
  expect(vertex(8).z-vertex(4).z).toBeCloseTo(before[2].z-before[1].z,8);
  expect(vertex(0)).toEqual(before[0]);expect(right.matrixWorld.toArray()).toEqual(control);
  fit?.restore();top.map=cutout;
  expect(fit?.present(1/60,true)).toBe(false);
  expect([vertex(0),vertex(4),vertex(8)]).toEqual(before);
  geometry.dispose();mesh.skeleton.dispose();panel.dispose();cutout.dispose();
  for(const mat of mesh.material)mat.dispose();
});
