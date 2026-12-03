import {expect,it} from 'vitest';
import {Vector3} from 'three';
import {newStick,readStick} from './controllerInput';
import {createTraveller,planetCentre,surfaceStep,transport} from './planetTravel';
import {WALK_SPEED} from '../settings/mmdVrQuality';
import {crustRadius} from '../scenery/planet/opalTerrain';

it('reads native and profiled controls only from the live source and its present gamepad inputs',()=>{
  const button=(pressed=false):GamepadButton=>({pressed,touched:pressed,value:Number(pressed)});
  const source={handedness:'right' as const,targetRayMode:'tracked-pointer' as const,profiles:['meta-quest-touch-plus'],
    gamepad:{mapping:'xr-standard' as const,axes:[1,-1,-.77,.63],buttons:[button(),button(),button(),button(),button(true)]}};
  const out=newStick();
  readStick([{...source,hand:{}},source],'right',undefined,out);
  expect(out).toEqual({via:'native',x:-.77,y:.63,primary:true,align:false,primaryKnown:true,alignKnown:false,source});

  const short={...source,gamepad:{...source.gamepad,axes:[-.3,.4],buttons:[]}};
  const profile={inputSource:short,layout:{components:{
    'xr-standard-thumbstick':{gamepadIndices:{xAxis:0,yAxis:1}},'a-button':{gamepadIndices:{button:0}},
  }}};
  readStick([short],'right',profile,out);
  expect(out).toEqual({via:'profile',x:-.3,y:.4,primary:false,align:false,primaryKnown:false,alignKnown:false,source:short});
  readStick([{...short}],'right',profile,out);
  expect(out).toEqual({via:'none',x:0,y:0,primary:false,align:false,primaryKnown:false,alignKnown:false,source:null});
  short.gamepad.axes.pop();
  readStick([short],'right',profile,out);
  expect(out.source).toBeNull();

  const left={...short,handedness:'left' as const,gamepad:{...short.gamepad,buttons:[button(true),button()]}};
  const leftProfile={inputSource:left,layout:{components:{'x-button':{gamepadIndices:{button:0}},'y-button':{gamepadIndices:{button:1}}}}};
  readStick([left],'left',leftProfile,out);
  expect(out).toMatchObject({primary:true,primaryKnown:true,align:false,alignKnown:true});
  left.gamepad.buttons=[button(),button(true)];
  readStick([left],'left',leftProfile,out);
  expect(out).toMatchObject({primary:false,align:true});
  readStick([],'right',profile,out);
  expect(out.source).toBeNull();
});

it('walks a full circuit without Rapier, transports heading at the antipode and lands after a single jump',()=>{
  const s=createTraveller(),v=new Vector3();s.foot.set(0,0,0);transport(s);
  const dt=1/120;let travel=0,minUp=1,maxAltitude=0;
  for(let i=0;i<3900;i++){
    v.set(0,0,-1).applyQuaternion(s.basis);const last=s.up.clone(),radius=s.foot.distanceTo(planetCentre);surfaceStep(s,v,WALK_SPEED.normal,dt,i===1800,()=>{},1.8);
    travel+=last.angleTo(s.up)*radius;minUp=Math.min(minUp,s.up.y);
    if(i>=1800&&i<2000)maxAltitude=Math.max(maxAltitude,s.foot.distanceTo(planetCentre)-crustRadius(s.up.x,s.up.y,s.up.z));
    expect(v.dot(new Vector3(0,0,-1).applyQuaternion(s.basis))).toBeGreaterThan(.99);
  }
  expect(minUp).toBeLessThan(-.999);expect(travel).toBeCloseTo(3900*dt*2.4,2);
  expect(maxAltitude).toBeGreaterThan(.35);expect(s.grounded).toBe(true);expect(s.foot.distanceTo(planetCentre)).toBeGreaterThanOrEqual(12-1e-5);
});
