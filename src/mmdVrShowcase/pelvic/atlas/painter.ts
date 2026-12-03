import {useLanguageStore} from '../../../languageStore';
import {eggsFor,useConception} from '../../bodyState/reproduction/store';
import {REFERENCE_TISSUE as tissue} from '../../bodyState/data';
import {createPictureClock,PICTURE_END,RESULT_REVEAL_SECONDS} from '../../bodyState/reproduction/pictureClock';
import type {EggReplay} from '../../bodyState/reproduction/eggReplay';
import {actorBinding,actorRodSample,type PelvicActor} from '../actorSamples';
import {usePelvic,type PelvicSample} from '../store';
import {drawPelvicSection,sectionLayout,SECTION_W as W,SECTION_H as H} from '../sectionPaint';
import {outletLabel,outletObservation} from '../sectionProjection';
import type {OrganArtOptions} from './organArt';
import {organOutput} from './organOutput';
import {entryLettering} from './entryLettering';
import {readAtlasView,useAtlasSettings,type AtlasMode,type AtlasView} from './view';
import {visibleRim} from '../vulvaForm';
import {exteriorViewport} from './exteriorViewport';

export type AtlasActor=PelvicActor;
export type ObservationAtlasPart=OrganArtOptions['focus'];
export type AtlasScope='pelvic'|ObservationAtlasPart;

// The focused canal now animates the measured impression, not a periodic
// wave. Stationary sampling still refreshes the store at 10 Hz; it must not
// cause a worker raster or a headset texture upload by itself.
function sameCanalPose(a:PelvicSample,b:PelvicSample,exterior=false){
  if(a.lengthM!==b.lengthM||a.radiusM!==b.radiusM||a.outletInside!==b.outletInside||outletObservation(a)!==outletObservation(b))return false;
  const same=(v:PelvicSample['tip'],w:PelvicSample['tip'])=>Math.abs(v[0]-w[0])<=1e-7&&Math.abs(v[1]-w[1])<=1e-7&&Math.abs(v[2]-w[2])<=1e-7;
  if(!same(a.tip,b.tip))return false;
  const x=a.shaft,y=b.shaft;return !exterior&&!a.outletInside||x===y||!!x&&!!y&&x.length===y.length&&x.every((v,i)=>same(v,y[i]));
}

function watchRod({assetId,runtimeId}:AtlasActor,scope:Exclude<AtlasScope,'egg'>,changed:(discard?:boolean)=>void){
  return usePelvic.subscribe((state,previous)=>{
    const a=actorBinding(state,assetId,runtimeId),b=actorBinding(previous,assetId,runtimeId);
    const profile=state.byAsset[assetId],old=previous.byAsset[assetId];
    if(a?.token!==b?.token||profile!==old&&(scope!=='vulva'||!profile||!old||visibleRim(profile)!==visibleRim(old))){
      changed();return;
    }
    if(!a)return;
    const x=actorRodSample(state,assetId,runtimeId),y=actorRodSample(previous,assetId,runtimeId);
    const entry=scope==='pelvic'&&readAtlasView(assetId).mode==='entry';
    const runningChanged=a.running!==b?.running;
    if((scope!=='pelvic'||entry)&&x&&y&&!runningChanged&&sameCanalPose(x,y,scope!=='vagina')&&
      (scope!=='uterus'||x.depth===y.depth&&x.atCervix===y.atCervix)&&
      (!entry||x.depth===y.depth&&x.angleDeg===y.angleDeg&&x.outletVisible===y.outletVisible))return;
    if(x!==y||runningChanged)changed(!x||!y||runningChanged||outletObservation(x)!==outletObservation(y));
  });
}

function createOrbit(initialHeading:number){
  let heading=initialHeading,lastTime:number|null=null;
  return {
    get heading(){return heading;},
    advance(now:number,{degrees,motion}:AtlasView){
      const dt=lastTime===null?0:Math.min(.10,Math.max(0,(now-lastTime)/1000));
      lastTime=now;
      const remaining=degrees-heading;
      heading=!motion||Math.abs(remaining)<.15?degrees:heading+remaining*(-Math.expm1(-23*dt));
    },
    suspend(){
      const active=lastTime!==null;
      lastTime=null;
      return active;
    },
  };
}

function publishFrame(canvas:HTMLCanvasElement,view:AtlasMode|ObservationAtlasPart,heading:number,name:string,alt:string,upload:()=>void){
  const angle=Math.round(heading);
  const caption=alt?`${name} · ${angle}° · ${alt}`:`${name} · ${angle}°`;
  if(canvas.getAttribute('aria-label')!==caption)canvas.setAttribute('aria-label',caption);
  canvas.dataset.view=view;
  canvas.dataset.angle=String(angle);
  upload();
}

const sectionNames={entry:['入口对位','Entry alignment'],measure:['骨盆测量剖面','Pelvic measurement']} as const;
const observationNames={vulva:['外阴示意','Vulva study'],vagina:['阴道剖面','Vaginal cutaway'],uterus:['子宫动态示意','Uterine study']} as const;

