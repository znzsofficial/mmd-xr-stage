import type { ThreeMmdModel } from '@yohawing/three-mmd-loader';
import { BufferAttribute, BufferGeometry, DataTexture, DirectionalLight, Group, MeshToonMaterial, PerspectiveCamera,
  Scene, ShaderLib, SkinnedMesh, UniformsUtils, type Object3D, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { expect, it, vi } from 'vitest';
import { poseFixture } from '../pose/poseFixture.testSupport';
import { createMmdRuntimeHandle } from './mmdRuntime';
import type { ActorStyleMaps } from './actorStyle.js';
import { createWebGlActorStyle, createWebGlStyleKey } from './webGlActorStyle';
import { linkStylePrograms } from './webGlStylePrograms';

const { loadMaps } = vi.hoisted(() => ({ loadMaps: vi.fn() }));
vi.mock('../../../scripts/webgpu-actor/actorStyleMaps.js', () => ({ loadActorStyleMaps: loadMaps }));

function compile(material: MeshToonMaterial, renderer: WebGLRenderer) {
  const { vertexShader, fragmentShader, uniforms } = ShaderLib.toon;
  const parameters = { vertexShader, fragmentShader, uniforms: UniformsUtils.clone(uniforms) } as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(parameters, renderer);
  return parameters;
}

it('reuses WebGL style keys and the prewarmed PMX uniform table until disposal', async () => {
  const screen = {} as WebGLRenderer, otherRenderer = {} as WebGLRenderer;
  const file = new File([poseFixture().pmx], 'actor.pmx');
  let prewarmed!: WebGLProgramParametersWithUniforms;
  const runtime = createMmdRuntimeHandle(new Scene(), {
    prepareGpu: async root => {
      const mesh = root.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
      prewarmed = compile([mesh.material].flat()[0] as MeshToonMaterial, screen);
    },
  });
  try {
    const { modelId } = await runtime.addModel(file);
    const material = [runtime.getModelSurface(modelId)!.mesh.material].flat()[0] as MeshToonMaterial;
    const dispose = vi.fn();
    material.addEventListener('dispose', dispose);
    const hook = material.onBeforeCompile, baseKey = material.customProgramCacheKey(), initialVersion = material.version;
    const choose = (mode: 'mmd' | 'azurPromilia') => {
      runtime.styles!.choose(modelId, file, mode);
      runtime.prepareActorStyles!();
      expect(runtime.styles!.read(modelId, file)?.mode).toBe(mode);
    };

    choose('azurPromilia');
    const styleKey = material.customProgramCacheKey();
    expect(styleKey).toMatch(/-stage-azur-1:cloth:/);
    const styled = compile(material, screen);
    expect(styled.fragmentShader).toContain('uniform vec3 stageAzurLightDirection;');
    expect(styled.uniforms).toBe(prewarmed.uniforms);
    expect(material.userData.mmdMaterialFactorShader).toBe(styled);
    expect(material.userData.mmdEnhanceShader).toBe(styled);

    // A cache hit uses the table from the most recent miss without running the hook.
    choose('mmd');
    expect(material.customProgramCacheKey()).toBe(baseKey);
    const light = new DirectionalLight();
    light.position.set(0, 0, 1);
    runtime.setLighting({ directionalLight: light, ambientIntensity: .3, envIntensity: 0 });
    expect(prewarmed.uniforms.mmdLightDirection.value.toArray()).toEqual([0, 0, 1]);
    expect(prewarmed.uniforms.mmdEnhanceAmbient.value).toBe(.3);
    choose('azurPromilia');
    expect(material.customProgramCacheKey()).toBe(styleKey);
    expect(material.version).toBe(initialVersion + 3);
    expect(material.onBeforeCompile).toBe(hook);
    expect(dispose).not.toHaveBeenCalled();

    const root = runtime.getModelRoot(modelId)!;
    runtime.setModelVisible(modelId, false);
    runtime.setModelTransform(modelId, { positionX: 3 });
    runtime.prepareActorStyles!();
    expect(root.visible).toBe(false);
    runtime.setModelVisible(modelId, true);
    runtime.prepareActorStyles!();
    expect(runtime.getModelRoot(modelId)).toBe(root);
    expect(root.position.x).toBe(3);
    expect(runtime.styles!.read(modelId, file)?.mode).toBe('azurPromilia');
    expect(material.customProgramCacheKey()).toBe(styleKey);
    expect(dispose).not.toHaveBeenCalled();

    const other = compile(material, otherRenderer);
    expect(other.uniforms).not.toBe(styled.uniforms);
    material.dispose();
    expect(material.onBeforeCompile).not.toBe(hook);
    expect(material.customProgramCacheKey()).toBe(baseKey);
    expect(styled.uniforms.stageAzurLightDirection).toBeUndefined();
    expect(other.uniforms.stageAzurLightDirection).toBeUndefined();
    const baseline = material.onBeforeCompile;

    runtime.prepareActorStyles!();
    expect(material.customProgramCacheKey()).toBe(styleKey);
    const restored = compile(material, screen);
    expect(restored.uniforms).not.toBe(styled.uniforms);
    expect(restored.uniforms.stageAzurLightDirection).toBeDefined();
    runtime.removeModel(modelId);
    expect(material.onBeforeCompile).toBe(baseline);
    expect(material.customProgramCacheKey()).toBe(baseKey);
    expect(restored.uniforms.stageAzurLightDirection).toBeUndefined();
    expect(dispose).toHaveBeenCalledTimes(2);
  } finally {
    runtime.dispose();
  }
});

function programFixture() {
  const scene = new Scene(), camera = new PerspectiveCamera();
  const cache = new Map<MeshToonMaterial, { programs: Map<string, Program> }>();
  type Program = { cacheKey: string; program: { ready: boolean; linked: boolean }; isReady(): boolean };
  const programs: Program[] = [];
  const renderer = {
    isWebGLRenderer: true, extensions: { has: () => true }, xr: { isPresenting: false },
    getRenderTarget: () => null,
    getContext: () => ({ getProgramParameter: (program: Program['program']) => program.linked }),
    info: { programs }, properties: { get: (material: MeshToonMaterial) => cache.get(material) },
    compile: vi.fn((root: Object3D) => root.traverse(object => {
      const mesh = object as SkinnedMesh<BufferGeometry, MeshToonMaterial[]>;
      if (!mesh.isSkinnedMesh) return;
      for (const material of mesh.material) {
        const plannedKey = material.customProgramCacheKey();
        const cacheKey = `${mesh.geometry.id},${plannedKey}`;
        let entry = cache.get(material);
        if (!entry) { entry = { programs: new Map() }; cache.set(material, entry); }
        if (entry.programs.has(cacheKey)) continue;
        compile(material, renderer);
        const native = { ready: false, linked: true };
        const program = { cacheKey, program: native, isReady: () => native.ready };
        entry.programs.set(cacheKey, program);
        programs.push(program);
      }
    })),
  } as unknown as WebGLRenderer;
  const material = (name: string, materialIndex: number, map: DataTexture | null) => {
    const slot = new MeshToonMaterial({ map });
    slot.userData.mmdMaterial = { name, materialIndex, faceCount: 3, texturePath: map ? 'set_cloth_01_D.png' : '' };
    slot.userData.mmdMaterialFactors = { shaderApplied: true };
    slot.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', '  vec3 ywMmdF0 = vec3(0.);');
      shader.uniforms.livePmxValue = { value: 0 };
    };
    return slot;
  };
  function actor(name: string) {
    const tex = new DataTexture(new Uint8Array(4), 1, 1);
    const coat = material('Cloth', 0, tex), metal = material('Metal', 1, null);
    const geometry = new BufferGeometry().setAttribute('uv', new BufferAttribute(new Float32Array(6), 2));
    geometry.addGroup(0, 3, 0);
    const mesh = new SkinnedMesh(geometry, [coat, metal]);
    const split = new SkinnedMesh(new BufferGeometry(), [coat, metal]);
    split.geometry.addGroup(0, 3, 1);
    const root = new Group().add(mesh, split), model = { root, mesh } as unknown as ThreeMmdModel;
    scene.add(root);
    const style = createWebGlActorStyle(model, { file: new File([], name), resolver: { resolve: async () => undefined },
      companionFiles: [] }, createWebGlStyleKey(), () => {});
    style.bindMaterialPrograms();
    const { uniforms } = compile(coat, renderer);
    compile(metal, renderer);
    const baseKey = coat.customProgramCacheKey();
    const detach = () => {
      style.dispose(); root.removeFromParent(); tex.dispose(); coat.dispose(); metal.dispose();
      geometry.dispose(); split.geometry.dispose();
    };
    return { style, coat, split, tex, uniforms, baseKey, detach };
  }
  const draw = () => (scene.onBeforeRender as (renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => void)(renderer, scene, camera);
  return { scene, programs, actor, draw, ready: () => { for (const item of programs) item.program.ready = true; } };
}

it('restores the original draw when optional style compilation throws', () => {
  const material = new MeshToonMaterial(), mesh = new SkinnedMesh(new BufferGeometry(), material);
  const restore = vi.fn(() => true);
  const renderer = {
    compile() { throw new Error('Compilation interrupted'); },
    properties: { get: () => ({}) },
  } as unknown as WebGLRenderer;
  const batch = linkStylePrograms(renderer, new Scene(), new PerspectiveCamera(), mesh,
    new Map([[material, { cacheKey: 'style', stage: () => restore }]]));
  expect(restore).toHaveBeenCalledOnce();
  expect(batch.ready()).toBe(false);
});

it('overlaps only independent programs, then installs the complete requested style on its draw', async () => {
  let finishMaps!: (maps: ActorStyleMaps) => void;
  const pending = new Promise<ActorStyleMaps>(resolve => { finishMaps = resolve; });
  loadMaps.mockReturnValueOnce(pending);
  const { actor, programs, draw, ready } = programFixture();
  const first = actor('first.pmx'), peer = actor('peer.pmx');
  const detail = new DataTexture(new Uint8Array(4), 1, 1), replacement = detail.clone();
  const liveUniform = first.uniforms.livePmxValue;
  liveUniform.value = .37;
  try {
    first.style.choose('endfield'); first.style.frame(); draw();
    expect(first.style.snapshot).toMatchObject({ phase: 'loading', mode: 'mmd' });
    expect(programs.map(program => program.cacheKey)).toEqual([expect.stringMatching(new RegExp(`^${first.split.geometry.id},.*-stage-endfield-1:metal:0:0:0$`, 's'))]);
    expect(first.coat.customProgramCacheKey()).toBe(first.baseKey);
    expect(peer.coat.customProgramCacheKey()).toBe(peer.baseKey);

    finishMaps({ cloth: new Map([[0, detail]]), face: new Map(), hair: new Map() });
    await vi.waitFor(() => expect(first.style.snapshot.clothMaps).toBe(1));
    first.coat.map = replacement;
    first.style.frame(); draw();
    expect(first.style.snapshot).toMatchObject({ phase: 'loading', mode: 'mmd' });
    expect(programs.map(program => program.cacheKey.split('-stage-').at(-1))).toEqual(['endfield-1:metal:0:0:0', 'endfield-1:cloth:0:1:0']);
    expect(first.uniforms.livePmxValue).toBe(liveUniform);
    expect(first.uniforms.livePmxValue.value).toBe(.37);

    ready(); first.style.frame();
    expect(first.style.snapshot.mode).toBe('mmd');
    draw();
    expect(first.style.snapshot).toMatchObject({ phase: 'ready', mode: 'endfield' });
    const styled = compile(first.coat, {} as WebGLRenderer);
    expect(styled.uniforms.stageStyleOriginalDiffuse.value).toBe(0);
    expect(styled.uniforms.stageStyleCloth.value).toBe(detail);
    first.coat.map = first.tex;
    first.style.choose('mmd'); first.style.frame();
    expect(first.coat.customProgramCacheKey()).toBe(first.baseKey);
    first.style.choose('endfield'); first.style.frame();
    expect(first.style.snapshot.mode).toBe('endfield');
    expect(styled.uniforms.stageStyleOriginalDiffuse.value).toBe(1);
    expect(programs).toHaveLength(2);
    expect(peer.style.snapshot.mode).toBe('mmd');
  } finally { first.detach(); peer.detach(); replacement.dispose(); }
});

it('keeps the previous cut on failure and cancels queued work on reversal or detach', () => {
  const { actor, scene, programs, draw, ready } = programFixture();
  const first = actor('first.pmx'), peer = actor('peer.pmx');
  const before = scene.onBeforeRender;
  try {
    first.style.choose('strinova'); first.style.frame(); draw();
    expect(first.style.snapshot.mode).toBe('mmd');
    first.style.choose('mmd'); first.style.frame(); draw();
    ready();
    expect(first.style.snapshot.mode).toBe('mmd');
    first.style.choose('strinova'); first.style.frame(); draw();
    expect(first.style.snapshot.mode).toBe('strinova');
    const previous = first.coat.customProgramCacheKey();

    first.style.choose('azurPromilia'); first.style.frame(); draw();
    programs.find(program => program.cacheKey.includes('-stage-azur-'))!.program.linked = false;
    ready(); first.style.frame(); draw();
    expect(first.style.snapshot).toMatchObject({ mode: 'strinova', phase: 'failed' });
    expect(first.coat.customProgramCacheKey()).toBe(previous);

    peer.style.choose('azurPromilia'); peer.style.frame();
    expect(scene.onBeforeRender).not.toBe(before);
    peer.detach();
    expect(scene.onBeforeRender).toBe(before);
    expect(peer.coat.customProgramCacheKey()).toBe(peer.baseKey);
  } finally { first.detach(); peer.detach(); }
});
