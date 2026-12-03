import { useBackpack } from '../backpack/store';
import { useHudWorldInput } from '../hud/hudWorldInput';
import { useMmdVrStore } from '../mmdVrStore';
import { useStagePlay } from './stagePlay';

function stageBlocksGrip(stage: ReturnType<typeof useMmdVrStore.getState>) {
  return !stage.overlayOpen || stage.presentation !== 'xr' || stage.assetLoad.running || stage.physicsBusy || stage.physicsFatal;
}

function backpackBlocksGrip(bag: ReturnType<typeof useBackpack.getState>) {
  return bag.busy || !!bag.draft || !!bag.selected;
}

export function gripInputBlocked(stage: ReturnType<typeof useMmdVrStore.getState>) {
  return stageBlocksGrip(stage) || backpackBlocksGrip(useBackpack.getState()) || useHudWorldInput.getState().blocked;
}

/** Revoke a squeeze even if a panel or command comes and goes between XR frames. */
export function observeGripBlocks(interrupt: () => void) {
  const stops = [
    useHudWorldInput.subscribe((s, p) => { if (s.blocked && !p.blocked) interrupt(); }),
    useBackpack.subscribe((s, p) => { if (backpackBlocksGrip(s) && !backpackBlocksGrip(p)) interrupt(); }),
    useStagePlay.subscribe((s, p) => { if (s.held !== p.held) interrupt(); }),
    useMmdVrStore.subscribe((s, p) => {
      if (s.entryEpoch !== p.entryEpoch || s.prefs.scenery !== p.prefs.scenery ||
          (stageBlocksGrip(s) && !stageBlocksGrip(p))) interrupt();
    }),
  ];
  return () => { for (const stop of stops) stop(); };
}

export function observeHeldSource(session: XRSession, currentSource: () => XRInputSource | null, interrupt: () => void) {
  const onVisibility = () => { if (session.visibilityState !== 'visible') interrupt(); };
  const onSourcesChange = (event: XRInputSourcesChangeEvent) => {
    const source = currentSource();
    if (source && event.removed.includes(source)) interrupt();
  };
  session.addEventListener('visibilitychange', onVisibility);
  session.addEventListener('inputsourceschange', onSourcesChange);
  session.addEventListener('end', interrupt);
  return () => {
    session.removeEventListener('visibilitychange', onVisibility);
    session.removeEventListener('inputsourceschange', onSourcesChange);
    session.removeEventListener('end', interrupt);
  };
}
