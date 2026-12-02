import type {ReactElement} from 'react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {startGameFloor} from '../../../scripts/webgpu-actor/stage-host.jsx';
import {hasRetiringImmersiveSession} from '../../xr/immersiveSessionRetirement';
import {clearBackpack, syncBackpackFiles, useBackpack} from '../backpack/store';
import {useMmdVrStore} from '../mmdVrStore';
import type {StageSnapshot} from '../stage/stageSnapshot';

const hostDeps=vi.hoisted(()=>({take:vi.fn(),release:vi.fn(),pause:vi.fn(),bind:vi.fn(),backend:vi.fn(),advance:vi.fn(),unmount:vi.fn(),destroyInput:vi.fn()}));
vi.mock('../../../scripts/webgpu-actor/floorRenderer.js',()=>({takeFloorRenderer:hostDeps.take,returnFloorRenderer:hostDeps.release,
  stopFloorAnimation:hostDeps.pause,bindFloorSession:hostDeps.bind,requestFloorDisplay:vi.fn()}));
vi.mock('../../../scripts/webgpu-actor/r187ProjectionOutput.js',()=>({bindR187ProjectionOutput:()=>()=>{},readR187SceneSamples:()=>null}));
vi.mock('../../../scripts/webgpu-actor/stageActorBackend.js',()=>({createStageActorBackend:hostDeps.backend}));
vi.mock('../../xr/createAppXrStore',()=>({createAppXrStore:()=>({setHand:vi.fn(),setWebXRManager:vi.fn(),destroy:hostDeps.destroyInput})}));
vi.mock('@react-three/fiber',async original=>({...await original<typeof import('@react-three/fiber')>(),advance:hostDeps.advance,extend:vi.fn(),
  createRoot:()=>({configure:vi.fn(),render:renderFloor}),unmountComponentAtNode:hostDeps.unmount}));

// Exercise the real click/abort and first tracked-frame boundaries with an
// injected renderer and controlled native/renderer/backend promises.
function arrange(count=2){
  const files=Array.from({length:count},(_,i)=>new File([],`${i}.pmx`));
  syncBackpackFiles(files);
  const saved:StageSnapshot={scenery:'floor',models:[],objects:[],time:3,playing:false,loop:false,physicsEnabled:true,
    assets:files.map(modelFile=>({kind:'model',modelFile,companionFiles:[],bodyMotionFile:null}))};
  useBackpack.setState({layouts:{floor:saved}});
  useMmdVrStore.getState().setPrefs({scenery:'floor'});useMmdVrStore.setState({savedStage:saved});
  const requestSession=vi.fn();
  vi.stubGlobal('window',new EventTarget());vi.stubGlobal('XRGPUBinding',class {});
  vi.stubGlobal('document',Object.assign(new EventTarget(),{hidden:false,querySelectorAll:()=>[]}));
  vi.stubGlobal('location',{search:''});
  vi.stubGlobal('navigator',{gpu:{},xr:{requestSession}});
  return {requestSession,saved};
}
function sessionFixture(){
  const session=Object.assign(new EventTarget(),{enabledFeatures:['webgpu'],visibilityState:'visible',frameRate:90,renderState:{},end:vi.fn()});
  session.end.mockImplementation(async()=>session.dispatchEvent(new Event('end')));
  return session;
}
type SessionFixture=ReturnType<typeof sessionFixture>;
function rendererFixture(){
  let current:SessionFixture|null=null;
  const xr={isPresenting:false,getSession:()=>current,getReferenceSpace:()=>({}),getCamera:()=>({cameras:[]}),setReferenceSpaceType:vi.fn(),
    setSession(session:SessionFixture){
      current=session;xr.isPresenting=true;
      session.addEventListener('end',()=>{current=null;xr.isPresenting=false;},{once:true});
    }};
  type Draw=(time:number,frame:{session:SessionFixture;getViewerPose:()=>{views:object[]}})=>void;
  let loop:Draw|undefined;
  return {xr,domElement:{},init:vi.fn(),backend:{isWebGPUBackend:true},shadowMap:{},info:{render:{},memory:{}},
    setAnimationLoop(fn:Draw){loop=fn;},
    tick(time:number,session:SessionFixture){loop?.(time,{session,getViewerPose:()=>({views:[{eye:'left'},{eye:'right'}]})});}};
}
function renderFloor(tree:ReactElement<{children:ReactElement<{children:ReactElement[]|ReactElement}>}>){
  const children=tree.props.children.props.children;
  if(Array.isArray(children))useMmdVrStore.getState().setStageCapture(()=>null);
  else (children.props as {sunRef:{current:object}}).sunRef.current={};
  return {getState:()=>({xr:{disconnect:vi.fn()}}),setState:vi.fn()};
}
function pending(){
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  return {wait,release};
}
function backendFixture(){return {status:{actors:[]},dispose:vi.fn()};}
beforeEach(()=>{
  vi.resetAllMocks();
  hostDeps.bind.mockImplementation((xr:ReturnType<typeof rendererFixture>['xr'],session:SessionFixture)=>xr.setSession(session));
  hostDeps.unmount.mockImplementation((_canvas:unknown,done:()=>void)=>done());
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();clearBackpack();useMmdVrStore.setState(useMmdVrStore.getInitialState());});

