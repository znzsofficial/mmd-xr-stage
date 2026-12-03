import { useMemo, useSyncExternalStore } from 'react';
import { NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, type Texture } from 'three';

/** A changed URL or kind starts with an empty snapshot, even when returning
 * to a previously used URL. Decoding begins only for a committed subscriber. */
export function useBakedSurface(url:string,kind:'print'|'mask'|'data'='print') {
  const request=useMemo(()=>{
    let ready:Texture|null=null;
    return {
      snapshot:()=>ready,
      subscribe(notify:()=>void){
        let live=true;
        const texture=new TextureLoader().load(url,map=>{
          if(!live)return;
          map.colorSpace=kind==='print'?SRGBColorSpace:NoColorSpace;
          if(kind==='mask')map.wrapS=RepeatWrapping;
          map.anisotropy=4;
          ready=map;
          notify();
        });
        return ()=>{
          live=false;
          ready=null;
          texture.dispose();
        };
      },
    };
  },[url,kind]);
  return useSyncExternalStore(request.subscribe,request.snapshot,()=>null);
}
