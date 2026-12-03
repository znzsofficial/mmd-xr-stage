// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {useLanguageStore} from '../../languageStore';
import {DEFAULT_BODY_PROFILE} from '../bodyState/data';
import {breastViews,readBreastView} from '../bodyState/breast/view';
import {useBodyState} from '../bodyState/store';
import {useConception} from '../bodyState/reproduction/store';
import {defaultPelvicCalibration} from '../pelvic/contract';
import {usePelvic} from '../pelvic/store';
import {ObservationScreenControls} from './ActorObservation';
import {readAtlasView,useAtlasSettings} from '../pelvic/atlas/view';

afterEach(()=>{useBodyState.setState(useBodyState.getInitialState());usePelvic.setState(usePelvic.getInitialState());
  breastViews.setState({actors:{}});useAtlasSettings.setState({actors:{}});useConception.setState(useConception.getInitialState());
  useLanguageStore.setState(useLanguageStore.getInitialState());vi.restoreAllMocks();vi.unstubAllGlobals();});

it('shows the chosen organ’s measurements and keeps uterine labels read-only without adding a calendar',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>{});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
  useLanguageStore.setState({language:'zh'});
  const saved={...DEFAULT_BODY_PROFILE},draft={assetId:'a',value:{...saved,lactating:true,left:.25,right:.75}};
  const p={calibration:defaultPelvicCalibration,clothingClear:false,clothed:true,showAdapter:false,container:'vaginal' as const,rimMode:'remember' as const,
    fluid:{vaginal:1.5,fantasyUterine:3},capacity:{vaginal:4,fantasyUterine:16},drained:0,overflow:0,speedHz:1,stroke:.7};
  useBodyState.setState({byAsset:{a:saved},draft});usePelvic.setState({byAsset:{a:p}});
  const body=useBodyState.getState(),pelvis=usePelvic.getState(),onBack=vi.fn();
  const el=document.createElement('div'),root=createRoot(el),button=(text:string)=>Array.from(el.querySelectorAll('button')).find(b=>b.textContent===text)!;
  try{
    await act(async()=>root.render(<ObservationScreenControls assetId="a" runtimeId="r" initialPart="vagina" onBack={onBack} backLabel="返回插入"/>));
    expect(button('阴道').getAttribute('aria-pressed')).toBe('true');expect(el.textContent).toContain('阴道精液1.5 / 4 游戏单位');expect(el.textContent).toContain('无杆位采样');
    expect(el.textContent).toContain('数据来源角色设定');
    expect(el.textContent).not.toContain('当前预览');
    for(const name of ['子宫','外阴','乳房']){await act(async()=>button(name).click());
      expect(button(name).getAttribute('aria-pressed')).toBe('true');for(const preset of ['正面','斜面','侧面'])expect(button(preset).closest('details')).toBeNull();
      if(name==='子宫'){await act(async()=>button('结构标注').click());expect([...el.querySelectorAll('dt')].map(n=>n.textContent)).toEqual(['受孕率（游戏）','最近结果']);}
      if(name==='外阴'){await act(async()=>button('侧面').click());expect(el.textContent).toContain('等待有效跨越');}}
    expect(el.textContent).toContain('当前预览');expect(el.textContent).toContain('25% / 75%');
    await act(async()=>button('返回插入').click());expect(onBack).toHaveBeenCalledOnce();
  }finally{await act(async()=>root.unmount());}
  expect(useBodyState.getState()).toBe(body);expect(usePelvic.getState()).toBe(pelvis);
});

it('browses each egg’s own settled state without changing the actor, its egg records or the active device',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>{});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);useLanguageStore.setState({language:'zh'});
  const hit={id:5,at:-14000,chance:80,success:true,side:-1 as const},miss={...hit,id:6,success:false,side:1 as const};
  useConception.setState({byAsset:{a:{chance:80,event:miss,eggs:[{id:1,side:-1,fertilized:true,event:hit},{id:2,side:1,fertilized:false,event:miss},{id:3,side:-1,fertilized:false}]}}});
  const saved=useConception.getState(),pelvic=usePelvic.getState(),el=document.createElement('div'),root=createRoot(el);
  const show=(id:string)=>act(async()=>root.render(<ObservationScreenControls assetId={id} runtimeId="r" initialPart="egg" onBack={()=>{}}/>));
  const button=(label:string)=>[...el.querySelectorAll('button')].find(b=>b.textContent===label),click=(label:string)=>act(async()=>button(label)!.click());
  const row=()=>[...el.querySelectorAll('dl dd')].at(-1)?.textContent;
  try{
    await show('a');expect(row()).toBe('已受精');expect(button('强制排卵')).toBeUndefined();
    await click('卵子 3');expect(row()).toBe('待受精');await click('子宫');expect(row()).toBe('未受精');
    await click('卵子');expect(row()).toBe('待受精');await click('卵子 2');expect(row()).toBe('未受精');
    await show('b');expect(row()).toBe('0 / 3');expect(button('卵子 1')).toBeUndefined();
    await show('a');expect(button('卵子 2')?.getAttribute('aria-pressed')).toBe('true');expect(row()).toBe('未受精');
    expect(useConception.getState()).toBe(saved);expect(usePelvic.getState()).toBe(pelvic);
  }finally{await act(async()=>root.unmount());}
});

