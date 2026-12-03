// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {BoxGeometry,Euler,Group,Mesh,MeshBasicMaterial,Quaternion,Scene,Vector3} from 'three';
import {expect,it,vi} from 'vitest';
import {useMmdVrStore} from '../mmdVrStore';
import {entry,lowerPad,upperPad} from '../scenery/arcade/arcadeLayout';
import {usePlayerMovement} from './usePlayerMovement';

const h=vi.hoisted(()=>({frame:null as Function|null,session:null as EventTarget|null}));
vi.mock('@react-three/fiber',()=>({useFrame:(cb:Function)=>{h.frame=cb;}}));
vi.mock('@react-three/xr',()=>({useXR:()=>h.session,useXRInputSourceState:()=>undefined}));

function visit<T>(inputSources:T[]){
  const session=Object.assign(new EventTarget(),{inputSources,visibilityState:'visible'});
  h.session=session;
  return session;
}

it('follows a real lean through a wall, but advances the stick only from a reachable foot',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const old=useMmdVrStore.getState();useMmdVrStore.setState({prefs:{...old.prefs,scenery:'floor',movementMode:'normal',normalEyeOffset:0,walkSpeedPref:'normal'}});
  const root=createRoot(document.createElement('div')),origin=new Group(),scene=new Scene();
  const wall=new Mesh(new BoxGeometry(.04,3,4),new MeshBasicMaterial());wall.name='player:room-solids';wall.position.set(.55,1.5,0);scene.add(wall);
  const p=new Vector3(.1,1.6,-.2),pose={transform:{position:p,orientation:{x:0,y:0,z:0,w:1}}};
  const axes=[0,0,0,0],source={handedness:'left',targetRayMode:'tracked-pointer',gamepad:{mapping:'xr-standard',axes,buttons:[]}};
  const session=visit([source]);
  const tick=(n=1)=>{for(let i=0;i<n;i++)h.frame!({gl:{xr:{getReferenceSpace:()=>({})}},scene},1/90,{session,getViewerPose:()=>pose});};
  const eye=()=>p.clone().applyMatrix4(origin.matrixWorld);
  function Motor(){usePlayerMovement({current:origin},false);return null;}
  try{
    await act(async()=>root.render(<Motor/>));tick();const initial=origin.position.clone();
    for(const x of [.55,.85]){ // Inside the wall, then on its far side
      p.x=.1+x;tick();expect(eye().x).toBeCloseTo(x);expect(origin.position.distanceTo(initial)).toBeLessThan(1e-8);
    }
    axes[2]=1;tick(20);expect(origin.position.distanceTo(initial)).toBeLessThan(1e-8);
    p.x=.1;tick(90); // Back on the entry side: the same stick now walks up to the wall.
    expect(eye().x).toBeGreaterThan(.32);expect(eye().x).toBeLessThan(.38);
  }finally{await act(async()=>root.unmount());useMmdVrStore.setState(old);wall.geometry.dispose();wall.material.dispose();vi.unstubAllGlobals();}
});

it('seats 0 cm at the actual floor and raised support after free flight without subtracting or inventing tracked height',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);const old=useMmdVrStore.getState();
  const prefs=(movementMode:'normal'|'free')=>useMmdVrStore.setState({prefs:{...old.prefs,scenery:'floor',movementMode,normalEyeOffset:0,walkSpeedPref:'normal'}});
  prefs('free');const scene=new Scene(),origin=new Group(),root=createRoot(document.createElement('div'));
  const head=new Group();origin.add(head);head.position.set(1.4,1.63,-.8);head.rotation.set(.27,.6,-.18,'YXZ');
  const tracked=head.quaternion.clone(),axes=[0,0,0,0],source={handedness:'right',targetRayMode:'tracked-pointer',gamepad:{mapping:'xr-standard',axes,buttons:[]}};
  const session=visit([source]);
  const tick=(n=1)=>{for(let i=0;i<n;i++)h.frame!({gl:{xr:{getReferenceSpace:()=>({})}},scene},1/90,{session,getViewerPose:()=>({transform:{position:head.position,orientation:head.quaternion}})});};
  const eye=()=>head.getWorldPosition(new Vector3());function Motor(){usePlayerMovement({current:origin},false);return null;}
  const landing=new Mesh(new BoxGeometry(1,.18,1),new MeshBasicMaterial());landing.name='player:room-solids';landing.position.set(0,.09,-1.8);
  try{
    await act(async()=>root.render(<Motor/>));tick();axes[3]=1;tick(70);expect(eye().y).toBeLessThan(0);
    axes[3]=0;head.position.x+=.45;prefs('normal');tick();expect(eye().toArray()).toEqual([0,1.63,0]);
    expect(head.getWorldQuaternion(new Quaternion()).angleTo(tracked)).toBeLessThan(1e-6);
    scene.add(landing);head.position.z-=1.8;tick();expect(eye().y).toBeCloseTo(1.81,7);
    prefs('free');axes[3]=-1;tick(70);expect(eye().y).toBeGreaterThan(3.5);
    head.position.set(.3,.79,.5);axes[3]=0;prefs('normal');tick();expect(eye().y).toBeCloseTo(.18+.79,7);expect(eye().z).toBeCloseTo(-1.8);
    head.position.y=1.71;tick();expect(eye().y).toBeCloseTo(.18+1.71,7);expect(useMmdVrStore.getState().prefs.normalEyeOffset).toBe(0);
  }finally{await act(async()=>root.unmount());useMmdVrStore.setState(old);landing.geometry.dispose();landing.material.dispose();vi.unstubAllGlobals();}
});

