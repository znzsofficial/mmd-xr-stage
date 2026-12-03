import { create } from 'zustand';
import { useBackpack } from '../backpack/store';
import { isWebgpuStageSession } from '../backpack/sessionAssets';
import { useHudWorldInput } from '../hud/hudWorldInput';
import { useMmdVrStore } from '../mmdVrStore';
import { useStagePlay, type Hand } from '../play/stagePlay';
import { usePoseSession } from '../pose/poseSession';
import { defaultPelvicCalibration, type ContactMotion, type PelvicCalibration, type PelvicContact, type PelvicXYZ } from './contract';
import { canStartAtOpening, DEFAULT_REPLAY_RATE, exteriorExposureBlock, PELVIC_LIMITS as limits,
  type PelvicActive, type PelvicContainer, type PelvicDoseTarget, type PelvicMode,
  type PelvicPatch, type PelvicProfile, type PelvicSample, type PelvicSupport } from './stateTypes';
import {createRailRecorder,createRailReplay} from './railTechnique';
import {recordInternalDose} from '../bodyState/reproduction/store';

export * from './stateTypes';

type StrokeOrder={id:number;token:number;target:PelvicDoseTarget;phase:'waiting'|'dispatched';deadline:number;driveDeadline:number;lastEnd:number};
type Receipt='delivered'|'deliveredOutside'|'cancelled'|'missed'|'expired';
type State = { byAsset:Record<string,PelvicProfile>; active:PelvicActive|null; sample:PelvicSample|null; parkedSample:PelvicSample|null; support:Record<string,PelvicSupport>;
  strokeOrder:StrokeOrder|null;strokeReceipt:Receipt|null; ledgerRevision:number };
export const usePelvic = create<State>(()=>({byAsset:{},active:null,sample:null,parkedSample:null,support:{},
  strokeOrder:null,strokeReceipt:null,ledgerRevision:0}));
const state=usePelvic.getState;
const outside=limits.position[0];
let sequence=0;
// Only this clock owns the continuous rail position. React gets a decimated
// copy with measured geometry, never a notification per controller frame.
let position:number=outside, direction=1, doseCount=0, publishIn=0, seed=true, dispensed=false;
let doseTarget:PelvicDoseTarget='vaginal';
let lastInside=false,entering=false,driveSeconds=0,forwardEnds=0;
function settleOrder(receipt:Receipt){if(state().strokeOrder)usePelvic.setState({strokeOrder:null,strokeReceipt:receipt});}
let recorder:ReturnType<typeof createRailRecorder>|null=null,replay:ReturnType<typeof createRailReplay>|null=null;
const clamp=(x:number,[lo,hi]:readonly [number,number])=>Math.min(hi,Math.max(lo,x));
function limited(n:number|undefined, fallback:number, range:readonly [number,number]) {
  return n!==undefined&&Number.isFinite(n)?clamp(n,range):fallback;
}
const finiteXYZ=(p:PelvicXYZ|undefined):p is PelvicXYZ=>!!p&&p.length===3&&p.every(Number.isFinite);
const copyXYZ=(p:PelvicXYZ):PelvicXYZ=>[p[0],p[1],p[2]];
function calibrate(c:PelvicCalibration,p:Partial<PelvicCalibration>):PelvicCalibration {
  const v=p.offsetM;
  return {
    offsetM:finiteXYZ(v)?[clamp(v[0],limits.offsetM),clamp(v[1],limits.offsetM),clamp(v[2],limits.offsetM)]:c.offsetM,
    pitchDeg:limited(p.pitchDeg,c.pitchDeg,limits.pitchDeg),yawDeg:limited(p.yawDeg,c.yawDeg,limits.yawDeg),
    radiusM:limited(p.radiusM,c.radiusM,limits.radiusM),lengthM:limited(p.lengthM,c.lengthM,limits.lengthM),
    manual:p.manual===null?null:p.manual&&finiteXYZ(p.manual.origin)&&Number.isFinite(p.manual.unitsPerMeter)&&p.manual.unitsPerMeter>0
      ?{origin:copyXYZ(p.manual.origin),unitsPerMeter:clamp(p.manual.unitsPerMeter,limits.unitsPerMeter)}:c.manual,
  };
}
function sameCalibration(a:PelvicCalibration,b:PelvicCalibration){
  if(a===b)return true;
  const x=a.manual,y=b.manual;
  const sameManual=x===y||x!==null&&y!==null&&x.unitsPerMeter===y.unitsPerMeter&&
    x.origin.every((n,i)=>n===y.origin[i]);
  return sameManual&&a.offsetM.every((n,i)=>n===b.offsetM[i])&&
    a.pitchDeg===b.pitchDeg&&a.yawDeg===b.yawDeg&&a.radiusM===b.radiusM&&a.lengthM===b.lengthM;
}
function newProfile():PelvicProfile {
  return {calibration:calibrate(defaultPelvicCalibration,defaultPelvicCalibration),clothingClear:false,showAdapter:false,container:'vaginal',
    fluid:{vaginal:0,fantasyUterine:0},capacity:{vaginal:4,fantasyUterine:16},overflow:0,drained:0,speedHz:.5,stroke:.7};
}
function ready(assetId:string){
  const bag=useBackpack.getState(),stage=useMmdVrStore.getState();
  return stage.overlayOpen&&!stage.physicsBusy&&!stage.physicsFatal&&!stage.assetLoad.running&&!bag.draft&&!bag.busy&&bag.live[assetId]?.visible;
}
function selected(assetId:string){return useBackpack.getState().selected===assetId&&ready(assetId);}
function profileUpdate(s:State,assetId:string,p:PelvicProfile){
  // A switch away and back, even between React renders, retires an armed ledger gesture.
  const sameTarget=s.byAsset[assetId]?.container===p.container;
  return {byAsset:{...s.byAsset,[assetId]:p},ledgerRevision:s.ledgerRevision+Number(!sameTarget)};
}
function writeProfile(assetId:string,p:PelvicProfile){usePelvic.setState(s=>profileUpdate(s,assetId,p));}
function omit<T>(map:Record<string,T>,id:string){const next={...map};delete next[id];return next;}
export function setActorResponse(assetId:string,runtimeId:string,choice:string|null|undefined){
  const {byAsset,support}=state(),p=byAsset[assetId];
  if(!selected(assetId)||useBackpack.getState().live[assetId]?.runtimeId!==runtimeId||!p||support[assetId]?.runtimeId!==runtimeId)return false;
  if(typeof choice==='string'&&!support[assetId].responseMorphs?.includes(choice))return false;
  if(p.responseMorph!==choice)writeProfile(assetId,{...p,responseMorph:choice});
  return true;
}
export function enablePelvic(assetId:string,confirmedAdult=false){
  if(!selected(assetId)||!useBackpack.getState().entries.some(e=>e.kind==='model'&&e.id===assetId))return false;
  if(state().byAsset[assetId])return true;
  if(confirmedAdult!==true)return false;
  writeProfile(assetId,newProfile());return true;
}
export function disablePelvic(assetId:string){
  if(!selected(assetId)||!state().byAsset[assetId])return false;
  releasePelvic(assetId);usePelvic.setState(s=>({byAsset:omit(s.byAsset,assetId)}));return true;
}
/** The first explicit mount can seat an unused opening. A fitted or confirmed
 * entrance, and any placed or held rig, keep their measured reference. */