it('keeps the selected fold geometry with its actor without creating a fit or recording an entry while browsing',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>{});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);useLanguageStore.setState({language:'zh'});
  const before=usePelvic.getState(),el=document.createElement('div'),root=createRoot(el);
  const show=(id:string)=>act(async()=>root.render(<ObservationScreenControls assetId={id} runtimeId="r" initialPart="vulva" onBack={()=>{}}/>));
  const click=(label:string)=>act(async()=>Array.from(el.querySelectorAll('button')).find(b=>b.textContent===label)!.click());
  try{await show('a');await click('内缘突出');await click('侧面');await click('阴道');await click('外阴');
    expect(readAtlasView('a').foldStyle).toBe('defined');await show('b');await click('外侧覆盖');
    expect(readAtlasView('a').foldStyle).toBe('defined');expect(readAtlasView('b').foldStyle).toBe('soft');expect(usePelvic.getState()).toBe(before);
  }finally{await act(async()=>root.unmount());}
});

it('remembers the exterior brush by actor through cutaway and re-entry without editing the body profile',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>{});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);useLanguageStore.setState({language:'zh'});
  const body=useBodyState.getState(),rootEl=document.createElement('div'),root=createRoot(rootEl);
  const button=(s:string)=>Array.from(rootEl.querySelectorAll('button')).find(b=>b.textContent===s)!;
  const show=(id:string)=>act(async()=>root.render(<ObservationScreenControls assetId={id} runtimeId="r" onBack={()=>{}}/>));
  try{
    await show('a');expect(button('轻柔').getAttribute('aria-pressed')).toBe('true');
    await act(async()=>button('圆隆').click());await act(async()=>button('侧面').click());
    await act(async()=>button('剖面').click());expect(button('圆隆')).toBeUndefined();expect(button('结构标注')).toBeDefined();
    await act(async()=>button('剖面').click());expect(button('圆隆').getAttribute('aria-pressed')).toBe('true');
    await show('b');expect(button('轻柔').getAttribute('aria-pressed')).toBe('true');expect(button('正面').getAttribute('aria-pressed')).toBe('true');
    await show('a');expect(button('圆隆').getAttribute('aria-pressed')).toBe('true');expect(button('侧面').getAttribute('aria-pressed')).toBe('true');
    expect(readBreastView('b').areolaStyle).toBe('soft');expect(useBodyState.getState()).toBe(body);
  }finally{await act(async()=>root.unmount());}
});

it('keeps a fresh actor’s loading message until the current part actually paints; a retired worker cannot clear it',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);useLanguageStore.setState({language:'zh'});
  const queue=new Map<number,FrameRequestCallback>();let id=0;
  vi.stubGlobal('requestAnimationFrame',(f:FrameRequestCallback)=>{queue.set(++id,f);return id;});vi.stubGlobal('cancelAnimationFrame',(i:number)=>queue.delete(i));
  const frame=async(t:number)=>act(async()=>{const fs=[...queue.values()];queue.clear();fs.forEach(f=>f(t));});
  const workers:Stub[]=[];class Stub{constructor(){workers.push(this);}onmessage?:Function;postMessage=vi.fn();terminate=vi.fn();}
  vi.stubGlobal('Worker',Stub);vi.stubGlobal('OffscreenCanvas',class {transferToImageBitmap(){}});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(new Proxy({},{get:()=>()=>{}}) as CanvasRenderingContext2D);
  const el=document.createElement('div'),root=createRoot(el);const busy=()=>el.querySelector('.observation-art')?.getAttribute('aria-busy');
  try{
    await act(async()=>root.render(<ObservationScreenControls assetId="a" runtimeId="r" onBack={()=>{}}/>));await frame(0);
    const late=workers[0].onmessage!;await act(async()=>Array.from(el.querySelectorAll('button')).find(b=>b.textContent==='子宫')!.click());await frame(40);
    const stale={close:vi.fn()};late({data:{bitmap:stale}});expect(stale.close).toHaveBeenCalledOnce();expect(busy()).toBe('true');
    workers[1].onmessage!({data:{bitmap:{close:vi.fn()}}});expect(busy()).toBe('true');await frame(80);
    expect(busy()).toBe('false');expect(el.querySelector('canvas')?.dataset.view).toBe('uterus');expect(el.querySelector('.observation-loading')).toBeNull();
    expect(usePelvic.getState().byAsset).toEqual({});expect(useBodyState.getState()).toMatchObject({byAsset:{},draft:null});
  }finally{await act(async()=>root.unmount());}
});
