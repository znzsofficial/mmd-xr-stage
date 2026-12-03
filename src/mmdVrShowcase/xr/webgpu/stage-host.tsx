import React, { type ComponentType, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import * as T from 'three/webgpu';
import { advance, createRoot, extend, unmountComponentAtNode, type Catalogue } from '@react-three/fiber';
import { XR } from '@react-three/xr';
import { createAppXrStore, type AppXrStore } from '../../../xr/createAppXrStore';
import { hasRetiringImmersiveSession, ownImmersiveSession } from '../../../xr/immersiveSessionRetirement';
import { isXrFrameVisible } from '../../../xr/xrFrameVisibility';
import { MmdVrGameRoom } from '../MmdVrGameRoom';
import { bindHandVisibility } from '../handVisibility';
import { clearMmdVrControllerColliders } from '../contact/controllerSlots';
import { clearMmdVrHandColliders } from '../contact/handSlots';
import { supportsWebgpuRoom, fitsWebgpuRoom, type FloorSession, type StartFloorSession } from '../floorBackend';
import { bindFloorInput, FloorInputContext } from '../floorInput';
import type { HUD_RAY } from '../../hud/hudPointer';
import type { RoomActorBackend } from '../../mmdRuntime/roomActorBackend';
import { StageEnvironment } from '../../stage/StageEnvironment';
import { resolveStageLighting } from '../../stage/lighting';
import { getMmdVrRenderProfile } from '../../settings/mmdVrQuality';
import { minSceneViewDistance } from '../../settings/mmdVrAdjustments';
import { describeRenderRequest } from '../../diagnostics/renderDiagnostics';
import { useMmdVrStore } from '../../mmdVrStore';
import { prepareBackpackEntry, useBackpack } from '../../backpack/store';
import { beginMmdVrAssetSession } from '../../backpack/sessionAssets';
import { DaylightMaterials } from '../../scenery/daylightMaterials';
import { roomSets } from '../../scenery/roomSets';
import type { SceneryId } from '../../scenery/catalog';
import { releaseMilk, useMilkInteraction } from '../../bodyState/lactation/interaction';
import { interruptPelvic, usePelvic } from '../../pelvic/store';
import { stopRemoteEgg } from '../../play/remote/remoteMotor';
import { stopWand } from '../../play/wandMotor';
import { createStageActorBackend } from './stageActorBackend';
import { bindR187ProjectionOutput } from '../../../../scripts/webgpu-actor/r187ProjectionOutput.js';
import { gameHudRay } from '../../../../scripts/webgpu-actor/gameHudRay.js';
import { recordFloorPerformance } from '../../../../scripts/webgpu-actor/floorPerformance.js';
import { createFloorGpuTiming } from '../../../../scripts/webgpu-actor/floorGpuTiming.js';
import { recordFloorFirstUse } from '../../../../scripts/webgpu-actor/floorFirstUse.js';
import { takeFloorRenderer, returnFloorRenderer, bindFloorSession, requestFloorDisplay, stopFloorAnimation } from '../../../../scripts/webgpu-actor/floorRenderer.js';
import { classroomMaterials } from '../../../../scripts/webgpu-actor/classroomMaterials.jsx';

type FloorOptions = Parameters<StartFloorSession>[0];
type FloorPhase = 'request' | 'init' | 'bind' | 'waiting' | 'active' | 'ended' | 'failed';
type FloorFixture = {
  Pointer: ComponentType;
  resetContacts(): void;
  controls: {reset(): void; sample(sources: XRInputSourceArray): void};
  render(origin: RefObject<THREE.Group | null>, renderer: T.WebGPURenderer, backend: RoomActorBackend): ReactNode;
};
type StageActorBackend = Awaited<ReturnType<typeof createStageActorBackend>>;

// XR's pointer types name WebGL's MeshBasicMaterial; the TSL materials expose
// the same properties read by its pointer meshes.
const rayPointer = gameHudRay as unknown as typeof HUD_RAY;

function FloorShadows({renderer}: {renderer: T.WebGPURenderer}){
  const prefs=useMmdVrStore(s=>s.prefs),enabled=getMmdVrRenderProfile(prefs).shadows;
  React.useLayoutEffect(()=>{renderer.shadowMap.enabled=enabled;},[renderer,enabled]);
  return null;
}

class FloorErrorBoundary extends React.Component<{stop(error: unknown): void; children: ReactNode}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error: Error){this.props.stop(error);}
  render(){return this.state.failed?null:this.props.children;}
}

export function startGameFloor({resume = false,onStatus}: FloorOptions) {
  return startFloor({resume,onStatus}) satisfies FloorSession;
}

