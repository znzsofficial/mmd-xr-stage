import type { ThreeMmdModel } from '@yohawing/three-mmd-loader';
import {
  Color, DataTexture, Matrix3, MeshToonMaterial, NoColorSpace, RedFormat, RGBAFormat, UnsignedByteType,
  Scene, Vector2, Vector3, type Camera, type DirectionalLight, type WebGLRenderer,
} from 'three';
import { actorHeadBindFrame, type ActorHeadBindFrame } from './actorHeadBindFrame.js';
import { createActorStyle, type ActorStyleMaps, type ActorStyleSource, type StyledMode } from './actorStyle.js';
import { inspectActorStyle, type HybridStyleRole } from './actorStyleSlots.js';
import { inspectAzurPromiliaStyle, type AzurRole } from './azurPromiliaSlots.js';
import { injectAzurPromilia } from './azurPromiliaWebGl';
import { injectEndfield } from './endfieldWebGl';
import { injectStrinova } from './strinovaWebGl';
import { linkStylePrograms, prepareOnStyleDraw } from './webGlStylePrograms';
import type { WebGlStyleShader } from './webGlStyleShader';
import type { ActorStyleMode } from './roomActorBackend';
import { releaseAll } from './cleanup';

type Uniforms = Record<string, { value: unknown }>;
type DrawVariant = {
  cacheKey: string;
  inject(shader: WebGlStyleShader): boolean;
  uniforms: Uniforms;
  readHead: boolean;
  readDiffuse: boolean;
};

