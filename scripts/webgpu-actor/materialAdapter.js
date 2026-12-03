import { createMmdTslPipeline, disposeMmdTslShadowCaster } from '@yohawing/three-mmd-loader/webgpu';
import { BufferAttribute, Color } from 'three';
import { materialEmissive, max, sRGBTransferEOTF, sRGBTransferOETF, uniform } from 'three/tsl';
import { invalidateDraws } from '../../src/mmdVrShowcase/wardrobe/draws';
import { actorKeyLight, hybridToonColor, parseHybridSlots } from './hybridToon.js';
import { endfieldColor } from './endfieldToon.js';
import { strinovaColor } from './strinovaToon.js';
import { azurPromiliaColor } from './azurPromiliaToon.js';
import { actorStyleMode } from '../../src/mmdVrShowcase/mmdRuntime/actorStyleSlots.js';
import { createActorStylePasses } from './actorStylePasses.js';
import { mmdStylePigment } from './mmdStylePigment.js';
import { maskName, prepareSkinTransmission } from './skinTransmission.js';
import { captureEndfieldGeometry, readEndfieldGeometry } from './endfieldGeometry.js';
import { createFaceKeyShadow } from './faceKeyShadow.js';
import { prepareOutline, installOutline } from './endfieldOutline.js';

// Fork 3ac1d8e, webgpu/material-core.ts: the pipeline's colorNode returns
// EOTF(clamp(toon/sphere/specular composite, 0, 1)). Its public output cannot
// recover detail already clipped by that clamp. Grade the surviving RGB in the
// same gamma space as mmdMaterialEnhance.ts, before framebuffer blending.
function balancedToonColor(linear, gain) {
  const rgb = sRGBTransferOETF(linear).mul(gain);
  // Floor peak at the knee: the scale is exactly one below it (also at black).
  const peak = max(0.82, max(rgb.r, max(rgb.g, rgb.b)));
  const shoulder = peak.sub(0.82).mul(0.18).div(peak.sub(0.64)).add(0.82);
  return sRGBTransferEOTF(rgb.mul(shoulder.div(peak)));
}

// The loader's color, opacity and styled pigment read one sampler per slot.
// Swap that binding to keep all authored PMX factors, including sphere alpha.
function editableStageColor(mesh, material, balanced, ambientIntensity) {
  const refs = material.userData.mmdTslTextureReferences;
  const diffuse = material.userData.mmdTslDiffuse?.sampler;
  const original = material.colorNode;
  if (diffuse) material.map = refs.diffuseMap;
  const enabled = uniform(!!balanced, 'bool');
  const ambient = uniform(Math.min(3, Math.max(0, ambientIntensity)));
  const balancedColor = balancedToonColor(original, ambient.mul(.34).add(.76));
  const brightColor = sRGBTransferEOTF(sRGBTransferOETF(original).mul(ambient.mul(.77).add(.72)));
  material.colorNode = enabled.select(balancedColor, brightColor);
  const emission = uniform(new Color(0));
  const originalDiffuseWeight = uniform(1);
  material.emissiveNode = materialEmissive.add(emission);
  let previousIntensity = 0, previousTint = '#ffffff';
  material.userData.stageMaterial = {
    diffuse, originalDiffuseWeight,
    setDiffuse(map) {
      if (!diffuse || diffuse.value === map) return;
      diffuse.value = map;
      originalDiffuseWeight.value = Number(map === refs.diffuseMap);
      invalidateDraws(mesh); // redraw the optional face projection on a held pose
    },
    sync(override, lighting) {
      enabled.value = lighting.balancedModelColor !== false;
      ambient.value = Math.min(3, Math.max(0, lighting.ambientIntensity ?? .55));
      const strength = Math.max(0, override.emission), tint = override.emissionColor || '#ffffff';
      if (strength !== previousIntensity || tint !== previousTint) {
        emission.value.set(tint).multiplyScalar(strength * (.5 + strength));
        previousIntensity = strength;
        previousTint = tint;
      }
    },
  };
  return original;
}

