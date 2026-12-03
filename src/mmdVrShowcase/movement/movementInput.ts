import {useCallback,useContext,useLayoutEffect,useState} from 'react';
import {useXR,useXRInputSourceState} from '@react-three/xr';
import {isXrFrameVisible,observeXrVisibilityLoss} from '../../xr/xrFrameVisibility';
import {FloorInputContext} from '../xr/floorInput';
import {isMovementController,newStick,readStick,type ControllerProfile} from './controllerInput';

// The new origin must reach pointer intersections (-50) and contact after
// XRSpace has written this frame's tracked transforms (-100).
export const movementPriority=-60;

function movementEdges(){
  const left=newStick(),right=newStick();
  const edges={jump:false,leftPrimary:false,align:false,turn:0};
  let aReady=false,xReady=false,yReady=false,snapReady=false;

  function interrupt(hand?:'left'|'right'){
    if(hand!=='right')xReady=yReady=false;
    if(hand!=='left')aReady=snapReady=false;
  }

  function sample(sources:XRInputSourceArray,leftProfile:ControllerProfile|undefined,rightProfile:ControllerProfile|undefined,dragging:boolean){
    const previousLeft=left.source,previousRight=right.source;
    readStick(sources,'left',leftProfile,left);
    readStick(sources,'right',rightProfile,right);
    if(left.source!==previousLeft)interrupt('left');
    if(right.source!==previousRight)interrupt('right');

    // An absent button is not a release, even if this controller's stick works.
    edges.jump=!dragging&&right.primary&&aReady;
    edges.leftPrimary=!dragging&&left.primary&&xReady;
    edges.align=!dragging&&left.align&&yReady;
    aReady=right.primaryKnown&&!right.primary;
    xReady=left.primaryKnown&&!left.primary;
    yReady=left.alignKnown&&!left.align;

    edges.turn=!dragging&&snapReady&&Math.abs(right.x)>.65?right.x:0;
    if(dragging||right.via==='none'||edges.turn)snapReady=false;
    else if(Math.abs(right.x)<.5&&Math.abs(right.y)<.5)snapReady=true;
    return edges;
  }
  return {left,right,interrupt,sample};
}

export function useMovementInput(onTrackingLost?:()=>void){
  const session=useXR(s=>s.session);
  const leftProfile=useXRInputSourceState('controller','left');
  const rightProfile=useXRInputSourceState('controller','right');
  const floorInput=useContext(FloorInputContext);
  const [input]=useState(movementEdges);
  const trackingLost=useCallback(()=>{
    input.interrupt();
    onTrackingLost?.();
  },[input,onTrackingLost]);

  useLayoutEffect(()=>{
    input.interrupt();
    if(!session)return;
    function sourcesChanged(event:XRInputSourcesChangeEvent){
      for(const sources of [event.removed,event.added])for(const source of sources){
        if(!isMovementController(source))continue;
        const hand=source.handedness;
        if(hand==='left'||hand==='right')input.interrupt(hand);
      }
    }
    const unbind=floorInput?floorInput.subscribe(reason=>{
      if(reason==='visible-frame-gap')input.interrupt();
      else trackingLost();
    }):observeXrVisibilityLoss(session,trackingLost);
    session.addEventListener('inputsourceschange',sourcesChanged);
    session.addEventListener('end',trackingLost);
    return ()=>{
      unbind();
      session.removeEventListener('inputsourceschange',sourcesChanged);
      session.removeEventListener('end',trackingLost);
    };
  },[session,floorInput,input,trackingLost]);

  return {session,left:input.left,right:input.right,interrupt:input.interrupt,
    pose(frame:XRFrame,space:XRReferenceSpace|null){
      const pose=space&&isXrFrameVisible(frame.session)?frame.getViewerPose(space):null;
      if(!pose)trackingLost();
      return pose;
    },
    sample(frame:XRFrame,elapsed:number,dragging:boolean){
      // The external host can skip untracked frames and resume at zero delta.
      if(elapsed<=0)input.interrupt();
      return input.sample(frame.session.inputSources,leftProfile,rightProfile,dragging);
    },
  };
}
