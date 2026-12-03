import {useLanguageStore} from '../../../languageStore';
import {PrivateButton,PrivateLine,PrivateSlider} from '../HudPrivateControls';
import {AtlasHudGraphic,AtlasScreenGraphic} from './AtlasGraphic';
import type {AtlasActor} from './painter';
import {atlasAngles,setAtlasView,useAtlasView} from './view';
import './atlas.css';

const presets=['front','oblique','side'] as const;
const modes=['entry','measure'] as const;
const copy={zh:{entry:'入口方向',measure:'棒身位置',front:'正面',oblique:'斜前',side:'侧面',rotate:'观察角度',view:'测量视图',drag:'横拖图面旋转'},
  en:{entry:'Opening axis',measure:'Rod position',front:'Front',oblique:'Oblique',side:'Side',rotate:'View angle',view:'Measurement view',drag:'Drag to rotate'}};
export function AtlasScreenPanel(actor:AtlasActor){
  const v=useAtlasView(actor.assetId),t=useLanguageStore(s=>s.language==='zh'?copy.zh:copy.en);
  const set=(p:Parameters<typeof setAtlasView>[1])=>setAtlasView(actor.assetId,p);
  return <div className="anatomy-atlas" data-atlas-scope="pelvic">
    <div className="anatomy-atlas-head">
      <label className="anatomy-mode">{t.view}<select value={v.mode} onChange={e=>{
        const mode=modes[e.currentTarget.selectedIndex];if(mode)set({mode});
      }}>
        {modes.map(k=><option key={k} value={k}>{t[k]}</option>)}</select></label>
    </div>
    <AtlasScreenGraphic {...actor} scope="pelvic"/>
    <details className="anatomy-orbit-tools"><summary><span>{t.drag}</span><span>{t.rotate}　{v.degrees}°</span></summary>
    <div className="anatomy-angles" role="group" aria-label={t.rotate}>{presets.map(k=><button type="button" key={k}
      aria-pressed={v.degrees===atlasAngles[k]} onClick={()=>set({degrees:atlasAngles[k]})}>{t[k]}</button>)}</div>
    <label className="anatomy-orbit"><span>{t.rotate}</span><input aria-label={t.rotate} type="range" min={-90} max={90} value={v.degrees} step={1}
      onChange={e=>set({degrees:e.currentTarget.valueAsNumber})}/><output>{v.degrees}°</output></label></details>
  </div>;
}
export function AtlasHudPanel({widthM,...actor}:AtlasActor&{widthM:number}){
  const v=useAtlasView(actor.assetId),t=useLanguageStore(s=>s.language==='zh'?copy.zh:copy.en);
  const set=(p:Parameters<typeof setAtlasView>[1])=>setAtlasView(actor.assetId,p);
  return <group scale={widthM} name="pelvic:atlas-panel">
    {modes.map((k,i)=><PrivateButton key={k} position={[(i-.5)*.5,.568,0]} size={[.47,.143]} label={t[k]} active={v.mode===k} onPress={()=>set({mode:k})}/>)}
    <group position-y={.071}><AtlasHudGraphic {...actor} scope="pelvic" widthM={1}/></group>
    <PrivateLine position={[-.30,-.455,0]} width={.37} text={t.rotate} value={`${v.degrees}°`}/>
    <PrivateSlider position={[.204,-.455,0]} width={.58} value={(v.degrees+90)/180} disabled={false} onChange={n=>set({degrees:n*180-90})}/>
  </group>;
}
