import { afterEach, expect, it, vi } from 'vitest';
import { ThreeMmdLoader } from '@yohawing/three-mmd-loader';
import { LinearSRGBColorSpace, MeshDepthMaterial, MeshToonMaterial, Scene, Texture, TextureLoader } from 'three';
import { bindCompanion } from '../../mmdImport/assetPaths';
import { createMmdRuntimeHandle, type MmdRuntimeHandle } from './mmdRuntime';

// One skinned triangle, with UV0 in an opaque or soft-alpha half of the same
// atlas. The second actor can independently use that image for UV1 SubTexture.
function panel(name: string, path: string, u: number, subTexture = false) {
  const data: number[] = [], encoder = new TextEncoder(), scratch = new DataView(new ArrayBuffer(4));
  function int(value: number) {
    scratch.setInt32(0, value, true);
    data.push(...new Uint8Array(scratch.buffer));
  }
  function floats(...values: number[]) {
    for (const value of values) {
      scratch.setFloat32(0, value, true);
      data.push(...new Uint8Array(scratch.buffer));
    }
  }
  function text(value: string) {
    const bytes = encoder.encode(value);
    int(bytes.length);
    data.push(...bytes);
  }
  data.push(...encoder.encode('PMX ')); floats(2);
  data.push(8, 1, 1, 1, 1, 1, 1, 1, 1); // UTF-8, one additional UV, 1-byte indices.
  text(name); text(name); text(''); text('');
  int(3);
  for (const [x, y, s, t] of [[-.4, .2, u, .1], [.4, .2, u+.18, .1], [0, 1.4, u, .8]]) {
    floats(x, y, 0, 0, 0, -1, s, t, .2, .2, 0, 0);
    data.push(0, 0); floats(1); // BDEF1, root bone.
  }
  int(3); data.push(0, 1, 2);
  int(1); text(path);
  int(1); text('coat'); text('coat');
  floats(.8, .7, .6, 1, 0, 0, 0, 1, .3, .3, .3);
  data.push(7); floats(0, 0, 0, 1, 0); // Double-sided and authored shadow caster.
  data.push(0, subTexture ? 0 : 255, subTexture ? 3 : 0, 0, 0); // Base/Sphere, external toon.
  text(''); int(3);
  int(1); text('root'); text('root'); floats(0, 0, 0); data.push(255); int(0);
  data.push(0x1e, 0); floats(0, 1, 0);
  for (let i = 0; i < 4; i++) int(0); // Morphs, display groups, bodies, joints.
  return new File([Uint8Array.from(data)], `${name}.pmx`);
}

// 16×16 static RGBA PNG. The fake DOM supplies the same alpha to the real loader.
const atlasBytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAH0lEQVR4nGNwOeLwHx+Wb3pZiw8zjBowasCoAcPFAACyMCcfL8gOmwAAAABJRU5ErkJggg=='),
  char => char.charCodeAt(0));
const atlasFile = () => new File([atlasBytes], 'atlas.png', { type: 'image/png' });

function stubImages() {
  class Atlas { complete = true; width = 16; height = 16; }
  vi.stubGlobal('HTMLImageElement', Atlas);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData() {
      const data = new Uint8ClampedArray(16*16*4);
      for (let i = 0; i < 16*16; i++) data[i*4+3] = i%16 < 8 ? 255 : 125;
      return { data };
    },
  }) }) });
  const loaded: Texture[] = [];
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation((_url, done) => {
    const texture = new Texture(new Atlas() as unknown as HTMLImageElement);
    texture.needsUpdate = true;
    texture.dispose = vi.fn();
    loaded.push(texture);
    done?.(texture);
    return texture;
  });
  return loaded;
}

