import { Matrix3, Matrix4, Vector3, type Bone, type Material, type Object3D, type Texture } from 'three';
import type { WandModel } from '../play/wandSurface';
import { textureTexelAlpha } from '../play/wandOpacity';
import { shownObject, stockingDraws, type StockingDraw } from '../wardrobe/stockingDraws';
import { ClothDepthLimit } from './clothStrain';

const sleeveName = /袖|(?:^|[^a-z])sleeve(?:s|in(?:ner)?|out(?:er)?)?(?=$|[^a-z])/i;
const shirtName = /^(?:(?:cloth|prop)?(?:upper(?:body)?|shirt|blouse|bodice|top)|胸衣|上衣|上着|胴衣|シャツ)$/i;
const armName = /^(?:[左右](?:腕|上腕|前腕|上臂|前臂|ひじ|肘)|(?:left|right|[lr])(?:upperarm|arm|forearm|elbow)|(?:upperarm|forearm|elbow)[lr])$/i;
const torsoName = /^(?:上半身[12]?|upperbody[12]?|upperchest|chest|spine[12]?)$/i;
const sideName = /^(?:左|left|(?:upperarm|forearm|elbow)l$)|^l(?:upperarm|arm|forearm|elbow)$/i;
const maxLift = .24; // fraction of the actor's shoulder span
const bare = (s:string) => s.normalize('NFKC').replace(/[\s_.-]+/g,'');
const names = (b:Bone) => [b.userData.mmdBoneName, b.userData.mmdEnglishBoneName, b.name].filter((s):s is string=>typeof s==='string');
const sleeves = (s:string) => sleeveName.test(s.normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1 $2'));
const visible = (m:Material) => m.visible && m.colorWrite && m.opacity > .04;
const vec = () => new Vector3();
const isBone = (b:Object3D|null): b is Bone => (b as Bone|null)?.isBone===true;

type Body = {boneIndex:number; name:string;mode:string};
type SleeveBone = { bone:Bone; side:number; index:number; parent:SleeveBone|undefined; raw:Vector3;touched:boolean; excluded:boolean };
type Probe = { index:number; weight:[SleeveBone,number][]; p:Vector3; shift:number; depth:number; influence:number; };
type Face = { a:Probe; b:Probe; c:Probe; points:[Probe,Probe,Probe]; ids:number[]; limit?:ClothDepthLimit; };
type Draw = { draw:StockingDraw; shirt:boolean; faces:Face[]; points:Probe[]; shown:boolean; alpha?:AlphaFit; };
type AlphaFit = { texture:Texture; image:unknown; tested:number; solid:Face[]; };

function frameBones(bones:Bone[]) {
  const arms = [bones.find(b=>names(b).some(n=>armName.test(bare(n))&&sideName.test(bare(n)))),
    bones.find(b=>names(b).some(n=>armName.test(bare(n))&&!sideName.test(bare(n))))];
  if (!arms[0] || !arms[1]) return null;
  for (let p = arms[0].parent; isBone(p); p = p.parent) {
    if (!names(p).some(n=>torsoName.test(bare(n)))) continue;
    for (let b = arms[1].parent; b; b = b.parent) if (b === p) return {torso:p,left:arms[0],right:arms[1]};
  }
  return null;
}

function findSleeves(bones:Bone[],bodies:Body[]) {
  const result = new Map<number,SleeveBone>();
  for (const body of bodies) {
    const bone = bones[body.boneIndex];
    if (!bone || !body.mode?.startsWith('dynamic')) continue;
    let sleeve = !!body.name && sleeves(body.name);
    for (let p:Bone|null = bone; p?.isBone; p = p.parent as Bone|null) {
      sleeve ||= names(p).some(sleeves);
      const arm = names(p).map(bare).find(n=>armName.test(n));
      if (!arm) continue;
      if (sleeve && p !== bone) result.set(body.boneIndex,{bone,index:body.boneIndex, side:sideName.test(arm)?0:1,
        parent:undefined,raw:vec(),touched:false,excluded:false});
      break;
    }
  }
  return result;
}

function faceRole(material:Material|undefined) {
  if (!material||material.userData.mmdTslOutlineMaterial||material.userData.mmdOutlineMaterial||material.userData.mmdShadowOnlyRenderProxy) return;
  const authored=material.userData.mmdMaterial;
  const labels=[authored?.name??material.name,authored?.englishName??''];
  if (labels.some(n=>sleeves(n))) return 'sleeve';
  if (labels.some(n=>shirtName.test(bare(n)))) return 'shirt';
}

function fitDraws(model:WandModel,selected:Map<number,SleeveBone>, center:Vector3, span:number) {
  const draws=stockingDraws(model), result:Draw[]=[], rest=vec();
  if(draws.reduce((sum,d)=>sum+d.end-d.start,0)>600000)return null;
  const bones=model.mesh.skeleton.bones, boneIds=new Map(bones.map((b,i)=>[b,i]));
  const influences=bones.map(bone=>{
    const branch:SleeveBone[]=[];
    for(let p:Object3D|null=bone;isBone(p);p=p.parent){const b=selected.get(boneIds.get(p)!);if(b)branch.push(b);}
    return branch;
  });
  let count=0;
  for (const draw of draws) {
    const {body,position,start,end}=draw, index=body.geometry.index, role=faceRole(draw.author);
    const {skinWeight,skinIndex,matricesQdefEnabled:qdef}=body.geometry.attributes;
    if (!index||!position||!skinWeight||!skinIndex||body.skeleton!==model.mesh.skeleton) return null;
    if(role!=='sleeve'||qdef){
      // Include hidden draws. Their weights still constrain what a shared
      // sleeve bone may move when the player shows those parts again.
      for(let j=start;j<end;j++){
        const i=index.getX(j);
        if(role==='sleeve'&&!qdef?.getX(i))continue;
        for(let k=0;k<4;k++)if(skinWeight.getComponent(i,k)>.00001)
          for(const b of influences[skinIndex.getComponent(i,k)]??[])b.excluded=true;
      }
    }
    if(!role)continue;
    const faces:Face[]=[], unique=new Map<number,Probe>();
    const inside=(i:number)=>{
      rest.fromBufferAttribute(position,i).sub(center);
      return Math.abs(rest.x)<span*1.05&&rest.y> -1.25*span&&rest.y<.35*span&&rest.z>-.42*span;
    };
    function point(i:number) {
      let p=unique.get(i);
      if (p) return p;
      const weight:Probe['weight']=[];
      // Use the closest surviving sleeve control. Nonselected descendants
      // follow that control, so their contribution is still linear.
      for (let b=0;b<4;b++) {
        const w=skinWeight.getComponent(i,b), bone=influences[skinIndex.getComponent(i,b)]?.[0];
        if (bone&&w>.00001) weight.push([bone,w]);
      }
      p={index:i,weight,p:vec(),shift:0,depth:NaN,influence:0};unique.set(i,p);
      return p;
    }
    for(let j=start;j+2<end;j+=3){
      const ids=[index.getX(j),index.getX(j+1),index.getX(j+2)];
      if(role==='shirt'&&!ids.every(inside))continue;
      const a=point(ids[0]),b=point(ids[1]),c=point(ids[2]);
      if(role==='sleeve'&&!a.weight.length&&!b.weight.length&&!c.weight.length)continue;
      faces.push({a,b,c,points:[a,b,c],ids,limit:role==='sleeve'?new ClothDepthLimit():undefined});
    }
    if(faces.length){
      count+=unique.size;
      if(count>14000)return null;
      result.push({draw,shirt:role==='shirt',faces,points:[...unique.values()],shown:false});
    }
  }
  for(const d of result)for(const p of d.points){
    // An excluded nearer control can still inherit from another admitted
    // control, as long as its descendants use no protected surface.
    for(const entry of p.weight){
      const b=influences[entry[0].index].find(b=>!b.excluded);
      if(b)entry[0]=b;
      else entry[1]=0;
      p.influence+=entry[1];
    }
  }
  return result;
}

// Project the front of the actual fitted upper garment in the torso frame.
// Exact barycentric depth within a small cell keeps skirt/skin proxies out.
function shirtDepth() {
  const bins:Face[][]=Array.from({length:32*32},()=>[]), touched:number[]=[];
  const cell=(v:number)=> Math.min(31,Math.max(0,Math.floor((v+1.6)*10)));
  return {
    clear(){for(const i of touched)bins[i].length=0;touched.length=0;},
    add(face:Face){
      const {a:{p:a},b:{p:b},c:{p:c}}=face;
      if(Math.max(a.z,b.z,c.z)<=0)return;
      for(let y=cell(Math.min(a.y,b.y,c.y));y<=cell(Math.max(a.y,b.y,c.y));y++)for(let x=cell(Math.min(a.x,b.x,c.x));x<=cell(Math.max(a.x,b.x,c.x));x++){
        const i=y*32+x;if(!bins[i].length)touched.push(i);bins[i].push(face);
      }
    },
    at(p:Vector3){
      let z=-Infinity;
      for(const {a:{p:a},b:{p:b},c:{p:c}} of bins[cell(p.y)*32+cell(p.x)]){
        const x=b.x-a.x,y=b.y-a.y,u=c.x-a.x,v=c.y-a.y,den=x*v-y*u;
        if(Math.abs(den)<1e-7)continue;
        const dx=p.x-a.x,dy=p.y-a.y,s=(dx*v-dy*u)/den,t=(x*dy-y*dx)/den;
        if(s>=0&&t>=0&&s+t<=1)z=Math.max(z,a.z+s*(b.z-a.z)+t*(c.z-a.z));
      }
      return z-p.z;
    },
  };
}

const interior = [[1/3,1/3,1/3],[.68,.16,.16],[.16,.68,.16],[.16,.16,.68]] as const;

// A garment atlas can mix an opaque panel and translucent trim in the same
// draw. Fit only well-covered face interiors and amortize new texture reads.
function solidShirt(layer:Draw, material:Material) {
  if (!material.transparent && !material.alphaTest) return layer.faces;
  const texture=(material as Material&{map?:Texture}).map??material.userData.mmdTslSourceDiffuseTexture as Texture|undefined;
  const uv=layer.draw.uv;
  if (!texture || !uv) return [];
  if (layer.alpha?.texture!==texture || layer.alpha.image!==texture.image) {
    layer.alpha={texture,image:texture.image,tested:0,solid:[]};
  }
  const cache=layer.alpha, end=Math.min(cache.tested+96,layer.faces.length);
  for (;cache.tested<end;cache.tested++) {
    const face=layer.faces[cache.tested],[a,b,c]=face.ids;
    if (interior.every(([x,y,z])=>{
      const u=uv.getX(a)*x+uv.getX(b)*y+uv.getX(c)*z;
      const v=uv.getY(a)*x+uv.getY(b)*y+uv.getY(c)*z;
      return (textureTexelAlpha(texture,u,v)??0)>=.88;
    })) cache.solid.push(face);
  }
  return cache.solid;
}

/** Pose-only displacement of authored sleeve controls. Translation diffuses
 * across the actual sleeve joints so inner and outer skins move together. */
export function fitSleeveClearance(model:WandModel) {
  const mesh=model.mesh;
  if(!mesh.skeleton)return null;
  const {bones,boneInverses}=mesh.skeleton;
  const physics=mesh.userData.mmdPhysics;
  const bodies:Body[]|undefined=physics?.rigidBodies;
  if (!bodies?.length || bones.length!==boneInverses.length) return null;
  const selected=findSleeves(bones,bodies);
  if (selected.size<4||selected.size>760) return null;
  const frame=frameBones(bones);
  if(!frame)return null;
  const unbind=mesh.bindMatrix.clone().invert(), bind=(b:Bone)=>vec().setFromMatrixPosition(boneInverses[bones.indexOf(b)].clone().invert()).applyMatrix4(unbind);
  const center=bind(frame.torso),span=bind(frame.left).distanceTo(bind(frame.right));
  if(!(span>1e-5))return null;
  const draws=fitDraws(model,selected,center,span);
  if(!draws?.some(d=>d.shirt)||!draws.some(d=>!d.shirt))return null;
  const refined=draws.filter(d=>!d.shirt);
  const contact=shirtDepth(), fromFit=new Matrix4(), toFit=new Matrix4(), bindTorso=boneInverses[bones.indexOf(frame.torso)].clone().multiply(mesh.bindMatrix);
  const inverse=new Matrix3(), forward=vec(), local=vec();
  const ids=new Map(bones.map((b,i)=>[b,i])), goal=new Float64Array(bones.length), latest=new Float64Array(bones.length), next=new Float64Array(bones.length);
  const proposal=new Float64Array(bones.length),grow=new Float64Array(bones.length),limit=new Float64Array(bones.length);
  const placed=[...selected.values()].filter(b=>!b.excluded);
  if(!placed.length)return null;
  const available=(i:number)=>{const b=selected.get(i);return b&&!b.excluded?b:undefined;};
  const depth=(bone:Bone)=>{let n=0;for(let b=bone.parent;isBone(b);b=b.parent)n++;return n;};
  placed.sort((a,b)=>depth(a.bone)-depth(b.bone));
  for(const b of placed){
    for(let p=b.bone.parent;isBone(p);p=p.parent){const parent=available(ids.get(p)!);if(parent){b.parent=parent;break;}}
  }
  const links:{a:number;b:number; falloff:number}[]=[];
  const rest=placed.map(b=>bind(b.bone));
  const placedAt=new Map(placed.map((b,i)=>[b.index,rest[i]]));
  for(const {rigidBodyIndexA:a,rigidBodyIndexB:b} of physics.joints??[]){
    const i=bodies[a]?.boneIndex,j=bodies[b]?.boneIndex;
    if(available(i)&&available(j)&&i!==j)links.push({a:i,b:j,falloff:Math.max(.004,placedAt.get(i)!.distanceTo(placedAt.get(j)!)/span*.32)});
  }
  let adjusted=false, serial=0;
  function restore(){
    if(!adjusted)return;
    for(const b of placed)if(b.touched){b.bone.position.copy(b.raw);b.touched=false;}
    updateSleeveWorld();adjusted=false;
  }
  function updateSleeveWorld(){for(const b of placed)if(!b.parent)b.bone.updateWorldMatrix(false,true);}
  function displacement(p:Probe){let z=0;for(const [bone,w] of p.weight)z+=proposal[bone.index]*w;return z;}
  function readDisplacements(){for(const d of refined)if(d.shown)for(const p of d.points)p.shift=displacement(p);}
  function matchAdjacentFolds(){
    proposal.set(latest);
    for(const d of refined)if(d.shown)for(const {a,b,c,limit} of d.faces)limit!.read(a.p,b.p,c.p);
    for(let pass=0;pass<8;pass++){
      grow.set(proposal);limit.fill(Infinity);
      readDisplacements();
      let safe=true;
      for(const d of refined)if(d.shown)for(const {a,b,c,points:ring,limit:shape} of d.faces)if(a.shift||b.shift||c.shift){
        const t=shape!.scale(a.shift,b.shift,c.shift);
        if(t===1)continue;
        safe=false;
        const attached=ring.every(p=>p.influence>.9);
        if(attached&&pass<5){
          const peak=Math.max(a.shift,b.shift,c.shift);
          for(const p of ring)for(const [bone,w] of p.weight)if(w>.035)
            grow[bone.index]=Math.max(grow[bone.index],proposal[bone.index]+(peak-p.shift)*(1-t));
        }else{
          for(const p of ring)for(const [bone,w] of p.weight)if(w>.035)
            limit[bone.index]=Math.min(limit[bone.index],proposal[bone.index]*t);
        }
      }
      if(safe)return 1;
      for(const b of placed)proposal[b.index]=Math.min(maxLift,grow[b.index],limit[b.index]);
    }
    let bound=1;
    readDisplacements();
    for(const d of refined)if(d.shown)for(const {a,b,c,limit} of d.faces)if(a.shift||b.shift||c.shift)
      bound=Math.min(bound,limit!.scale(a.shift,b.shift,c.shift));
    return bound;
  }
  return { restore, reset(){restore();latest.fill(0);}, present(delta:number,reseed:boolean){
    for(const d of draws){
      const m=d.draw.material();
      d.shown=visible(m)&&shownObject(d.draw.owner)&&(!d.shirt||m.opacity>=.9);
    }
    if(!draws.some(d=>d.shirt&&d.shown)||!refined.some(d=>d.shown)){latest.fill(0);return false;}
    fromFit.copy(frame.torso.matrixWorld).multiply(bindTorso);
    toFit.copy(fromFit).invert();
    contact.clear();goal.fill(0);++serial;
    for(const d of draws)if(d.shown){
      const pose=d.draw.posed(serial);
      for(const v of d.points){pose.vertex(v.index,v.p).applyMatrix4(toFit).sub(center).multiplyScalar(1/span);v.depth=NaN;}
      if(d.shirt){
        const {source}=d.draw, m=d.draw.material();
        const animatedUv=(m.transparent||m.alphaTest)&&mesh.userData.mmdMorphs?.some((m:{type:string},i:number)=>m.type==='uv'&&mesh.morphTargetInfluences?.[i]);
        if(!animatedUv)for(const f of solidShirt(d,m))if(!source||source.sampleable(f.ids,m))contact.add(f);
      }
    }

    const crossing=[false,false];
    for(const d of refined)if(d.shown){
      const {source}=d.draw, m=d.draw.material();
      for(const {ids,points} of d.faces)if(!source||source.sampleable(ids,m)){
        for(const p of points)if(Number.isNaN(p.depth))p.depth=p.p.z>-.03?contact.at(p.p):-Infinity;
        if(points.some(p=>p.depth>.006&&p.depth<.24)&&points.some(p=>p.depth<=.006))
          for(const p of points)for(const [bone,w] of p.weight)if(w>0)crossing[bone.side]=true;
      }
    }
    for(const d of refined)if(d.shown)for(const p of d.points){
      if(!(p.depth>0&&p.depth<.28))continue;
      const travel=Math.min(maxLift,p.depth+.032);
      for(const [bone,w] of p.weight)if(crossing[bone.side]&&w>.035)
        goal[bone.index]=Math.max(goal[bone.index],travel);
    }
    for(let pass=0;pass<7;pass++){
      next.set(goal);
      for(const {a,b,falloff} of links){next[a]=Math.max(next[a],goal[b]-falloff);next[b]=Math.max(next[b],goal[a]-falloff);}
      goal.set(next);
    }
    const fade=Math.exp(-Math.max(0,delta)/.055);
    for(const b of placed) latest[b.index]=Math.max(goal[b.index],reseed?0:latest[b.index]*fade);
    if(!placed.some(b=>latest[b.index]>.0003))return false;
    const scale=matchAdjacentFolds();
    const e=fromFit.elements;
    forward.set(e[8],e[9],e[10]).multiplyScalar(span*scale);
    if(forward.lengthSq()<1e-12)return false;
    for(const b of placed){
      const shift=proposal[b.index]-(b.parent?proposal[b.parent.index]:0);
      if(!shift)continue;
      b.raw.copy(b.bone.position);
      inverse.setFromMatrix4(b.bone.parent!.matrixWorld).invert();
      b.bone.position.add(local.copy(forward).multiplyScalar(shift).applyMatrix3(inverse));
      adjusted=b.touched=true;
    }
    if(adjusted)updateSleeveWorld();
    return adjusted;
  }};
}
