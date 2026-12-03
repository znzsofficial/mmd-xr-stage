// Nave, doorway and paved garden meet at y=0. Raised planting beds, cistern
// and cloister piers have the same footprints in rendering and placement.
import {Box3,Path,Ray,Shape,Vector3} from 'three';

export const CHAPEL = { width:11.6, length:18, shoulder:4.95, crown:8.55, bay:3 };
export const CHAPEL_BAYS = Array.from({length:6},(_,i)=>-7.5+3*i);
export const CHAPEL_PIERS = [-1,1].flatMap(side=>Array.from({length:7},(_,i)=>({x:side*5.55,z:-9+i*3,w:.58,d:.66})));
export const CHAPEL_PEWS = [-2.4,-.85,.70,2.25,3.8,5.35].flatMap(z=>[-1,1].map(side=>({x:side*2.85,z,w:2.65,d:.78})));
export const CHAPEL_DAIS = {x:0,z:-7.30,w:7.8,d:3.4};
export const CHAPEL_SUN: [number,number,number] = [-5.8,4.7,2.8];
export const GARDEN={half:13.8,front:33,back:-11.8,door:1.42};
export const CHAPEL_DOOR_LEAF={x:1.53,y:1.48,z:9.68,w:.13,h:2.96,d:1.36};
export const CHAPEL_ROSE={y:4.91,r:1.72};
export const CISTERN={x:0,z:24,r:2.04};
export const BEDS=[-1,1].flatMap(k=>[15,25.8].map(z=>({x:k*6.35,z,w:3.6,d:z===15?6.6:7.4})));
export const LOGGIA=[17,20,23,26,29].flatMap(z=>[-12.65,-9.9].map(x=>({x,z,w:.58,d:.58})));
export const CYPRESSES=[-1,1].flatMap(k=>[-7,-1,5].map(z=>({x:k*9.7,z,h:z===-1?5.2:6.2}))).concat([{x:9.6,z:31,h:6.8},{x:12.1,z:24,h:6.05},{x:-8.5,z:31,h:6.2}]);
export const CHAPEL_OBSTACLES = [CHAPEL_DAIS,...CHAPEL_PEWS,...CHAPEL_PIERS,...BEDS,...LOGGIA,
  ...CYPRESSES.map(t=>({...t,w:.85,d:.85})),...[-1,1].map(s=>({x:s*CHAPEL_DOOR_LEAF.x,z:CHAPEL_DOOR_LEAF.z,w:.26,d:1.44}))];
export function chapelFloor(x:number,z:number){
  if(Math.abs(x)>GARDEN.half-.2||z>GARDEN.front-.24||z<GARDEN.back+.2)return false;
  const ax=Math.abs(x),az=Math.abs(z);
  if(ax<CHAPEL.width/2-.12&&az<CHAPEL.length/2-.12)return true;
  if(z>8.55&&z<9.6&&ax<GARDEN.door-.06)return true;
  return (ax>CHAPEL.width/2+.72||az>CHAPEL.length/2+.23)&&Math.hypot(x-CISTERN.x,z-CISTERN.z)>CISTERN.r+.06;
}

const half=CHAPEL.width/2,end=CHAPEL.length/2;
const lancet={half:.86,sill:1.17,spring:3.59,top:4.61};
export const CHAPEL_LANCET={...lancet,edge:[
  [-lancet.half,lancet.sill],[lancet.half,lancet.sill],[lancet.half,lancet.spring],
  ...Array.from({length:16},(_,i):[number,number]=>{
    const u=lancet.half*(1-(i+1)/8);
    return [u,lancet.spring+(lancet.top-lancet.spring)*Math.sqrt(1-Math.abs(u/lancet.half))];
  }),
] satisfies [number,number][]};

// Transverse vault profile, also the top of each gable.
export function chapelArch(side:number,t:number,z:number):[number,number,number]{
  const a=t*Math.PI*.415;
  return [side*(half-half*(1-Math.cos(a))/(1-Math.cos(Math.PI*.415))),
    CHAPEL.shoulder+(CHAPEL.crown-CHAPEL.shoulder)*Math.sin(a)/Math.sin(Math.PI*.415),z];
}