export function setPelvicAdapter(assetId:string,runtimeId:string,on:boolean){
  const {byAsset,support}=state(),p=byAsset[assetId],s=support[assetId];
  if(!selected(assetId)||!p||useBackpack.getState().live[assetId]?.runtimeId!==runtimeId||
    (on&&(!s||s.runtimeId!==runtimeId||s.kind==='missing')))return false;
  const unused=!p.entryLocked&&!p.clothingClear&&!p.clothed&&sameCalibration(p.calibration,defaultPelvicCalibration);
  const lookup=s?.surfaceFit==='pending'||s?.surfaceFit==='ready';
  const request=on&&!p.showAdapter&&!p.surfaceEntry&&lookup&&unused&&!operating(assetId);
  const surfaceEntry=request?'pending':!on&&p.surfaceEntry==='pending'?undefined:p.surfaceEntry;
  writeProfile(assetId,{...p,showAdapter:on,surfaceEntry});return true;
}

function operating(assetId:string){
  const {stand,held}=useStagePlay.getState();
  return state().active?.assetId===assetId||stand?.assetId===assetId||held?.toy==='dildo';
}

/** Consume the user's installation request from the same live actor. A rod or
 * clothing choice made while indexing settles the existing reference first. */
export function settlePelvicSurface(assetId:string,runtimeId:string,p:PelvicProfile,match:boolean){
  if(state().byAsset[assetId]!==p||p.surfaceEntry!=='pending'||!ready(assetId)||
    useBackpack.getState().live[assetId]?.runtimeId!==runtimeId)return;
  const surfaceEntry=match&&!operating(assetId)?'fitted':undefined;
  writeProfile(assetId,{...p,surfaceEntry});return surfaceEntry;
}

