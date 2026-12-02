import {beginPerformanceAttempt,createPerformanceRecording,publishPerformanceReport} from '../../src/mmdVrShowcase/diagnostics/performanceReport';
import {useMmdVrStore} from '../../src/mmdVrShowcase/mmdVrStore';
import {useBackpack} from '../../src/mmdVrShowcase/backpack/store';
import {readReportedXrRate,useRenderDiagnostics} from '../../src/mmdVrShowcase/diagnostics/renderDiagnostics';
import {runtimeTiming} from '../../src/mmdVrShowcase/diagnostics/runtimeTiming';
import {readR187SceneSamples} from './r187ProjectionOutput.js';

function optional(read){
  try{return read()??null;}catch{return null;}
}
function displayNumber(read,positive=false){
  const value=optional(read);
  return Number.isFinite(value) && (!positive || value>0) ? value : null;
}

function sharedValue(actors,key){
  const first=actors[0]?.[key];
  return actors.every(actor=>actor[key]===first)?first:'mixed';
}

// Read the native clock before Fiber advances, then sample the display after
// the tracked draw. Never take another subimage or use the room's physics dt.
export function recordFloorPerformance(started,requested) {
  const recording=createPerformanceRecording(requested,started,'webgpu');
  let lastPublished;
  function clearPublished(){
    if(lastPublished && useRenderDiagnostics.getState().current===lastPublished){
      useRenderDiagnostics.getState().set(null);runtimeTiming.readAndReset();
    }
    lastPublished=undefined;
  }
  return {
    begin(){beginPerformanceAttempt('webgpu');runtimeTiming.readAndReset();},
    frame(time,session){
      const refreshRate=readReportedXrRate(session),cadence=recording.frame(time,refreshRate);
      return cadence && {...cadence,refreshRate};
    },
    draw(time,frame,views,renderer,backend,entryRoom,cadence,gpuPasses) {
      const state=useMmdVrStore.getState();
      const scenery=backend?state.prefs.scenery:entryRoom;
      const models=backend?state.models.length:0,objects=backend?state.objects.length:0;
      recording.scene(scenery);
      recording.startupFrame(!state.assetLoad.running && models+objects>0);
      if(backend)recording.placementFrame(useBackpack.getState().lastCompletedPlacement);
      if(!cadence)return;
      try{recording.eyes(views,renderer.xr.getCamera().cameras);}catch{recording.eyes(views,[]);}
      const layer=optional(()=>frame.session.renderState.layers?.[0]),cost=runtimeTiming.readAndReset();
      const visible=backend?state.models.filter(m=>m.visible):[];
      const attached=backend?.status.actors??[];
      const styles=visible.map(m=>attached.find(a=>a.id===m.id&&a.visible));
      const data={requested,active:true,...cadence,
        layer:layer?'projection':'unknown',width:displayNumber(()=>layer?.textureWidth,true),height:displayNumber(()=>layer?.textureHeight,true),
        layerAntialias:null,targetSamples:layer?readR187SceneSamples(renderer):null,contextAntialias:null,
        foveation:displayNumber(()=>layer?.fixedFoveation),
        drawCalls:renderer.info?.render?.drawCalls??null,triangles:renderer.info?.render?.triangles??null,
        textures:renderer.info?.memory?.textures??null,geometries:renderer.info?.memory?.geometries??null,modelUpdateCpuMs:cost?.mean??null,modelUpdateCpuMaxMs:cost?.max??null,
        ...(cost?.physicsPoseWork && {physicsPoseWork:cost.physicsPoseWork}),...(cost?.bulletStepWork && {bulletStepWork:cost.bulletStepWork}),
        ...(cost?.controllerHapticWork && {controllerHapticWork:cost.controllerHapticWork}),
        ...(cost?.skirtWork && {skirtWork:cost.skirtWork})};
      useRenderDiagnostics.getState().set(lastPublished=data);
      recording.sample(data,{scenery,models,objects,physics:!!backend&&state.physicsEnabled,playing:!!backend&&state.playing,
        liveHouse:scenery==='liveHouse',shadows:renderer.shadowMap.enabled,...(gpuPasses && {gpuPasses,gpuFrameTimeMs:time}),
        ...(styles.length>0&&styles.every(Boolean)&&{actorStyle:sharedValue(styles,'style'),clothMode:sharedValue(styles,'mode')})});
    },
    interrupt(){
      recording.interrupt();clearPublished();
    },
    finish(firstUse){const report=recording.finish();if(report)publishPerformanceReport(firstUse?{...report,webgpuFirstUse:firstUse.snapshot()}:report);},
    dispose:clearPublished,
  };
}
