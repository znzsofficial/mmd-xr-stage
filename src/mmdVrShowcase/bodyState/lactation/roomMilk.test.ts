// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { Group, InstancedMesh, Matrix4, Scene, Vector3, type WebGLRenderer } from 'three';
import { clearBackpack, syncBackpackFiles, useBackpack } from '../../backpack/store';
import { useMmdVrStore } from '../../mmdVrStore';
import {advanceLiveBodies,setActorMilk,useBodyState} from '../store';
import {openMilkPanel,pressMilk,releaseMilk,useMilkInteraction,type MilkMode} from './interaction';
import { DEFAULT_BODY_PROFILE } from '../data';
import { mountRoomMilk } from './roomMilk';

let dispose:(()=>void)|null=null;
afterEach(()=>{dispose?.();dispose=null;useMmdVrStore.getState().closeOverlay();clearBackpack();vi.restoreAllMocks();});

function fixture(xr=false){
  let now=0,track=true;vi.spyOn(performance,'now').mockImplementation(()=>now);
  const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
  const file=new File([''], 'outlets.pmx');syncBackpackFiles([file]);const assetId=useBackpack.getState().entries[0].id;
  const runtimeId='model:1',live={runtimeId,visible:true,position:[0,0,0] as [number,number,number]};
  useBackpack.setState({selected:assetId,live:{[assetId]:live}});
  useBodyState.setState({inspection:{assetId,runtimeId},byAsset:{[assetId]:{...DEFAULT_BODY_PROFILE,lactating:true}}});
  useMmdVrStore.getState().openOverlay(xr?'xr':'screen');
  const scene=new Scene();let actor=new Group();scene.add(actor);
  const session=Object.assign(new EventTarget(),{visibilityState:'visible'}),getViewerPose=vi.fn(()=>track?{}:null),frame={session,getViewerPose} as unknown as XRFrame;
  const gl={domElement:document.createElement('canvas'),xr:{isPresenting:xr,getSession:()=>session,getReferenceSpace:()=>({})}} as unknown as WebGLRenderer;
  const sample=vi.fn((_id:string,side:'left'|'right',pos:Vector3,normal:Vector3,_bare?:boolean)=>{
    actor.localToWorld(pos.set(side==='left'?.08:-.08,1.4,.15));normal.set(0,0,1).transformDirection(actor.matrixWorld);return true;
  });
  const getModelRoot=vi.fn((id:string|null)=>id===runtimeId?actor:null);
  const room=mountRoomMilk(scene,gl,{sampleMilkOutlet:sample,getModelRoot},()=>!useMmdVrStore.getState().overlayOpen);
  dispose=room.dispose;
  const tick=(dt=1/90)=>{now+=dt*1000;room.advance(dt,xr?frame:undefined);};
  const panel={assetId,runtimeId},source={} as XRInputSource;
  const press=(mode:MilkMode='left')=>pressMilk(panel,mode,()=>true,xr?source:undefined);
  const mesh=()=>scene.getObjectByName('body:milk-droplets') as InstancedMesh|undefined;
  const matrix=(i=0)=>{const m=new Matrix4();mesh()!.getMatrixAt(i,m);return m;};
  return {scene,room,assetId,runtimeId,live,tick,panel,press,sample,hidden,session,gl,actor,mesh,matrix,getModelRoot,getViewerPose,
    stock:()=>useBodyState.getState().byAsset[assetId],get count(){return mesh()?.count??0;},
    idle:(ms:number)=>{now+=ms;},track:(t:boolean)=>{track=t;},replace:()=>{actor.removeFromParent();actor=new Group();scene.add(actor);}};
}

