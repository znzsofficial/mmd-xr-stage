import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {requestFloorDisplay,returnFloorRenderer,takeFloorRenderer} from '../../../scripts/webgpu-actor/floorRenderer.js';

const Renderer=vi.hoisted(()=>class {
  samples:number;
  constructor({antialias}:{antialias:boolean}){this.samples=antialias?4:0;}
  hasInitialized=()=>true;
  backend={isWebGPUBackend:true};
  _animation={setAnimationLoop:vi.fn(),stop:vi.fn()};
  camera={removeFromParent:vi.fn()};
  xr={getSession:()=>null,isPresenting:false,_referenceSpace:{},_xrFrame:{},_currentAnimationLoop:()=>{},
    setReferenceSpace:vi.fn(),getCamera:()=>this.camera};
  dispose=vi.fn(async()=>{});
});
vi.mock('three/webgpu',()=>({WebGPURenderer:Renderer}));

function mockRenderer(renderer: Awaited<ReturnType<typeof takeFloorRenderer>>) {
  expect(renderer).toBeInstanceOf(Renderer);
  return renderer as unknown as InstanceType<typeof Renderer>;
}

beforeEach(()=>vi.stubGlobal('window',new EventTarget()));
afterEach(()=>{window.dispatchEvent(new Event('pagehide'));vi.unstubAllGlobals();});

it('parks only a quiescent renderer from the latest lease and discards a late or still-presenting one',async()=>{
  const old=await takeFloorRenderer(true),current=await takeFloorRenderer(true);
  await returnFloorRenderer(current,true);await returnFloorRenderer(old,true);
  expect(old.dispose).toHaveBeenCalledOnce();expect(current.dispose).not.toHaveBeenCalled();
  expect(mockRenderer(current)._animation.stop).toHaveBeenCalledOnce();
  expect(mockRenderer(current)._animation.setAnimationLoop).toHaveBeenCalledExactlyOnceWith(null);
  expect(current.xr).toMatchObject({_referenceSpace:null,_xrFrame:null,_currentAnimationLoop:null});
  expect(current.xr.setReferenceSpace).toHaveBeenCalledExactlyOnceWith(null);
  expect(mockRenderer(current).camera.removeFromParent).toHaveBeenCalledOnce();
  const reused=await takeFloorRenderer(true);
  expect(reused).toBe(current);
  // r187 can resume the manager for an already-ended XRSession if its bind
  // promise settles after end. The renderer itself must still be discarded.
  mockRenderer(reused).xr.isPresenting=true;
  await returnFloorRenderer(reused,true);
  expect(reused.dispose).toHaveBeenCalledOnce();
  const fresh=await takeFloorRenderer(true);
  try{expect(fresh).not.toBe(reused);}finally{await returnFloorRenderer(fresh,false);}
});

it('disposes a renderer when it cannot be parked safely',async()=>{
  const renderer=await takeFloorRenderer(false);
  mockRenderer(renderer).xr.setReferenceSpace.mockImplementation(()=>{throw Error('Cannot clear reference space');});
  await expect(returnFloorRenderer(renderer,true)).rejects.toThrow('Cannot clear reference space');
  expect(renderer.dispose).toHaveBeenCalledOnce();
});

it('does not manufacture a foveation reading or block one quality hint on failure of another',()=>{
  const profile={frameRate:'high'},requested={foveation:0};
  const layer={},updateTargetFrameRate=vi.fn(async()=>{});
  const session={renderState:{layers:[layer]},supportedFrameRates:[72,90],frameRate:72,updateTargetFrameRate};
  requestFloorDisplay(session,profile,requested);
  expect(layer).not.toHaveProperty('fixedFoveation');
  expect(updateTargetFrameRate).toHaveBeenCalledExactlyOnceWith(90);
  Object.defineProperty(layer,'fixedFoveation',{get:()=>{throw Error('missing device reading');}});
  expect(()=>requestFloorDisplay(session,profile,requested)).not.toThrow();
  expect(updateTargetFrameRate).toHaveBeenCalledTimes(2);
});