const material = (runtime: MmdRuntimeHandle, id: string) => [runtime.getModelSurface(id)!.mesh.material].flat()[0] as MeshToonMaterial;
const depth = (runtime: MmdRuntimeHandle, id: string) => runtime.getModelSurface(id)!.renderOrderMeshes[0].customDepthMaterial as MeshDepthMaterial;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shares only the original diffuse across two PMX files and keeps per-draw alpha, skins, and release ownership', async () => {
  const images = stubImages(), runtime = createMmdRuntimeHandle(new Scene());
  const atlas = atlasFile(), a = panel('A', 'atlas.png', .1), b = panel('B', 'paint/alias.png', .66, true);
  bindCompanion(b, 'paint/alias.png', atlas);
  try {
    const one = await runtime.addModel(a, [a, b, atlas]);
    const two = await runtime.addModel(b, [a, b, atlas]);
    const first = material(runtime, one.modelId), second = material(runtime, two.modelId), base = first.map!;
    expect(images).toHaveLength(5); // Both loads still decode diffuse and toon; B also decodes SubTexture.
    expect(first).not.toBe(second);
    expect(first.userData.mmdMaterial.textureTransparencyMode).toBe('opaque');
    expect(second.userData.mmdMaterial.textureTransparencyMode).toBe('alphaBlend');
    expect(second.map).toBe(base);
    expect(depth(runtime, one.modelId).map).toBe(base);
    expect(depth(runtime, two.modelId).map).toBe(base);
    expect(second.gradientMap).not.toBe(first.gradientMap);
    expect(second.userData.mmdSphereTexture).not.toBe(base);
    expect(second.userData.mmdSubTextureHasUv1).toBe(true);
    expect(images.filter(texture => vi.mocked(texture.dispose).mock.calls.length)).toHaveLength(1); // B's unused decoded diffuse.

    const wardrobe = runtime.getWardrobe!(one.modelId, a)!;
    expect(await wardrobe.skin.select(wardrobe.slots[0].key, atlasFile())).toBe(true);
    const skin = first.map!;
    expect(skin).not.toBe(base);
    expect(depth(runtime, one.modelId).map).toBe(skin);
    expect(second.map).toBe(base);

    runtime.removeModel(one.modelId);
    expect(skin.dispose).toHaveBeenCalledOnce();
    expect(base.dispose).not.toHaveBeenCalled();
    expect(depth(runtime, two.modelId).map).toBe(base);
    runtime.removeModel(two.modelId);
    expect(base.dispose).toHaveBeenCalledOnce();

    const next = await runtime.addModel(b, [b, atlas]);
    expect(material(runtime, next.modelId).map).not.toBe(base);
  } finally { runtime.dispose(); }
});

it('separates same-name Files and incompatible samplers, retaining a live base through cancelled and committed repair loads', async () => {
  stubImages();
  let retire: (() => void) | undefined;
  const runtime = createMmdRuntimeHandle(new Scene(), {
    async prepareGpu() { retire?.(); },
  });
  const atlas = atlasFile(), a = panel('A', 'atlas.png', .1), b = panel('B', 'atlas.png', .66);
  try {
    const { modelId: aId } = await runtime.addModel(a, [a, atlas]);
    const base = material(runtime, aId).map!;
    const { modelId: replacedId } = await runtime.addModel(b, [b, atlasFile()]);
    expect(material(runtime, replacedId).map).not.toBe(base);

    // Change one loaded texture's specification before the runtime looks it up.
    const loadModel = ThreeMmdLoader.prototype.loadModel;
    vi.spyOn(ThreeMmdLoader.prototype, 'loadModel').mockImplementationOnce(async function (this: ThreeMmdLoader, input, options) {
      const model = await loadModel.call(this, input, options);
      const source = [model.mesh.material].flat()[0] as MeshToonMaterial;
      source.map!.colorSpace = LinearSRGBColorSpace;
      return model;
    });
    const { modelId: variantId } = await runtime.addModel(b, [b, atlas]);
    const variant = material(runtime, variantId).map!;
    expect(variant).not.toBe(base);
    expect(variant.colorSpace).toBe(LinearSRGBColorSpace);
    runtime.removeModel(variantId);
    expect(variant.dispose).toHaveBeenCalledOnce();

    let current = true;
    retire = () => { current = false; };
    await expect(runtime.addModel(b, [b, atlas], { isStale: () => !current })).rejects.toMatchObject({ name: 'AbortError' });
    expect(base.dispose).not.toHaveBeenCalled();
    expect(runtime.listModels()).toHaveLength(2);

    retire = undefined;
    const { modelId: repairId } = await runtime.addModel(b, [b, atlas]);
    expect(material(runtime, repairId).map).toBe(base);
    runtime.removeModel(replacedId);
    expect(base.dispose).not.toHaveBeenCalled();
    runtime.removeModel(aId);
    expect(base.dispose).not.toHaveBeenCalled();
    runtime.clearAll();
    expect(base.dispose).toHaveBeenCalledOnce();
  } finally { runtime.dispose(); }
});
