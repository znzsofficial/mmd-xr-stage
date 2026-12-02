import React from 'react';
import * as THREE from 'three';
import * as T from 'three/webgpu';
import {advance,createRoot,extend,unmountComponentAtNode,useFrame} from '@react-three/fiber';
import {DefaultXRInputSourceRayPointer,XR,XROrigin} from '@react-three/xr';
import {createAppXrStore} from '../../src/xr/createAppXrStore';
import {hasRetiringImmersiveSession,ownImmersiveSession} from '../../src/xr/immersiveSessionRetirement';
import {isXrFrameVisible} from '../../src/xr/xrFrameVisibility';
import {MmdVrGameRoom} from '../../src/mmdVrShowcase/xr/MmdVrGameRoom';
import {bindHandVisibility} from '../../src/mmdVrShowcase/xr/handVisibility';
import {clearMmdVrControllerColliders} from '../../src/mmdVrShowcase/xr/contact/controllerSlots';
import {clearMmdVrHandColliders} from '../../src/mmdVrShowcase/xr/contact/handSlots';
import {BackpackPlacement} from '../../src/mmdVrShowcase/backpack/BackpackPlacement';
import {HUD_RAY} from '../../src/mmdVrShowcase/hud/hudPointer';
import {MmdVrStageContent} from '../../src/mmdVrShowcase/stage/MmdVrStage';
import {StageEnvironment} from '../../src/mmdVrShowcase/stage/StageEnvironment';
import {resolveStageLighting} from '../../src/mmdVrShowcase/stage/lighting';
import {getMmdVrRenderProfile} from '../../src/mmdVrShowcase/settings/mmdVrQuality';
import {minSceneViewDistance} from '../../src/mmdVrShowcase/settings/mmdVrAdjustments';
import {describeRenderRequest} from '../../src/mmdVrShowcase/diagnostics/renderDiagnostics';
import {useMmdVrStore} from '../../src/mmdVrShowcase/mmdVrStore';
import {prepareBackpackEntry,useBackpack} from '../../src/mmdVrShowcase/backpack/store';
import {beginMmdVrAssetSession} from '../../src/mmdVrShowcase/backpack/sessionAssets';
import {bindR187ProjectionOutput} from './r187ProjectionOutput.js';
import {gameHudRay} from './gameHudRay.js';
import {createStageActorBackend} from './stageActorBackend.js';
import {stageControls} from './stage-controls.js';
import {recordFloorPerformance} from './floorPerformance.js';
import {createFloorGpuTiming} from './floorGpuTiming.js';
import {recordFloorFirstUse} from './floorFirstUse.js';
import {takeFloorRenderer,returnFloorRenderer,bindFloorSession,requestFloorDisplay,stopFloorAnimation} from './floorRenderer.js';
import {DaylightMaterials} from '../../src/mmdVrShowcase/scenery/daylightMaterials';
import {roomSets} from '../../src/mmdVrShowcase/scenery/roomSets';
import {supportsWebgpuRoom,fitsWebgpuRoom} from '../../src/mmdVrShowcase/xr/floorBackend';
import {bindFloorInput,FloorInputContext} from '../../src/mmdVrShowcase/xr/floorInput';
import {classroomMaterials} from './classroomMaterials.jsx';
import {trackedContacts} from './stage-tracked-contacts.js';
import {usePlayerMovement} from '../../src/mmdVrShowcase/movement/usePlayerMovement';
import {releaseMilk,useMilkInteraction} from '../../src/mmdVrShowcase/bodyState/lactation/interaction';
import {interruptPelvic,usePelvic} from '../../src/mmdVrShowcase/pelvic/store';
import {stopRemoteEgg} from '../../src/mmdVrShowcase/play/remote/remoteMotor';
import {stopWand} from '../../src/mmdVrShowcase/play/wandMotor';

// Input bindings for the old internal regression page only.
function StageRay(){
  const aiming=useBackpack(s=>!!s.draft);
  return <DefaultXRInputSourceRayPointer makeDefault minDistance={.2} rayModel={aiming?HUD_RAY.rayModel:false} cursorModel={false}/>;
}
function FloorPlayer({origin,contacts}){
  // This host already assigns the lower right face button to the VMD transport.
  usePlayerMovement(origin,false,{jumpOnPrimary:false});
  useFrame(({gl},_,frame)=>{
    if(origin.current && frame)contacts.sample(frame,gl.xr.getReferenceSpace(),origin.current.matrixWorld,useMmdVrStore.getState().prefs.physicsColliderRadius);
  },-1);
  return <XROrigin ref={origin}/>;
}