function syncCutoutCoverage(material) {
  // The loader's declared cutout can temporarily enter the blend path through
  // a PMX morph or a wardrobe edit. A replacement map has no cutout evidence.
  const enabled = material.alphaTest > 0 && !material.transparent && material.opacity === 1 &&
    material.depthWrite && material.colorWrite && material.userData.stageMaterial.originalDiffuseWeight.value === 1;
  if (material.alphaToCoverage !== enabled) {
    material.alphaToCoverage = enabled;
    material.needsUpdate = true;
  }
}

/**
 * One facade per WebGPU room or standalone renderer. Load with loadOptions,
 * then attach that exact model once. After pose evaluation, call prepare(scene)
 * once per frame before drawing all eyes.
 * hybridSlots optionally maps cloth/leather/metal to disjoint, zero-based PMX
 * indices. Unlisted slots retain the requested grade (loader baseline if off).
 *
 * The caller owns the renderer, light and loaded model, including its materials
 * and textures. In finally, detach(model) before the usual model disposal, and
 * dispose the adapter on teardown. Init/attach errors propagate to that owner.
 * Detach releases TSL compute/shadow helpers; it does not undo material and
 * outline replacement. Reload discarded models before drawing them again.
 * @param {{balancedModelColor?: boolean, ambientIntensity?: number, hybridSlots?: Partial<Record<import('../../src/mmdVrShowcase/mmdRuntime/actorStyleSlots').HybridStyleRole, readonly number[]>>, endfield?: boolean, stageEdits?: boolean, reuseStylePasses?: boolean}} [grade]
 */