it('rejects an over-capacity continuation without requesting XR or consuming the previous layout',async()=>{
  const {requestSession,saved}=arrange(4), onStatus=vi.fn();
  const host=startGameFloor({resume:true,onStatus});await host.done;
  expect(host.status.phase).toBe('failed');expect(host.status.error).toBeTruthy();expect(onStatus).toHaveBeenCalled();
  expect(requestSession).not.toHaveBeenCalled();expect(useBackpack.getState().layouts.floor).toBe(saved);
  expect(useMmdVrStore.getState().savedStage).toBe(saved);
});

it('requests XR for three actors and retains the complete layout if permission is denied',async()=>{
  const {requestSession,saved}=arrange(3);
  requestSession.mockRejectedValueOnce(Error('Permission denied'));
  const host=startGameFloor({resume:true,onStatus:vi.fn()});
  expect(requestSession).toHaveBeenCalledOnce();await host.done;
  expect(host.status.error).toContain('Permission denied');
  expect(useBackpack.getState().layouts.floor).toBe(saved);
  expect(useMmdVrStore.getState().savedStage).toBe(saved);
});

it('requests fresh XR inside the click, returns immediately from a cancelled prompt and ends only its late grant',async()=>{
  const {requestSession,saved}=arrange();
  let grant!: (session:EventTarget)=>void, deny!: (reason:Error)=>void;
  requestSession.mockReturnValueOnce(new Promise(resolve=>grant=resolve)).mockReturnValueOnce(new Promise((_,reject)=>deny=reject));
  const opts={resume:false,onStatus:vi.fn()};
  const first=startGameFloor(opts);expect(requestSession).toHaveBeenCalledTimes(1);
  first.stop();await first.done;
  const second=startGameFloor(opts);expect(requestSession).toHaveBeenCalledTimes(2);
  const late=Object.assign(new EventTarget(),{end:vi.fn()});grant(late);
  await vi.waitFor(()=>expect(late.end).toHaveBeenCalledOnce());
  expect(second.status.phase).toBe('request');expect(useMmdVrStore.getState().overlayOpen).toBe(false);
  deny(Error('Permission denied'));await second.done;
  expect(hasRetiringImmersiveSession()).toBe(false);
  expect(second.status.error).toContain('Permission denied');
  expect(useBackpack.getState().layouts.floor).toBe(saved);expect(useBackpack.getState().entries).toHaveLength(2);
});