export function usePelvicBoneEntry(assetId:string){
  const {byAsset,active}=state(),p=byAsset[assetId];
  if(!selected(assetId)||!p?.surfaceEntry)return false;
  if(active?.assetId===assetId)park(active);
  writeProfile(assetId,{...p,surfaceEntry:undefined,entryLocked:true,clothingClear:false,clothed:false});return true;
}
export function patchPelvic(assetId:string,{calibration:edit,resetCalibration,...patch}:PelvicPatch){
  const p=state().byAsset[assetId];if(!selected(assetId)||!p)return false;
  const c=p.calibration,calibrationPatch=resetCalibration?{...defaultPelvicCalibration,manual:c.manual}:edit;
  const calibrated=calibrationPatch?calibrate(c,calibrationPatch):c;
  const calibrationChanged=!sameCalibration(c,calibrated);
  const resetFit=resetCalibration||calibrationChanged;
  if(edit&&!resetFit&&!Object.keys(patch).length)return true;

  const clothed=patch.clothingClear||resetFit?false:patch.clothed??p.clothed;
  const clothingClear=resetFit||clothed?false:patch.clothingClear??p.clothingClear;
  const geometryChanged=resetFit||p.clothingClear!==clothingClear||!!p.clothed!==!!clothed;
  const locks=resetFit||patch.clothingClear===true||patch.clothed===true;
  const clearSurface=resetFit&&!!calibrationPatch?.manual||locks&&p.surfaceEntry==='pending';
  const next:PelvicProfile={...p,calibration:calibrationChanged?calibrated:c,
    ...(locks?{entryLocked:true}:{}),...(clearSurface?{surfaceEntry:undefined}:{}),
    clothingClear,clothed,rimMode:patch.rimMode??p.rimMode,
    standAppearance:patch.standAppearance==='partner'||patch.standAppearance==='stand'?patch.standAppearance:p.standAppearance,
    container:patch.container==='vaginal'||patch.container==='fantasyUterine'?patch.container:p.container,
    speedHz:limited(patch.speedHz,p.speedHz,limits.speedHz),stroke:limited(patch.stroke,p.stroke,limits.stroke),
    replayRate:patch.replayRate===undefined?p.replayRate:limited(patch.replayRate,p.replayRate??DEFAULT_REPLAY_RATE,limits.replayRate),
    replayLoop:patch.replayLoop??p.replayLoop};
  const active=state().active;
  if(geometryChanged&&active?.assetId===assetId)park(active);
  const changedActiveTarget=active?.assetId===assetId&&next.container!==p.container;
  if(changedActiveTarget)doseCount=0;
  usePelvic.setState(s=>({
    ...profileUpdate(s,assetId,next),
    ...(changedActiveTarget&&!geometryChanged?{strokeOrder:null,strokeReceipt:s.strokeOrder?'cancelled' as const:null}:{}),
  }));
  return true;
}
export function publishPelvicSupport(assetId:string,support:PelvicSupport){
  const bag=useBackpack.getState(),live=bag.live[assetId];
  if(!live?.visible||live.runtimeId!==support.runtimeId||state().support[assetId]===support)return;
  const a=state().active;
  if(a?.assetId===assetId&&(support.kind==='missing'||a.take&&!canStartAtOpening(state().byAsset[assetId],support)))interruptPelvic(a.token);
  else if(a?.assetId===assetId&&a.mode==='standAuto'&&!canStartAtOpening(state().byAsset[assetId],support))discardPelvicDoses(a.token);
  usePelvic.setState(s=>({support:{...s.support,[assetId]:support}}));
}
/** Called only on the positive-depth frame of an opted-in solver crossing. */
export function rememberRimEntry(token:number,side:NonNullable<PelvicProfile['rimMemory']>){
  const {active:a,byAsset,support}=state();if(!a?.running||a.token!==token||blocked(a))return;
  const p=byAsset[a.assetId],s=support[a.assetId];
  if(p?.rimMode==='remember'&&!p.rimMemory&&s?.runtimeId===a.runtimeId&&canStartAtOpening(p,s))writeProfile(a.assetId,{...p,rimMemory:side});
}
/** Apply the ordinary actor material setting (including outlines/proxies).
 * It is reversible even with the motor off. Only a later scan of the actual
 * drawable can confirm clearance after changing the visible clothing. */
export function setPelvicGarmentVisible(assetId:string,materialName:string,visible:boolean){
  const live=useBackpack.getState().live[assetId],s=state().support[assetId],stage=useMmdVrStore.getState();
  if(!selected(assetId)||!state().byAsset[assetId]||s?.runtimeId!==live?.runtimeId||!s?.garmentNames?.includes(materialName)||!stage.runtimeRef||
     !stage.materialModels[live.runtimeId]?.some(m=>m.name===materialName&&m.visible!==visible))return false;
  patchPelvic(assetId,{clothingClear:false});
  stage.setMaterialVisible(live.runtimeId,materialName,visible);return true;
}
export function clearPelvicSupport(assetId:string,support:PelvicSupport){
  if(state().support[assetId]!==support)return;
  const a=state().active;if(a?.assetId===assetId)interruptPelvic(a.token);
  usePelvic.setState(s=>({support:omit(s.support,assetId)}));
}