export async function createActorMaterialAdapter(renderer, light, { balancedModelColor = false, ambientIntensity = 0.55, hybridSlots, endfield = false, stageEdits = false, reuseStylePasses = false } = {}) {
  const defaultSlots = parseHybridSlots(hybridSlots, endfield);
  const actors = new Map();
  const cutoutDraws = new Map();
  const multisampledStage = stageEdits && renderer.samples > 1;
  const stylePasses = reuseStylePasses ? createActorStylePasses(renderer) : null;
  function shadowFailure(a,error) {
    // A bad optional caster must never take down the device session's actor.
    // Keep its zero-strength target until detach: compiled face nodes refer to it.
    if(endfield)throw error; // The offline probe should fail its visual test.
    a.cast=false;a.shadowFailed=true;a.shadow?.setEnabled(false);
    console.warn('Optional face projection disabled for this actor',error);
  }
  // The facade awaits init() and checks the selected backend after fallback.
  const pipeline = await createMmdTslPipeline(renderer, {
    light,
    selfShadowEnabled: false, // The stage owns its lighting and submits both XR eyes itself.
  });
  function setStyle(model,value) {
    const a=actors.get(model), mode=actorStyleMode(value);
    const colors=mode==='mmd' ? a?.base : a?.styles.get(mode);
    if(!colors || a.mode===mode)return !!colors;
    try {
      a.outline?.setEnabled(mode==='endfield' && a.smoothOutline);
      a.shadow?.setEnabled(mode==='endfield' && a.cast);
      for(const [material,base] of a.base){
        const color=colors.get(material)??base;
        if(material.colorNode===color)continue;
        material.colorNode=color;material.needsUpdate=true;
        stylePasses?.set(material,colors.has(material)?mode:'mmd');
      }
    } catch(e){
      for(const [material,color] of a.base){material.colorNode=color;material.needsUpdate=true;stylePasses?.set(material,'mmd');}
      a.mode='mmd';
      try {a.outline?.setEnabled(false);} finally {a.shadow?.setEnabled(false);}
      throw e;
    }
    a.mode=mode;
    return true;
  }
  function prepareStyle(model,maps={},mode='endfield') {
    const a=actors.get(model);
    if(!a)return false;
    if(a.styles.has(mode))return true;
    if(mode==='endfield' && !a.endfieldReady)return false;
    if(mode!=='strinova' && mode!=='endfield' && mode!=='azurPromilia')return false;
    const slots=mode==='azurPromilia'?a.azurSlots:a.slots;
    if(!slots?.size)return false;
    const details={...maps,thinSkin:a.thinSkin || !!a.skinAttribute};
    const casters=mode==='endfield' ? details.faceCasterSlots ?? (details.face?.size ?
      [...slots].filter(([,role])=>['hair','cloth','leather'].includes(role)).map(([i])=>i) : []) : [];
    if(casters.some(i=>!Number.isInteger(i)||i<0||i>=a.count||slots.get(i)==='face'))throw new RangeError('Expected authored non-receiver face caster slots');
    const styled=new Map(),materials=[model.mesh.material].flat();let shadow,outline;
    try {
      if(mode==='endfield' && details.face?.size && casters.length) {
        try {
          shadow=createFaceKeyShadow(renderer,model.mesh,light,new Set(casters));
          if(shadow){details.faceKeyVisibility=shadow.visibility;shadow.setEnabled(false);}
        } catch(e){shadowFailure(a,e);}
      }
      for(const [index,role] of slots){
        const material=materials[index];
        if(!a.base.has(material))continue;
        const base=a.base.get(material);
        const color = mode==='azurPromilia' ? azurPromiliaColor(base,material,role,model.mesh,details.face?.get(index)?.field) :
          mode==='strinova' ? strinovaColor(base,material,role,model.mesh,details.hair?.get(index)) :
          endfieldColor(a.input.get(material),base,material,role,model.mesh,details,index);
        styled.set(material,color);
      }
      if(!styled.size){shadow?.dispose();return false;}
      if(mode==='endfield' && a.bake)outline=installOutline(model.mesh,a.bake,{enabled:false,stylePasses});
      if(mode==='endfield' && a.skinAttribute)a.geometry.setAttribute(maskName,a.skinAttribute);
    } catch(e){outline?.dispose();shadow?.dispose();throw e;}
    a.styles.set(mode,styled);
    if(mode==='endfield'){a.shadow=shadow;a.outline=outline;a.smoothOutline=details.smoothOutline!==false;}
    return true;
  }
  function retire(model){
    const a=actors.get(model);if(!a)return;
    setStyle(model,'mmd');a.outline?.dispose();a.shadow?.dispose();actors.delete(model);
    if(a.skinAttribute && a.geometry.getAttribute(maskName)===a.skinAttribute)a.geometry.deleteAttribute(maskName);
    a.skinAttribute?.dispose();
  }
  return {
    loadOptions: pipeline.createModelLoadOptions(),
    /** @param {import('@yohawing/three-mmd-loader/webgpu').MmdTslPipelineAttachOptions} [options] */
    attach(model, options, detailMaps) {
      // Validate against authored slots before the fork replaces materials and
      // appends outline slots. The stage discovers these separately per actor.
      const source = model.mesh.material, count = Array.isArray(source) ? source.length : 1;
      const slots=detailMaps?.hybridSlots ? parseHybridSlots(detailMaps.hybridSlots,true) : defaultSlots;
      const azurSlots=detailMaps?.azurSlots;
      const canStyle=endfield||!!detailMaps?.hybridSlots||!!azurSlots?.size;
      for (const i of [...slots.keys(),...(azurSlots?.keys()??[])]) {
        if (i >= count) throw new RangeError(`Hybrid PMX slot ${i} outside authored slot count ${count}`);
      }
      const skin = canStyle && detailMaps?.skinLighting!==false ? [...slots.keys()].filter(i=>slots.get(i)==='skin') : [];
      let thinSkin=false,bake=null,styleReady=true,evidence;
      const geometry=model.mesh.geometry;
      try {
        if(canStyle && slots.size && detailMaps?.deferStyleGeometry && typeof Worker!=='undefined'){
          evidence=captureEndfieldGeometry(model.mesh,slots,skin,detailMaps);
        }
        if(evidence===undefined){
          thinSkin=skin.length>0 && prepareSkinTransmission(model.mesh,skin)>0;
          if(canStyle&&slots.size&&detailMaps?.smoothOutline!==false)bake=prepareOutline(model.mesh,slots,{pmxBytes:detailMaps?.pmxBytes});
        }
      } catch(e){
        // In the switchable stage these are optional attributes, not a reason
        // to discard a valid PMX. The research probe, however, must report it.
        if(endfield)throw e;
        styleReady=false;
      }
      const attached = pipeline.attach(model, options);
      // Slot identities were captured before TSL attach; the replacement
      // material carries PMX metadata but has an empty Three material name.
      if(attached){const draws=[model.mesh.material].flat();
        for(const [i,m] of [source].flat().entries())draws[i].name=m.name;
      }
      // r187 adds layer 1 to its left eye. The fork's optional shadow-only
      // geometry uses that same layer and draws an untextured white silhouette
      // in the color pass. This adapter has no dedicated XR shadow pass.
      if (attached && renderer.xr.enabled && !(options?.selfShadowEnabled ?? options?.selfShadow)) disposeMmdTslShadowCaster(model.mesh);
      if (attached && (stageEdits || balancedModelColor || slots.size)) {
        const base=new Map(),input=new Map(),cutouts=[];
        for (const [index, material] of [model.mesh.material].flat().entries()) {
          // Only fork toon surfaces have these uniforms. Appended edges use a
          // different material; opacityNode, alpha test and depth stay loader-owned.
          if (!material.userData.mmdTslMaterialUniforms) continue;
          let original = material.colorNode;
          if (stageEdits) original = editableStageColor(model.mesh, material, balancedModelColor, ambientIntensity);
          else if (balancedModelColor) material.colorNode = balancedToonColor(original, .76 + .34 * Math.min(3, Math.max(0, ambientIntensity)));
          if (multisampledStage && material.userData.mmdMaterial?.transparencyMode === 'alphaTest' &&
              material.userData.stageMaterial.diffuse && !material.userData.mmdTslHasSubTexture) cutouts.push(material);
          if (!canStyle && slots.has(index)) {
            const pigment=mmdStylePigment(material), mmd=material.colorNode;
            material.colorNode=pigment.resolve(hybridToonColor(mmd,actorKeyLight(material),slots.get(index),pigment.paint),mmd);
          }
          if (canStyle && (slots.has(index)||azurSlots?.has(index))) {
            base.set(material,material.colorNode);
            // On the stage return to its actual user-selected MMD grade. The
            // candidate itself uses the same loader input as the portrait.
            input.set(material,endfield?material.colorNode:original);
          }
        }
        if(cutouts.length)cutoutDraws.set(model,cutouts);
        if(canStyle)actors.set(model,{base,input,count,slots,azurSlots,bake,thinSkin,evidence,geometry,cast:true,endfieldReady:styleReady&&!evidence,styles:new Map(),mode:'mmd'});
        if(endfield && prepareStyle(model,detailMaps))setStyle(model,'endfield');
      }
      return attached;
    },
    prepareStyle,setStyle,
    loadStyleGeometry(model,signal) {
      const a=actors.get(model);
      if(!a?.evidence)return null;
      return readEndfieldGeometry(a.evidence,signal).then(({outline,skin})=>{
        signal.throwIfAborted();
        if(actors.get(model)!==a || model.mesh.geometry!==a.geometry)throw Error('Style attachment retired');
        // Mail only: the displayed frame installs both attributes with the graph.
        if(outline)a.bake={geometry:a.geometry,height:outline.height,stats:outline.stats,
          direction:outline.directions ? new BufferAttribute(outline.directions,4) : null};
        if(skin)a.skinAttribute=new BufferAttribute(skin,1);
        a.evidence=null;a.endfieldReady=true;
      });
    },
    setFaceCastersEnabled(model,on) {const a=actors.get(model);if(a&&!a.shadowFailed){a.cast=!!on;a.shadow?.setEnabled(a.mode==='endfield'&&a.cast);}},
    /** @param {() => void} [afterMaterialSync] */
    prepare(scene,afterMaterialSync) {
      const ready=pipeline.prepareRender(scene);
      afterMaterialSync?.();
      for (const draws of cutoutDraws.values()) for (const material of draws) syncCutoutCoverage(material);
      if (ready) for (const a of actors.values()) if(a.mode==='endfield'&&a.cast&&a.shadow){
        try {a.shadow.prepare();} catch(e){shadowFailure(a,e);}
      }
      return ready;
    },
    detach(model) {
      cutoutDraws.delete(model);
      retire(model);return pipeline.detach(model);
    },
    dispose() {
      cutoutDraws.clear();
      for(const model of actors.keys())retire(model);stylePasses?.dispose();pipeline.dispose();
    },
  };
}
