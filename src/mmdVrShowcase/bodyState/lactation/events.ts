/** Invalidate a room's existing effect when its owning actor settings change. */
type Listener = (assetId:string)=>void;
const listeners = new Set<Listener>();
export function subscribeMilkClear(listener:Listener) {
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
export function clearMilkEffects(assetId:string) {
  for(const receive of listeners)receive(assetId);
}
