import type { ActorStyleState } from '../mmdRuntime/roomActorBackend';

export const actorStyleChoices = [
  ['mmd', 'actorStyleMmd'], ['endfield', 'actorStyleEndfield'],
  ['strinova', 'actorStyleStrinova'], ['azurPromilia', 'actorStyleAzurPromilia'],
] as const;

export const webglStyleChoices = [actorStyleChoices[0], actorStyleChoices[3]] as const;

export function actorStyleHint(state: Readonly<ActorStyleState> | null) {
  const hasAlternatives = state?.availableModes?.some(mode => mode !== 'mmd');
  if (hasAlternatives === false || state?.phase === 'unavailable') return 'actorStyleNoMaps';
  if (state?.phase === 'failed') return 'actorStyleFailed';
  if (state?.phase === 'loading') return 'actorStyleLoading';
  return null;
}

export function canChooseActorStyle(state: Readonly<ActorStyleState> | null, mode: ActorStyleState['mode']) {
  if (!state) return false;
  return mode === 'mmd' || (!state.failedModes.includes(mode) &&
    (state.availableModes?.includes(mode) ?? state.phase !== 'unavailable'));
}
