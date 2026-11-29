import {BufferGeometry,Color,DynamicDrawUsage,Float32BufferAttribute} from 'three';
import {fitSite,formColors,junctionColor,readCut,slitHalfLength,vulvaHalves,type CutBasis,type FoldStyle,type Landmark,type RimState} from './vulvaForm';
import type {PelvicSeal} from './contract';
import {foldFinish} from './vulvaFinish';
import type { PelvicSkinBed } from './surfaceFit';

const sites=vulvaHalves.flatMap(h=>h.rows.flatMap(r=>r.sites));
const columns=formColors.length,colors=formColors.map(c=>new Color(c));
export function landmarkAt(i:number):Landmark|null{
  const s=sites[i];return s.meatus>.44?'urethra':s.glans>.34&&s.glans>s.hood?'glans':s.hood>.35?'hood':null;
}

/** One indexed surface for the stage and the CPU observation painter. The
 * actor's displayed skin remains intact and visible through the real cut. */
export function createSealShell(stage = false){
  const geom=new BufferGeometry(),pos=new Float32BufferAttribute(sites.length*3,3).setUsage(DynamicDrawUsage);
  const pigment=new Float32Array(pos.count*3),uv=new Float32Array(pos.count*2),ix:number[]=[],tint=new Color(),skin=new Color(junctionColor);
  const fields=foldFinish(),rowCount=vulvaHalves[0].rows.length;
  function grid(base:number,rows:number,cols:number,side:number){
    // Weld the midline everywhere except the two free edges of the calibrated
    // opening. The shared index makes grazing-angle normals continuous.
    const index=(j:number,k:number)=>j===0||j===rows-1?j*cols:side===1&&k===0&&Math.abs(sites[base+j*cols].station)>=slitHalfLength?j*cols:base+j*cols+k;
    for(let j=0;j<rows-1;j++)for(let k=0;k<cols-1;k++){
      const a=index(j,k),b=index(j,k+1),c=index(j+1,k),d=index(j+1,k+1);
      if(a!==b){if(side===1)ix.push(a,b,c);else ix.push(a,c,b);}
      if(c!==d){if(side===1)ix.push(b,d,c);else ix.push(b,c,d);}
    }
  }
  for(const [h,{rows,side}] of vulvaHalves.entries())grid(h*rows.length*columns,rows.length,columns,side);
  const coral=new Color('#f78e85'),blossom=new Color('#f9c3ac'),groove=new Color('#cb7667'),rose=new Color('#e39c89');
  sites.forEach((s,i)=>{
    tint.copy(colors[i%columns]).lerp(skin,s.blend).lerp(coral,.82*s.glans+.10*s.meatus).lerp(blossom,.60*s.hood)
      .lerp(rose,.63*s.undercurl).lerp(groove,.94*s.well).multiplyScalar(1-.075*s.contactShade).toArray(pigment,i*3);
    // A single continuous chart across the welded midline. Each material
    // station lands at its texel centre, including the uneven terminal rows.
    uv[2*i]=(columns-.5+s.side*(i%columns))/(2*columns-1);
    uv[2*i+1]=(Math.floor(i/columns)%rowCount+.5)/rowCount;
  });
  const dye=new Float32BufferAttribute(pos.count*3,3),pearl=new Color('#ffc1ae');
  const saturate=(v:number)=>Math.max(0,Math.min(1,v));
  // Mix the optional rim first. Its finished colour is intrinsic linear RGB,
  // shared by the stage and the drawing; neither stores a lit/highlight colour.
  function setDye(i:number,pearlMix:number){
    const m=fields[i];tint.fromArray(pigment,3*i).lerp(pearl,pearlMix).convertLinearToSRGB();
    tint.setRGB(saturate(tint.r*m.tone+m.r/255),saturate(tint.g*m.tone+m.g/255),saturate(tint.b*m.tone+m.b/255)).convertSRGBToLinear();
    dye.setXYZ(i,tint.r,tint.g,tint.b);
  }
  for(let i=0;i<sites.length;i++)setDye(i,0);
  geom.setIndex(ix);geom.setAttribute('position',pos);geom.setAttribute('color',dye);
  const renderedIndex=geom.getIndex()!, supported=stage?new Uint8Array(pos.count):undefined;
  if(stage)renderedIndex.setUsage(DynamicDrawUsage);
  const normals=new Float32BufferAttribute(pos.count*3,3).setUsage(DynamicDrawUsage);
  geom.setAttribute('uv',new Float32BufferAttribute(uv,2));geom.setAttribute('normal',normals);
  // Near the cut and hood, longitudinal rows are deliberately uneven. A
  // wide triangle must not grab a whole crest's normal. Sum angle-weighted
  // directions (sin of the corner angle), across the same welded indices.
  function smoothNormals(){
    const p=pos.array,n=normals.array;n.fill(0);
    for(let t=0;t<ix.length;t+=3){const a=3*ix[t],b=3*ix[t+1],c=3*ix[t+2],x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
      const X=y*w-z*v,Y=z*u-x*w,Z=x*v-y*u,ab=1/Math.sqrt(x*x+y*y+z*z||1),ac=1/Math.sqrt(u*u+v*v+w*w||1),bc=1/Math.sqrt((x-u)**2+(y-v)**2+(z-w)**2||1);
      const wa=ab*ac,wb=ab*bc,wc=ac*bc;n[a]+=X*wa;n[a+1]+=Y*wa;n[a+2]+=Z*wa;n[b]+=X*wb;n[b+1]+=Y*wb;n[b+2]+=Z*wb;n[c]+=X*wc;n[c+1]+=Y*wc;n[c+2]+=Z*wc;
    }
    geom.normalizeNormals();normals.needsUpdate=true;
  }
  const last={x:0,y:0,xx:0,xy:0,yx:0,yy:0},cut={...last},point={x:0,y:0,z:0};
  let fittedRadius=-1,fittedStyle:FoldStyle|undefined,fittedRim:RimState|undefined;
  let fittedBed:PelvicSkinBed|undefined,bedVersion=-1,conservative=false;
  function easing(t:number){t=saturate(t);return t*t*(3-2*t);}
  // Keep the measured lip and sculpted interior. Only the stage acquires a
  // wider, tapered margin that follows nearby posed skin and turns under it.
  function stagePoint(i:number,r:number,bed:PelvicSkinBed|undefined,depthOnly:boolean){
    const column=i%columns,station=sites[i].station;
    const side=easing((column-14)/(columns-15));
    const ends=easing(Math.max((station-2.68)/.29,(-station-1.56)/.48));
    const margin=Math.max(side,ends);
    point.x*=1+.08*side;
    const skinZ=bed?.depthAt(point.x,point.y);
    if(depthOnly){
      // Keep only triangles backed by a sampled skin patch. A thin relief
      // lets the actual GPU-deformed outfit win the normal scene depth test.
      const lip=column===0&&Math.abs(station)<=slitHalfLength;
      supported![i]=Number(skinZ!==undefined&&(!lip||Math.abs(skinZ)<=.06*r));
      if(skinZ!==undefined&&!lip){
        const relief=Math.min(.0006,.028*r,Math.max(.013*r,.13*point.z));
        point.z=skinZ+relief*(1-margin)-.09*r*margin;
      }
    }else{
      const skinPull=easing((Math.hypot(point.x,point.y)/r-.85)/1.2);
      const surface=skinZ??0;
      point.z=(point.z+surface*skinPull)*(1-margin)+(surface-.14*r)*margin;
    }
  }
  function fitCut(c:CutBasis,radius:number,style:FoldStyle='natural',rim:RimState='off',bed?:PelvicSkinBed,depthOnly=false){
    if(style===fittedStyle&&rim===fittedRim&&bed===fittedBed&&(bed?.version??-1)===bedVersion&&depthOnly===conservative&&Math.abs(radius-fittedRadius)+Math.abs(c.x-last.x)+Math.abs(c.y-last.y)+
      Math.abs(c.xx-last.xx)+Math.abs(c.xy-last.xy)+Math.abs(c.yx-last.yx)+Math.abs(c.yy-last.yy)<1e-8)return;
    if(rim!==(fittedRim??'off')){
      sites.forEach((s,i)=>{if(s.margin<.001)return;
        const settled=rim==='center'||rim===(s.side<0?'left':'right');
        setDye(i,rim==='off'?0:s.margin*(settled?.21:.67));
      });dye.needsUpdate=true;
    }
    Object.assign(last,c);fittedRadius=radius;fittedStyle=style;fittedRim=rim;
    for(let i=0;i<sites.length;i++){
      fitSite(sites[i],radius,c,point,style,rim);
      if(stage)stagePoint(i,radius,bed,depthOnly);
      pos.setXYZ(i,point.x,point.y,point.z);
    }
    if(stage&&(depthOnly||conservative)){
      let count=0;
      for(let j=0;j<ix.length;j+=3){const a=ix[j],b=ix[j+1],c=ix[j+2];
        if(depthOnly&&!(supported![a]&&supported![b]&&supported![c]))continue;
        renderedIndex.setX(count++,a);renderedIndex.setX(count++,b);renderedIndex.setX(count++,c);}
      geom.setDrawRange(0,count);renderedIndex.needsUpdate=true;
    }
    fittedBed=bed;bedVersion=bed?.version??-1;conservative=depthOnly;
    pos.needsUpdate=true;smoothNormals();geom.computeBoundingSphere();if(geom.boundingBox)geom.computeBoundingBox();
  }
  return {geom,fitCut,fit(seal:PelvicSeal,radius:number,style?:FoldStyle,rim?:RimState,bed?:PelvicSkinBed,depthOnly=false){
    readCut(seal.lip,radius,cut);fitCut(cut,radius,style,rim,bed,depthOnly);
  }};
}
