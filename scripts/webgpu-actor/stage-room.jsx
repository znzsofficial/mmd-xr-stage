import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useFrame} from '@react-three/fiber';
import {DefaultXRInputSourceRayPointer,XROrigin} from '@react-three/xr';
import {MmdVrPrepApp} from '../../src/mmdVrShowcase/prep/MmdVrPrepApp';
import {useBackpack} from '../../src/mmdVrShowcase/backpack/store';
import {useMmdVrStore} from '../../src/mmdVrShowcase/mmdVrStore';
import {BackpackPlacement} from '../../src/mmdVrShowcase/backpack/BackpackPlacement';
import {HUD_RAY} from '../../src/mmdVrShowcase/hud/hudPointer';
import {usePlayerMovement} from '../../src/mmdVrShowcase/movement/usePlayerMovement';
import {MmdVrStageContent} from '../../src/mmdVrShowcase/stage/MmdVrStage';
import '../../src/styles.css';
import {startFloor} from '../../src/mmdVrShowcase/xr/webgpu/stage-host';
import {stageControls} from './stage-controls.js';
import {trackedContacts} from './stage-tracked-contacts.js';

function StageRay(){
  const aiming=useBackpack(s=>!!s.draft);
  return <DefaultXRInputSourceRayPointer makeDefault minDistance={.2} rayModel={aiming?HUD_RAY.rayModel:false} cursorModel={false}/>;
}
function FloorPlayer({origin,renderer,contacts}){
  // The regression page assigns the lower right button to its VMD transport.
  usePlayerMovement(origin,false,{jumpOnPrimary:false});
  useFrame((_,__,frame)=>{
    if(origin.current && frame)contacts.sample(frame,renderer.xr.getReferenceSpace(),origin.current.matrixWorld,useMmdVrStore.getState().prefs.physicsColliderRadius);
  },-1);
  return <XROrigin ref={origin}/>;
}
function startStageHost(selection,onStatus){
  const contacts=trackedContacts();
  return startFloor({resume:true,onStatus,fixture:{Pointer:StageRay,controls:stageControls(selection),resetContacts:contacts.reset,
    render:(origin,renderer,backend)=><><FloorPlayer origin={origin} renderer={renderer} contacts={contacts}/><MmdVrStageContent backend={backend}/><BackpackPlacement/></>}});
}

let current,last;
window.stageRoomTest={get status(){return current?.status??last??{phase:'idle'};}};
function App(){
  const entries=useBackpack(s=>s.entries), overlay=useMmdVrStore(s=>s.overlayOpen);
  const models=entries.filter(e=>e.kind==='model'), motions=entries.filter(e=>e.kind==='motion');
  const [picked,setPicked]=useState(''),[clip,setClip]=useState(''),[,refresh]=useState(0);
  const model=models.find(e=>e.id===picked)?.id??models[0]?.id??'',motion=motions.find(e=>e.id===clip)?.id??motions[0]?.id??'';
  const update=()=>refresh(n=>n+1);
  function enter(){
    if(current||useMmdVrStore.getState().overlayOpen)return;
    const host=current=startStageHost({model,motion},update);update();
    host.done.finally(()=>{if(current===host){last=host.status;current=null;update();}});
  }
  return <><section style={{padding:'1rem',display:'grid',gap:'.5rem'}}>
    <strong>WebGPU 内部联调 · 摄影地台</strong>
    <label>背包角色 <select id="gpu-model" value={model} disabled={!!current} onChange={e=>setPicked(e.target.value)}>{models.map(e=><option key={e.id} value={e.id}>{e.path}</option>)}</select></label>
    <label>身体动作 <select id="gpu-motion" value={motion} disabled={!!current} onChange={e=>setClip(e.target.value)}>{motions.map(e=><option key={e.id} value={e.id}>{e.path}</option>)}</select></label>
    <div><button id="gpu-enter" disabled={overlay||!!current} onClick={enter}>进入 WebGPU 地台</button> <button id="gpu-exit" disabled={!current} onClick={()=>current?.stop()}>退出</button></div>
    <output>{current?.status.phase==='active'?'X 摆放或收回 · 指地松开扳机放置 · A 播放或暂停 · Y 物理':current?.status.phase??last?.error??last?.phase??'从下方准备页导入'}</output>
  </section><div inert={!!current}><MmdVrPrepApp showOverlay={!current}/></div></>;
}
createRoot(document.getElementById('root')).render(<App/>);
