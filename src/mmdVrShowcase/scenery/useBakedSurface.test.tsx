// @vitest-environment jsdom
import {StrictMode,act,useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {SRGBColorSpace,Texture,TextureLoader} from 'three';
import {expect,it,vi} from 'vitest';
import {useBakedSurface} from './useBakedSurface';

it('publishes only the current baked surface across a failed A → B → A switch and StrictMode replay',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const root=createRoot(document.createElement('div'));
  const requests:{url:string;texture:Texture;finish:()=>void;fail:()=>void}[]=[];
  const commits:(Texture|null)[]=[];
  const load=vi.spyOn(TextureLoader.prototype,'load').mockImplementation((url,onLoad,_progress,onError)=>{
    const texture=new Texture<HTMLImageElement>();
    vi.spyOn(texture,'dispose');
    requests.push({url,texture,finish:()=>onLoad?.(texture),fail:()=>onError?.(new Error('bad image'))});
    return texture;
  });
  function Sample({url}:{url:string}){
    const map=useBakedSurface(url);
    useLayoutEffect(()=>{commits.push(map);},[map,url]);
    return null;
  }
  const show=async(url:string)=>act(async()=>root.render(<StrictMode><Sample url={url}/></StrictMode>));
  try{
    await show('parquet-day');
    const [retired,day]=requests;
    expect(retired.texture.dispose).toHaveBeenCalledOnce();
    await act(async()=>day.finish());
    expect(commits.at(-1)).toBe(day.texture);

    let previous=commits.length;
    await show('parquet-shadow');
    await act(async()=>requests[2].fail());
    expect(commits.slice(previous)).toEqual([null]);
    expect(day.texture.dispose).toHaveBeenCalledOnce();

    previous=commits.length;
    await show('parquet-day');
    await act(async()=>retired.finish());
    expect(commits.slice(previous)).toEqual([null]);
    expect(requests.map(r=>r.url)).toEqual(['parquet-day','parquet-day','parquet-shadow','parquet-day']);

    const current=requests[3];
    await act(async()=>current.finish());
    expect(commits.at(-1)).toBe(current.texture);
    expect(current.texture).toMatchObject({colorSpace:SRGBColorSpace,anisotropy:4});
    expect(current.texture.dispose).not.toHaveBeenCalled();
  }finally{
    await act(async()=>root.unmount());
    load.mockRestore();
    vi.unstubAllGlobals();
  }
  expect(requests[3].texture.dispose).toHaveBeenCalledOnce();
});