export function createWebGlStyleKey() {
  const stageAzurLightDirection = { value: new Vector3() };
  const stageAzurLightRgb = { value: new Color() };
  const target = new Vector3();
  return {
    uniforms: { stageAzurLightDirection, stageAzurLightRgb },
    sharedUniforms: { stageStyleLightDirection: stageAzurLightDirection, stageStyleLightRgb: stageAzurLightRgb },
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
  const stageStyleHeadAcross = { value: new Vector3() };
  const linear = new Matrix3();
  return {
    uniforms: { stageAzurHeadOrigin, stageAzurHeadUp, stageAzurHeadForward, stageAzurEyeSpan },
    sharedUniforms: {
      stageStyleHeadOrigin: stageAzurHeadOrigin, stageStyleHeadUp: stageAzurHeadUp, stageStyleHeadForward: stageAzurHeadForward,
      stageStyleEyeSpan: stageAzurEyeSpan, stageStyleHeadAcross,
    },
    read() {
      const { head } = bind;
      head.updateWorldMatrix(true, false);
      const world = head.matrixWorld;
      stageAzurHeadOrigin.value.copy(bind.origin).applyMatrix4(world);
      stageAzurHeadUp.value.copy(bind.up).transformDirection(world);
      stageAzurHeadForward.value.copy(bind.forward).transformDirection(world);
      const span = stageStyleHeadAcross.value.copy(bind.span).applyMatrix3(linear.setFromMatrix4(world));
      stageAzurEyeSpan.value = span.length();
      span.divideScalar(Math.max(.0001, stageAzurEyeSpan.value));
    },
  };
}

function styleDraw(material: MeshToonMaterial, onMaterialDispose: () => void, observeRenderer: (renderer: WebGLRenderer) => void) {
  const originalMap = material.map;
  const originalDiffuse = { value: 1 };
  let applied: DrawVariant | undefined;
  let staging: DrawVariant | undefined;
  const failedInjections = new Set<string>();
  let detach: (() => void) | undefined;

  function bind() {
    if (detach) return;
    const compileBaseline = material.onBeforeCompile;
    const baselineKey = material.customProgramCacheKey;
    let tables: WeakMap<WebGLRenderer, Uniforms> | undefined = new WeakMap();
    const compiledTables: WeakRef<Uniforms>[] = [];
    const styleUniformNames = new Set<string>();

    const compile: MeshToonMaterial['onBeforeCompile'] = (shader, renderer) => {
      observeRenderer(renderer);
      // Three r187 reuses a program by key but keeps only the last uniform
      // table per material/renderer. Give the loader and enhancer that same
      // table on a cache miss so their live updates also reach older programs.
      let previousUniforms: Uniforms | undefined;
      if (tables) {
        const uniforms = tables.get(renderer);
        if (uniforms) {
          if (staging) previousUniforms = { ...uniforms };
          shader.uniforms = Object.assign(uniforms, shader.uniforms);
        } else {
          tables.set(renderer, shader.uniforms);
          compiledTables.push(new WeakRef(shader.uniforms));
        }
      }
      try {
        compileBaseline.call(material, shader, renderer);
        const variant = staging ?? applied;
        if (tables && variant) {
          if (variant.inject(shader)) {
            for (const [name, uniform] of Object.entries(variant.uniforms)) {
              shader.uniforms[name] = uniform;
              styleUniformNames.add(name);
            }
          } else if (staging) failedInjections.add(staging.cacheKey);
        }
      } finally {
        // Warming a new program can re-run the loader's uniform setup. Keep
        // live values for the previous style; candidate-only slots stay bound.
        if (previousUniforms) Object.assign(shader.uniforms, previousUniforms);
      }
    };
    // The loader's key chain can still end at Material.customProgramCacheKey,
    // which reads the current onBeforeCompile.toString() each time.
    compile.toString = () => compileBaseline.toString();
    const cacheKey = () => baselineKey.call(material) + (tables ? (staging ?? applied)?.cacheKey ?? '' : '');

    function release() {
      material.removeEventListener('dispose', handleDispose);
      if (material.onBeforeCompile === compile) material.onBeforeCompile = compileBaseline;
      if (material.customProgramCacheKey === cacheKey) material.customProgramCacheKey = baselineKey;
      tables = undefined;
      // Loader shader records can still reference these tables to dispose
      // their textures. Drop our entries and leave the loader's own slots.
      for (const ref of compiledTables) {
        const uniforms = ref.deref();
        if (uniforms) for (const name of styleUniformNames) delete uniforms[name];
      }
      compiledTables.length = 0;
      styleUniformNames.clear();
      failedInjections.clear();
      detach = undefined;
    }

    function handleDispose() {
      release();
      onMaterialDispose();
    }

    material.onBeforeCompile = compile;
    material.customProgramCacheKey = cacheKey;
    material.addEventListener('dispose', handleDispose);
    detach = release;
    if (applied) material.needsUpdate = true;
  }

  return {
    material,
    originalDiffuse,
    hasUv0Map: originalMap?.channel === 0,
    readDiffuse() { originalDiffuse.value = Number(material.map === originalMap); },
    bind,
    stage(variant: DrawVariant) {
      staging = variant;
      return () => {
        staging = undefined;
        // compile() also changes Three's currentProgram for the live material.
        // Make the next real draw select its own program key again.
        material.needsUpdate = true;
        return !failedInjections.has(variant.cacheKey);
      };
    },
    set(variant: DrawVariant | undefined) {
      if (variant === applied) return;
      applied = variant;
      material.needsUpdate = true;
    },
    dispose() {
      detach?.();
      applied = undefined;
    },
  };
}

function linearPixels(texture: unknown, format: typeof RedFormat | typeof RGBAFormat) {
  if (texture instanceof DataTexture && texture.format === format && texture.type === UnsignedByteType &&
      texture.colorSpace === NoColorSpace && texture.image?.data instanceof Uint8Array) return texture;
}

// One loaded WebGL actor. The authored Toon materials are already shared with
// the loader's ordered/split body draws. Outline and depth draws stay separate.
export function createWebGlActorStyle(model: ThreeMmdModel, source: ActorStyleSource,
  key: ReturnType<typeof createWebGlStyleKey>, notify: () => void) {
  const azur = inspectAzurPromiliaStyle(model), hybrid = inspectActorStyle(model);
  const materials = [model.mesh.material].flat();
  const draws = new Map<number, ReturnType<typeof styleDraw>>();
  const hybridRoles = new Map<number, HybridStyleRole>();
  const counts: Partial<Record<AzurRole | HybridStyleRole, number[]>> = {};
  let needsRebind = false;
  let rendererHint: WebGLRenderer | undefined;
  const onMaterialDispose = () => { needsRebind = true; batch = undefined; };
  function observeRenderer(renderer: WebGLRenderer) {
    if ('isWebGLRenderer' in renderer && renderer.isWebGLRenderer === true) rendererHint = renderer;
  }
  function useSlot(index: number, role: AzurRole | HybridStyleRole) {
    const material = materials[index];
    if (!(material instanceof MeshToonMaterial) || !material.userData.mmdMaterialFactors?.shaderApplied) return false;
    if (!draws.has(index)) draws.set(index, styleDraw(material, onMaterialDispose, observeRenderer));
    const slots = (counts[role] ??= []);
    if (!slots.includes(index)) slots.push(index);
    return true;
  }
  for (const role of Object.keys(hybrid.hybridSlots) as HybridStyleRole[]) {
    for (const i of hybrid.hybridSlots[role]) {
      if (useSlot(i, role)) hybridRoles.set(i, role);
    }
  }
  for (const [i, role] of azur.slots) {
    if ((role === 'hairHighlight' && materials[i]?.userData.mmdSphereMap?.mode === 'subTexture') || !useSlot(i, role)) azur.slots.delete(i);
  }
  const usesHead = !!counts.face || hybrid.hybridSlots.hair.some(i => hybridRoles.has(i)) || hybrid.hybridSlots.skin.some(i => hybridRoles.has(i));
  const bind = usesHead ? actorHeadBindFrame(model.mesh) : null;
  const head = bind ? headPose(bind) : undefined;
  const hasUvs = model.mesh.geometry.hasAttribute('uv');
  const useMap = (i: number) => hasUvs && draws.get(i)?.hasUv0Map;

  const prepared = new Map<StyledMode, Map<number, DrawVariant>>();
  const shown = new Set<StyledMode>();
  let cancelDraw: (() => void) | undefined;
  let compileContext: { renderer: WebGLRenderer; scene: Scene; camera: Camera } | undefined;
  let earlyLinked = false;
  let batch: ReturnType<typeof linkStylePrograms> | undefined;
  let disposed = false;
  let activeHead = false;
  let diffuseDraws: ReturnType<typeof styleDraw>[] = [];

  function azurVariant(i: number, role: AzurRole, maps: ActorStyleMaps | undefined): DrawVariant {
    const readHead = role === 'face' && !!head;
    const field = readHead ? linearPixels(maps?.face.get(i)?.field, RedFormat) : undefined;
    const readDiffuse = !!field || role === 'hairHighlight';
    const uniforms: Uniforms = { ...key.uniforms };
    if (readHead) Object.assign(uniforms, head?.uniforms);
    if (readDiffuse) uniforms.stageAzurOriginalDiffuse = draws.get(i)!.originalDiffuse;
    if (field) uniforms.stageAzurFaceField = { value: field };
    return {
      cacheKey: `-stage-azur-1:${role}:${+readHead}:${+!!field}`, readHead, readDiffuse, uniforms,
      inject: shader => injectAzurPromilia(shader, role, readHead, !!field),
    };
  }

  function hybridVariant(mode: 'strinova' | 'endfield', i: number, role: HybridStyleRole, maps: ActorStyleMaps | undefined): DrawVariant {
    const readHead = !!head && (role === 'face' || (mode === 'endfield' && (role === 'hair' || role === 'skin')));
    const uniforms: Uniforms = { ...key.sharedUniforms };
    if (readHead) Object.assign(uniforms, head?.sharedUniforms);
    const originalDiffuse = draws.get(i)!.originalDiffuse;
    if (mode === 'strinova') {
      const mask = role === 'hair' && linearPixels(maps?.hair.get(i), RedFormat);
      if (mask) {
        uniforms.stageStyleStrandMask = { value: mask };
        uniforms.stageStyleOriginalDiffuse = originalDiffuse;
      }
      return {
        cacheKey: `-stage-strinova-1:${role}:${+readHead}:${+!!mask}`, readHead, readDiffuse: !!mask, uniforms,
        inject: shader => injectStrinova(shader, role, readHead, !!mask),
      };
    }

    const face = role === 'face' && readHead ? maps?.face.get(i) : undefined;
    const field = linearPixels(face?.field, RGBAFormat), ramp = linearPixels(face?.ramp, RGBAFormat);
    if (field && ramp) {
      uniforms.stageStyleFaceField = { value: field };
      uniforms.stageStyleFaceRamp = { value: ramp };
    }
    const cloth = role === 'cloth' ? linearPixels(maps?.cloth.get(i), RGBAFormat) : undefined;
    const variance = linearPixels(cloth?.userData.normalVariance, RedFormat);
    if (cloth) {
      uniforms.stageStyleCloth = { value: cloth };
      if (variance) {
        uniforms.stageStyleClothVariance = { value: variance };
        uniforms.stageStyleClothSize = { value: new Vector2(cloth.image.width, cloth.image.height) };
        uniforms.stageStyleVarianceFlipY = { value: Number(cloth.flipY !== variance.flipY) };
      }
    }
    const mapped = !!(cloth || (field && ramp));
    if (mapped) uniforms.stageStyleOriginalDiffuse = originalDiffuse;
    return {
      cacheKey: `-stage-endfield-1:${role}:${+readHead}:${+mapped}:${+!!variance}`, readHead, readDiffuse: mapped, uniforms,
      inject: shader => injectEndfield(shader, role, readHead, mapped, !!variance),
    };
  }

  const plan = {
    hasBase: hybridRoles.size > 0, hybridSlots: counts,
    inputs: hybrid.inputs.filter(({ i, role }) => hybridRoles.has(i) && useMap(i) && (role !== 'face' || !!head)),
    hairInputs: hybrid.hairInputs.filter(({ i }) => hybridRoles.has(i) && useMap(i)),
    azur: { slots: azur.slots, faceInputs: head ? azur.faceInputs.filter(({ i }) => azur.slots.has(i) && useMap(i)) : [] },
  };
  const mapSlots = {
    endfield: new Set(plan.inputs.map(({ i }) => i)),
    strinova: new Set(plan.hairInputs.map(({ i }) => i)),
    azurPromilia: new Set(plan.azur.faceInputs.map(({ i }) => i)),
  };
  function variantsFor(mode: StyledMode, maps: ActorStyleMaps | undefined, independentOnly = false) {
    const variants = new Map<number, DrawVariant>();
    const eligible = (i: number) => !independentOnly || !mapSlots[mode].has(i);
    if (mode === 'azurPromilia') {
      for (const [i, role] of azur.slots) if (eligible(i)) variants.set(i, azurVariant(i, role, maps));
    } else {
      for (const [i, role] of hybridRoles) if (eligible(i)) variants.set(i, hybridVariant(mode, i, role, maps));
    }
    return variants;
  }
  function link({ renderer, scene, camera }: NonNullable<typeof compileContext>, variants: Map<number, DrawVariant>) {
    const materials = new Map([...variants].map(([i, variant]) => {
      const draw = draws.get(i)!;
      return [draw.material, { cacheKey: variant.cacheKey, stage: () => draw.stage(variant) }] as const;
    }));
    return linkStylePrograms(renderer, scene, camera, model.root, materials);
  }

  const style = createActorStyle(model, source, plan, {
    prepareStyle(_model, maps, mode) {
      if (prepared.has(mode)) return true;
      const variants = variantsFor(mode, maps);
      if (!variants.size) return false;
      prepared.set(mode, variants);
      return true;
    },
    prepareStylePrograms(mode) {
      if (!compileContext) return true;
      if (batch?.current()) {
        const ready = batch.ready();
        if (ready !== true) return ready;
      }
      // Recheck on the committing draw: geometry, alpha, or the stage's
      // shader context may have changed since the previous batch was queued.
      batch = link(compileContext, prepared.get(mode)!);
      return batch.ready();
    },
    setStyle(_model, mode) {
      const variants = mode === 'mmd' ? undefined : prepared.get(mode);
      if (mode !== 'mmd' && !variants) return false;
      activeHead = false;
      diffuseDraws = [];
      for (const [i, draw] of draws) {
        const variant = variants?.get(i);
        draw.set(variant);
        if (variant?.readHead) activeHead = true;
        if (variant?.readDiffuse) diffuseDraws.push(draw);
      }
      if (mode !== 'mmd') shown.add(mode);
      return true;
    },
  }, notify);
  function bindMaterialPrograms() {
    for (const draw of draws.values()) draw.bind();
    needsRebind = false;
  }
  function cancelPreparation() {
    cancelDraw?.();
    cancelDraw = undefined;
    earlyLinked = false;
    batch = undefined;
  }
  function readDisplayedStyle() {
    if (activeHead) head?.read();
    for (const draw of diffuseDraws) draw.readDiffuse();
  }

  return {
    get snapshot() { return style.snapshot; },
    choose(mode: ActorStyleMode) {
      const before = style.snapshot.requested;
      style.choose(mode);
      if (style.snapshot.requested !== before) cancelPreparation();
    },
    bindMaterialPrograms,
    frame() {
      if (disposed) return false;
      if (needsRebind) bindMaterialPrograms();
      const { requested, mode } = style.snapshot, scene = model.root.parent;
      if (requested !== 'mmd' && requested !== mode && !shown.has(requested) && scene instanceof Scene &&
          rendererHint?.extensions.has('KHR_parallel_shader_compile')) {
        cancelDraw ??= prepareOnStyleDraw(scene, (renderer, drawnScene, camera) => {
          cancelDraw = undefined;
          if (disposed || style.snapshot.requested !== requested || model.root.parent !== drawnScene || !model.root.visible) return;
          if (renderer !== rendererHint) return;
          compileContext = { renderer, scene: drawnScene, camera };
          try {
            if (style.snapshot.phase === 'loading' && !prepared.has(requested) && !earlyLinked) {
              earlyLinked = true;
              link(compileContext, variantsFor(requested, undefined, true));
            }
            style.frame();
            if (style.snapshot.mode === style.snapshot.requested) cancelPreparation();
            readDisplayedStyle();
          } finally { compileContext = undefined; }
        });
        // The existing room frame updates the shared light before Three draws,
        // even if the actor is still showing MMD when this job is queued.
        return true;
      }
      if (cancelDraw || batch || earlyLinked) cancelPreparation();
      style.frame();
      if (style.snapshot.mode === 'mmd') return false;
      readDisplayedStyle();
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rendererHint = undefined;
      releaseAll('Failed to release WebGL actor style', [
        cancelPreparation,
        // The loader retires these same materials immediately after detach.
        ...Array.from(draws.values(), draw => () => draw.dispose()),
        () => {
          prepared.clear();
          diffuseDraws = [];
          style.dispose();
        },
      ]);
    },
  };
}