it('a physical head rise under a low beam is still 1:1 after a permitted positive adjustment',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);const old=useMmdVrStore.getState();
  useMmdVrStore.setState({prefs:{...old.prefs,scenery:'floor',movementMode:'normal',normalEyeOffset:.2}});
  const scene=new Scene(),origin=new Group(),root=createRoot(document.createElement('div')),head=new Vector3(0,1.5,0);
  const beam=new Mesh(new BoxGeometry(1,.06,1),new MeshBasicMaterial());beam.position.y=1.83;beam.name='player:room-solids';scene.add(beam);
  const session=visit([]);
  const tick=()=>h.frame!({gl:{xr:{getReferenceSpace:()=>({})}},scene},1/90,{session,getViewerPose:()=>({transform:{position:head,orientation:new Quaternion().setFromEuler(new Euler(0,.4,.16))}})});
  function Motor(){usePlayerMovement({current:origin},false);return null;}
  try{await act(async()=>root.render(<Motor/>));tick();const start=head.clone().applyMatrix4(origin.matrixWorld);expect(start.y).toBeCloseTo(1.70);
    head.y+=.08;tick();expect(head.clone().applyMatrix4(origin.matrixWorld).y-start.y).toBeCloseTo(.08,7);
  }finally{await act(async()=>root.unmount());useMmdVrStore.setState(old);beam.geometry.dispose();beam.material.dispose();vi.unstubAllGlobals();}
});

it('requires real neutral input before a replacement controller can jump, snap or take the arcade passage',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const old=useMmdVrStore.getState();
  useMmdVrStore.setState({prefs:{...old.prefs,scenery:'arcadeHall',movementMode:'normal',normalEyeOffset:0,snapTurnDegrees:30}});
  const root=createRoot(document.createElement('div')),origin=new Group(),scene=new Scene();
  const p=new Vector3(0,1.65,0),pose={transform:{position:p,orientation:new Quaternion()}};
  const upper=new Mesh(new BoxGeometry(1,.12,.7),new MeshBasicMaterial());
  upper.name='player:room-solids';upper.position.set(upperPad.x,upperPad.y-.06,upperPad.z);scene.add(upper);
  const controller=(handedness:string,held=false)=>({handedness,targetRayMode:'tracked-pointer',profiles:['meta-quest-touch-plus'],
    gamepad:{mapping:'xr-standard',axes:[0,0,0,0],buttons:Array.from({length:5},()=>({pressed:held}))}});
  const session=visit([controller('left'),controller('right')]);
  const tick=()=>h.frame!({gl:{xr:{getReferenceSpace:()=>({})}},scene},1/90,{session,getViewerPose:()=>pose});
  function Motor(){usePlayerMovement({current:origin},false);return null;}
  try{
    await act(async()=>root.render(<Motor/>));tick();
    for(let i=1;i<=8;i++){
      p.x=(lowerPad.x-entry.x)*i/8;p.z=(lowerPad.z-entry.z)*i/8;tick();
    }
    session.inputSources=[];tick();
    const l=controller('left',true),r=controller('right',true),x=l.gamepad.buttons[4],a=r.gamepad.buttons[4];
    r.gamepad.axes[2]=1;session.inputSources=[l,r];tick();
    expect(origin.position.y).toBeCloseTo(lowerPad.y);
    expect(origin.rotation.y).toBe(0);

    // A stick present off-centre and missing face-button bindings do not arm either edge.
    const leftButtons=l.gamepad.buttons,rightButtons=r.gamepad.buttons;
    l.gamepad.buttons=[];r.gamepad.buttons=[];r.gamepad.axes[2]=0;r.gamepad.axes[3]=1;tick();
    l.gamepad.buttons=leftButtons;r.gamepad.buttons=rightButtons;r.gamepad.axes[2]=1;r.gamepad.axes[3]=0;tick();
    expect(origin.position.y).toBeCloseTo(lowerPad.y);
    expect(origin.rotation.y).toBe(0);

    a.pressed=false;r.gamepad.axes[2]=0;tick();
    a.pressed=true;r.gamepad.axes[2]=1;tick();
    expect(origin.position.y).toBeGreaterThan(lowerPad.y+.025);
    expect(origin.rotation.y).toBeCloseTo(-Math.PI/6);
    for(let i=0;i<90;i++)tick();
    expect(origin.position.y).toBeCloseTo(lowerPad.y);
    expect(origin.rotation.y).toBeCloseTo(-Math.PI/6);

    a.pressed=x.pressed=false;tick();x.pressed=true;tick();
    expect(origin.position.y).toBeCloseTo(upperPad.y);
    const eye=p.clone().applyMatrix4(origin.matrixWorld);
    expect(eye.x).toBeCloseTo(upperPad.x);expect(eye.z).toBeCloseTo(upperPad.z);
  }finally{await act(async()=>root.unmount());useMmdVrStore.setState(old);upper.geometry.dispose();upper.material.dispose();vi.unstubAllGlobals();}
});
