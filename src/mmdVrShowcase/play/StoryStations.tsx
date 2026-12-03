import { useLayoutEffect } from 'react';
import { useMmdVrStore } from '../mmdVrStore';
import { hasToyStation, shelfToys } from './propCatalog';
import { PROP_VIEWS } from './propViews';
import { useStagePlay } from './stagePlay';
import { FlyingKite } from './kite/FlyingKite';

export function StoryStations(){
  const room=useMmdVrStore(s=>s.prefs.scenery);
  useLayoutEffect(()=>{
    const reset=()=>useStagePlay.getState().reset();
    const off=useMmdVrStore.subscribe((s,p)=>{if(s.prefs.scenery!==p.prefs.scenery||s.entryEpoch!==p.entryEpoch||!s.overlayOpen&&p.overlayOpen)reset();});
    return ()=>{off();reset();};
  },[]);
  return <><FlyingKite/>{shelfToys.map(toy=>{
    const { Station }=PROP_VIEWS[toy];
    return Station&&hasToyStation(toy,room) ? <Station key={toy}/> : null;
  })}</>;
}