function observationName(part:ObservationAtlasPart,zh:boolean,egg:OrganArtOptions['egg']){
  if(part!=='egg')return observationNames[part][zh?0:1];
  if(egg)return `${zh?'卵子':'Egg'} ${egg.id}`;
  return zh?'暂无卵子':'No eggs';
}

/** The calibrated projection is drawn on the destination frame. The entry
 * lettering may arrive later; it does not hold up an actual rod sample. */
export function sectionPainter(canvas:HTMLCanvasElement,actor:AtlasActor,wake:()=>void,upload:()=>void){
  const {assetId,runtimeId}=actor;
  const ctx=canvas.getContext('2d');
  let view=readAtlasView(assetId);
  const orbit=createOrbit(view.degrees);
  let geometry:ReturnType<typeof sectionLayout>|undefined,lastL=0,lastR=0,lastYaw=NaN;
  let lastHeading=NaN,lastPaint=-Infinity,dirty=true,dead=false;
  const changed=()=>{dirty=true;wake();};
  const lettering=entryLettering(changed);
  const off=[useAtlasSettings.subscribe((s,p)=>{
    if(s.actors[assetId]===p.actors[assetId])return;
    const prev=view;view=readAtlasView(assetId);
    if(view.mode!==prev.mode){
      if(prev.mode==='entry')lettering.dispose();
      changed();
    }else {
      const turned=view.degrees!==prev.degrees;
      const changedStyle=view.mode==='entry'&&view.foldStyle!==prev.foldStyle;
      if(view.motion!==prev.motion||view.labels!==prev.labels||changedStyle||turned&&!view.motion)changed();
      else if(turned)wake();
    }
  }),useLanguageStore.subscribe((s,p)=>{if(s.language!==p.language)changed();}),watchRod(actor,'pelvic',changed)];

  function tick(now:number){
    if(!ctx||dead)return false;
    const v=readAtlasView(assetId),pelvis=usePelvic.getState(),profile=pelvis.byAsset[assetId];
    if(!profile)return false;
    orbit.advance(now,v);
    const heading=orbit.heading,turning=heading!==v.degrees;
    if(!dirty&&(heading===lastHeading||turning&&now-lastPaint<32))return turning;

    const sample=actorRodSample(pelvis,assetId,runtimeId),parked=!!sample&&!actorBinding(pelvis,assetId,runtimeId)?.running;
    const zh=useLanguageStore.getState().language==='zh',yaw=heading*Math.PI/180,entry=v.mode==='entry';
    const l=sample?.lengthM??profile.calibration.lengthM,r=sample?.radiusM??profile.calibration.radiusM;
    if(!geometry||l!==lastL||r!==lastR||yaw!==lastYaw||geometry.entryFocus!==entry){
      geometry=sectionLayout(l,r,yaw,entry);lastL=l;lastR=r;lastYaw=yaw;
    }
    dirty=false;lastHeading=heading;lastPaint=now;
    const alt=drawPelvicSection(ctx,geometry,profile,sample,zh,parked,entry?lettering.get(zh):undefined,v.foldStyle);
    publishFrame(canvas,v.mode,heading,sectionNames[v.mode][zh?0:1],alt,upload);
    return turning;
  }
  return {tick,
    suspend(){if(orbit.suspend())dirty=true;},
    dispose(){dead=true;off.forEach(f=>f());lettering.dispose();},
  };
}

/** A named observation owns its bitmap and can only publish on a visible
 * destination frame. Turning or freezing the figure never writes a sample. */