it('forms a small bead even for the last fraction, follows the evaluated side until release, then falls independently in world space',()=>{
  const f=fixture(),close=openMilkPanel(f.panel);
  try{
    useBodyState.setState({byAsset:{[f.assetId]:{...f.stock(),left:.00001}}});
    expect(f.press()).toBeNull();f.tick();expect(f.press()).not.toBeNull();f.tick();
    expect(f.stock().left).toBe(0);expect(f.count).toBe(1);
    const at=new Vector3().setFromMatrixPosition(f.matrix()),small=f.matrix().elements[0];
    f.actor.position.x=.3;f.actor.rotation.y=Math.PI/2;f.actor.scale.setScalar(1.4);f.tick(.1);
    const following=new Vector3().setFromMatrixPosition(f.matrix());expect(following.x).toBeGreaterThan(at.x+.35);
    expect(following.y).toBeGreaterThan(at.y+.45);f.tick(.101);
    const released=new Vector3().setFromMatrixPosition(f.matrix());f.actor.position.x+=2;f.tick(.1);
    const airborne=new Vector3().setFromMatrixPosition(f.matrix());expect(airborne.x-released.x).toBeCloseTo(.012,4);
    expect(released.y-airborne.y).toBeCloseTo(.05,3);expect(f.count).toBe(1);
    f.tick(.15);f.tick(.15);expect(f.count).toBe(0);
    const rightBefore=f.stock().right;
    const hold=f.press('right');expect(hold).not.toBeNull();f.tick();releaseMilk(hold);
    expect(f.matrix().elements[0]).toBeGreaterThan(small);f.tick(.12);f.tick(.12);expect(f.count).toBe(1);
    expect(f.stock().right).toBeCloseTo(rightBefore-.034);
    expect(new Vector3().setFromMatrixPosition(f.matrix()).z).toBeCloseTo(.08*f.actor.scale.x);
    setActorMilk(f.panel,{lactating:false});expect(f.count).toBe(0);
  }finally{close();}
});

it('debits a blocked side without queuing an effect; only a fresh verified hold can draw later',()=>{
  const f=fixture(),close=openMilkPanel(f.panel);
  f.sample.mockImplementation((_id,side,p,n,bare)=>{p.set(side==='left'?.1:-.1,1,0);n.set(0,0,1);return side==='left'||bare===true;});
  const pressRight=()=>{const hold=f.press('right');expect(hold).not.toBeNull();f.tick();releaseMilk(hold);};
  try{
    f.tick();pressRight();expect(f.stock().right).toBeCloseTo(.466);expect(f.count).toBe(0);
    setActorMilk(f.panel,{bareRight:true});f.tick();expect(f.count).toBe(0);
    pressRight();expect(f.stock().right).toBeCloseTo(.432);expect(f.count).toBe(1);
    f.sample.mockImplementation((_id,_side,p,n)=>{p.set(0,0,NaN);n.set(0,0,1);return true;});
    f.tick();expect(f.count).toBe(0);
    const saved=f.stock();
    useBodyState.setState({draft:{assetId:f.assetId,value:{...saved,left:.2}}});f.tick();
    expect(f.press()).toBeNull();expect(f.stock()).toBe(saved);
  }finally{close();}
});

it('does no garment sampling, XR tracking or render allocation outside the interaction, even when inspecting a configured actor',()=>{
  const f=fixture(true);
  for(let i=0;i<90;i++)f.tick();
  expect(f.sample).not.toHaveBeenCalled();expect(f.getViewerPose).not.toHaveBeenCalled();expect(f.getModelRoot).not.toHaveBeenCalled();expect(f.mesh()).toBeUndefined();
});

it('clears on a pending visibility change and never carries a hold over to a replacement with the same runtime ID',()=>{
  const f=fixture(),close=openMilkPanel(f.panel);
  try{
    f.tick();expect(f.press()).not.toBeNull();f.tick();expect(f.count).toBe(1);
    useMmdVrStore.getState().enqueueVisibilityToggle(f.runtimeId);expect(f.count).toBe(0);
    expect(useMilkInteraction.getState().hold).toBeNull();useMmdVrStore.getState().takeVisibilityToggles();
    f.tick();expect(f.press()).not.toBeNull();f.tick();const before=f.stock();
    f.replace();f.tick(.2);expect(f.count).toBe(0);expect(f.stock()).toBe(before);
    expect(useMilkInteraction.getState().hold).toBeNull();
    expect(f.press()).not.toBeNull();f.tick();expect(f.stock().left).toBeLessThan(before.left);expect(f.count).toBe(1);
  }finally{close();}
});

it('does not replay an XR hold after context recovery or a session end',()=>{
  const f=fixture(true),close=openMilkPanel(f.panel);
  try{
    f.tick();expect(f.press()).not.toBeNull();f.tick();const before=f.stock();
    f.gl.domElement.dispatchEvent(new Event('webglcontextlost'));expect(f.count).toBe(0);
    f.gl.domElement.dispatchEvent(new Event('webglcontextrestored'));f.tick();expect(f.stock()).toBe(before);
    expect(f.press()).not.toBeNull();f.session.dispatchEvent(new Event('end'));f.tick();
    expect(f.press()).toBeNull();expect(f.count).toBe(0);expect(f.stock()).toBe(before);
  }finally{close();}
});