export function startFloor({resume,onStatus,fixture}: FloorOptions & {fixture?: FloorFixture}) {
  const origin=React.createRef<THREE.Group>();
  const log: {phase: FloorPhase; frames: number; error?: string} = {phase:'request',frames:0};
  const hostWindow=window;
  const entryState=useMmdVrStore.getState();
  const selectedRoom=fixture?'floor':resume?entryState.savedStage?.scenery:entryState.prefs.scenery;
  const initialEpoch=entryState.entryEpoch;
  let closing=false,bound=false,committed=false,reusable=false,lost=false,pageRetired=false,cleanupFailed=false;
  let sessionOwner: ReturnType<typeof ownImmersiveSession> | undefined;
  let ownedRenderer: T.WebGPURenderer | undefined, xrStore: AppXrStore | undefined;
  let binding: ReturnType<typeof bindFloorInput> | undefined, backend: StageActorBackend | undefined;
  let undo: (()=>void) | undefined, unbindHands: (()=>void) | undefined, unmountRoot: (()=>Promise<void>) | undefined;
  let epoch: number | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let backendTask: Promise<void> | undefined, rootRetired: Promise<void> | undefined, sessionRetired: Promise<void> | undefined;
  let gpuTiming: ReturnType<typeof createFloorGpuTiming> | undefined, firstUse: ReturnType<typeof recordFloorFirstUse> | undefined;
  let resolveDone!: () => void, elapsed=0;
  const profile=getMmdVrRenderProfile(entryState.prefs),requested=describeRenderRequest(entryState.prefs);
  const entryStart=performance.now();
  const recording=fixture?null:recordFloorPerformance(entryStart,requested);
  const done=new Promise<void>(resolve=>{resolveDone=resolve;});
  const publish=(phase: FloorPhase)=>{if(log.phase!==phase){log.phase=phase;onStatus?.();}};
  function readLayout(entryRoom: SceneryId){
    const state=useMmdVrStore.getState();
    if(state.overlayOpen || state.entryEpoch!==initialEpoch)throw Error('Another stage was opened');
    if(!fixture && state.prefs.scenery!==entryState.prefs.scenery)throw Error('Room selection changed before entry');
    if(!resume)return null;
    const layout=useBackpack.getState().layouts[entryRoom], saved=state.savedStage?.scenery===entryRoom?state.savedStage:null;
    if(!fitsWebgpuRoom(layout??saved))throw Error('保存的布局超过舞台的角色或物件上限。');
    return layout??saved;
  }
  function clearContacts(){
    if(fixture)fixture.resetContacts();
    else {clearMmdVrControllerColliders();clearMmdVrHandColliders();}
  }
  async function release(fn: () => unknown){
    try{await fn();}catch{cleanupFailed=true;}
  }
  function stop(error?: unknown){
    if(closing)return;
    closing=true;clearTimeout(timer);
    if(error){
      let actor: StageActorBackend['status'] | undefined;
      try{actor=backend?.status;}catch{/* best-effort failure detail */}
      const s=useMmdVrStore.getState();
      const message = error instanceof Error ? error.message : String(error);
      log.error=`${message} [${resume?'resume':'fresh'}; phase=${log.phase}; trackedDraws=${log.frames}; room=${committed?'mounted':'pending'}; loading=${committed&&s.assetLoad.running}; actor=${actor?.evaluations?'evaluated':actor?.style?'attached':'none'}]`;
    }
    reusable=log.phase==='active'&&!error&&!pageRetired;
    if(!reusable)hostWindow.removeEventListener('pagehide',pageHide);
    void release(()=>binding?.dispose());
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
      await release(()=>unmountRoot?.());
    });

    // Stop the old loop now and again after Three handles the native end event
    // (r187 temporarily restores a window RAF there).
    const ownRenderer=ownedRenderer;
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
  function interrupt(reason: Parameters<Parameters<typeof bindFloorInput>[1]>[0]){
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
      if(T.REVISION!=='187'||!navigator.xr||!navigator.gpu||!Reflect.get(globalThis,'XRGPUBinding'))throw Error('WebGPU XR 不可用');
      if(!supportsWebgpuRoom(selectedRoom))throw Error('Room selection changed before entry');
      const entryRoom=selectedRoom;
      readLayout(entryRoom);
      hostWindow.addEventListener('pagehide',pageHide,{once:true});
      // Request from the original click. Until a tracked draw succeeds, no
      // page state, previous scene or asset binding is changed.
      const request=navigator.xr.requestSession('immersive-vr',{requiredFeatures:['webgpu','local-floor'],optionalFeatures:['hand-tracking']});
      const granted=await Promise.race([request.then(session=>{
        sessionOwner=ownImmersiveSession(session,stop);
        if(closing){sessionOwner.end();return;}
        const input=binding=bindFloorInput(session,interrupt);
        return {session,input};
      }),done]);
      if(closing || !granted)return;
      const {session,input}=granted;
      if(!session.enabledFeatures?.includes('webgpu'))throw Error('Session did not enable WebGPU');
      publish('init');if(closing)return;
      timer=setTimeout(()=>stop(Error('No first tracked draw within 15 s')),15000);
      const renderer: T.WebGPURenderer = ownedRenderer=await takeFloorRenderer(!fixture && requested.antialias);
      if(closing)return;
      renderer.xr.enabled=true;renderer.xr.setReferenceSpaceType('local-floor');
      renderer.onDeviceLost=info=>{lost=true;stop(`device lost: ${info.message}`);};
      renderer.onError=(info: unknown)=>stop(info && typeof info==='object' && 'type' in info && 'message' in info
        ? `${info.type}: ${info.message}` : String(info));
      await renderer.init();if(closing)return;
      if(!('isWebGPUBackend' in renderer.backend) || renderer.backend.isWebGPUBackend!==true)throw Error('WebGPU adapter unavailable');
      if(recording && new URLSearchParams(location.search).get('gpuTiming')==='1'){
        gpuTiming=createFloorGpuTiming(renderer);
        firstUse=recordFloorFirstUse(renderer,entryStart);
      }
      undo=bindR187ProjectionOutput(renderer);
      const prefs=useMmdVrStore.getState().prefs;
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.05,Math.max(minSceneViewDistance(entryRoom),prefs.viewDistance)),sun=React.createRef<THREE.DirectionalLight>();
      const lighting=resolveStageLighting(prefs.lightPreset,roomSets[entryRoom]);
      // Canvas registers the Three namespace too. Fiber looks up JSX constructors
      // by name; the public catalogue type doesn't include the other exports.
      extend(THREE as unknown as Catalogue);
      const canvas=renderer.domElement,root=createRoot(canvas);
      unmountRoot=()=>new Promise<void>(resolve=>unmountComponentAtNode(canvas,()=>resolve()));
      await root.configure({gl:renderer,scene,camera,frameloop:'never',dpr:1,size:{width:320,height:320,top:0,left:0}});
      if(closing)return;
      renderer.shadowMap.enabled=profile.shadows;
      renderer.shadowMap.type=T.PCFShadowMap;
      renderer.toneMapping=prefs.softHighlights?T.NeutralToneMapping:T.LinearToneMapping;
      renderer.toneMappingExposure=prefs.exposure;
      const store=root.render(<FloorErrorBoundary stop={stop}><DaylightMaterials.Provider value={classroomMaterials}><StageEnvironment scenery={entryRoom} prefs={prefs} profile={profile} lighting={lighting} sunRef={sun}/></DaylightMaterials.Provider></FloorErrorBoundary>);
      // R3F's default sessionstart handler targets WebGL's xr.setAnimationLoop.
      // With an external r187 renderer, XRManager itself owns setSession + RAF.
      store.getState().xr.disconnect();
      const roomXr=xrStore=createAppXrStore({controller:fixture?fixture.Pointer:{rayPointer}});
      if(fixture)roomXr.setHand(fixture.Pointer);else unbindHands=bindHandVisibility(roomXr,rayPointer);
      // Bind input state before sessionstart, mount pointer elements only
      // after the first tracked draw. Three still owns the only projection layer.
      // pmndrs names the WebGL manager, but its XR store reads the same session,
      // event, reference space and camera API from Three's r187 XRManager.
      roomXr.setWebXRManager(renderer.xr as unknown as THREE.WebXRManager);
      await renderer.setAnimationLoop((time,frame)=>{
        if(closing || !bound || !frame || frame.session!==session || !renderer.xr.isPresenting)return;
        try{
          const reference=isXrFrameVisible(session) ? renderer.xr.getReferenceSpace() : null;
          const views=reference ? frame.getViewerPose(reference)?.views : undefined;
          const dt=input.frame(time,!!views?.length);
          if(dt===null || !views?.length)return;
          firstUse?.frame(time,views);
          elapsed+=dt;
          if(!log.frames && !sun.current){firstUse?.endFrame();return;} // Fiber must have committed the landmark floor.
          const cadence=recording?.frame(time,session);
          if(committed)fixture?.controls.sample(session.inputSources);
          const gpuPasses=gpuTiming && committed && cadence ? gpuTiming.begin(views.length) : undefined;
          advance(elapsed,false,store.getState(),frame);
          firstUse?.endFrame();
          if(gpuPasses)gpuTiming?.end();
          if(closing)return;
          recording?.draw(time,frame,views,renderer,committed?backend??null:null,entryRoom,cadence,gpuPasses);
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
              const saved=readLayout(entryRoom);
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
                <FloorInputContext.Provider value={input.room}><XR store={roomXr}>{fixture?fixture.render(origin,renderer,b):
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
      await release(()=>stopFloorAnimation(ownedRenderer));
      await rootRetired;
      await release(()=>backendTask);
      await release(()=>backend?.dispose());
      await sessionRetired;
      const renderer=ownedRenderer;
      if(renderer)await release(()=>returnFloorRenderer(renderer,reusable&&!lost&&!pageRetired&&!cleanupFailed));
      hostWindow.removeEventListener('pagehide',pageHide);
    }
  }
  void run();
  return {done,stop,get status(){
    const s=useMmdVrStore.getState();return {...log,actor:backend?.status??null,bulletSteps:s.physicsStepCount,dynamicBodies:s.physicsDynamicBodyCount};
  }};
}
