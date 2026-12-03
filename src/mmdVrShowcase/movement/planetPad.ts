import type {Object3D,Scene} from 'three';
import {useBackpack,type BackpackLive} from '../backpack/store';
import {actorBodies,sameActorBodies,sampleBodies,type ActorBody} from './actorBodies';
import {createSolidColumns} from './solidColumns';
import {trackPlanetPropRoots} from './planetPropRoots';
import type {ReadColumn} from './groundMotor';
import {PAD_RADIUS,PLANET_RADIUS} from '../scenery/planet/planetLayout';
import {crustRadius} from '../scenery/planet/opalTerrain';

/** User solids on the north landing; never index the decorative planet mesh. */
export function createPlanetPad(){
  const solids=createSolidColumns(),tracker=trackPlanetPropRoots(),column={floor:0,ceiling:Infinity,blocked:false};
  let known:Record<string,BackpackLive>|null=null,knownScene:Scene|null=null,roots:Object3D[]=[],bodies:ActorBody[]=[];
  const read:ReadColumn=(x,z,y,c)=>{solids.sample(roots,x,z,y,c);sampleBodies(bodies,x,z,y,c);};
  return {read,
    dispose(){
      solids.invalidate();
      tracker.clear();
      known=null;knownScene=null;roots=[];bodies=[];
    },
    update(scene:Scene){
      const {entries,live}=useBackpack.getState();
      if(live===known&&scene===knownScene)return;
      const nextBodies=actorBodies(entries,live),next=tracker.update(scene,!sameActorBodies(bodies,nextBodies));
      if(next.dirty.length||next.removed.length)solids.invalidate();
      known=live;knownScene=scene;roots=next.roots;bodies=nextBodies;
    },
    column(x:number,z:number,footY:number){const r2=x*x+z*z;
      let r=PLANET_RADIUS;
      if(r2>PAD_RADIUS*PAD_RADIUS){for(let i=0;i<4;i++){const y=Math.sqrt(Math.max(0,r*r-r2));r=crustRadius(x/r,y/r,z/r);}}
      column.floor=r2<=PAD_RADIUS*PAD_RADIUS?0:Math.sqrt(Math.max(0,r*r-r2))-PLANET_RADIUS;
      column.ceiling=Infinity;column.blocked=false;read(x,z,footY,column);return column;}
  };
}