export function atlasPainter(canvas:HTMLCanvasElement,actor:AtlasActor,focus:ObservationAtlasPart,wake:()=>void,upload:()=>void,replay?:EggReplay){
  const {assetId,runtimeId}=actor;
  const ctx=canvas.getContext('2d');
  let view=readAtlasView(assetId);
  const orbit=createOrbit(view.degrees);
  let art:ReturnType<typeof organOutput>|undefined;
  let lastHeading=NaN,lastPaint=-Infinity,dirty=true,dead=false;
  const changed=(invalidate=true)=>{dirty=true;if(invalidate)art?.discard();wake();};
  const viewport=focus==='vulva'?exteriorViewport(canvas,W,H,changed):undefined;
  let lastWidth=canvas.width,lastHeight=canvas.height;
  const eggLens=focus==='egg',pictureSeconds=focus==='uterus'||eggLens?createPictureClock():undefined;
  const selectedEgg=(s=useConception.getState())=>eggsFor(assetId,s).find(e=>e.id===view.eggId);
  let lastAge=-1,settlingReplay=false;
  const off=[useAtlasSettings.subscribe((s,p)=>{
    if(s.actors[assetId]===p.actors[assetId])return;
    const prev=view;view=readAtlasView(assetId);
    if(view.motion!==prev.motion||view.labels!==prev.labels||eggLens&&view.eggId!==prev.eggId||
      focus==='vulva'&&view.foldStyle!==prev.foldStyle||!view.motion&&view.degrees!==prev.degrees){
      changed();
    }else if(view.degrees!==prev.degrees)wake(); // a continuous orbit still honours the turn rate limit
  }),
    useLanguageStore.subscribe((s,p)=>{if(s.language!==p.language)changed();})];
  if(eggLens&&replay)off.push(replay.state.subscribe(()=>{if(!settlingReplay)changed();}));
  if(pictureSeconds)off.push(useConception.subscribe((s,p)=>{
    if(eggLens?selectedEgg(s)!==selectedEgg(p):s.byAsset[assetId]?.event!==p.byAsset[assetId]?.event)changed();
  }));
  if(focus!=='egg')off.push(watchRod(actor,focus,changed));

  function tick(now:number){
    if(!ctx||dead)return false;
    const v=readAtlasView(assetId),pelvis=usePelvic.getState(),profile=eggLens?undefined:pelvis.byAsset[assetId];
    if(focus==='vulva'&&(canvas.width!==lastWidth||canvas.height!==lastHeight)){
      lastWidth=canvas.width;lastHeight=canvas.height;dirty=true;art?.discard();
    }
    art?.flush();
    const egg=eggLens?selectedEgg():undefined,event=focus==='uterus'?useConception.getState().byAsset[assetId]?.event:egg?.event;
    const liveAge=pictureSeconds?.(event,now,v.motion)??PICTURE_END;
    const replayAge=eggLens?replay?.sample(event,now,!art?.inFlight):undefined,age=replayAge??liveAge;
    const moving=replayAge!==undefined?!replay?.state.getState().paused:v.motion;
    // The overview moves with measured contact, not a looping corpus pulse.
    // No new pose/event/rotation means no bitmap request or texture upload.
    const anim=moving&&!!event&&age<PICTURE_END;
    orbit.advance(now,v);
    const heading=orbit.heading,turning=heading!==v.degrees;
    const finalFrame=!!pictureSeconds&&age===PICTURE_END&&lastAge!==age;
    const elapsed=now-lastPaint;
    const throttled=lastHeading===heading?!anim||elapsed<80:turning&&elapsed<32;
    if(art?.inFlight||!dirty&&!finalFrame&&throttled)return anim||turning;
    const sample=profile?actorRodSample(pelvis,assetId,runtimeId):null,parked=!!sample&&!actorBinding(pelvis,assetId,runtimeId)?.running;
    const zh=useLanguageStore.getState().language==='zh', yaw=heading*Math.PI/180;
    dirty=false;lastHeading=heading;lastPaint=now;lastAge=age;
    const state=sample?outletLabel(sample,zh,parked):'';
    art??=organOutput(result=>{if(result==='retry')dirty=true;wake();});
    art.submit({
      scale:viewport?.scale??canvas.width/W,
      options:{
        x:0,y:0,width:W,height:H,focus,yaw,zh,
        exteriorDisplayScale:viewport?.scale,foldStyle:v.foldStyle,rim:visibleRim(profile),
        lining:tissue.functionalDepth,shedding:0,tissue,labels:v.labels,
        canalLengthM:focus==='vagina'?profile?.calibration.lengthM:undefined,
        event:focus==='uterus'?event:undefined,egg,encounterSeconds:age,
        vaginalFluid:profile&&focus==='vagina'?profile.fluid.vaginal/profile.capacity.vaginal:undefined,
        uterineFluid:profile&&focus==='uterus'?profile.fluid.fantasyUterine/profile.capacity.fantasyUterine:undefined,
        sample,parked,
      },
      paint:draw=>{
        ctx.save();ctx.scale(canvas.width/W,canvas.height/H);ctx.fillStyle='#211722';ctx.fillRect(0,0,W,H);draw(ctx);ctx.restore();
        // The observation sheet sets its live readings in native-size type outside the plate.
        let phase='';
        if(event){
          if(age<RESULT_REVEAL_SECONDS)phase=zh?'精卵相遇':'Encounter';
          else phase=event.success?(zh?'已受精':'Fertilized'):(zh?'未受精':'Not fertilized');
        }
        publishFrame(canvas,focus,heading,observationName(focus,zh,egg),[state,phase].filter(Boolean).join(' · '),upload);
        // Release transport only when the terminal bitmap was displayed.
        // A frozen live frame may differ and still needs restoring.
        if(replayAge===PICTURE_END&&replay){settlingReplay=liveAge===age;replay.stop();settlingReplay=false;}
      },
    });
    return anim||turning;
  }
  return {tick,
    suspend(){replay?.suspend();if(orbit.suspend()){dirty=true;art?.discard();}},
    dispose(){dead=true;off.forEach(f=>f());viewport?.dispose();art?.dispose();},
  };
}