function blocked(a:Pick<PelvicActive,'assetId'|'source'>){
  const bag=useBackpack.getState();
  return !ready(a.assetId)||!!bag.selected&&bag.selected!==a.assetId||a.source==='xr'&&useHudWorldInput.getState().blocked;
}
function resetDrive(){recorder=null;replay=null;doseCount=0;publishIn=0;seed=true;dispensed=false;lastInside=entering=false;driveSeconds=forwardEnds=0;}
function park(a:PelvicActive){
  position=outside;direction=1;resetDrive();
  usePelvic.setState({active:{...a,token:++sequence,running:false,awaitingWorld:false,position,take:undefined},sample:null,parkedSample:null,strokeOrder:null,
    strokeReceipt:state().strokeOrder?.token===a.token?'cancelled':null});
}

/** Editing can show this actor's partner at the outside starting point. A
 * parked draw never feeds a Bullet proxy, records an entry or delivers a dose. */
export function poseBlocksPelvicRig(){
  const pose=usePoseSession.getState();if(!pose.editing)return false;
  const {active:a,byAsset}=state();
  return !a||a.assetId!==pose.assetId||a.runtimeId!==pose.runtimeId||a.mode==='xrManual'||a.running||
    a.position!==outside||byAsset[a.assetId]?.standAppearance!=='partner'||useBackpack.getState().selected!==a.assetId;
}

export function parkPartnerForPose(assetId:string,runtimeId:string,token:number){
  const {active:a,byAsset}=state();
  if(!a||a.assetId!==assetId||a.runtimeId!==runtimeId||a.token!==token||a.mode==='xrManual'||a.take?.kind==='record'||
    byAsset[assetId]?.standAppearance!=='partner'||!selected(assetId)||blocked(a)||
    useBackpack.getState().live[assetId]?.runtimeId!==runtimeId||useStagePlay.getState().stand?.assetId!==assetId)return false;
  park(a);return true;
}
function dropBinding(){
  position=outside;direction=1;resetDrive();
  usePelvic.setState({active:null,sample:null,parkedSample:null,strokeOrder:null,strokeReceipt:null});
}
/** Explicit command only; neither wearing, selecting, nor calibrating takes a toy. */
export function assignPelvic(assetId:string,mode:PelvicMode,source:PelvicActive['source'],hand:Hand='right'){
  const {byAsset,support}=state(),live=useBackpack.getState().live[assetId],stage=useMmdVrStore.getState();
  if(!selected(assetId)||!byAsset[assetId]||source!==stage.presentation||blocked({assetId,source})||
    (mode==='xrManual'&&source!=='xr')||support[assetId]?.runtimeId!==live.runtimeId||support[assetId].kind==='missing')return false;
  const play=useStagePlay.getState();
  if(mode==='xrManual'){
    if(play.held?.toy!=='dildo'||play.held.hand!==hand)play.equip('dildo',hand);
    const held=useStagePlay.getState().held;if(held?.toy!=='dildo'||held.hand!==hand)return false;
  }else if(play.stand?.assetId!==assetId)play.mountStand(assetId);
  const p=state().byAsset[assetId];
  if(p&&!p.entryLocked)writeProfile(assetId,{...p,entryLocked:true,surfaceEntry:p.surfaceEntry==='pending'?undefined:p.surfaceEntry});
  park({assetId,runtimeId:live.runtimeId,mode,source,token:0,running:false,awaitingWorld:false,position:outside});return true;
}
export function startPelvic(assetId:string){
  const a=state().active,s=state().support[assetId];
  if(a?.assetId!==assetId||blocked(a)||usePoseSession.getState().editing||!s||s.runtimeId!==a.runtimeId||s.kind==='missing')return false;
  if(a.running||a.awaitingWorld)return true;
  const p=state().byAsset[assetId];if(!p||!canStartAtOpening(p,s))return false;
  const awaitingWorld=a.mode==='xrManual'&&!!useBackpack.getState().selected;
  doseCount=0;publishIn=0;
  usePelvic.setState({active:{...a,token:++sequence,awaitingWorld,running:!awaitingWorld},sample:null,parkedSample:null,strokeOrder:null,strokeReceipt:null});return true;
}
export function interruptPelvic(token:number){
  const a=state().active;
  if(a?.token!==token)return false;
  if(a.running||a.awaitingWorld||state().sample||position!==outside)park(a);
  else if(state().parkedSample)usePelvic.setState({parkedSample:null});
  return true;
}
/** User emergency stop freezes the actual rail, even mid-travel. Discard any
 * outstanding manual target and dose. A tracking/geometry interruption parks
 * instead; after either, the solver must observe a fresh entrance crossing. */
