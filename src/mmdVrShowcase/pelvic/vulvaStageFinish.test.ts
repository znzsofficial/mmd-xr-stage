import {expect,it} from 'vitest';
import {Color,Group,Matrix4,Mesh,NoColorSpace,Vector3,type BufferAttribute,type DataTexture,type MeshStandardMaterial} from 'three';
import {createPortDrawing} from './drawing';
import {createPelvicSolver,pelvicRailMatrix} from './geometry';
import {observedCut} from './atlas/exteriorStudy';
import {setAtlasView,useAtlasSettings} from './atlas/view';
import {createSealShell} from './vulvaMesh';
import {foldStyles,formColors,vulvaHalves} from './vulvaForm';
import {createGarmentPrint,halfX,printH,printW} from './garmentPrint';
import {createGpuTissueMaterial} from './vulvaGpuFinish';
import type {TissueCover} from './vulvaStageFinish';

it('keeps the WebGPU shell submitted on partial overlap, uploads the current local print and hides it under full coverage',()=>{
  let cover:TissueCover|undefined;
  const port=createPortDrawing(new Group(),'local-cover',(roughnessMap,field)=>{
    cover=field;return createGpuTissueMaterial(roughnessMap,field);
  }),mesh=port.group.getObjectByName('pelvic:seal') as Mesh;
  const f={world:new Matrix4(),inverse:new Matrix4(),radiusM:.024,lengthM:.092,scale:1};
  const ink=createGarmentPrint(),draw=()=>port.draw(f,true,false,undefined,'off',ink.value);
  try{
    draw();expect(mesh.visible).toBe(true);
    expect(mesh.material).toMatchObject({isNodeMaterial:true,maskNode:expect.anything(),depthTest:true,depthWrite:true});
    const rect=(x0:number,x1:number)=>{
      const a=new Vector3(x0,-.10,.012),b=new Vector3(x1,-.10,.012),c=new Vector3(x1,.10,.012),d=new Vector3(x0,.10,.012);
      ink.reset();ink.triangle(a,b,c,f.radiusM);ink.triangle(a,c,d,f.radiusM);ink.commit();draw();
    };
    const inkAt=(x:number)=>cover!.field.value.image.data![Math.floor(printH/2)*printW+Math.floor((.5+x/(2*halfX*f.radiusM))*printW)];
    rect(-.08,.001);expect(mesh.visible).toBe(true);expect([inkAt(-.018),inkAt(.018)]).toEqual([255,0]);
    rect(.001,.08);expect(mesh.visible).toBe(true);expect([inkAt(-.018),inkAt(.018)]).toEqual([0,255]);
    rect(-.08,.08);expect(ink.value.covered).toBe(printW*printH);expect(mesh.visible).toBe(false);
    ink.reset();ink.commit();draw();expect(mesh.visible).toBe(true);expect(cover!.scale.value).toBe(0);
  }finally{port.dispose();}
});

it('places two tapered wet arcs, a shaded root and matte pads on the drawn attachment, not in a lit colour overlay',()=>{
  const port=createPortDrawing(new Group(),'finish'),part=port.group.getObjectByName('pelvic:seal') as Mesh;
  const mat=part.material as MeshStandardMaterial,rough=mat.roughnessMap as DataTexture,uv=part.geometry.getAttribute('uv'),color=part.geometry.getAttribute('color');
  const {data,width:w,height:h}=rough.image;
  function site(side:number,y:number,k:number){const half=vulvaHalves[side<0?0:1],rows=half.rows;
    const j=rows.reduce((best,r,i)=>Math.abs(r.sites[0].station-y)<Math.abs(rows[best].sites[0].station-y)?i:best,0);
    return ((side<0?0:rows.length)+j)*formColors.length+k;}
  function sample(i:number){return data![4*(Math.floor(uv.getY(i)*h)*w+Math.floor(uv.getX(i)*w))+1]/255;}
  try{
    expect(mat.isMeshStandardMaterial&&mat.vertexColors).toBe(true);expect(mat.metalness).toBe(0);expect(mat.roughness).toBe(1);expect(mat.emissive.getHex()).toBe(0);
    expect(rough.colorSpace).toBe(NoColorSpace);expect(rough.generateMipmaps).toBe(true);
    const left=sample(site(-1,.38,6)),right=sample(site(1,-.56,6));
    expect(left).toBeLessThan(.32);expect(right).toBeLessThan(.60);
    expect(sample(site(1,.38,6))).toBeGreaterThan(left+.18);expect(sample(site(-1,-.56,6))).toBeGreaterThan(right+.11);
    for(const y of [-1,-.55,.38,.9])for(const side of [-1,1]){
      expect(sample(site(side,y,14))).toBeGreaterThan(.83);expect(sample(site(side,y,10))).toBeGreaterThan(.73);
    }
    const ink=(i:number)=>new Color().fromBufferAttribute(color as BufferAttribute,i).convertLinearToSRGB().multiplyScalar(255);
    // A peach skin margin and coral vestibule are distinct before lighting.
    // Keep a softer warm shadow at the fold root, not the old purple stripe.
    const root=ink(site(-1,.38,9)),crest=ink(site(-1,.38,6)),pad=ink(site(-1,.38,14)),inner=ink(site(-1,.38,1));
    for(const swatch of [pad,root,crest,inner])expect(swatch.g).toBeGreaterThan(swatch.b);
    expect(inner.r-inner.g).toBeGreaterThan(pad.r-pad.g+45);expect(pad.g).toBeGreaterThan(200);
    expect(root.r).toBeGreaterThan(194);expect(crest.g-root.g).toBeGreaterThan(12);
  }finally{port.dispose();}
});