it('checks both displayed sides before pressing; beats debit actual stock, never schedule another bead on release, and survive observation',()=>{
  const f=fixture(),panel={assetId:f.assetId,runtimeId:f.runtimeId},close=openMilkPanel(panel);
  const profile=()=>useBodyState.getState().byAsset[panel.assetId];
  f.sample.mockImplementation((_id,side,p,n,bare)=>{p.set(side==='left'?.1:-.1,1.3,.2);n.set(0,0,1);return side==='left'&&bare===true;});
  try{
    useBodyState.setState({inspection:null,byAsset:{[panel.assetId]:{...DEFAULT_BODY_PROFILE,lactating:true,left:.04,right:.8}}});
    f.tick();expect(useMilkInteraction.getState().reading).toMatchObject({left:'confirm',right:'blocked'});
    setActorMilk(panel,{bareLeft:true,bareRight:true});f.tick();expect(useMilkInteraction.getState().reading).toMatchObject({left:'ready',right:'blocked'});
    const start=()=>pressMilk(panel,'both',()=>true),tapped=start();releaseMilk(tapped,true);f.tick(.17);
    expect(profile().left).toBe(.04);expect(f.count).toBe(0);
    const h=start();expect(h).not.toBeNull();expect(pressMilk(panel,'right',()=>true)).toBeNull();
    f.tick();expect(profile().left).toBeCloseTo(.006);expect(profile().right).toBeCloseTo(.766);expect(f.count).toBe(1);
    f.tick(.27);expect(profile().left).toBe(0);expect(f.count).toBe(2);
    advanceLiveBodies([panel.assetId],1.8);f.tick(.16);expect(profile().left).toBeCloseTo(.01);expect(profile().right).toBeCloseTo(.708);
    releaseMilk(h);const atRelease=profile();for(let i=0;i<8;i++)f.tick(.10);
    expect(f.count).toBe(0);expect(profile()).toBe(atRelease);expect(useBodyState.getState().draft).toBeNull();
    close();const reopen=openMilkPanel({...panel});f.tick();expect(profile()).toBe(atRelease);expect(useMilkInteraction.getState().hold).toBeNull();reopen();
  }finally{close();}
});

it('revokes the complete held clock on tracking/pose loss, coverage, stalls, hide, room retirement and raw XR source end',()=>{
  const f=fixture(true),panel={assetId:f.assetId,runtimeId:f.runtimeId},close=openMilkPanel(panel),source={} as XRInputSource;
  const stock=()=>useBodyState.getState().byAsset[panel.assetId].left;
  let tracked=true;
  try{
    for(const interrupt of [()=>{tracked=false;f.tick();tracked=true;},()=>{f.track(false);f.tick();f.track(true);},()=>f.tick(.51),()=>{f.idle(500);f.tick();},
      ()=>{f.session.dispatchEvent(Object.assign(new Event('selectend'),{inputSource:source}));},
      ()=>{f.session.dispatchEvent(Object.assign(new Event('inputsourceschange'),{removed:[source]}));},
      ()=>{f.sample.mockReturnValueOnce(false).mockReturnValueOnce(false);f.tick();},
      ()=>{useBackpack.setState({live:{[f.assetId]:{...f.live,visible:false}}});useBackpack.setState({live:{[f.assetId]:f.live}});},
      ()=>{f.hidden.mockReturnValue(true);document.dispatchEvent(new Event('visibilitychange'));f.hidden.mockReturnValue(false);},
      ()=>{window.dispatchEvent(new Event('blur'));},()=>f.room.dispose()]){
      f.tick();expect(pressMilk(panel,'left',()=>tracked,source)).not.toBeNull();f.tick();f.tick(.11);const before=stock();interrupt();
      expect(useMilkInteraction.getState().hold).toBeNull();for(let i=0;i<5;i++)f.tick(.12);expect(stock()).toBe(before);expect(f.count).toBe(0);
    }
  }finally{close();dispose=null;}
});
