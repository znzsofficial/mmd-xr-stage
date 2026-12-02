import { addEffect, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef } from "react";
import {isXrFrameVisible,observeXrVisibilityLoss} from '../../xr/xrFrameVisibility';
import { runtimeTiming } from "./runtimeTiming";
import {xrRoomRestoreTiming} from './roomRestoreTiming';
import {samplePlanetMovement} from '../movement/planetDiagnostics';
import {samplePlayerStance} from '../movement/stanceDiagnostics';
import {discardSweepWork,finishSweepFrame,takeSweepWork} from '../movement/sweepWork';
import {takeFigureWork} from './diagramTiming';
import {usePelvic} from '../pelvic/store';
import { useBackpack } from "../backpack/store";
import { useStagePlay } from '../play/stagePlay';
import { createPerformanceRecording, publishPerformanceReport } from "./performanceReport";
import {observeModelMemory} from './modelMemory';
import { useMmdVrStore } from "../mmdVrStore";
import { readRenderDiagnostics, readReportedXrRate, useRenderDiagnostics, type RenderRequest } from "./renderDiagnostics";

export function MmdVrDiagnostics({ requested }: { requested: RenderRequest }) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const memory = useRef<ReturnType<typeof observeModelMemory>>(undefined);
  const clock = useRef<{frame?:XRFrame;time?:number}>({});
  const lastSession = useRef<XRSession | null>(null);
  const unobserveVisibility = useRef<() => void>(undefined);
  const recording = useRef<ReturnType<typeof createPerformanceRecording> | null>(null);
  const seenEyes=useRef(false);

  // Fiber forwards the renderer's raw XR RAF time to its before effects, but
  // gives useFrame its own clock delta. Match the raw time to this exact frame
  // so normal window RAFs and any other Fiber root cannot seed the report.
  useLayoutEffect(()=>addEffect(time=>{
    clock.current.frame=gl.xr.getFrame()??undefined;
    clock.current.time=time;
  }),[gl]);

  function finish() {
    discardSweepWork();
    xrRoomRestoreTiming.cancel();
    unobserveVisibility.current?.();unobserveVisibility.current=undefined;
    if (recording.current) {
      const report = recording.current.finish(memory.current?.finish());
      memory.current = undefined;
      if (report) publishPerformanceReport(report);
    }
    recording.current = null; lastSession.current = null; seenEyes.current=false;
  }
  function interrupt(session: XRSession) {
    recording.current?.interrupt(); memory.current?.interrupt();
    discardSweepWork();takeFigureWork(session);runtimeTiming.readAndReset();
    if (useRenderDiagnostics.getState().current?.fps != null) useRenderDiagnostics.getState().set(readRenderDiagnostics(gl, requested, null));
  }
  useEffect(() => () => { finish(); runtimeTiming.readAndReset(); useRenderDiagnostics.getState().set(null); }, []);
  useEffect(()=>useMmdVrStore.subscribe((s,p)=>{
    const r=recording.current;if(!r)return;
    if(!s.overlayOpen||s.entryEpoch!==p.entryEpoch){r.abandonRebuild();xrRoomRestoreTiming.cancel();return;}
    if(s.prefs.scenery!==p.prefs.scenery){r.abandonRebuild();xrRoomRestoreTiming.begin(p.prefs.scenery,s.prefs.scenery,!!useBackpack.getState().layouts[s.prefs.scenery]?.assets.length);return;}
    if(s.physicsBusy&&!p.physicsBusy)r.beginRebuild(s.prefs.scenery,s.physicsEnabled,s.physicsSwitchWork);
    else if(s.physicsBusy&&p.physicsBusy&&s.physicsSwitchWork!==p.physicsSwitchWork)r.abandonRebuild();
    else if(!s.physicsBusy&&p.physicsBusy)r.endRebuild(!s.physicsError&&!s.physicsFatal);
  }),[]);
  useFrame((_, _delta, frame) => {
    const time=frame && clock.current.frame===frame ? clock.current.time : undefined;
    clock.current.frame=undefined;
    const session = gl.xr.getSession();
    if (session !== lastSession.current) {
      finish();
      runtimeTiming.readAndReset();
      lastSession.current = session;
      if (session) {
        takeFigureWork(session);
        recording.current = createPerformanceRecording(requested, useMmdVrStore.getState().entryStartedAt);
        unobserveVisibility.current=observeXrVisibilityLoss(session,()=>interrupt(session));
      }
      useRenderDiagnostics.getState().set(readRenderDiagnostics(gl, requested, null));
    }
    if (!session || !gl.xr.isPresenting) return;
    const space=gl.xr.getReferenceSpace();
    const pose=frame?.session===session && space && isXrFrameVisible(session) ? frame.getViewerPose(space) : null;
    if (!pose?.views.length) { interrupt(session);return; }

    const record=recording.current;
    const measured=record?.frame(time,readReportedXrRate(session));
    if (measured || !seenEyes.current) {record?.eyes(pose.views,gl.xr.getCamera().cameras);seenEyes.current=true;}
    if (!memory.current && record && gl.info?.memory) memory.current = observeModelMemory(scene,gl,session,record.wallStart);
    memory.current?.frame();
    const s = useMmdVrStore.getState();
    record?.scene(s.prefs.scenery);
    const restore=xrRoomRestoreTiming.frame(s.prefs.scenery);if(restore)record?.restored(restore);
    record?.startupFrame(!s.assetLoad.running && (s.modelCount > 0 || s.objects.length > 0));
    record?.placementFrame(useBackpack.getState().lastCompletedPlacement);
    if (time===undefined) {
      interrupt(session);return;
    }
    finishSweepFrame();
    if (measured) {
      const data = readRenderDiagnostics(gl, requested, measured, runtimeTiming.readAndReset());
      useRenderDiagnostics.getState().set(data);
      const figureWork=takeFigureWork(session),rod=usePelvic.getState();
      const stance=samplePlayerStance(frame!,pose,gl,scene);
      record?.sample(data, { models: s.models.length, objects: s.objects.length, playing: s.playing,
        ...(figureWork&&{figureWork}),...(rod.active&&{rodState:!rod.active.running?'parked':rod.sample?.outletInside?'inside':'running'}),
        physics: s.physicsEnabled, scenery: s.prefs.scenery, liveHouse: s.prefs.scenery === "liveHouse", shadows: gl.shadowMap.enabled,
        ...(s.prefs.scenery==='glassPlanet'?{planetMovement:samplePlanetMovement(takeSweepWork(),stance)}:stance&&{playerStance:stance}),
        actorPalmClothRequested:s.prefs.actorPalmCloth, heldToy: useStagePlay.getState().held?.toy ?? null });
    }
  });
  return null;
}
