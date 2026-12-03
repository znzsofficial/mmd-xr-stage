import {
  beginPerformanceAttempt,
  createPerformanceRecording,
  currentPerformanceAttempt,
  publishPerformanceReport,
} from '../../src/mmdVrShowcase/diagnostics/performanceReport';
import {useMmdVrStore} from '../../src/mmdVrShowcase/mmdVrStore';
import {useBackpack} from '../../src/mmdVrShowcase/backpack/store';
import {readReportedXrRate,useRenderDiagnostics} from '../../src/mmdVrShowcase/diagnostics/renderDiagnostics';
import {runtimeTiming} from '../../src/mmdVrShowcase/diagnostics/runtimeTiming';
import {xrRoomRestoreTiming} from '../../src/mmdVrShowcase/diagnostics/roomRestoreTiming';
import {discardStageWindow,observeStagePerformance,takeStageWindow} from '../../src/mmdVrShowcase/diagnostics/stagePerformance';
import {finishSweepFrame} from '../../src/mmdVrShowcase/movement/sweepWork';
import {readR187SceneSamples} from './r187ProjectionOutput.js';

function optional(read) {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

function displayNumber(read, positive = false) {
  const value = optional(read);
  return Number.isFinite(value) && (!positive || value > 0) ? value : null;
}

function sharedValue(actors, key) {
  const first = actors[0]?.[key];
  return actors.every(actor => actor[key] === first) ? first : 'mixed';
}

// Read the native clock before Fiber advances, then sample the display after
// the tracked draw. Never take another subimage or use the room's physics dt.
export function recordFloorPerformance(started, requested) {
  const recording = createPerformanceRecording(requested, started, 'webgpu');
  let attempt;
  let session;
  let unobserveStage;
  let lastPublished;

  function isCurrent() { return attempt === currentPerformanceAttempt('webgpu'); }

  function clearPublished() {
    if (lastPublished && useRenderDiagnostics.getState().current === lastPublished) {
      useRenderDiagnostics.getState().set(null);
      runtimeTiming.readAndReset();
    }
    lastPublished = undefined;
  }

  return {
    begin() {
      attempt = beginPerformanceAttempt('webgpu');
      runtimeTiming.readAndReset();
      unobserveStage = observeStagePerformance(recording);
    },
    frame(time, currentSession) {
      session = currentSession;
      const refreshRate = readReportedXrRate(session);
      const cadence = recording.frame(time, refreshRate);
      return cadence && { ...cadence, refreshRate };
    },
    draw(time, frame, views, renderer, backend, entryRoom, cadence, gpuPasses) {
      if (!isCurrent()) return;
      const state = useMmdVrStore.getState();
      const scenery = backend ? state.prefs.scenery : entryRoom;
      const models = backend ? state.models.length : 0;
      const objects = backend ? state.objects.length : 0;
      recording.scene(scenery);
      recording.startupFrame(!state.assetLoad.running && models + objects > 0);
      if (backend) {
        recording.placementFrame(useBackpack.getState().lastCompletedPlacement);
        const restore = xrRoomRestoreTiming.frame(scenery);
        if (restore) recording.restored(restore);
        finishSweepFrame();
      }
      if (!cadence) return;
      recording.eyes(views, optional(() => renderer.xr.getCamera().cameras) ?? []);
      const layer = optional(() => frame.session.renderState.layers?.[0]);
      const cost = runtimeTiming.readAndReset();
      const visible = backend ? state.models.filter(model => model.visible) : [];
      const attached = backend?.status.actors ?? [];
      const styles = visible.map(model => attached.find(actor => actor.id === model.id && actor.visible));
      const data = {
        requested,
        active: true,
        ...cadence,
        layer: layer ? 'projection' : 'unknown',
        width: displayNumber(() => layer?.textureWidth, true),
        height: displayNumber(() => layer?.textureHeight, true),
        layerAntialias: null,
        targetSamples: layer ? readR187SceneSamples(renderer) : null,
        contextAntialias: null,
        foveation: displayNumber(() => layer?.fixedFoveation),
        drawCalls: renderer.info?.render?.drawCalls ?? null,
        triangles: renderer.info?.render?.triangles ?? null,
        textures: renderer.info?.memory?.textures ?? null,
        geometries: renderer.info?.memory?.geometries ?? null,
        modelUpdateCpuMs: cost?.mean ?? null,
        modelUpdateCpuMaxMs: cost?.max ?? null,
        ...(cost?.physicsPoseWork && { physicsPoseWork: cost.physicsPoseWork }),
        ...(cost?.bulletStepWork && { bulletStepWork: cost.bulletStepWork }),
        ...(cost?.controllerHapticWork && { controllerHapticWork: cost.controllerHapticWork }),
        ...(cost?.skirtWork && { skirtWork: cost.skirtWork }),
      };
      lastPublished = data;
      useRenderDiagnostics.getState().set(data);
      recording.sample(data, {
        scenery,
        models,
        objects,
        physics: Boolean(backend && state.physicsEnabled),
        playing: Boolean(backend && state.playing),
        liveHouse: scenery === 'liveHouse',
        shadows: renderer.shadowMap.enabled,
        ...(gpuPasses && { gpuPasses, gpuFrameTimeMs: time }),
        ...(backend && takeStageWindow(frame.session, state.prefs)),
        ...(styles.length > 0 && styles.every(Boolean) && {
          actorStyle: sharedValue(styles, 'style'), clothMode: sharedValue(styles, 'mode'),
        }),
      });
    },
    interrupt() {
      recording.interrupt();
      if (isCurrent()) discardStageWindow(session);
      clearPublished();
    },
    finish(firstUse) {
      const report = recording.finish();
      if (report) publishPerformanceReport(firstUse ? { ...report, webgpuFirstUse: firstUse.snapshot() } : report, attempt);
    },
    dispose() {
      unobserveStage?.();
      unobserveStage = undefined;
      clearPublished();
    },
  };
}
