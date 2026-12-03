import type {PelvicActive, PelvicSample} from './stateTypes';

export type PelvicActor = Pick<PelvicActive,'assetId'|'runtimeId'>;
type Samples = {active:PelvicActive|null; sample:PelvicSample|null; parkedSample:PelvicSample|null};

export function actorBinding({active}:Pick<Samples,'active'>,assetId:string,runtimeId:string){
  return active?.assetId===assetId&&active.runtimeId===runtimeId?active:null;
}

export function actorRodSample(s:Samples,assetId:string,runtimeId:string){
  const active=actorBinding(s,assetId,runtimeId);
  if(!active)return null;
  return active.running?s.sample:s.parkedSample;
}
