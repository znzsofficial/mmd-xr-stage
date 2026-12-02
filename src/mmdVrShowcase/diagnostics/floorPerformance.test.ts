import {expect,it} from 'vitest';
// @ts-expect-error WebGPU renderer modules live outside the WebGL entry graph.
import {recordFloorPerformance} from '../../../scripts/webgpu-actor/floorPerformance.js';
import {useMmdVrStore} from '../mmdVrStore';
import {useRenderDiagnostics} from './renderDiagnostics';
import {beginPerformanceAttempt,useLastPerformanceReport} from './performanceReport';

it('reports mounted assets, visible actor modes and actual WebGPU samples independently of entry hints',()=>{
  const prior=useMmdVrStore.getState(),requested={frameRate:'120 Hz',antialias:true,framebufferScale:.85,foveation:1};
  const recording=recordFloorPerformance(0,requested);
  const texture={},output={texture:{}};
  const colors={msaaTextures:[{sampleCount:4},{sampleCount:4}],texture:{sampleCount:1}};
  const renderer={needsFrameBufferTarget:true,_frameBufferTargets:new Map([[output,{texture}]]),getOutputRenderTarget:()=>output,
    backend:{has:(t:object)=>t===texture,get:()=>colors},xr:{getCamera:()=>({cameras:[{viewport:{z:386,w:384}},{viewport:{z:386,w:384}}]})},
    info:{render:{drawCalls:45,triangles:1200},memory:{textures:10,geometries:5}},shadowMap:{enabled:true}};
  const layer={textureWidth:400,textureHeight:400};
  const frame={session:{renderState:{layers:[layer]},frameRate:72}},views=[{eye:'left'},{eye:'right'}];
  const actors=[{id:'A',mode:'gpu',style:'endfield',visible:true},{id:'B',mode:'bullet',style:'mmd',visible:true}];
  const backend={status:{actors}};
  const live=actors.map(a=>({...a,name:a.id,scale:1,rotationY:0}));
  const draw=(time:number,mounted:typeof backend|null,gpuPasses?:object)=>{
    const cadence=recording.frame(time,frame.session);
    recording.draw(time,frame,views,renderer,mounted,'floor',cadence,gpuPasses);
    return cadence;
  };
  try{
    useMmdVrStore.setState({models:live,modelCount:2,objects:[{...live[0],id:'chair'}],prefs:{...prior.prefs,scenery:'liveHouse'}});
    recording.begin();draw(1,null);
    const gpuPasses={status:'pending',stereoSceneMs:null as number|null};
    expect(draw(600,null)).toBeNull();
    expect(draw(1100,backend,gpuPasses)).toMatchObject({refreshRate:72,frameIntervalMs:549.5});
    expect(useRenderDiagnostics.getState().current).toMatchObject({requested,refreshRate:72,width:400,height:400,foveation:null,targetSamples:4,
      layerAntialias:null,contextAntialias:null});
    actors[0].visible=false;live[0].visible=false;colors.msaaTextures[0].sampleCount=1;
    // A pending repair may already own an attachment before the room publishes it.
    actors.push({id:'pending',mode:'gpu',style:'endfield',visible:true});
    draw(2300,backend);
    Object.assign(gpuPasses,{status:'read',stereoSceneMs:2.4}); // late map belongs to the earlier mixed cast
    expect(useRenderDiagnostics.getState().current?.targetSamples).toBeNull();
    actors[1].visible=false;live[1].visible=false;draw(3400,backend);
    recording.finish();const report=useLastPerformanceReport.getState().report!;
    expect(report).not.toHaveProperty('webgpuFirstUse');
    expect(report.eyeViewports.map(v=>[v.width,v.height])).toEqual([[386,384],[386,384]]);
    expect(report.windows.filter(w=>w.gpuPasses)).toEqual([expect.objectContaining({gpuFrameTimeMs:1100,actorStyle:'mixed',gpuPasses})]);
    expect(report.windows.map(w=>[w.scenery,w.models,w.objects,w.liveHouse,w.actorStyle,w.clothMode])).toEqual([
      ['floor',0,0,false,undefined,undefined],['liveHouse',2,1,true,'mixed','mixed'],
      ['liveHouse',2,1,true,'mmd','bullet'],['liveHouse',2,1,true,undefined,undefined],
    ]);
    recording.interrupt();expect(useRenderDiagnostics.getState().current).toBeNull();
    const next=recordFloorPerformance(5000,requested);
    try {
      next.begin();expect(useLastPerformanceReport.getState().report).toBeNull();
      for(const time of [5010,5030])next.draw(time,frame,views,renderer,null,'floor',next.frame(time,frame.session));
      const events=[{kind:'entry',startMs:0,toStereoSubmitWallMs:10,maxTrackedIntervalMs:20,threePipelineRequests:2,threePipelineCallWallMs:1}];
      next.finish({snapshot:()=>events});expect(useLastPerformanceReport.getState().report?.webgpuFirstUse).toEqual(events);
    } finally {next.dispose();}
  }finally{recording.dispose();beginPerformanceAttempt('webgpu');useMmdVrStore.setState(prior);}
});

it('leaves unavailable or throwing display reads blank and continues sampling',()=>{
  const requested={frameRate:'120 Hz',antialias:true,framebufferScale:1,foveation:0};
  const recording=recordFloorPerformance(0,requested);
  const unavailable=()=>{throw Error('display data unavailable');};
  const layer={textureWidth:400,get textureHeight(){return unavailable();},get fixedFoveation(){return unavailable();}};
  const session={renderState:{layers:[layer]},frameRate:72};
  const texture={},output={texture},views=[{eye:'left'},{eye:'right'}];
  const renderer={getOutputRenderTarget:()=>output,needsFrameBufferTarget:true,
    backend:{has:()=>true,get:()=>({texture:{sampleCount:1}})},xr:{getCamera:unavailable},info:{render:{},memory:{}},shadowMap:{enabled:false}};
  const draw=(time:number)=>recording.draw(time,{session},views,renderer,null,'floor',recording.frame(time,session));
  try{
    recording.begin();draw(100);
    expect(useRenderDiagnostics.getState().current).toMatchObject({width:400,height:null,foveation:null,targetSamples:null});
    Object.defineProperties(renderer,{
      _frameBufferTargets:{get:unavailable,configurable:true},
      getOutputRenderTarget:{value:unavailable,configurable:true},
    });
    Object.defineProperty(session,'frameRate',{get:unavailable,configurable:true});
    draw(1200);
    expect(useRenderDiagnostics.getState().current).toMatchObject({refreshRate:null,targetSamples:null});
    Object.defineProperty(renderer,'getOutputRenderTarget',{value:()=>output});
    draw(2300); // projection still has 1x; the conversion target read failed
    expect(useRenderDiagnostics.getState().current?.targetSamples).toBeNull();
    renderer.needsFrameBufferTarget=false;
    draw(3400);
    expect(useRenderDiagnostics.getState().current?.targetSamples).toBe(1);
    recording.finish();
    expect(useLastPerformanceReport.getState().report).toMatchObject({intervalCount:3,eyeViewports:[],reportedRefreshRates:{}});
  }finally{recording.dispose();beginPerformanceAttempt('webgpu');}
});
