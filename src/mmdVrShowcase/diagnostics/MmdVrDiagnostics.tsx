import { addEffect, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {isXrFrameVisible,observeXrVisibilityLoss} from '../../xr/xrFrameVisibility';
import { runtimeTiming } from "./runtimeTiming";
import {xrRoomRestoreTiming} from './roomRestoreTiming';
import {samplePlayerStance} from '../movement/stanceDiagnostics';
import {finishSweepFrame} from '../movement/sweepWork';
import { useBackpack } from "../backpack/store";
import { createPerformanceRecording, currentPerformanceAttempt, publishPerformanceReport } from "./performanceReport";
import {discardStageWindow, observeStagePerformance, takeStageWindow} from './stagePerformance';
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
  const unobserveStage = useRef<() => void>(undefined);
  const recording = useRef<ReturnType<typeof createPerformanceRecording> | null>(null);
  const published = useRef<ReturnType<typeof readRenderDiagnostics>>(undefined);
  const [attempt] = useState(() => currentPerformanceAttempt('webgl'));
  const seenEyes=useRef(false);

  // Fiber forwards the renderer's raw XR RAF time to its before effects, but
  // gives useFrame its own clock delta. Match the raw time to this exact frame
  // so normal window RAFs and any other Fiber root cannot seed the report.
  useLayoutEffect(()=>addEffect(time=>{
    clock.current.frame=gl.xr.getFrame()??undefined;
    clock.current.time=time;
  }),[gl]);

  function publish(info: ReturnType<typeof readRenderDiagnostics>) {
    published.current = info;
    useRenderDiagnostics.getState().set(info);
  }

  function finish() {
    unobserveStage.current?.();
    unobserveStage.current = undefined;
    unobserveVisibility.current?.();
    unobserveVisibility.current = undefined;
    const session = lastSession.current;
    if (session && currentPerformanceAttempt('webgl') === attempt) discardStageWindow(session);
    if (recording.current) {
      const report = recording.current.finish(memory.current?.finish());
      memory.current = undefined;
      if (report) publishPerformanceReport(report, attempt);
    }
    recording.current = null; lastSession.current = null; seenEyes.current=false;
  }
  function interrupt(session: XRSession) {
    if (lastSession.current !== session || currentPerformanceAttempt('webgl') !== attempt) return;
    recording.current?.interrupt(); memory.current?.interrupt();
    discardStageWindow(session);
    runtimeTiming.readAndReset();
    if (published.current?.fps != null) publish(readRenderDiagnostics(gl, requested, null));
  }
  useEffect(() => () => {
    finish();
    if (published.current && useRenderDiagnostics.getState().current === published.current) {
      runtimeTiming.readAndReset();
      useRenderDiagnostics.getState().set(null);
    }
    published.current = undefined;
  }, []);
  useFrame((_, _delta, frame) => {
    if (currentPerformanceAttempt('webgl') !== attempt) return;
    const time=frame && clock.current.frame===frame ? clock.current.time : undefined;
    clock.current.frame=undefined;
    const session = gl.xr.getSession();
    if (session !== lastSession.current) {
      finish();
      runtimeTiming.readAndReset();
      lastSession.current = session;
      if (session) {
        discardStageWindow(session);
        recording.current = createPerformanceRecording(requested, useMmdVrStore.getState().entryStartedAt);
        unobserveStage.current = observeStagePerformance(recording.current);
        unobserveVisibility.current=observeXrVisibilityLoss(session,()=>interrupt(session));
      }
      publish(readRenderDiagnostics(gl, requested, null));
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
      publish(data);
      const stance=samplePlayerStance(frame!,pose,gl,scene);
      record?.sample(data, {
        models: s.models.length,
        objects: s.objects.length,
        playing: s.playing,
        physics: s.physicsEnabled,
        scenery: s.prefs.scenery,
        liveHouse: s.prefs.scenery === "liveHouse",
        shadows: gl.shadowMap.enabled,
        ...takeStageWindow(session, s.prefs, stance),
      });
    }
  });
  return null;
}
