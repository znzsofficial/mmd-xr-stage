import {WebGPURenderer} from 'three/webgpu';

// The qualification page can open many *sessions*, but needs just one healthy
// XR-compatible renderer/device. Only the idle renderer crosses that boundary.
// Each session still creates a new root, store, projection layer and actors.
let idle, latestLease=0;
const leases=new WeakMap();
function forget(){
  const r=idle;idle=undefined;window.removeEventListener('pagehide',forget);
  if(r)void r.dispose().catch(()=>{});
}
export async function takeFloorRenderer(antialias){
  const lease=++latestLease;
  let renderer=idle;
  idle=undefined;window.removeEventListener('pagehide',forget);
  // MSAA is chosen when this device/renderer is constructed.
  if(renderer && (renderer.samples>1)!==antialias){await renderer.dispose();renderer=undefined;}
  renderer??=new WebGPURenderer({antialias});
  leases.set(renderer,lease);
  return renderer;
}

// r187's WebGPU path omits scaleFactor when it calls createProjectionLayer.
// Supply only the missing init member on THIS manager's initial binding call;
// Three still creates, owns, and retires the single layer and real binding.
export async function bindFloorSession(xr,session,scaleFactor){
  if(scaleFactor==null)return xr.setSession(session);
  const getBinding=xr.getWebGPUBinding;
  xr.getWebGPUBinding=function(){
    xr.getWebGPUBinding=getBinding;
    const binding=getBinding.call(xr);
    return {getPreferredColorFormat:()=>binding.getPreferredColorFormat(),
      createProjectionLayer:init=>binding.createProjectionLayer({...init,scaleFactor})};
  };
  try{return await xr.setSession(session);}finally{xr.getWebGPUBinding=getBinding;}
}

export function requestFloorDisplay(session,profile,requested){
  // Unsupported layers return null or omit fixedFoveation. Assigning to a
  // missing property would create an expando that then *looks* supported.
  try{
    const layer=session.renderState.layers?.[0];
    if(requested.foveation!==null && Number.isFinite(layer?.fixedFoveation))layer.fixedFoveation=requested.foveation;
  }catch{/* optional device hint */}
  try{
    const rates=Array.from(session.supportedFrameRates??[]).sort((a,b)=>a-b);
    if(!rates.length || !session.updateTargetFrameRate)return;
    const policy=profile.frameRate;
    const rate=typeof policy==='function'?policy(rates):policy && rates[Math.ceil((rates.length-1)*(policy==='high'?1:policy==='mid'?.5:0))];
    if(rate && rate!==session.frameRate)void session.updateTargetFrameRate(rate).catch(()=>{});
  }catch{/* the actual rate is reported independently */}
}

export function stopFloorAnimation(renderer){
  if(!renderer?.hasInitialized())return;
  renderer._animation.setAnimationLoop(null);
  renderer.xr._currentAnimationLoop=null;
  renderer._animation.stop();
}

export async function returnFloorRenderer(renderer,reusable){
  try{
    // Never let a late retirement replace the renderer of a newer entry.
    if(!reusable || leases.get(renderer)!==latestLease || !renderer.hasInitialized() || !renderer.backend.isWebGPUBackend ||
        renderer.xr.getSession() || renderer.xr.isPresenting)return;
    // XRManager restores the window RAF and retains its reference space in r187.
    // An idle renderer keeps neither a ticking loop nor a reference to the room.
    stopFloorAnimation(renderer);
    renderer.xr._referenceSpace=null;
    renderer.xr._xrFrame=null;
    renderer.xr.setReferenceSpace(null);
    renderer.xr.getCamera().removeFromParent();
    renderer.onError=()=>{};
    renderer.onDeviceLost=()=>{if(idle===renderer)forget();};
    window.addEventListener('pagehide',forget,{once:true});
    idle=renderer;
  }finally{
    if(idle!==renderer){
      renderer.onError=renderer.onDeviceLost=()=>{};
      await renderer.dispose();
    }
  }
}