export function stopPelvic(assetId:string){
  const a=state().active;if(a?.assetId!==assetId)return false;
  if(!a.running&&!a.awaitingWorld)return true;
  freeze(a);return true;
}
function freeze(a:PelvicActive,profile?:PelvicProfile){
  resetDrive();usePelvic.setState(s=>({active:{...a,position,token:++sequence,running:false,awaitingWorld:false,take:undefined},sample:null,parkedSample:null,strokeOrder:null,strokeReceipt:s.strokeOrder?'cancelled':null,
    ...(profile&&profileUpdate(s,a.assetId,profile))}));
}
export function endPelvic(token:number){
  const a=state().active;if(a?.token!==token)return false;
  const play=useStagePlay.getState(),owner=a.mode==='xrManual'?play.held:play.stand;
  dropBinding();
  const current=useStagePlay.getState();
  if(owner&&!state().active&&owner===(a.mode==='xrManual'?current.held:current.stand))current.stow();
  return true;
}
export function releasePelvic(assetId:string){const a=state().active;return a?.assetId===assetId&&endPelvic(a.token);}

/** WebGPU operator-sheet exit: retire its undelivered commands, but leave
 * the room's stand, motor clock and crossing history with the mounted actor. */
export function leavePelvicSheet(assetId:string,runtimeId:string){
  const a=state().active;
  if(a?.source!=='xr'||a.assetId!==assetId||a.runtimeId!==runtimeId)return;
  if(a.mode==='xrManual'){
    if(!a.running||useBackpack.getState().selected)endPelvic(a.token);
  }else cancelPendingDoses();
}

export function nudgePelvic(assetId:string,deltaNormalized:number){
  const a=state().active;if(a?.assetId!==assetId||!a.running||blocked(a)||a.mode!=='standManual'||a.take?.kind==='replay'||!Number.isFinite(deltaNormalized))return false;
  usePelvic.setState({active:{...a,position:clamp(a.position+deltaNormalized,limits.position)}});return true;
}
/** Call once on the render clock, including when VMD is paused. Not wall time.
 * A gap invalidates the old token; a real stroke never catches up after a stall. */
export function advancePelvic(token:number,dtSeconds:number){
  const a=state().active;if(a?.token!==token)return outside;
  if(!a.running)return position;
  if(blocked(a)||!Number.isFinite(dtSeconds)||dtSeconds<0||dtSeconds>.25){interruptPelvic(token);return outside;}
  publishIn-=dtSeconds;dispensed=false;
  // Seed the current pose (outside on a fresh assignment) before crossing,
  // even if start and dragging the slider to its far stop share one frame.
  if(seed){seed=false;return position;}
  const dt=Math.min(.05,dtSeconds);
  if(replay){
    const p=state().byAsset[a.assetId];position=replay.next(dtSeconds,p.replayRate??DEFAULT_REPLAY_RATE,!!p.replayLoop);
  }else if(a.mode==='standManual'){
    const delta=a.position-position;
    position=Math.abs(delta)<=dt*2?a.position:position+Math.sign(delta)*dt*2;
  }else if(a.mode==='standAuto'){
    const {speedHz,stroke}=state().byAsset[a.assetId];
    driveSeconds+=dtSeconds;
    // Reflect a continuous position at the two ends. A live stroke reduction
    // retracts at the motor speed rather than snapping to the new end point.
    const distance=dt*2*speedHz*(stroke-outside);
    if(position>stroke){if(direction===1)forwardEnds++;direction=-1;position=Math.max(stroke,position-distance);}
    else{
      position+=direction*distance;
      if(position>=stroke){position=stroke-(position-stroke);direction=-1;forwardEnds++;}
      else if(position<=outside){position=outside+(outside-position);direction=1;}
    }
  }
  return position;
}

/** Never announce a take based on the target slider. Even when the motor is
 * already running, both the live rail clock AND mounted outlet must be home. */
export function startRailTechnique(assetId:string,kind:'record'|'replay'){
  const {active:a,byAsset,support,sample,parkedSample}=state(),p=byAsset[assetId];
  if(!a||a.assetId!==assetId||a.mode!=='standManual'||a.take||usePoseSession.getState().editing||!selected(assetId)||blocked(a)||!p||
    support[assetId]?.runtimeId!==a.runtimeId||!canStartAtOpening(p,support[assetId])||Math.abs(position-outside)>1e-6||!(a.running?sample:parkedSample)?.railHome||
    (kind==='replay'&&!p.technique))return false;
  // A jog from .55 to -.2 can round to -.19999999999999996. Only snap
  // this sub-micron residue after the mounted outlet also measured home.
  position=outside;resetDrive();if(kind==='record')recorder=createRailRecorder();else replay=createRailReplay(p.technique!);
  usePelvic.setState({active:{...a,position,running:true,token:++sequence,take:kind==='record'?{kind,seconds:0,canSave:false}:{kind}},sample:null,parkedSample:null});return true;
}
export function saveRailTechnique(assetId:string){
  const a=state().active;if(a?.assetId!==assetId||a.take?.kind!=='record'||!selected(assetId)||blocked(a))return false;
  const clip=recorder?.finish();if(!clip)return false;
  freeze(a,{...state().byAsset[assetId],technique:clip});return true;
}
export function clearRailTechnique(assetId:string){
  const {active:a,byAsset}=state(),p=byAsset[assetId];
  if(!selected(assetId)||!p?.technique||a?.assetId===assetId&&a.take)return false;
  writeProfile(assetId,{...p,technique:undefined});return true;
}
/** Called by the room *after* placement and admission, even when the HUD sample
 * did not change. A held slow frame can extend an observed dwell only. */
