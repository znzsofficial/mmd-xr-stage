import { disposeActorStyleMaps } from './disposeActorStyleMaps.js';
import { actorStyleMode } from './actorStyleSlots.js';

const loadActorStyleMaps = async (source, inputs, signal) => {
  const maps = await import('../../../scripts/webgpu-actor/actorStyleMaps.js');
  return maps.loadActorStyleMaps(source, inputs, signal);
};

/** Lifetime: one attachment, not one file basename, style click or VMD. The
 * worker produces mail; only frame() may install a graph on a live model. */
export function createActorStyle(model, source, plan, adapter, notify, load = loadActorStyleMaps, firstUse) {
  const abort = new AbortController();
  const slots = Object.fromEntries(Object.entries(plan.hybridSlots).map(([k,v])=>[k,v.length]));
  const availableModes = ['mmd'];
  if (plan.hasBase) availableModes.push('endfield','strinova');
  if (plan.azur?.slots.size) availableModes.push('azurPromilia');
  let state = { phase:availableModes.length>1 ? 'available' : 'unavailable', requested:'mmd', mode:'mmd',
    availableModes, slots, clothMaps:0, faceMaps:0, azurFaceMaps:0, hairMasks:0, failedModes:[] };
  const choices = new Map();
  let timing;
  function publish(patch) { state = {...state,...patch}; notify(); }
  function phase(choice){return choice.readingMaps || choice.readingGeometry || choice.waitingPrograms ? 'loading' : 'ready';}
  function startGeometry(choice) {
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
  async function read(mode, choice, inputs, loadTiming) {
    const at = loadTiming && performance.now();
    try {
      const result = await load(source,inputs,abort.signal);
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
    choose(value) {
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
      const inputs = requested === 'endfield' ? plan.inputs : requested === 'azurPromilia' ? plan.azur.faceInputs : plan.hairInputs ?? [];
      // The basic Strinova graph never needs the Endfield decoder's face or cloth maps.
      const needsMaps = source && inputs.length && (requested !== 'strinova' || source.companionFiles?.some(f=>/\.strand-mask\.png$/i.test(f.name)));
      const choice = {readingMaps:!!needsMaps,readingGeometry:false};
      if (timing) timing.report.maps = needsMaps ? 'load' : 'skipped';
      const loadTiming = timing;
      choices.set(requested,choice);
      if(requested==='endfield')startGeometry(choice);
      publish({requested,phase:phase(choice)});
      if (needsMaps) void read(requested,choice,inputs,loadTiming);
    },
    frame() {
      if (timing && timing.report.mode === state.mode) timing.mark();
      if (abort.signal.aborted || state.mode === state.requested) return false;
      const choice = choices.get(state.requested);
      if (state.phase !== 'ready' && !(state.phase === 'loading' && choice?.waitingPrograms)) return false;
      try {
        const at = choice && timing && performance.now();
        if (choice && !adapter.prepareStyle(model,choice.maps,state.requested)) throw Error('Unavailable style');
        if (choice && adapter.prepareStylePrograms) {
          const ready = adapter.prepareStylePrograms(state.requested);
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
            publish({phase:'failed',failedModes:[...state.failedModes,state.requested],requested:state.mode});
            return false;
          }
        }
        if (choice && timing) {
          timing.report.prepareStyleWallMs = performance.now()-at;
          timing.report.repeatPrepareStyle = !!choice.prepared;
          choice.prepared = true;
        }
        if (!adapter.setStyle(model,state.requested)) throw Error('Unavailable style');
        timing?.mark();
        publish({mode:state.requested,phase:'ready'});
      } catch {
        timing?.cancel(); timing=undefined;
        // Optional graph failure is not a room or actor failure. The adapter
        // owns any partly prepared graph and releases it on normal detach.
        try { adapter.setStyle(model,'mmd'); } catch { /* retain the baseline */ }
        publish({phase:'failed',failedModes:[...state.failedModes,state.requested],requested:'mmd',mode:'mmd'});
      }
      return true;
    },
    // Called after adapter.detach; a later worker reply can only release itself.
    dispose() { timing?.cancel(); abort.abort(); for (const choice of choices.values()) disposeActorStyleMaps(choice.maps); choices.clear(); },
  };
}
