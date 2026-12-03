import { useFrame, useThree } from '@react-three/fiber';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { Group, Matrix4, Vector3 } from 'three';
import { isXrFrameVisible } from '../../xr/xrFrameVisibility';
import { useMmdVrStore } from '../mmdVrStore';
import { FloorInputContext } from '../xr/floorInput';
import type { Hand, Toy } from './propCatalog';
import { canUseGrip, gripLatch, handleGripStart, useStagePlay, type HeldToy } from './stagePlay';
import type { GripFrame } from './propView';
import { PROP_VIEWS } from './propViews';
import { StoryStations } from './StoryStations';
import { invalidateHeldPose, mountHeldColliderSource } from './propColliders';
import { gripInputBlocked, observeGripBlocks } from './heldInput';
import {queuePelvicGrip} from '../pelvic/input';
import {stopRemoteEgg} from './remote/remoteMotor';
import {stopWand} from './wandMotor';

export function PlayPiece({toy}:{toy:Toy}) {
  const {Piece}=PROP_VIEWS[toy];
  return <Piece/>;
}

function propController(session:XRSession,hand:Hand,previous:XRInputSource|null){
  let fallback:XRInputSource|null=null;
  for(const input of session.inputSources){
    if(input.handedness!==hand||input.hand||!input.gripSpace||input.targetRayMode!=='tracked-pointer')continue;
    if(input===previous)return input;
    fallback??=input;
  }
  return fallback;
}

function InHand({owner}:{owner:HeldToy}) {
  const {toy,hand}=owner, {Piece,HeldEffect,outlet}=PROP_VIEWS[toy];
  const body=useRef<Group>(null), effect=useRef<((frame:GripFrame)=>void)|null>(null);
  const {gl,scene}=useThree(), floorInput=useContext(FloorInputContext);
  const scratch=useMemo(()=>{
    const frame:GripFrame={at:new Vector3(),dir:new Vector3(),action:'off',dt:0,usable:false};
    return {latch:gripLatch(),pose:new Matrix4(),ray:new Matrix4(),frame};
  },[]);

  const interruptGrip=useCallback((prop:Group)=>{
    scratch.latch(false,false);
    prop.userData.propUsable=false;
    prop.userData.gamepad=null;
    const f=scratch.frame;
    if(!f.usable)return;
    f.usable=false;
    f.gamepad=null;
    f.action='off';
    f.dt=0;
    effect.current?.(f);
  },[scratch]);

  const stopTracking=useCallback((prop:Group)=>{
    prop.visible=false;
    interruptGrip(prop);
    if(useStagePlay.getState().held!==owner)return;
    if(toy==='wand')stopWand();
    if(toy==='remoteEgg')stopRemoteEgg();
  },[interruptGrip,owner,toy]);

  useLayoutEffect(()=>{
    const prop=body.current;
    if(!prop)return;
    prop.userData.heldToy=toy;
    const offSession=mountHeldColliderSource(scene,prop,gl.xr.getSession(),()=>stopTracking(prop));
    const offGrip=observeGripBlocks(()=>interruptGrip(prop));
    const trackingLost=()=>{invalidateHeldPose(prop);stopTracking(prop);};
    const pageHidden=()=>{if(document.hidden)trackingLost();};
    const offFloor=floorInput?.subscribe(reason=>{
      if(reason==='visible-frame-gap')interruptGrip(prop);else trackingLost();
    });
    if(!floorInput){
      window.addEventListener('blur',trackingLost);
      document.addEventListener('visibilitychange',pageHidden);
    }
    return ()=>{
      offGrip();
      offFloor?.();
      window.removeEventListener('blur',trackingLost);
      document.removeEventListener('visibilitychange',pageHidden);
      offSession();
      interruptGrip(prop);
    };
  },[gl,scene,floorInput,owner,toy,interruptGrip,stopTracking]);

  useFrame((_,delta,frame)=>{
    const prop=body.current;
    if(!prop)return;
    const play=useStagePlay.getState();
    if(play.held!==owner)return;
    const session=gl.xr.getSession(), ref=gl.xr.getReferenceSpace();
    const liveFrame=frame&&frame.session===session&&isXrFrameVisible(frame.session)?frame:null;
    const data=prop.userData;
    const source=liveFrame?propController(liveFrame.session,hand,data.propSource??null):null;
    if(liveFrame&&!source){
      invalidateHeldPose(prop);
      stopTracking(prop);
      play.stow();
      return;
    }

    let grip:XRPose|null=null, ray:XRPose|null=null;
    if(liveFrame&&ref&&source?.gripSpace&&(floorInput?.tracked()??!!liveFrame.getViewerPose(ref)?.views.length)){
      grip=liveFrame.getPose(source.gripSpace,ref)??null;
      ray=liveFrame.getPose(source.targetRaySpace,ref)??null;
    }
    if(!grip||!ray||(data.propSource&&data.propSource!==source)){
      invalidateHeldPose(prop);
      stopTracking(prop);
    }
    prop.visible=!!grip&&!!ray;
    data.propSource=source;
    data.propFrame=prop.visible?liveFrame:null;

    const stage=useMmdVrStore.getState(), room=stage.prefs.scenery;
    const {frame:f,latch,pose,ray:rayMatrix}=scratch;
    // A gap (zero on the external clock) disarms the squeeze but need not
    // switch off a motor if the same controller is still tracked.
    const continuous=delta>0&&delta<=.25;
    f.usable=prop.visible&&continuous&&!gripInputBlocked(stage)&&canUseGrip(play,toy,hand,room);
    f.gamepad=f.usable?source?.gamepad??null:null;
    data.propUsable=f.usable;
    data.gamepad=f.gamepad;
    f.action=latch(f.usable,!!source?.gamepad?.buttons[1]?.pressed);
    f.dt=Math.min(.05,Math.max(0,delta));
    if(grip&&ray){
      pose.fromArray(grip.transform.matrix);
      rayMatrix.fromArray(ray.transform.matrix);
      const origin=gl.xr.getCamera().parent;
      if(origin){
        origin.updateWorldMatrix(true,false);
        pose.premultiply(origin.matrixWorld);
        rayMatrix.premultiply(origin.matrixWorld);
      }
      prop.position.setFromMatrixPosition(pose);
      prop.quaternion.setFromRotationMatrix(rayMatrix);
      if(outlet){
        f.dir.fromArray(outlet.direction);
        f.at.fromArray(outlet.position);
      }else{
        f.dir.set(0,0,-1);
        f.at.set(0,.025,-.177);
      }
      f.dir.applyQuaternion(prop.quaternion);
      f.at.applyQuaternion(prop.quaternion).add(prop.position);
      if(f.action==='start')handleGripStart(toy,room,f.at,f.dir);
    }
    if(toy==='dildo'&&frame&&effect.current&&queuePelvicGrip(scene,prop,frame,f,effect.current))return;
    effect.current?.(f);
  },-1); // After locomotion and pointer input, before the room consumes the tool pose.
  return <group pointerEvents="none"><group ref={body} visible={false}><Piece/></group>
    {HeldEffect&&<HeldEffect ref={effect}/>}</group>;
}

export function StagePlay(){
  const held=useStagePlay(s=>s.held);
  return <>{held&&<InHand key={`${held.hand}:${held.toy}`} owner={held}/>}<StoryStations/></>;
}
