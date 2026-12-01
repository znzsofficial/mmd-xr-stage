import type { ThreeMmdModel } from '@yohawing/three-mmd-loader';
import { Color, Matrix3, MeshToonMaterial, Vector3, type DirectionalLight, type Texture } from 'three';
import { actorHeadBindFrame, type ActorHeadBindFrame } from './actorHeadBindFrame.js';
import { createActorStyle, type ActorStyleSource } from './actorStyle.js';
import { inspectAzurPromiliaStyle, type AzurRole } from './azurPromiliaSlots.js';
import { injectAzurPromilia } from './azurPromiliaWebGl';

export function createWebGlStyleKey() {
  const stageAzurLightDirection = { value: new Vector3() };
  const stageAzurLightRgb = { value: new Color() };
  const target = new Vector3();
  return {
    uniforms: { stageAzurLightDirection, stageAzurLightRgb },
    read(light: DirectionalLight | null) {
      const direction = stageAzurLightDirection.value;
      if (light) {
        light.getWorldPosition(direction).sub(light.target.getWorldPosition(target)).normalize();
        stageAzurLightRgb.value.copy(light.color).multiplyScalar(light.visible ? Math.max(0, light.intensity) : 0);
      } else {
        direction.set(0, 0, 0);
        stageAzurLightRgb.value.setRGB(0, 0, 0);
      }
      if (direction.lengthSq() < .000001) direction.set(.35, .9, .25).normalize();
    },
  };
}

function headPose(bind: ActorHeadBindFrame) {
  const stageAzurHeadOrigin = { value: new Vector3() };
  const stageAzurHeadUp = { value: new Vector3() };
  const stageAzurHeadForward = { value: new Vector3() };
  const stageAzurEyeSpan = { value: 0 };
  const span = new Vector3(), linear = new Matrix3();
  return {
    uniforms: { stageAzurHeadOrigin, stageAzurHeadUp, stageAzurHeadForward, stageAzurEyeSpan },
    read() {
      const { head } = bind;
      head.updateWorldMatrix(true, false);
      const world = head.matrixWorld;
      stageAzurHeadOrigin.value.copy(bind.origin).applyMatrix4(world);
      stageAzurHeadUp.value.copy(bind.up).transformDirection(world);
      stageAzurHeadForward.value.copy(bind.forward).transformDirection(world);
      stageAzurEyeSpan.value = span.copy(bind.span).applyMatrix3(linear.setFromMatrix4(world)).length();
    },
  };
}

function azurDraw(material: MeshToonMaterial, role: AzurRole) {
  const originalMap = material.map;
  const stageAzurOriginalDiffuse = { value: 1 };
  const stageAzurFaceField: { value: Texture | null } = { value: null };
  let restore: ((invalidate: boolean) => void) | undefined;
  return {
    prepare(field: Texture | undefined) { stageAzurFaceField.value = field ?? null; },
    activate(key: ReturnType<typeof createWebGlStyleKey>, head: ReturnType<typeof headPose> | undefined) {
      if (restore) return;
      const originalCompile = material.onBeforeCompile, originalKey = material.customProgramCacheKey;
      const face = role === 'face' && !!head, mapped = face && !!stageAzurFaceField.value;
      material.onBeforeCompile = (shader, renderer) => {
        originalCompile.call(material, shader, renderer);
        if (!injectAzurPromilia(shader, role, face, mapped)) return;
        Object.assign(shader.uniforms, key.uniforms);
        if (face) Object.assign(shader.uniforms, head?.uniforms);
        if (mapped || role === 'hairHighlight') shader.uniforms.stageAzurOriginalDiffuse = stageAzurOriginalDiffuse;
        if (mapped) shader.uniforms.stageAzurFaceField = stageAzurFaceField;
      };
      material.customProgramCacheKey = () => `${originalKey.call(material)}-stage-azur-1:${role}:${+face}:${+mapped}`;
      restore = (invalidate) => {
        material.onBeforeCompile = originalCompile;
        material.customProgramCacheKey = originalKey;
        restore = undefined;
        if (invalidate) material.dispose();
      };
      // r187 caches programs by key but keeps just the last uniform table on
      // the material. Reentering a cached program can otherwise keep the
      // previous style's table. Retire the program refs, keep the draw itself.
      material.dispose();
    },
    restore(invalidate: boolean) { restore?.(invalidate); },
    readDiffuse() { stageAzurOriginalDiffuse.value = Number(material.map === originalMap); },
    usesDiffuseIdentity() { return role === 'hairHighlight' || stageAzurFaceField.value !== null; },
  };
}

// One loaded WebGL actor. The authored Toon materials are already shared with
// the loader's ordered/split body draws. Outline and depth draws stay separate.
export function createWebGlActorStyle(model: ThreeMmdModel, source: ActorStyleSource,
  key: ReturnType<typeof createWebGlStyleKey>, notify: () => void) {
  const { slots, faceInputs } = inspectAzurPromiliaStyle(model);
  const materials = [model.mesh.material].flat(), draws = new Map<number, ReturnType<typeof azurDraw>>();
  const counts: Partial<Record<AzurRole, number[]>> = {};
  for (const [index, role] of slots) {
    const material = materials[index];
    if (!(material instanceof MeshToonMaterial) || !material.userData.mmdMaterialFactors?.shaderApplied ||
        (role === 'hairHighlight' && material.userData.mmdSphereMap?.mode === 'subTexture')) {
      slots.delete(index);
      continue;
    }
    draws.set(index, azurDraw(material, role));
    (counts[role] ??= []).push(index);
  }
  const bind = counts.face && actorHeadBindFrame(model.mesh);
  const head = bind ? headPose(bind) : undefined;
  const inputs = head ? faceInputs.filter(({ i }) => draws.has(i) && (materials[i] as MeshToonMaterial).map?.channel === 0) : [];
  let diffuseDraws: ReturnType<typeof azurDraw>[] = [];
  const style = createActorStyle(model, source, { hasBase:false, hybridSlots:counts, azur:{ slots, faceInputs:inputs } }, {
    prepareStyle(_model, maps) {
      for (const [i, draw] of draws) draw.prepare(maps?.face.get(i)?.field);
      diffuseDraws = [...draws.values()].filter(draw => draw.usesDiffuseIdentity());
      return draws.size > 0;
    },
    setStyle(_model, mode) {
      for (const draw of draws.values()) {
        if (mode === 'mmd') draw.restore(true);
        else draw.activate(key, head);
      }
      return true;
    },
  }, notify);
  return {
    get snapshot() { return style.snapshot; },
    choose: style.choose,
    frame() {
      style.frame();
      if (style.snapshot.mode !== 'azurPromilia') return false;
      head?.read();
      for (const draw of diffuseDraws) draw.readDiffuse();
      return true;
    },
    dispose() {
      // The loader retires this same material immediately after our detach.
      for (const draw of draws.values()) { draw.restore(false); draw.prepare(undefined); }
      style.dispose();
    },
  };
}
