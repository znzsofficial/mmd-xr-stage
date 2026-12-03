import type { TextureResolver } from '@yohawing/three-mmd-loader';
import type { Texture } from 'three';
import { disposeActorStyleMaps } from './disposeActorStyleMaps.js';
import { actorStyleMode, type ActorStyleInput, type HybridStyleRole } from './actorStyleSlots.js';
import type { AzurFaceInput, AzurRole } from './azurPromiliaSlots.js';
import type { ActorStyleMode, ActorStyleState } from './roomActorBackend';

export type ActorStyleSource = { file: File; resolver: TextureResolver; companionFiles: readonly File[] };
export type StyledMode = Exclude<ActorStyleMode, 'mmd'>;
export type ActorStyleMaps = {
  face: ReadonlyMap<number, { field: Texture; ramp?: Texture }>;
  cloth: ReadonlyMap<number, Texture>;
  hair: ReadonlyMap<number, Texture>;
};
export type StyleMapInput = ActorStyleInput | AzurFaceInput;
type StylePlan = {
  hasBase: boolean;
  hybridSlots: Partial<Record<AzurRole | HybridStyleRole, readonly number[]>>;
  inputs: readonly ActorStyleInput[];
  hairInputs?: readonly ActorStyleInput[];
  azur?: { slots: ReadonlyMap<number, AzurRole>; faceInputs: readonly AzurFaceInput[] };
};
type ActorStyleAdapter<Model> = {
  prepareStyle(model: Model, maps: ActorStyleMaps | undefined, mode: StyledMode): boolean;
  // null while the renderer is linking; false retains the displayed cut on failure.
  prepareStylePrograms?(mode: StyledMode): boolean | null;
  loadStyleGeometry?(model: Model, signal: AbortSignal): Promise<void> | null;
  setStyle(model: Model, mode: ActorStyleMode): boolean;
};
type StyleMapLoader = (source: ActorStyleSource, inputs: readonly StyleMapInput[], signal: AbortSignal) => Promise<ActorStyleMaps>;
type StyleChoice = {readingMaps: boolean; readingGeometry: boolean; waitingPrograms?: boolean; prepared?: boolean; maps?: ActorStyleMaps};
export type ActorStyleTiming = {
  report: {
    mode: ActorStyleMode;
    maps?: 'in-flight' | 'cached' | 'load' | 'skipped';
    mapLoadFailed?: boolean;
    mapLoadWallMs?: number;
    prepareStyleWallMs?: number;
    repeatPrepareStyle?: boolean;
  };
  mark(): void;
  cancel(): void;
};

const loadActorStyleMaps: StyleMapLoader = async (source, inputs, signal) => {
  const maps = await import('../../../scripts/webgpu-actor/actorStyleMaps.js');
  return maps.loadActorStyleMaps(source, inputs, signal);
};

/** Lifetime: one attachment, not one file basename, style click or VMD. The
 * worker produces mail; only frame() may install a graph on a live model. */
