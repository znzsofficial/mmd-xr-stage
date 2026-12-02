// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import {Scene} from 'three';
import { afterEach, describe, expect, it, vi } from "vitest";
import { MmdVrDiagnostics } from "./MmdVrDiagnostics";
import { useRenderDiagnostics } from "./renderDiagnostics";
import { beginPerformanceAttempt, useLastPerformanceReport } from "./performanceReport";
// @ts-expect-error WebGPU renderer modules live outside the WebGL entry graph.
import {recordFloorPerformance} from '../../../scripts/webgpu-actor/floorPerformance.js';

const harness = vi.hoisted(() => ({ before: (_time: number) => {},
  frame: (_state: unknown, _delta: number, _frame?: {session: EventTarget}) => {}, gl: {} as unknown, scene: {} as unknown }));
vi.mock("@react-three/fiber", () => ({
  addEffect: (callback: typeof harness.before) => { harness.before = callback; return () => { harness.before=()=>{}; }; },
  useThree: (selector: (state: { gl: unknown; scene:unknown }) => unknown) => selector(harness),
  useFrame: (callback: typeof harness.frame) => { harness.frame = callback; },
}));
afterEach(() => {
  vi.unstubAllGlobals();vi.restoreAllMocks();useRenderDiagnostics.getState().set(null);
  beginPerformanceAttempt('webgpu');beginPerformanceAttempt('webgl');
});

const requested={frameRate:'120 Hz',antialias:true,framebufferScale:null,foveation:null};
const newSession=(frameRate:number)=>Object.assign(new EventTarget(),{frameRate,visibilityState:'visible'});
const views=[{eye:'right'},{eye:'left'}],cameras=[{viewport:{z:960,w:978}},{viewport:{z:958,w:976}}];
async function mountDiagnostics(){
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.spyOn(document,'hidden','get').mockReturnValue(false);
  const initialSession=newSession(90);
  let session:ReturnType<typeof newSession>|null=initialSession;
  let currentFrame:{session:EventTarget;getViewerPose:()=>{views:typeof views}|null}|undefined;
  const tick=(time:number,tracked=true)=>{
    currentFrame=session ? {session,getViewerPose:()=>tracked?{views}:null} : undefined;
    harness.before(time);harness.frame(null,.001,currentFrame);currentFrame=undefined;
  };
  harness.scene=new Scene();
  const memory={textures:1,geometries:0};
  harness.gl={
    info:{memory,render:{calls:1,triangles:2}},
    xr:{isPresenting:true,getSession:()=>session,getFrame:()=>currentFrame,getReferenceSpace:()=>({}),getCamera:()=>({cameras}),
      getBaseLayer:()=>({framebufferWidth:2000,framebufferHeight:1000,antialias:true})},
    getRenderTarget:()=>null,shadowMap:{enabled:false},getContext:()=>({getContextAttributes:()=>({antialias:true})}),
  };
  const root=createRoot(document.createElement('div'));
  await act(async()=>root.render(<MmdVrDiagnostics requested={requested} />));
  return {session:initialSession,memory,tick,setSession:(value:ReturnType<typeof newSession>|null)=>{session=value;},unmount:()=>act(async()=>root.unmount())};
}

describe("XR diagnostic sampling lifecycle", () => {
  it("clears stale readings on visibility loss, session replacement and unmount", async () => {
    const {session,memory,tick,setSession,unmount}=await mountDiagnostics();
    try {
      for (const time of [100,350,600,850,1100]) tick(time);
      expect(useRenderDiagnostics.getState().current).toMatchObject({ refreshRate: 90, fps: 4 });
      session.visibilityState = "hidden";
      memory.textures=123; // invisible session must not take this sample
      session.dispatchEvent(new Event("visibilitychange"));
      tick(1350);
      expect(useRenderDiagnostics.getState().current?.fps).toBeNull();
      setSession(newSession(72));
      tick(2000);
      expect(useLastPerformanceReport.getState().report).toMatchObject({ backend:'webgl',eyeViewports:[{eye:'right',width:960,height:978},{eye:'left',width:958,height:976}],intervalCount: 4, reportedRefreshRates: {90: 4},
        modelMemory:{runs:[{textures:1}],mounts:[]} });
      expect(useRenderDiagnostics.getState().current).toMatchObject({ refreshRate: 72, fps: null });
      setSession(null);
      tick(2001);
      expect(useRenderDiagnostics.getState().current).toMatchObject({ active: false, refreshRate: null });
    } finally { await unmount(); }
    expect(useRenderDiagnostics.getState().current).toBeNull();
  });

  it('exports identical slow windows across the two hosts for the same raw tracked callbacks',async()=>{
    const gl=await mountDiagnostics();
    const replay=(tick:(time:number,tracked?:boolean)=>void,blur:()=>void)=>{
      for(const time of [100,110,125,800,1125])tick(time);
      tick(1150,false);tick(4000);tick(4010);blur();tick(9000);tick(9012);
    };
    try{
      replay(gl.tick,()=>window.dispatchEvent(new Event('blur')));
    }finally{await gl.unmount();}
    const webgl=useLastPerformanceReport.getState().report!;
    const gpu=recordFloorPerformance(performance.now(),requested),session=newSession(90);
    const renderer={xr:{getCamera:()=>({cameras})},info:{render:{},memory:{}},shadowMap:{enabled:false}};
    try{
      gpu.begin();
      replay((time,tracked=true)=>{
        if(!tracked){gpu.interrupt();return;}
        gpu.draw(time,{session},views,renderer,null,'floor',gpu.frame(time,session));
      },()=>gpu.interrupt());
      gpu.finish();
      const webgpu=useLastPerformanceReport.getState().report!;
      const windows=(r:typeof webgl)=>r.windows.map(w=>[w.elapsedMs,w.intervals,w.intervalsWithRate,w.slowIntervals,w.fps,w.frameIntervalMs]);
      expect(windows(webgl)).toEqual([[0,0,0,0,null,null],[1025,4,4,2,4,256.3],[1035,1,1,0,null,null]]);
      expect(windows(webgpu)).toEqual(windows(webgl));
      for(const report of [webgl,webgpu])expect(report).toMatchObject({schemaVersion:1,callbackIntervalSource:'xr-animation-frame-timestamp',
        visibleIntervalMs:1047,intervalCount:6,overOneAndHalfBudgetsFraction:2/6,callbackIntervalMs:{worst:675}});
    }finally{gpu.dispose();}
  });
});
