import {usePelvic} from './store';
import {AtlasHudGraphic} from './atlas/AtlasGraphic';
import {actorBinding,type PelvicActor} from './actorSamples';

export type {PelvicActor} from './actorSamples';
/** Read-only live plate. Actor-local angle and mode survive closing the tool
 * sheet, but it cannot capture the hand's ray or simulate a missing sample. */
export function PelvicLiveSection(actor:PelvicActor){
  const visible=usePelvic(s=>!!actorBinding(s,actor.assetId,actor.runtimeId)?.running&&!!s.byAsset[actor.assetId]&&!!s.sample);
  return visible?<AtlasHudGraphic {...actor} scope="pelvic" widthM={.42}/>:null;
}