export function createActorStyle<Model>(model: Model, source: ActorStyleSource | undefined, plan: StylePlan,
  adapter: ActorStyleAdapter<Model>, notify: () => void, load = loadActorStyleMaps,
  firstUse?: { style(mode: ActorStyleMode): ActorStyleTiming }) {
  const abort = new AbortController();
  const slots = Object.fromEntries(Object.entries(plan.hybridSlots).map(([k,v])=>[k,v.length]));
  const availableModes: ActorStyleMode[] = ['mmd'];
  if (plan.hasBase) availableModes.push('endfield','strinova');
  if (plan.azur?.slots.size) availableModes.push('azurPromilia');
  let state: ActorStyleState = { phase:availableModes.length>1 ? 'available' : 'unavailable', requested:'mmd', mode:'mmd',
    availableModes, slots, clothMaps:0, faceMaps:0, azurFaceMaps:0, hairMasks:0, failedModes:[] };
  const choices = new Map<StyledMode, StyleChoice>();
  let timing: ActorStyleTiming | undefined;
  function publish(patch: Partial<ActorStyleState>) { state = {...state,...patch}; notify(); }
  function phase(choice: StyleChoice){return choice.readingMaps || choice.readingGeometry || choice.waitingPrograms ? 'loading' : 'ready';}
  function startGeometry(choice: StyleChoice) {
    if(choice.readingGeometry)return;
    const work=adapter.loadStyleGeometry?.(model,abort.signal);
    if(!work)return;
    choice.readingGeometry=true;
    work.then(()=>{
      choice.readingGeometry=false;
      if(!abort.signal.aborted && state.requested==='endfield')publish({phase:phase(choice)});
    },()=>{
      choice.readingGeometry=false;
      // Keep the currently displayed graph and its wardrobe. A fresh click
      // can retry the immutable snapshot; it needn't decode its maps again.
      if(abort.signal.aborted || state.requested!=='endfield')return;
      timing?.cancel();timing=undefined;
      publish({phase:'failed',requested:state.mode});
    });
  }
  async function read(mode: StyledMode, choice: StyleChoice, fileSource: ActorStyleSource, inputs: readonly StyleMapInput[], loadTiming?: ActorStyleTiming) {
    const at = loadTiming ? performance.now() : 0;
    try {
      const result = await load(fileSource,inputs,abort.signal);
      if (abort.signal.aborted) { disposeActorStyleMaps(result); return; }
      choice.maps = result; // Cache on this attachment, even if the user changed mode again.
    } catch {
      // Even a broken optional decoder leaves the named base materials usable.
      if (abort.signal.aborted) return;
      if (loadTiming) loadTiming.report.mapLoadFailed = true;
    }
    if (loadTiming) loadTiming.report.mapLoadWallMs = performance.now()-at;
    choice.readingMaps = false;
    const maps = choice.maps;
    const counts = mode === 'strinova' ? {hairMasks:maps?.hair?.size ?? 0} : mode === 'azurPromilia' ?
      {azurFaceMaps:maps?.face?.size ?? 0} : {clothMaps:maps?.cloth?.size ?? 0,faceMaps:maps?.face?.size ?? 0};
    publish(state.requested === mode ? {...counts,phase:phase(choice)} : counts);
  }
  return {
    get snapshot() { return state; },
    choose(value: ActorStyleMode | boolean) {
      const requested = actorStyleMode(value);
      if (abort.signal.aborted || !availableModes.includes(requested) || requested === state.requested || state.failedModes.includes(requested)) return;
      timing?.cancel();
      timing = requested !== state.mode ? firstUse?.style(requested) : undefined;
      if (requested === 'mmd') { publish({requested,phase:'ready'}); return; }
      const cached = choices.get(requested);
      if (cached) {
        if (timing) timing.report.maps = cached.readingMaps ? 'in-flight' : 'cached';
        if(requested==='endfield')startGeometry(cached);
        publish({requested,phase:phase(cached)}); return;
      }
      const inputs = requested === 'endfield' ? plan.inputs : requested === 'azurPromilia' ? plan.azur?.faceInputs ?? [] : plan.hairInputs ?? [];
      // The basic Strinova graph never needs the Endfield decoder's face or cloth maps.
      const needsMaps = source && inputs.length && (requested !== 'strinova' || source.companionFiles?.some(f=>/\.strand-mask\.png$/i.test(f.name)));
      const choice = {readingMaps:!!needsMaps,readingGeometry:false};
      if (timing) timing.report.maps = needsMaps ? 'load' : 'skipped';
      const loadTiming = timing;
      choices.set(requested,choice);
      if(requested==='endfield')startGeometry(choice);
      publish({requested,phase:phase(choice)});
      if (needsMaps && source) void read(requested,choice,source,inputs,loadTiming);
    },
    frame() {
      if (timing && timing.report.mode === state.mode) timing.mark();
      if (abort.signal.aborted || state.mode === state.requested) return false;
      const requested = state.requested;
      const choice = requested === 'mmd' ? undefined : choices.get(requested);
      if (state.phase !== 'ready' && !(state.phase === 'loading' && choice?.waitingPrograms)) return false;
      try {
        if (choice && requested !== 'mmd') {
          const at = timing ? performance.now() : 0;
          if (!adapter.prepareStyle(model,choice.maps,requested)) throw Error('Unavailable style');
          if (adapter.prepareStylePrograms) {
            const ready = adapter.prepareStylePrograms(requested);
            if (ready === null) {
              if (!choice.waitingPrograms) {
                choice.waitingPrograms = true;
                publish({phase:'loading'});
              }
              return false;
            }
            choice.waitingPrograms = false;
            if (!ready) {
              timing?.cancel(); timing = undefined;
              publish({phase:'failed',failedModes:[...state.failedModes,requested],requested:state.mode});
              return false;
            }
          }
          if (timing) {
            timing.report.prepareStyleWallMs = performance.now()-at;
            timing.report.repeatPrepareStyle = !!choice.prepared;
            choice.prepared = true;
          }
        }
        if (!adapter.setStyle(model,requested)) throw Error('Unavailable style');
        timing?.mark();
        publish({mode:requested,phase:'ready'});
      } catch {
        timing?.cancel(); timing=undefined;
        // Optional graph failure is not a room or actor failure. The adapter
        // owns any partly prepared graph and releases it on normal detach.
        try { adapter.setStyle(model,'mmd'); } catch { /* retain the baseline */ }
        publish({phase:'failed',failedModes:[...state.failedModes,requested],requested:'mmd',mode:'mmd'});
      }
      return true;
    },
    // Called after adapter.detach; a later worker reply can only release itself.
    dispose() { timing?.cancel(); abort.abort(); for (const choice of choices.values()) disposeActorStyleMaps(choice.maps); choices.clear(); },
  };
}