export function presentRailTechnique(token:number,dt:number,measured:number|null,atHome=false){
  const a=state().active;if(a?.token!==token||!a.take)return;
  if(a.take.kind==='record'&&recorder){
    if(!(measured===null?recorder.hold(dt):recorder.sample(dt,measured))){interruptPelvic(token);return;}
    const seconds=Math.floor(recorder.seconds()),canSave=recorder.savable();
    if(seconds!==a.take.seconds||canSave!==a.take.canSave)usePelvic.setState({active:{...a,take:{kind:'record',seconds,canSave}}});
  }else if(replay&&measured!==null&&replay.presented(atHome,!!state().byAsset[a.assetId].replayLoop))freeze(a);
}
const snapshot=(sample:PelvicSample)=>({...sample,tip:copyXYZ(sample.tip),tail:copyXYZ(sample.tail),shaft:sample.shaft?.map(copyXYZ)});
/** Idle geometry is read from the mounted mesh. It deliberately has no
 * crossing history and cannot authorize motor, aperture, physics or dosing. */
export function publishParkedSample(token:number,sample:PelvicSample){
  const a=state().active;if(a?.token!==token||a.running||a.awaitingWorld||a.mode==='xrManual')return;
  const prev=state().parkedSample;
  // The rail is rigid relative to the socket. A dancing actor should not
  // rerender every diagram merely due to floating point roundoff in that fit.
  if(prev&&prev.railHome===sample.railHome&&Math.abs(prev.radiusM-sample.radiusM)<1e-6&&Math.abs(prev.lengthM-sample.lengthM)<1e-6&&
    sample.tip.every((n,i)=>Math.abs(prev.tip[i]-n)<1e-6)&&sample.tail.every((n,i)=>Math.abs(prev.tail[i]-n)<1e-6))return;
  usePelvic.setState({parkedSample:{...snapshot(sample),atCervix:false,depth:0,outletInside:false,outletVisible:false}});
}
export function publishPelvicSample(token:number,sample:PelvicSample){
  const a=state().active;if(a?.token!==token||!a.running||blocked(a))return false;
  if(![sample.depth,sample.angleDeg,sample.radiusM,sample.lengthM].every(Number.isFinite)||!finiteXYZ(sample.tip)||!finiteXYZ(sample.tail)||
      sample.shaft&&!sample.shaft.every(finiteXYZ)){interruptPelvic(token);return false;}
  const prev=state().sample;
  if(prev&&publishIn>0&&prev.railHome===sample.railHome&&prev.exteriorOrderReady===sample.exteriorOrderReady&&prev.outletInside===sample.outletInside&&prev.outletVisible===sample.outletVisible&&prev.exteriorCovered===sample.exteriorCovered&&prev.atCervix===sample.atCervix&&prev.aligned===sample.aligned)return true;
  publishIn=.1;
  usePelvic.setState({active:a.mode==='standAuto'&&a.position!==position?{...a,position}:a,sample:snapshot(sample)});return true;
}

export function requestPelvicDose(assetId:string,target:PelvicDoseTarget,token=state().active?.token){
  const {active:a,sample,byAsset}=state();
  if(a?.assetId!==assetId||a.token!==token||!a.running||a.mode==='xrManual'||!selected(assetId)||blocked(a)||!sample)return false;
  if(a.mode==='standAuto'&&(state().strokeOrder||doseCount))return false;
  if(target==='external'?sample.outletInside||!sample.outletVisible:!sample.outletInside)return false;
  // An explicit change before the delivery frame retires the old target's
  // pending doses; those units must never be delivered to the new site.
  if(doseTarget!==target)doseCount=0;
  doseTarget=target;doseCount++;
  const p=byAsset[assetId];if(target!=='external'&&p.container!==target)writeProfile(assetId,{...p,container:target});
  return true;
}
/** One gesture requests one named destination for at most one motor cycle.
 * Outside waits through valid inside motion; only the delivery frame can emit. */
