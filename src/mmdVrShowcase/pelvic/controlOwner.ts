import type {useBackpack} from '../backpack/store';
import type {MmdVrPrefs, useMmdVrStore} from '../mmdVrStore';
import type {PelvicActor} from './actorSamples';
import type {PelvicActive} from './stateTypes';

type ControlOwner = PelvicActor & Pick<PelvicActive,'source'> & {entryEpoch:number; scenery:MmdVrPrefs['scenery']};
type Stage = Pick<ReturnType<typeof useMmdVrStore.getState>,
  'presentation'|'entryEpoch'|'prefs'|'overlayOpen'|'physicsBusy'|'physicsFatal'|'assetLoad'>;
type Backpack = Pick<ReturnType<typeof useBackpack.getState>,'selected'|'live'|'busy'|'draft'>;

/** Compare the sheet's owner with fresh state at the time of a gesture. */
export function canEditPelvicControls(owner:ControlOwner,stage:Stage,bag:Backpack,inputBlocked:boolean){
  const live=bag.live[owner.assetId];
  const currentRoom=stage.presentation===owner.source&&stage.entryEpoch===owner.entryEpoch&&stage.prefs.scenery===owner.scenery;
  const currentActor=bag.selected===owner.assetId&&live?.runtimeId===owner.runtimeId&&live.visible;
  return currentRoom&&currentActor&&!inputBlocked&&stage.overlayOpen&&!stage.physicsBusy&&
    !stage.physicsFatal&&!stage.assetLoad.running&&!bag.busy&&!bag.draft;
}
