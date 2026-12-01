import { DirectionalLight, MeshToonMaterial, Scene, ShaderLib, SkinnedMesh, UniformsUtils,
  type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { expect, it, vi } from 'vitest';
import { poseFixture } from '../pose/poseFixture.testSupport';
import { createMmdRuntimeHandle } from './mmdRuntime';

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