export const CHAPEL_GABLE_SEGMENTS=36;
export function chapelGable(z:number){
  const outline=new Shape();
  outline.moveTo(-half,0);
  if(z>0){
    const {door}=GARDEN, spring=2.78;
    outline.lineTo(-door,0);
    outline.lineTo(-door,spring);
    outline.absarc(0,spring,door,Math.PI,0,true);
    outline.lineTo(door,0);
  }
  outline.lineTo(half,0);
  for(let i=0;i<=32;i++){
    const [x,y]=chapelArch(i<=16?1:-1,i<=16?i/16:(32-i)/16,z);
    outline.lineTo(x,y);
  }
  outline.closePath();
  if(z<0){
    const rose=new Path();
    rose.absarc(0,CHAPEL_ROSE.y,CHAPEL_ROSE.r,0,Math.PI*2,true);
    outline.holes.push(rose);
  }
  return outline;
}

type Point={x:number;y:number;z:number};
type SectionPoint=Pick<Point,'x'|'y'>;
function insideContour(x:number,y:number,points:readonly SectionPoint[],edgeInside:boolean){
  let inside=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const a=points[j],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
    const onEdge=x>=Math.min(a.x,b.x)&&x<=Math.max(a.x,b.x)&&y>=Math.min(a.y,b.y)&&y<=Math.max(a.y,b.y)&&
      Math.abs((x-a.x)*dy-(y-a.y)*dx)<1e-9;
    if(onEdge)return edgeInside;
    if((a.y>y)!==(b.y>y)&&x<a.x+(y-a.y)*dx/dy)inside=!inside;
  }
  return inside;
}

const lancetContour=CHAPEL_LANCET.edge.map(([x,y])=>({x,y}));
const sideWalls=[-half,half];
const gables=[-end,end].map(z=>({z,...chapelGable(z).extractPoints(CHAPEL_GABLE_SEGMENTS)}));
const doorLeaves=[-1,1].map(side=>{
  const {x,y,z,w,h,d}=CHAPEL_DOOR_LEAF;
  return new Box3().setFromCenterAndSize(new Vector3(side*x,y,z),new Vector3(w,h,d));
});
const ray=new Ray(),hit=new Vector3();

/** The opaque nave walls use the same sections as the rendered masonry.
 * The lancets, rose and garden arch are openings in those sections. */
export function chapelPlacementVisible(from:Point,x:number,y:number,z:number){
  const floor=y+.012;
  if(from.y<=floor)return false;
  const dx=x-from.x,dy=floor-from.y,dz=z-from.z;
  if(dx!==0){
    for(const wallX of sideWalls){
      const t=(wallX-from.x)/dx;
      if(t<0||t>1)continue;
      const wallY=from.y+t*dy;
      if(wallY<0||wallY>CHAPEL.shoulder)continue;
      const wallZ=from.z+t*dz;
      const bay=CHAPEL_BAYS.find(center=>Math.abs(wallZ-center)<=CHAPEL.bay/2);
      if(bay!==undefined&&!insideContour(wallZ-bay,wallY,lancetContour,false))return false;
    }
  }
  if(dz!==0){
    for(const gable of gables){
      const t=(gable.z-from.z)/dz;
      if(t<0||t>1)continue;
      const wallX=from.x+t*dx,wallY=from.y+t*dy;
      if(!insideContour(wallX,wallY,gable.shape,true))continue;
      if(!gable.holes.some(hole=>insideContour(wallX,wallY,hole,false)))return false;
    }
  }
  const distance=Math.hypot(dx,dy,dz);
  ray.origin.set(from.x,from.y,from.z);
  ray.direction.set(dx,dy,dz).divideScalar(distance);
  return !doorLeaves.some(leaf=>leaf.containsPoint(ray.origin)||
    (ray.intersectBox(leaf,hit)&&hit.distanceToSquared(ray.origin)<=distance*distance));
}

export const CHAPEL_SHOTS=[
  {key:'chapelWindow',eye:[-2.0,1.61,-.15],aim:[-5.78,2.65,-1.57]},
  {key:'chapelDoor',eye:[.54,1.61,5.85],aim:[-.06,1.53,17.0]},
  {key:'chapelGarden',eye:[2.95,1.62,17.8],aim:[-.67,1.38,25.6]},
  {key:'chapelFacade',eye:[6.15,2.04,29.9],aim:[0,4.6,8.2]},
] as const;