export function requestStrokeDose(assetId:string,token:number,target:PelvicDoseTarget){
  const {active:a,byAsset,support,strokeOrder,sample}=state(),p=byAsset[assetId];
  if(!a||a.token!==token||a.assetId!==assetId||a.mode!=='standAuto'||!a.running||blocked(a)||!selected(assetId)||
    !p||!canStartAtOpening(p,support[assetId])||strokeOrder||doseCount)return false;
  if(target==='external'&&(!sample?.exteriorOrderReady||exteriorExposureBlock(p,support[assetId])))return false;
  const ttl=1/p.speedHz+.12;
  usePelvic.setState(s=>({
    strokeOrder:{id:++sequence,token,target,phase:target!=='external'&&lastInside?'dispatched':'waiting',
      deadline:performance.now()+1000*ttl,driveDeadline:driveSeconds+ttl,lastEnd:forwardEnds},
    strokeReceipt:null,
    ...(target!=='external'&&p.container!==target?profileUpdate(s,assetId,{...p,container:target}):{}),
  }));
  return true;
}
export function cancelStrokeDose(id:number){if(state().strokeOrder?.id!==id)return false;settleOrder('cancelled');return true;}
function cancelPendingDoses(){doseCount=0;settleOrder('cancelled');}
export function discardPelvicDoses(token:number,poseHeld=false){if(state().active?.token===token){if(!poseHeld)lastInside=entering=false;cancelPendingDoses();}}
type DoseOutlet=Pick<PelvicContact,'outletInside'|'outletVisible'>&{
  motion?:ContactMotion|null;continuous?:boolean;outletLocal?:PelvicContact['outletLocal'];
};
// A continuous rail can spend a frame exactly on the entrance plane, where
// neither destination is valid. A lost or buried outlet must not wait for recovery.
export function tracksExteriorOrder(outlet:DoseOutlet){
  return !!outlet.continuous&&(outlet.outletInside||outlet.outletVisible||!!outlet.outletLocal&&Math.abs(outlet.outletLocal.z)<=1e-6);
}
/** One post-pose invocation per frame. The input is the solver's CURRENT outlet,
 * never the visual readout, target depth, or the selected model's last dose. */
export function consumePelvicDose(token:number,outlet:DoseOutlet,gripStart=false):'none'|'internal'|'external'{
  const a=state().active;
  if(a?.token!==token||!a.running||blocked(a)||dispensed)return 'none';
  if(a.mode==='standAuto'){
    lastInside=outlet.outletInside;
    // A valid crossing can land exactly on the plane, then acquire usable
    // depth on a subsequent frame. The player may click between those two.
    const atEntry=outlet.motion==='enter'||entering&&outlet.motion==='inside';
    entering=atEntry&&!lastInside;
    const {strokeOrder:q,byAsset,support}=state();
    if(q){
      const p=byAsset[a.assetId];
      if(q.token!==token||!canStartAtOpening(p,support[a.assetId])){settleOrder('cancelled');return 'none';}
      if(performance.now()>=q.deadline||driveSeconds>=q.driveDeadline){settleOrder('expired');return 'none';}
      if(q.target==='external'){
        if(exteriorExposureBlock(p,support[a.assetId])||!tracksExteriorOrder(outlet)){settleOrder('cancelled');return 'none';}
        if(outlet.outletInside||!outlet.outletVisible)return 'none';
        dispensed=true;settleOrder('deliveredOutside');return 'external';
      }
      if(q.target!==p.container){settleOrder('cancelled');return 'none';}
      if(!outlet.outletInside||(q.phase==='waiting'&&!atEntry)){
        if(q.phase==='dispatched'||forwardEnds!==q.lastEnd)settleOrder('missed');
        return 'none';
      }
      // Transfer the intent to the ordinary one-dose delivery path *now*,
      // using this very frame's measured outlet. No queued future delivery.
      doseTarget=q.target;doseCount=1;
    }
  }
  if(a.mode==='xrManual'){if(!gripStart||useBackpack.getState().selected)return 'none';}
  else {
    if(!doseCount)return 'none';doseCount--;
    // The named button requests one particular destination. A crossing,
    // withdrawal or loss between the click and render must not reroute it.
    if(doseTarget==='external'?outlet.outletInside||!outlet.outletVisible:!outlet.outletInside||doseTarget!==state().byAsset[a.assetId].container){doseCount=0;return 'none';}
  }
  dispensed=true;
  if(!outlet.outletInside){
    if(outlet.outletVisible)return 'external';
    doseCount=0;return 'none'; // No pending request from an unverified frame can fire on recovery.
  }
  const p=state().byAsset[a.assetId],k=p.container,amount=Math.min(limits.dose,p.capacity[k]-p.fluid[k]);
  const next={...p,fluid:{...p.fluid,[k]:p.fluid[k]+amount},overflow:p.overflow+(limits.dose-amount)};
  if(amount>0)recordInternalDose(a.assetId,amount,k);
  usePelvic.setState(s=>({
    ...profileUpdate(s,a.assetId,next),...(s.strokeOrder?{strokeOrder:null,strokeReceipt:'delivered' as const}:{}),
  }));
  return 'internal';
}
function editableLedger(assetId:string,target:PelvicContainer){
  const p=state().byAsset[assetId];
  return p&&selected(assetId)&&typeof p.fluid[target]==='number'?p:null;
}
export function setPelvicCapacity(assetId:string,target:PelvicContainer,capacity:number){
  const p=editableLedger(assetId,target);if(!p||!Number.isFinite(capacity))return false;
  const previous=p.fluid[target],max=clamp(capacity,limits.capacity),kept=Math.min(previous,max);
  writeProfile(assetId,{...p,fluid:{...p.fluid,[target]:kept},capacity:{...p.capacity,[target]:max},
    overflow:p.overflow+(previous-kept)});
  return true;
}
export function drainPelvic(assetId:string,target:PelvicContainer,units:number=limits.dose){
  const p=editableLedger(assetId,target);if(!p||!Number.isFinite(units)||units<=0)return false;
  const amount=Math.min(p.fluid[target],units);if(!amount)return false;
  writeProfile(assetId,{...p,fluid:{...p.fluid,[target]:p.fluid[target]-amount},drained:p.drained+amount});
  return true;
}
export function clearPelvicFluid(assetId:string,target:PelvicContainer){
  const p=editableLedger(assetId,target);if(!p)return false;
  writeProfile(assetId,{...p,fluid:{...p.fluid,[target]:0}});return true;
}