function FloorShadows({renderer}){
  const prefs=useMmdVrStore(s=>s.prefs),enabled=getMmdVrRenderProfile(prefs).shadows;
  React.useLayoutEffect(()=>{renderer.shadowMap.enabled=enabled;},[renderer,enabled]);
  return null;
}

class FloorErrorBoundary extends React.Component {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error){this.props.stop(error);}
  render(){return this.state.failed?null:this.props.children;}
}

export function startStageHost(selection,onStatus) {
  return startFloor({resume:true,onStatus,fixture:{controls:stageControls(selection),contacts:trackedContacts()}});
}

export function startGameFloor({resume=false,onStatus}) {
  return startFloor({resume,onStatus});
}

function startFloor({resume,onStatus,fixture}) {
  const origin=React.createRef(),log={phase:'request',frames:0};
  const hostWindow=window;
  const entryState=useMmdVrStore.getState(),entryRoom=fixture?'floor':resume?entryState.savedStage?.scenery:entryState.prefs.scenery;
  const initialEpoch=entryState.entryEpoch;
  let closing=false,bound=false,committed=false,reusable=false,lost=false,pageRetired=false,cleanupFailed=false;
  let session,sessionOwner,renderer,root,store,xrStore,backend,input,undo,unbindHands,epoch;
  let timer,backendTask,rootRetired,sessionRetired,resolveDone,elapsed=0,gpuTiming,firstUse;
  const profile=getMmdVrRenderProfile(entryState.prefs),requested=describeRenderRequest(entryState.prefs);
  const entryStart=performance.now();
  const recording=fixture?null:recordFloorPerformance(entryStart,requested);
  const done=new Promise(resolve=>{resolveDone=resolve;});
  const publish=phase=>{if(log.phase!==phase){log.phase=phase;onStatus?.();}};
  function readLayout(){
    const state=useMmdVrStore.getState();
    if(state.overlayOpen || state.entryEpoch!==initialEpoch)throw Error('Another stage was opened');
    if(!supportsWebgpuRoom(entryRoom) || (!fixture && state.prefs.scenery!==entryState.prefs.scenery))throw Error('Room selection changed before entry');
    if(!resume)return null;
    const layout=useBackpack.getState().layouts[entryRoom], saved=state.savedStage?.scenery===entryRoom?state.savedStage:null;
    if(!fitsWebgpuRoom(layout??saved))throw Error('保存的布局超过舞台的角色或物件上限。');
    return layout??saved;
  }
  function clearContacts(){
    if(fixture)fixture.contacts.reset();
    else {clearMmdVrControllerColliders();clearMmdVrHandColliders();}
  }
  async function release(fn){
    try{await fn();}catch{cleanupFailed=true;}
  }
  function stop(error){
    if(closing)return;
    closing=true;clearTimeout(timer);
    if(error){
      let actor;
      try{actor=backend?.status;}catch{/* best-effort failure detail */}
      const s=useMmdVrStore.getState();
      log.error=`${error?.message??error} [${resume?'resume':'fresh'}; phase=${log.phase}; trackedDraws=${log.frames}; room=${committed?'mounted':'pending'}; loading=${committed&&s.assetLoad.running}; actor=${actor?.evaluations?'evaluated':actor?.style?'attached':'none'}]`;
    }
    reusable=log.phase==='active'&&!error&&!pageRetired;
    if(!reusable)hostWindow.removeEventListener('pagehide',pageHide);
    void release(()=>input?.dispose());
    void release(()=>fixture?.controls.reset());
    void release(()=>gpuTiming?.interrupt());
    void release(()=>firstUse?.interrupt());
    if(committed && useMmdVrStore.getState().entryEpoch===epoch){
      if(!error)void release(()=>recording?.finish(firstUse));
      void release(clearContacts);
      // Snapshot while the live room and its actor still exist.
      void release(()=>useMmdVrStore.getState().closeOverlay());
    }
    void release(()=>recording?.dispose());
    void release(()=>unbindHands?.());
    void release(()=>xrStore?.destroy());
    rootRetired=Promise.resolve().then(async()=>{
      // A HUD exit can run inside advance(). Leave the eye output adapter in
      // place until the current XR callback has finished.
      await release(()=>gpuTiming?.dispose());
      await release(()=>firstUse?.dispose());
      await release(()=>undo?.());
      if(root)await release(()=>new Promise(resolve=>unmountComponentAtNode(renderer.domElement,resolve)));
    });

    // Stop the old loop now and again after Three handles the native end event
    // (r187 temporarily restores a window RAF there).
    const ownRenderer=renderer;
    void release(()=>stopFloorAnimation(ownRenderer));
    sessionOwner?.end();
    sessionRetired=sessionOwner?.retired.then(()=>release(()=>stopFloorAnimation(ownRenderer)));

    // Startup can quit before any of its own pending promises settle. A live
    // game room unmounts first so its effect cleanups cannot touch a new room.
    // Neither path waits for native end() to return control to prep.
    try{publish(log.error?'failed':'ended');}finally{
      if(committed)void rootRetired.then(resolveDone);
      else resolveDone();
    }
  }
  function interrupt(reason){
    if(closing)return;
    const lostInput=reason!=='visible-frame-gap';
    if(lostInput){recording?.interrupt();gpuTiming?.interrupt();firstUse?.interrupt();} // a long *visible* interval is a real stall
    fixture?.controls.reset();
    if(committed && useMmdVrStore.getState().entryEpoch===epoch){
      clearContacts();
      releaseMilk(useMilkInteraction.getState().hold);
      if(lostInput){
        stopRemoteEgg();
        stopWand();
        const bag=useBackpack.getState();if(bag.draft)bag.cancelPlace();
      }
      const stand=usePelvic.getState().active;if(stand)interruptPelvic(stand.token);
    }
    backend?.beginFrame(null,null,true);
  }
  const pageHide=()=>{pageRetired=true;stop();};
  async function run(){
    try {
      if(hasRetiringImmersiveSession()){stop();return;}
      recording?.begin();
      if(T.REVISION!=='187'||!navigator.xr||!navigator.gpu||!globalThis.XRGPUBinding)throw Error('WebGPU XR 不可用');
      readLayout();
      hostWindow.addEventListener('pagehide',pageHide,{once:true});
      // Request from the original click. Until a tracked draw succeeds, no
      // page state, previous scene or asset binding is changed.
      const request=navigator.xr.requestSession('immersive-vr',{requiredFeatures:['webgpu','local-floor'],optionalFeatures:['hand-tracking']});
      await Promise.race([request.then(granted=>{
        session=granted;
        sessionOwner=ownImmersiveSession(session,stop);
        if(closing){sessionOwner.end();return;}
        input=bindFloorInput(session,interrupt);
      }),done]);
      if(closing)return;
      if(!session.enabledFeatures?.includes('webgpu'))throw Error('Session did not enable WebGPU');
      publish('init');if(closing)return;
      timer=setTimeout(()=>stop(Error('No first tracked draw within 15 s')),15000);
      renderer=await takeFloorRenderer(!fixture && requested.antialias);
      if(closing)return;
      renderer.xr.enabled=true;renderer.xr.setReferenceSpaceType('local-floor');
      renderer.onDeviceLost=info=>{lost=true;stop(`device lost: ${info.message}`);};
      renderer.onError=info=>stop(`${info.type}: ${info.message}`);
      await renderer.init();if(closing)return;
      if(!renderer.backend.isWebGPUBackend)throw Error('WebGPU adapter unavailable');
      if(recording && new URLSearchParams(location.search).get('gpuTiming')==='1'){
        gpuTiming=createFloorGpuTiming(renderer);
        firstUse=recordFloorFirstUse(renderer,entryStart);
      }
      undo=bindR187ProjectionOutput(renderer);
      const prefs=useMmdVrStore.getState().prefs;
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.05,Math.max(minSceneViewDistance(entryRoom),prefs.viewDistance)),sun=React.createRef();
      const lighting=resolveStageLighting(prefs.lightPreset,roomSets[entryRoom]);
      extend(THREE); // Same JSX constructors as the product Canvas; no registry edits on preload.
      root=createRoot(renderer.domElement);
      await root.configure({gl:renderer,scene,camera,frameloop:'never',dpr:1,size:{width:320,height:320,top:0,left:0}});
      if(closing)return;
      renderer.shadowMap.enabled=profile.shadows;
      renderer.shadowMap.type=T.PCFShadowMap;
      renderer.toneMapping=prefs.softHighlights?T.NeutralToneMapping:T.LinearToneMapping;
      renderer.toneMappingExposure=prefs.exposure;
      store=root.render(<FloorErrorBoundary stop={stop}><DaylightMaterials.Provider value={classroomMaterials}><StageEnvironment scenery={entryRoom} prefs={prefs} profile={profile} lighting={lighting} sunRef={sun}/></DaylightMaterials.Provider></FloorErrorBoundary>);
      // R3F's default sessionstart handler targets WebGL's xr.setAnimationLoop.
      // With an external r187 renderer, XRManager itself owns setSession + RAF.
      store.getState().xr.disconnect();
      xrStore=createAppXrStore({controller:fixture?StageRay:{rayPointer:gameHudRay}});
      if(fixture)xrStore.setHand(StageRay);else unbindHands=bindHandVisibility(xrStore,gameHudRay);
      // Bind input state before sessionstart, mount pointer elements only
      // after the first tracked draw. Three still owns the only projection layer.
      xrStore.setWebXRManager(renderer.xr);
      await renderer.setAnimationLoop((time,frame)=>{
        if(closing || !bound || !frame || frame.session!==session || !renderer.xr.isPresenting)return;
        try{
          const views=isXrFrameVisible(session) && frame.getViewerPose(renderer.xr.getReferenceSpace())?.views;
          const dt=input.frame(time,!!views?.length);
          if(dt===null)return;
          firstUse?.frame(time,views);
          elapsed+=dt;
          if(!log.frames && !sun.current){firstUse?.endFrame();return;} // Fiber must have committed the landmark floor.
          const cadence=recording?.frame(time,session);
          if(committed)fixture?.controls.sample(session.inputSources);
          const gpuPasses=gpuTiming && committed && cadence ? gpuTiming.begin(views.length) : undefined;
          advance(elapsed,false,store.getState(),frame);
          firstUse?.endFrame();
          if(gpuPasses)gpuTiming.end();
          if(closing)return;
          recording?.draw(time,frame,views,renderer,committed?backend:null,entryRoom,cadence,gpuPasses);
          if(++log.frames===1){
            // No actor, shader compile for PMX, or physics startup on the
            // critical path to the first pair of environment images.
            clearTimeout(timer);
            // Mirror the product's rate policy after the first tracked draw.
            if(!fixture)requestFloorDisplay(session,profile,requested);
            timer=setTimeout(()=>stop(Error('Stage did not become ready after the first draw')),15000);
            const grade=fixture?undefined:{balancedModelColor:prefs.balancedModelColor,ambientIntensity:lighting.ambient};
            backendTask=createStageActorBackend(renderer,scene,sun.current,origin,grade,gpuTiming,firstUse).then(b=>{
              if(closing)return release(()=>b.dispose());
              backend=b;
              const saved=readLayout();
              const state=useMmdVrStore.getState();
              beginMmdVrAssetSession(saved?.assets??[],'webgpu');
              prepareBackpackEntry(resume);
              if(state.prefs.scenery!==entryRoom)state.setPrefs({scenery:entryRoom});
              state.openOverlay('xr');epoch=useMmdVrStore.getState().entryEpoch;committed=true;
              useMmdVrStore.setState({phase:'active',resumeStage:saved,...(!resume&&{savedStage:null}),
                physicsEnabled:saved?.physicsEnabled??true,...(fixture&&{physicsDebugEnabled:true})});
              // XR's sessionstart happened before this subtree mounted. Its
              // pointer portal and Three's eye update both use camera.parent.
              store.setState({camera:renderer.xr.getCamera()});
              root.render(<FloorErrorBoundary stop={stop}><DaylightMaterials.Provider value={classroomMaterials}><FloorShadows renderer={renderer}/>
                <FloorInputContext.Provider value={input.room}><XR store={xrStore}>{fixture?<><FloorPlayer origin={origin} contacts={fixture.contacts}/><MmdVrStageContent backend={b}/><BackpackPlacement/></>:
                  <MmdVrGameRoom originRef={origin} backend={b} onExit={stop} busy={false}/>}</XR></FloorInputContext.Provider></DaylightMaterials.Provider></FloorErrorBoundary>);
            }).catch(stop);
          }
          if(committed&&log.phase!=='active'&&useMmdVrStore.getState().captureStage){clearTimeout(timer);publish('active');}
        }catch(e){stop(e);}
      });
      if(closing)return;
      publish('bind');if(closing)return;
      await bindFloorSession(renderer.xr,session,fixture?null:requested.framebufferScale);
      if(closing)return;
      if(renderer.xr.getSession()!==session || !renderer.xr.isPresenting)throw Error('Renderer did not bind the requested XR session');
      bound=true;publish('waiting');
      await done;
    }catch(e){stop(e);}
    finally{
      // A late bind can resume its manager even after native end. Drain
      // startup without a live room and never hand such a renderer to re-entry.
      await release(()=>stopFloorAnimation(renderer));
      await rootRetired;
      await release(()=>backendTask);
      await release(()=>backend?.dispose());
      await sessionRetired;
      if(renderer)await release(()=>returnFloorRenderer(renderer,reusable&&!lost&&!pageRetired&&!cleanupFailed));
      hostWindow.removeEventListener('pagehide',pageHide);
    }
  }
  void run();
  return {done,stop,get status(){
    const s=useMmdVrStore.getState();return {...log,actor:backend?.status??null,bulletSteps:s.physicsStepCount,dynamicBodies:s.physicsDynamicBodyCount};
  }};
}
