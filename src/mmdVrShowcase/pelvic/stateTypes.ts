import type { PelvicCalibration, PelvicXYZ } from './contract';
import type {RailTechnique} from './railTechnique';
import type {RimMode} from './vulvaForm';

const railPosition=[-.2,1] as const;
export const PELVIC_LIMITS = {
  offsetM:[-.5,.5], pitchDeg:[-90,90], yawDeg:[-180,180], radiusM:[.008,.08], lengthM:[.035,.20],
  unitsPerMeter:[.01,10000], speedHz:[.1,2], stroke:[.05,railPosition[1]], position:railPosition, replayRate:[.5,2], capacity:[1,100], dose:1,
} as const;
export const DEFAULT_REPLAY_RATE = 1;

/** Relative game units, not physiological measurements. Each bottle has its own
 * balance and capacity. Switching the section being simulated never moves liquid. */
export type PelvicContainer = 'vaginal'|'fantasyUterine';
export type PelvicDoseTarget = PelvicContainer|'external';
export type PelvicMode = 'xrManual'|'standManual'|'standAuto';
export type StandAppearance = 'stand'|'partner';
export type PelvicProfile = {
  /** A clothed session never confirms a visibly exposed opening. Both choices
   * belong to this fit and are cleared when its calibration changes. */
  calibration:PelvicCalibration; clothingClear:boolean; clothed?:boolean; container:PelvicContainer;
  apertureMorph?:string|null;
  /** Actor-local mount choice, independent of calibration and outlet exposure. */
  showAdapter:boolean;
  /** Only a mount on an unused calibration can request a new entrance. */
  surfaceEntry?:'pending'|'fitted';
  entryLocked?:true;
  /** Per-actor rail presentation. Older profiles use the mechanical stand. */
  standAppearance?:StandAppearance;
  /** A chosen game event, local to this backpack actor. No medical meaning. */
  rimMode?:RimMode; rimMemory?:'left'|'right'|'center';
  /** Auto from the mounted face by default; null turns actor response off. */
  responseMorph?:string|null;
  fluid:Record<PelvicContainer,number>; capacity:Record<PelvicContainer,number>;
  overflow:number; drained:number; speedHz:number; stroke:number;
  technique?:RailTechnique; replayRate?:number; replayLoop?:boolean;
};
export type PelvicPatch = Partial<Pick<PelvicProfile,'clothingClear'|'clothed'|'container'|'speedHz'|'stroke'|'replayRate'|'replayLoop'|'rimMode'|'standAppearance'>> & {
  calibration?:Partial<PelvicCalibration>;
  resetCalibration?:true;
};
export type PelvicActive = {
  assetId:string; runtimeId:string; mode:PelvicMode; source:'screen'|'xr';
  token:number; running:boolean; awaitingWorld:boolean; position:number;
  take?:{kind:'record';seconds:number;canSave:boolean}|{kind:'replay'};
};
/** UI evidence in calibrated local WORLD metres; +Z outward. Null sample means
 * no current geometry, never a nozzle implied by a slider or a saved depth. */
export type PelvicSample = {
  depth:number; outletInside:boolean; outletVisible?:boolean; exteriorCovered?:boolean; aligned:boolean; atCervix:boolean;
  /** A continuous, aligned motor pose can accept a one-shot order. Only a fresh exterior frame can deliver it. */
  exteriorOrderReady?:boolean;
  tip:PelvicXYZ; tail:PelvicXYZ; shaft?:readonly PelvicXYZ[]; angleDeg:number; radiusM:number; lengthM:number;
  /** A measured, fully retracted stand, not the slider target or an admission flag. */
  railHome?:boolean;
};
export type PelvicSupport = {
  runtimeId:string; kind:'bones'|'manual'|'missing'; anchorName:string;
  obstruction?:'garment'|'unverified'; manualSeed?:NonNullable<PelvicCalibration['manual']>;
  surfaceFit?:'pending'|'ready'|'unavailable';
  /** Named garment layers on this drawable; blockerName requires a current triangle hit. */
  garmentNames?:readonly string[]; blockerName?:string;
  responseMorphs?:readonly string[];
};

export function canStartAtOpening(p:PelvicProfile,s:PelvicSupport|undefined){
  return !!s&&s.kind!=='missing'&&(!!p.clothed||p.clothingClear&&!s.obstruction);
}

export function exteriorExposureBlock(p:PelvicProfile,s:PelvicSupport|undefined){
  if(s?.obstruction==='garment')return 'garment';
  if(p.clothed)return 'clothed';
  if(!p.clothingClear||!s||s.kind==='missing'||s.obstruction)return 'unconfirmed';
  return null;
}
