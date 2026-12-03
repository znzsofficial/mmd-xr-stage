import { useBackpack } from '../backpack/store';
import { useMmdVrStore } from '../mmdVrStore';
import { samplePlanetMovement } from '../movement/planetDiagnostics';
import type { samplePlayerStance } from '../movement/stanceDiagnostics';
import { discardSweepWork, takeSweepWork } from '../movement/sweepWork';
import { usePelvic } from '../pelvic/store';
import { useStagePlay } from '../play/stagePlay';
import { takeFigureWork } from './diagramTiming';
import type { createPerformanceRecording } from './performanceReport';
import { xrRoomRestoreTiming } from './roomRestoreTiming';

type Recording = ReturnType<typeof createPerformanceRecording>;
let stopObserving: (() => void) | undefined;

export function observeStagePerformance(recording: Recording) {
  stopObserving?.();
  const off = useMmdVrStore.subscribe((current, previous) => {
    if (!current.overlayOpen || current.entryEpoch !== previous.entryEpoch) {
      recording.abandonRebuild();
      xrRoomRestoreTiming.cancel();
      return;
    }
    const from = previous.prefs.scenery, to = current.prefs.scenery;
    if (to !== from) {
      recording.abandonRebuild();
      xrRoomRestoreTiming.begin(from, to, Boolean(useBackpack.getState().layouts[to]?.assets.length));
      return;
    }
    if (current.physicsBusy && !previous.physicsBusy) {
      recording.beginRebuild(to, current.physicsEnabled, current.physicsSwitchWork);
    } else if (current.physicsBusy && current.physicsSwitchWork !== previous.physicsSwitchWork) {
      recording.abandonRebuild();
    } else if (!current.physicsBusy && previous.physicsBusy) {
      recording.endRebuild(!current.physicsError && !current.physicsFatal);
    }
  });
  function stop() {
    if (stopObserving !== stop) return;
    off();
    xrRoomRestoreTiming.cancel();
    stopObserving = undefined;
  }
  stopObserving = stop;
  return stop;
}

export function discardStageWindow(session?: XRSession | null) {
  discardSweepWork();
  if (session) takeFigureWork(session);
}

export function takeStageWindow(
  session: XRSession,
  prefs: ReturnType<typeof useMmdVrStore.getState>['prefs'],
  playerStance?: ReturnType<typeof samplePlayerStance>,
) {
  const figureWork = takeFigureWork(session);
  const { active, sample } = usePelvic.getState();
  const rodState: 'parked' | 'inside' | 'running' | undefined = active
    ? !active.running ? 'parked' : sample?.outletInside ? 'inside' : 'running'
    : undefined;
  return {
    actorPalmClothRequested: prefs.actorPalmCloth,
    heldToy: useStagePlay.getState().held?.toy ?? null,
    ...(figureWork && { figureWork }),
    ...(rodState && { rodState }),
    ...(prefs.scenery === 'glassPlanet'
      ? { planetMovement: samplePlanetMovement(takeSweepWork(), playerStance) }
      : playerStance && { playerStance }),
  };
}
