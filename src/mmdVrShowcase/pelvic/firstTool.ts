import {useBackpack} from '../backpack/store';
import {useHudWorldInput} from '../hud/hudWorldInput';
import {useMmdVrStore} from '../mmdVrStore';
import {useStagePlay} from '../play/stagePlay';
import {assignPelvic,enablePelvic,usePelvic,type PelvicMode} from './store';
import type {Hand} from '../play/propCatalog';
import {canEditPelvicControls} from './controlOwner';

/** The first click both opts in and asks for the chosen tool. The room can
 * only report its fitted opening on a subsequent frame. The sheet owns this
 * one-shot request; cancelling never undoes the player's opt-in. */
export function prepareFirstTool(assetId:string,runtimeId:string,source:'screen'|'xr',mode:PelvicMode='standManual',hand?:Hand){
  const stage=useMmdVrStore.getState(),play=useStagePlay.getState();
  const owner={assetId,runtimeId,source,entryEpoch:stage.entryEpoch,scenery:stage.prefs.scenery};
  const valid=()=>{
    const p=useStagePlay.getState();
    const inputBlocked=(typeof document!=='undefined'&&document.hidden)||source==='xr'&&useHudWorldInput.getState().blocked;
    return canEditPelvicControls(owner,useMmdVrStore.getState(),useBackpack.getState(),inputBlocked)&&
      p.stand===play.stand&&p.held===play.held&&p.character===play.character;
  };
  const off:(()=>void)[]=[];
  const cancel=()=>{while(off.length)off.pop()!();};
  if(!valid()||!enablePelvic(assetId,true))return cancel;
  const profile=usePelvic.getState().byAsset[assetId],active=usePelvic.getState().active;
  function check(){
    const s=usePelvic.getState();
    if(!valid()||s.byAsset[assetId]!==profile||s.active!==active){cancel();return;}
    const support=s.support[assetId];if(!support||support.runtimeId!==runtimeId)return;
    cancel();if(support.kind!=='missing')assignPelvic(assetId,mode,source,hand);
  }
  off.push(useBackpack.subscribe(check),useStagePlay.subscribe(check),useMmdVrStore.subscribe(check),
    useHudWorldInput.subscribe(check),usePelvic.subscribe(check));
  if(typeof document!=='undefined'){document.addEventListener('visibilitychange',check);off.push(()=>document.removeEventListener('visibilitychange',check));}
  check();return cancel;
}
