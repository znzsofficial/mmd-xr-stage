import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useLanguageStore} from '../../languageStore';
import {ObservationScreenControls,ObservationHudControls} from '../observation/ActorObservation';
import {PelvicScreenControls,PelvicHudControls} from '../pelvic/Controls';
import {leavePelvicSheet} from '../pelvic/store';
import {WardrobeScreenControls,WardrobeHudControls} from '../wardrobe/WardrobeControls';
import {MilkScreenControls,MilkHudControls} from './MilkInteraction';
import {BodyScreenControls,BodyHudControls} from '../bodyState/BodyControls';
import {PoseScreenControls,PoseHudControls} from '../pose/PoseControls';
import type {ObservationAtlasPart} from '../pelvic/atlas/painter';
import type {CloseUpFocus,ScreenCloseUp} from '../screen/upperBodyView';

export const actorActions=[['insert','actorInsert'],['milk','actorMilk']] as const;
export type ActivityEntry='wardrobe'|'observe'|'body'|typeof actorActions[number][0];
type Props={assetId:string;runtimeId:string;entry:ActivityEntry;onBack:()=>void;suspended?:boolean}&(
  {hud:true;webgpu:boolean;onPeek?:()=>void}|{hud?:false;closeUp?:ScreenCloseUp}
);

function ScreenPage({page,suspended,children}:{page:ActivityEntry|'pose';suspended?:boolean;children:ReactNode}){
  const host=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(suspended)return;
    const panel=host.current?.closest<HTMLElement>('.screen-library');
    if(panel)panel.scrollTop=0;
    const heading=host.current?.querySelector<HTMLElement>('h3,h4');
    if(heading){
      heading.tabIndex=-1;
      heading.focus({preventScroll:true});
    }
  },[page,suspended]);
  return <div ref={host} data-actor-activity={page}>{children}</div>;
}

/** Clothing and observation can be opened from a running interaction. Back
 * returns to the invoking tool; the mounted room still owns the simulation. */
function ActivityTrail(props:Props){
  const {assetId,runtimeId,entry,hud,suspended}=props;
  const actor={assetId,runtimeId},webgpu=props.hud===true&&props.webgpu;
  useLayoutEffect(()=>{
    if(webgpu&&entry==='insert')return ()=>leavePelvicSheet(assetId,runtimeId);
  },[webgpu,entry,assetId,runtimeId]);
  const t=useLanguageStore(s=>s.t);
  const [detail,open]=useState<'wardrobe'|'observe'|'pose'|null>(null);
  const [part,select]=useState<ObservationAtlasPart>('uterus');
  const page=detail??entry;
  const backLabel=t(!detail?'actorBack':entry==='insert'?'backToInsert':'backToMilk');
  const onBack=detail?()=>open(null):props.onBack;
  const child={...actor,onBack,backLabel};
  const onClothing=()=>open('wardrobe');
  function cameraKey(focus:CloseUpFocus){
    const closeUp=props.hud?undefined:props.closeUp;
    if(!closeUp)return;
    const shotLabel=focus==='face'?'screenFrameFace':'screenCloseUp';
    return {
      label:t(closeUp.active===focus?'screenReturnView':shotLabel),
      press:()=>closeUp.toggle(focus,assetId,runtimeId),
    };
  }
  let content:ReactNode;
  switch(page){
    case 'wardrobe': {
      const View=hud?WardrobeHudControls:WardrobeScreenControls;
      content=<View {...child}/>;
      break;
    }
    case 'observe': {
      const View=hud?ObservationHudControls:ObservationScreenControls;
      content=<View {...child}/>;
      break;
    }
    case 'pose': {
      const View=hud?PoseHudControls:PoseScreenControls;
      content=<View {...actor} onBack={onBack}/>;
      break;
    }
    case 'insert': {
      const insertion={...child,lens:{part,select},onClothing,onPose:()=>open('pose')};
      content=hud
        ? <PelvicHudControls {...insertion} webgpu={webgpu}/>
        : <PelvicScreenControls {...insertion} cameraKey={cameraKey('face')}/>;
      break;
    }
    case 'milk': {
      const milk={...actor,onBack,onClothing,onObserve:()=>open('observe')};
      content=hud
        ? <MilkHudControls {...milk} inlineFigure={webgpu}/>
        : <MilkScreenControls {...milk} cameraKey={cameraKey('body')}/>;
      break;
    }
    case 'body':
      content=props.hud
        ? <BodyHudControls {...child} suspended={suspended} onPeek={props.onPeek}/>
        : <BodyScreenControls {...child} suspended={suspended}/>;
      break;
  }
  return hud?content:<ScreenPage page={page} suspended={suspended}>{content}</ScreenPage>;
}
export function ActorActivities(props:Props){
  return <ActivityTrail key={JSON.stringify([props.assetId,props.runtimeId,props.entry])} {...props}/>;
}