useStagePlay.subscribe((s,p)=>{
  const a=state().active;if(a&&(a.mode==='xrManual'?s.held!==p.held:s.stand!==p.stand))dropBinding();
});
// Reopening an already-held pose reuses its solver. A rapid edit/return can
// happen between two draws; cancel the old stroke at entry, even in that case.
usePoseSession.subscribe((s,p)=>{
  if(s.editing&&(!p.editing||s.runtimeId!==p.runtimeId||s.assetId!==p.assetId)){
    const a=state().active;if(a)interruptPelvic(a.token);
  }
});
useHudWorldInput.subscribe((s,p)=>{const a=state().active;if(a?.source==='xr'&&s.blocked&&!p.blocked)interruptPelvic(a.token);});
useMmdVrStore.subscribe((s,p)=>{
  const a=state().active;
  if(s.prefs.scenery!==p.prefs.scenery||s.entryEpoch!==p.entryEpoch||p.overlayOpen&&!s.overlayOpen||s.presentation!==p.presentation){
    if(a)endPelvic(a.token);if(Object.keys(state().support).length)usePelvic.setState({support:{}});
  }else if(a&&(s.assetLoad.running||s.physicsBusy||s.physicsFatal||s.seekEpoch!==p.seekEpoch))interruptPelvic(a.token);
});
useBackpack.subscribe((b,p)=>{
  const a=state().active;
  if(a){
    const live=b.live[a.assetId];
    const selectionChanged=b.selected!==p.selected;
    if(!live?.visible||live.runtimeId!==a.runtimeId||b.entries!==p.entries&&!b.entries.some(e=>e.id===a.assetId&&e.kind==='model')||
      isWebgpuStageSession()&&selectionChanged&&b.selected&&b.selected!==a.assetId)endPelvic(a.token);
    else if(b.busy||b.draft||selectionChanged&&b.selected&&(b.selected!==a.assetId||a.mode==='xrManual'))interruptPelvic(a.token);
    else if(a.awaitingWorld&&!b.selected&&p.selected===a.assetId&&!blocked(a))usePelvic.setState({active:{...a,awaitingWorld:false,running:true}});
    else if(selectionChanged&&!b.selected){
      if(isWebgpuStageSession())leavePelvicSheet(a.assetId,a.runtimeId);
      else if(state().strokeOrder?.target==='external')settleOrder('cancelled');
    }
  }
  const s=state();let profiles=s.byAsset,support=s.support;
  if(b.entries!==p.entries){
    const ids=new Set(b.entries.filter(e=>e.kind==='model').map(e=>e.id));
    for(const id of Object.keys(profiles))if(!ids.has(id))profiles=omit(profiles,id);
  }
  if(b.live!==p.live||b.entries!==p.entries){
    for(const [id,live] of Object.entries(support))if(!b.live[id]?.visible||b.live[id].runtimeId!==live.runtimeId||!b.entries.some(e=>e.id===id&&e.kind==='model'))support=omit(support,id);
  }
  if(profiles!==s.byAsset||support!==s.support)usePelvic.setState({byAsset:profiles,support});
});
