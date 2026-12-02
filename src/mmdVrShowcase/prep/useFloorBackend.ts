import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {hasRetiringImmersiveSession,subscribeToImmersiveRetirement} from '../../xr/immersiveSessionRetirement';
import type { FloorSession, LoadFloorBackend, StartFloorSession } from '../xr/floorBackend';

/** Preload only for the selected WebGPU floor. Never await an import between the
 * user's click and requestSession. A failed session returns to this same prep
 * page; the original WebGL launch buttons can then use the retained files. */
export function useFloorBackend(load?:LoadFloorBackend) {
  const [loaded,setLoaded]=useState<{load:LoadFloorBackend;start?:StartFloorSession;error?:string}>();
  const [attempt,setAttempt]=useState<{load:LoadFloorBackend;phase:string}|null>(null);
  const current=useRef<FloorSession|null>(null);
  const retiring=useSyncExternalStore(subscribeToImmersiveRetirement,hasRetiringImmersiveSession,hasRetiringImmersiveSession);
  const selected=loaded?.load===load ? loaded : undefined;
  const start=selected?.start,failed=selected?.error??null;
  const phase=attempt && attempt.load===load ? attempt.phase : null;
  useEffect(()=>{
    setAttempt(null);
    if(!load)return;
    let retired=false;
    const loadedFor=(result:{start?:StartFloorSession;error?:string})=>{
      if(!retired)setLoaded(previous=>previous?.load===load ? previous : {load,...result});
    };
    load().then(start=>loadedFor({start}),err=>loadedFor({error:String(err)}));
    return ()=>{retired=true; const host=current.current; current.current=null;host?.stop();};
  },[load]);
  function enter(resume:boolean){
    if(!load||!start||current.current||failed||hasRetiringImmersiveSession())return;
    try {
      let host:FloorSession|undefined;
      host=start({resume,onStatus:()=>{if(host && current.current===host)setAttempt({load,phase:host.status.phase});}});
      current.current=host;setAttempt({load,phase:host.status.phase});
      const finish=(err?:unknown)=>{
        if(!host||current.current!==host)return;
        current.current=null;setAttempt(null);
        const error=host.status.error??(err==null?null:String(err));if(error)setLoaded({load,start,error});
      };
      void host.done.then(()=>finish(),finish);
    } catch(error){setLoaded({load,start,error:String(error)});setAttempt(null);}
  }
  return {enabled:!!load&&!failed,loading:!!load&&!failed&&!start,phase,failed,retiring,enter,
    canRetry:!!start,
    retry(){if(load&&start&&failed)setLoaded({load,start});},
    stop:()=>current.current?.stop()};
}
