import {Bone,Float32BufferAttribute,Group,Matrix4,MeshBasicMaterial,PlaneGeometry,Skeleton,SkinnedMesh,Uint16BufferAttribute,Vector3} from 'three';
import {expect,it,vi} from 'vitest';
import {createEggSurface,type EggSurfaceBackend} from './eggSurface';
import {adjustRemoteEgg,clearRemoteEgg,selectEggSite,startEggBinding,type EggOffset} from './remoteMotor';
import {createWearableCollider} from './wearableCollider';

it('sits on the drawn outer panel at chest and waist, follows its bone, and unwinds only the contacted patch',()=>{
  const root=new Group(),geometry=new PlaneGeometry(.6,1.7,24,64).translate(0,.85,0),p=geometry.attributes.position;
  geometry.setAttribute('skinIndex',new Uint16BufferAttribute(new Uint16Array(p.count*4),4));
  const weights=new Float32Array(p.count*4);for(let i=0;i<p.count;i++)weights[i*4]=1;
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
  const mat=new MeshBasicMaterial(),mesh=new SkinnedMesh(geometry,mat),bone=new Bone();mesh.add(bone);root.add(mesh);mesh.bind(new Skeleton([bone]));
  const coat=mesh.clone(false);coat.geometry=geometry.clone().translate(0,0,.08);coat.material=mat.clone();coat.bind(mesh.skeleton,mesh.bindMatrix);root.add(coat);
  mesh.userData.mmdMorphSplitBodyMeshes=[mesh,coat];root.updateMatrixWorld(true);
  const source=createEggSurface({root,mesh,renderOrderMeshes:[]}),out=new Group(),outer=coat.geometry.attributes.position,rest=outer.array.slice();
  for(const site of ['cloth','chest'] as const){
    function pose(offset:EggOffset,wave:number){
      source.advance(site,offset,1,Infinity);
      return source.pose(out,site,offset,1,wave,1);
    }
    expect(pose([0,0,0],0)).toBe(true);expect(out.position.z).toBeGreaterThan(.08);
    const baseline=out.position.clone();pose([0,0,0],1);source.apply(1);
    let changed=0;for(let i=0;i<p.count;i++)if(outer.getY(i)!==rest[3*i+1]){changed++;expect(Math.abs(outer.getY(i)-baseline.y)).toBeLessThan(.12);}
    expect(changed).toBeGreaterThan(4);expect(changed).toBeLessThan(p.count/8);expect(out.position.distanceTo(baseline)).toBeGreaterThan(.01);
    source.restore();expect(outer.array).toEqual(rest);
    bone.rotation.z=.8;root.updateMatrixWorld(true);pose([0,0,0],0);
    expect(out.position.distanceTo(baseline.applyQuaternion(bone.quaternion))).toBeLessThan(.00001);
    bone.rotation.z=0;root.updateMatrixWorld(true);pose([0,0,10],1);source.apply(1);expect(source.touching).toBe(false);expect(outer.array).toEqual(rest);
    coat.visible=false;pose([0,0,0],0);expect(out.position.z).toBeLessThan(.02);coat.visible=true;
  }
  expect(new Vector3().fromBufferAttribute(p,0).z).toBe(0);
});

it('parks a fit while its replacement is pending and supplies the sparse backend with all touched material slots',()=>{
  const root=new Group(),g=new PlaneGeometry(.6,1.7,24,64).translate(0,.85,0);
  const color=new MeshBasicMaterial(),edge=new MeshBasicMaterial();edge.userData.mmdTslOutlineMaterial=true;
  g.addGroup(0,g.index!.count,0);g.addGroup(0,g.index!.count,1);
  const mesh=new SkinnedMesh(g,[color,edge]);mesh.bind(new Skeleton([]));root.add(mesh);root.updateMatrixWorld(true);
  const apply=vi.fn<EggSurfaceBackend['apply']>();
  const gpu:EggSurfaceBackend={position:g.attributes.position,uv:g.attributes.uv,morphs:[],sampleable:()=>true,apply,restore:()=>{}};
  const receiver=createWearableCollider(),model={root,mesh,renderOrderMeshes:[]},out=new Group(),collider=new Matrix4();
  let wallMs=0, frameMs=0;
  const clock=vi.spyOn(performance,'now').mockImplementation(()=>wallMs+=2); // one scan slice per deadline check
  function tick(){
    receiver.begin(root,frameMs+=16,true,model,gpu);
    const collides=receiver.write(collider);
    receiver.present(out);
    expect(out.visible).toBe(collides);
  }
  function waitForFit(){for(let i=0;i<240&&!out.visible;i++)tick();expect(out.visible).toBe(true);}
  try{
    startEggBinding('wearer');tick();expect(out.visible).toBe(false);waitForFit();
    expect(apply.mock.calls[0][0].materialSlots).toEqual([0,1]);
    const start=out.position.clone(),applied=apply.mock.calls.length;
    adjustRemoteEgg(0,8);tick();expect(out.visible).toBe(false);
    expect(apply).toHaveBeenCalledTimes(applied);
    selectEggSite('chest');tick();expect(out.visible).toBe(false);waitForFit();
    expect(out.position.y-start.y).toBeGreaterThan(.25);
    expect(Math.abs(out.position.x-start.x)).toBeLessThan(.09);
  }finally{clearRemoteEgg();clock.mockRestore();g.dispose();color.dispose();edge.dispose();mesh.skeleton.dispose();}
});
