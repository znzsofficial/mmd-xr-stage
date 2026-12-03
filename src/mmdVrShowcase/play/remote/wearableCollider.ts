import { Group, Matrix4, type Object3D, type Scene } from 'three';
import { poseEggReceiver } from './eggSocket';
import { eggElapsedAt, eggEnvelope, eggPlacementEpoch, useRemoteEgg } from './remoteMotor';
import {createEggSurface,type EggSurfaceBackend} from './eggSurface';
import type {WandModel} from '../wandSurface';

// One soft capsule inside the silicone shell. Decorative loop and transmitter
// have no proxy. Metres in the receiver's local (-31…+29 mm) profile.
export const eggCapsule={type:'capsule',size:[.0175,.021,0]} as const;
const center=new Matrix4().makeTranslation(0,-.001,0);

/** Capture motor phase once per render frame; never use VMD time. The bone
 * itself is read later, inside the wearer's pre-Bullet evaluation or after
 * writeback for display. Neither path asks the evaluator for another pose. */
export function createWearableCollider(){
  const socket=new Group(), flex=new Matrix4();
  let wearer:Object3D|null=null,epoch=-1,xr=false,previousMs=0,expression=0;
  let mesh:WandModel['mesh']|undefined,surface:ReturnType<typeof createEggSurface>|undefined,wave=0;
  let backend:EggSurfaceBackend|undefined;
  const offset:[number,number,number]=[0,0,0];
  function begin(root:Object3D|null,nowMs:number,inXR:boolean,model?:WandModel|null,gpu?:EggSurfaceBackend){
    const {offset:target,assetId,mode,site}=useRemoteEgg.getState();if(!assetId)root=null;
    const nextEpoch=eggPlacementEpoch(), snap=wearer!==root||epoch!==nextEpoch;
    const dx=target[0]-offset[0],dy=target[1]-offset[1],dz=target[2]-offset[2];
    // 12 cm/s, including a stream of key presses or a long suspend/resume gap.
    const length=Math.hypot(dx,dy,dz),travel=.012*Math.min(50,Math.max(0,nowMs-previousMs));
    const k=snap||length<=travel?1:travel/length;
    offset[0]+=k*dx;offset[1]+=k*dy;offset[2]+=k*dz;previousMs=nowMs;
    wearer=root;epoch=nextEpoch;xr=inXR;
    if(mesh!==model?.mesh||backend!==gpu){
      surface?.restore();
      mesh=model?.mesh;
      backend=gpu;
      surface=model?createEggSurface(model,gpu):undefined;
    }
    // This is the one budgeted preparation pass. Bullet may read several
    // substeps, and the post-pose draw only consumes the finished fit.
    surface?.advance(site,offset,epoch);
    const ms=eggElapsedAt(nowMs), power=eggEnvelope(mode,ms), beat=ms*(2*Math.PI/740);
    if(!power){silence();return;}
    // The fast carrier still agitates ordinary cloth. A slower roll makes the
    // silicone body and the tip of its long loop readable at viewing distance.
    // Give the face the slower envelope, not a motor-frequency eyelid flutter.
    flex.makeRotationZ(power*(.042*Math.sin(ms*.047)+.19*Math.cos(beat)))
      .setPosition(power*(.0016*Math.cos(ms*.047)+.0035*Math.sin(beat)),0,0);
    expression=power*(.16+.62*(.5+.5*Math.cos(beat)));
    wave=power*(.82*Math.cos(beat)+.18*Math.sin(ms*.047));
  }
  function silence(){flex.identity();expression=wave=0;surface?.restore();}
  function pose(group:Object3D,physics:boolean){
    if(!wearer?.visible||epoch!==eggPlacementEpoch()){group.visible=false;return false;}
    const visual=wearer.userData.mmdVisualScale;
    const ratio=physics&&typeof visual==='number'&&visual>0?visual/wearer.scale.x:1;
    if(surface){
      if(!surface.pose(group,useRemoteEgg.getState().site,offset,ratio,wave,epoch)){group.visible=false;return false;}
    }else poseEggReceiver(group,wearer,offset,ratio);
    group.updateMatrix();group.matrix.multiply(flex);
    return true;
  }
  return {begin,get wearer(){return wearer;},get epoch(){return epoch;},get xr(){return xr;},
    get expression(){return epoch===eggPlacementEpoch()&&wearer?.visible&&(!surface||surface.touching)?expression:0;},
    silence,restore:()=>surface?.restore(),
    present(group:Object3D){group.matrixAutoUpdate=false;if(pose(group,false)){surface?.apply(wave);group.matrixWorldNeedsUpdate=true;}},
    write(out:Matrix4){if(!pose(socket,true))return false;out.multiplyMatrices(socket.matrix,center);return true;}};
}
export type WearableCollider=ReturnType<typeof createWearableCollider>;
const mounted=new WeakMap<Scene,{source:WearableCollider;view:Object3D}>();
export const wearableIn=(scene:Scene)=>mounted.get(scene)?.source;
/** Called after the room's pose evaluation, even with Bullet switched off. */
export function presentRemoteWearable(scene:Scene){const m=mounted.get(scene);if(m)m.source.present(m.view);}
export function mountWearableCollider(scene:Scene,source:WearableCollider,view:Object3D){
  const entry={source,view};mounted.set(scene,entry);
  const off=useRemoteEgg.subscribe((s,p)=>{
    if(s.assetId!==p.assetId||s.site!==p.site){source.silence();view.visible=false;}
    else if(s.mode!==p.mode){source.silence();source.present(view);}
  });
  return ()=>{off();source.silence();view.visible=false;if(mounted.get(scene)===entry)mounted.delete(scene);};
}
