import type {XRControllerState} from '@react-three/xr';

type GamepadInput=Pick<Gamepad,'axes'|'buttons'|'mapping'>;
type ControllerSource=Pick<XRInputSource,'handedness'|'profiles'|'targetRayMode'>&{hand?:object;gamepad?:GamepadInput|null};
type GamepadIndices=XRControllerState['layout']['components'][string]['gamepadIndices'];
export type ControllerProfile={inputSource:ControllerSource;layout:{components:Record<string,{gamepadIndices:GamepadIndices}|undefined>}};

// Quest Touch's xr-standard layout reserves axes 0/1 for a touchpad even
// when none is fitted. A live source can exist before its profile is loaded.
export function isMovementController(source:ControllerSource):source is ControllerSource&{gamepad:GamepadInput}{
  return !source.hand&&source.targetRayMode==='tracked-pointer'&&!!source.gamepad;
}
export const stickAxis=(v:number)=>Math.sign(v)*Math.max(0,(Math.min(1,Math.abs(v))-.16)/.84);
// The lower face button is A on the right Touch and X on the left.
export const newStick=()=>({x:0,y:0,primary:false,align:false,primaryKnown:false,alignKnown:false,via:'none' as 'none'|'native'|'profile',source:null as ControllerSource|null});

function buttonAt(gamepad:GamepadInput,index:number|undefined){
  const button=index===undefined?undefined:gamepad.buttons[index];
  return typeof button?.pressed==='boolean'?button:undefined;
}

export function readStick(sources:ArrayLike<ControllerSource>,hand:'left'|'right',profile:ControllerProfile|undefined,out:ReturnType<typeof newStick>){
  out.x=out.y=0;out.primary=out.align=out.primaryKnown=out.alignKnown=false;out.via='none';out.source=null;
  for(let i=0;i<sources.length;i++){
    const s=sources[i];
    if(s.handedness!==hand||!isMovementController(s))continue;
    // The profile's synthesized values can survive an absent physical input.
    // Use its indices to read only buttons and axes present on this source now.
    const {gamepad:g}=s,components=profile?.inputSource===s?profile.layout.components:undefined;
    const {xAxis,yAxis}=components?.['xr-standard-thumbstick']?.gamepadIndices??{};
    const axes=g.axes;
    if(g.mapping==='xr-standard'&&Number.isFinite(axes[2])&&Number.isFinite(axes[3])){
      out.x=axes[2];out.y=axes[3];out.via='native';
    }else if(xAxis!==undefined&&yAxis!==undefined&&Number.isFinite(axes[xAxis])&&Number.isFinite(axes[yAxis])){
      out.x=axes[xAxis];out.y=axes[yAxis];out.via='profile';
    }
    const native=g.mapping==='xr-standard'&&s.profiles?.some(p=>/^(oculus-touch|meta-quest-touch)/.test(p))===true;
    const primary=buttonAt(g,components?.[hand==='left'?'x-button':'a-button']?.gamepadIndices.button)??buttonAt(g,native?4:undefined);
    const align=hand==='left'?(buttonAt(g,components?.['y-button']?.gamepadIndices.button)??buttonAt(g,native?5:undefined)):undefined;
    out.primaryKnown=!!primary;
    out.alignKnown=!!align;
    out.primary=primary?.pressed===true||primary?.value===1;
    out.align=align?.pressed===true||align?.value===1;
    if(out.via!=='none'||out.primaryKnown||out.alignKnown){out.source=s;return;}
  }
}