it('matches the observed cut and leaves the attachment margin stage-only, retaining UV and pigment',()=>{
  const id='finish',port=createPortDrawing(new Group(),id),mesh=port.group.getObjectByName('pelvic:seal') as Mesh,
    atlas=createSealShell(),g=mesh.geometry,at=(name:string)=>g.getAttribute(name) as BufferAttribute,
    tex=(mesh.material as MeshStandardMaterial).roughnessMap as DataTexture,bytes=tex.image.data!.slice();
  const frame={world:new Matrix4(),inverse:new Matrix4(),radiusM:.024,lengthM:.092,scale:1},solver=createPelvicSolver();
  const uvVersion=at('uv').version,roughVersion=tex.version;
  try{
    for(const style of foldStyles){setAtlasView(id,{foldStyle:style});solver.reset();
      for(const rim of ['elastic','right','off'] as const){
        let lastColor=-1;
        for(const mm of [-13,2,26,2,-13]){
          const rail=pelvicRailMatrix(frame,mm/1000);rail.elements[12]-=.004;const c=solver.step(frame,rail,{dt:1/72});
          port.draw(frame,true,false,c,rim);expect(mesh.visible&&port.group.visible).toBe(true);
          const sample={tip:c.outletLocal.toArray(),tail:c.shaftLocal[0].toArray(),shaft:c.shaftLocal.map(v=>v.toArray()),outletInside:c.outletInside,
            atCervix:c.atCervix,aligned:true,angleDeg:0,depth:c.depthM,radiusM:frame.radiusM,lengthM:frame.lengthM};
          atlas.fitCut(observedCut(sample),1,style,rim);
          const stagePos=at('position'),atlasPos=atlas.geom.getAttribute('position');let coreDiff=0,marginDiff=0;
          const columns=formColors.length,rows=vulvaHalves[0].rows;
          for(let i=0;i<stagePos.array.length;i++){
            const v=Math.floor(i/3),station=rows[Math.floor(v/columns)%rows.length].sites[0].station;
            const diff=Math.abs(stagePos.array[i]-atlasPos.array[i]*frame.radiusM);
            if(v%columns<=14&&station>=-1.56&&station<=2.68)coreDiff=Math.max(coreDiff,diff);
            else marginDiff=Math.max(marginDiff,diff);
          }
          expect(coreDiff).toBeLessThan(1e-8);expect(marginDiff).toBeGreaterThan(.001);
          expect(Buffer.from(at('color').array.buffer).equals(Buffer.from(atlas.geom.getAttribute('color').array.buffer))).toBe(true);
          if(lastColor!==-1)expect(at('color').version).toBe(lastColor);lastColor=at('color').version;
          const pv=stagePos.version,nv=at('normal').version;for(let n=0;n<3;n++)port.draw(frame,true,false,c,rim);
          expect(stagePos.version).toBe(pv);expect(at('normal').version).toBe(nv);expect(at('color').version).toBe(lastColor);
        }
      }
    }
    expect(Array.from(g.index!.array)).toEqual(Array.from(atlas.geom.index!.array));
    expect(at('uv').version).toBe(uvVersion);expect((mesh.material as MeshStandardMaterial).roughnessMap).toBe(tex);expect(tex.version).toBe(roughVersion);
    expect(Buffer.from(tex.image.data!.buffer).equals(Buffer.from(bytes.buffer))).toBe(true);
  }finally{port.dispose();atlas.geom.dispose();useAtlasSettings.setState({actors:{}});}
});