it.each([
  ['renderer','cancel'],['init','cancel'],['bind','timeout'],['backend','timeout'],
] as const)('retires a granted session on %s %s and isolates the delayed work from re-entry',async(blockedAt,stopBy)=>{
  vi.useFakeTimers();
  const {requestSession,saved}=arrange();
  const oldSession=sessionFixture(),newSession=sessionFixture();
  const oldRenderer=rendererFixture(),newRenderer=rendererFixture(),oldBackend=backendFixture(),newBackend=backendFixture();
  const oldWork=pending(),nativeEnd=pending();
  oldSession.end.mockReturnValue(nativeEnd.wait);
  requestSession.mockResolvedValueOnce(oldSession).mockResolvedValueOnce(newSession);
  hostDeps.take.mockReturnValueOnce(blockedAt==='renderer'?oldWork.wait.then(()=>oldRenderer):Promise.resolve(oldRenderer)).mockResolvedValueOnce(newRenderer);
  if(blockedAt==='init')oldRenderer.init.mockReturnValue(oldWork.wait);
  if(blockedAt==='bind')hostDeps.bind.mockImplementationOnce(async(xr:typeof oldRenderer.xr,session:SessionFixture)=>{await oldWork.wait;xr.setSession(session);});
  if(blockedAt==='backend')hostDeps.backend.mockReturnValueOnce(oldWork.wait.then(()=>oldBackend));
  hostDeps.backend.mockResolvedValue(newBackend);

  const opts={resume:true,onStatus:vi.fn()};
  const old=startGameFloor(opts);
  let next:ReturnType<typeof startGameFloor>|undefined;
  try{
    expect(requestSession).toHaveBeenCalledExactlyOnceWith('immersive-vr',{requiredFeatures:['webgpu','local-floor'],optionalFeatures:['hand-tracking']});
    if(blockedAt==='renderer')await vi.waitFor(()=>expect(hostDeps.take).toHaveBeenCalledOnce());
    if(blockedAt==='init')await vi.waitFor(()=>expect(oldRenderer.init).toHaveBeenCalledOnce());
    if(blockedAt==='bind')await vi.waitFor(()=>expect(hostDeps.bind).toHaveBeenCalledOnce());
    if(blockedAt==='backend'){
      await vi.waitFor(()=>expect(old.status.phase).toBe('waiting'));
      oldRenderer.tick(10,oldSession);
      expect(hostDeps.backend).toHaveBeenCalledOnce();
    }

    const finished=vi.fn();void old.done.then(finished);
    if(stopBy==='cancel')old.stop();else await vi.advanceTimersByTimeAsync(15_000);
    await vi.waitFor(()=>expect(finished).toHaveBeenCalledOnce());
    expect(old.status.phase).toBe(stopBy==='cancel'?'ended':'failed');
    if(stopBy==='timeout')expect(old.status.error).toContain(blockedAt==='bind'?'No first tracked draw':'Stage did not become ready');
    expect(oldSession.end).toHaveBeenCalledOnce();
    expect(hasRetiringImmersiveSession()).toBe(true);
    expect(hostDeps.release).not.toHaveBeenCalled();
    if(blockedAt==='bind'||blockedAt==='backend'){
      await vi.waitFor(()=>expect(hostDeps.unmount).toHaveBeenCalledExactlyOnceWith(oldRenderer.domElement,expect.any(Function)));
      expect(hostDeps.destroyInput).toHaveBeenCalledOnce();
    }
    expect(useMmdVrStore.getState()).toMatchObject({overlayOpen:false,savedStage:saved});
    expect(useBackpack.getState().layouts.floor).toBe(saved);
    const tooSoon=startGameFloor(opts);await tooSoon.done;
    expect(requestSession).toHaveBeenCalledTimes(1);

    // The physical end event suffices even while end() and the old work hang.
    oldSession.dispatchEvent(new Event('end'));
    expect(hasRetiringImmersiveSession()).toBe(false);
    next=startGameFloor(opts);
    expect(requestSession).toHaveBeenCalledTimes(2);
    await vi.waitFor(()=>expect(next?.status.phase).toBe('waiting'));
    newRenderer.tick(20,newSession);
    await vi.waitFor(()=>expect(useMmdVrStore.getState().captureStage).toBeTypeOf('function'));
    newRenderer.tick(40,newSession);
    expect(next.status.phase).toBe('active');
    const activeEpoch=useMmdVrStore.getState().entryEpoch,draws=hostDeps.advance.mock.calls.length;

    oldWork.release();
    await vi.waitFor(()=>expect(hostDeps.release).toHaveBeenCalledExactlyOnceWith(oldRenderer,false));
    if(blockedAt==='backend')expect(oldBackend.dispose).toHaveBeenCalledOnce();
    oldRenderer.tick(60,oldSession);newRenderer.tick(60,oldSession);
    nativeEnd.release();oldSession.dispatchEvent(new Event('end'));
    window.dispatchEvent(Object.assign(new Event('error'),{error:Error('Late error from the retired renderer')}));
    expect(hostDeps.advance).toHaveBeenCalledTimes(draws);
    expect(useMmdVrStore.getState()).toMatchObject({overlayOpen:true,entryEpoch:activeEpoch});
    expect(next.status.phase).toBe('active');
    expect(newSession.end).not.toHaveBeenCalled();
    expect(newBackend.dispose).not.toHaveBeenCalled();
    next.stop();await next.done;
    await vi.waitFor(()=>expect(hostDeps.release).toHaveBeenLastCalledWith(newRenderer,true));
  }finally{
    old.stop();oldSession.dispatchEvent(new Event('end'));oldWork.release();nativeEnd.release();
    next?.stop();newSession.dispatchEvent(new Event('end'));
  }
});

it('rejects a binding that never presents the granted session',async()=>{
  const {requestSession,saved}=arrange(),session=sessionFixture(),renderer=rendererFixture();
  requestSession.mockResolvedValue(session);hostDeps.take.mockResolvedValue(renderer);hostDeps.bind.mockResolvedValue(undefined);
  const host=startGameFloor({resume:true,onStatus:vi.fn()});await host.done;
  expect(host.status).toMatchObject({phase:'failed',error:expect.stringContaining('did not bind the requested XR session')});
  expect(hostDeps.backend).not.toHaveBeenCalled();
  expect(useMmdVrStore.getState()).toMatchObject({overlayOpen:false,savedStage:saved});
  await vi.waitFor(()=>expect(hostDeps.release).toHaveBeenCalledExactlyOnceWith(renderer,false));
});
