import { describe, expect, it, vi } from "vitest";
import type { Mesh } from "three";
import { createMmdVrGltfLoader } from "./mmdVrGltf";
import { bindCompanion, withAssetPath } from "../../../mmdImport/assetPaths";
import { inspectAssets } from "../../../mmdImport/inspectAssets";

describe("createMmdVrGltfLoader", () => {
  it('does not index the library for embedded data, and retires each requested File URL once', () => {
    const main = new File(['{}'], 'scene.gltf'), image = new File(['png'], 'map.png');
    const path = vi.fn(() => 'map.png');
    Object.defineProperty(image, 'webkitRelativePath', { get: path });
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const handle = createMmdVrGltfLoader(main, [main,image]);
    try {
      const resolve = (s:string) => handle.loader.manager.resolveURL(s);
      expect(resolve(handle.url)).toBe(handle.url);
      expect(resolve('data:image/png;base64,AA==')).toMatch(/^data:/);
      expect(resolve('https://example.com/a.bin?rev=1')).toBe('https://example.com/a.bin?rev=1');
      expect(resolve('//example.com/b.bin#origin')).toBe('//example.com/b.bin#origin');
      expect(path).not.toHaveBeenCalled();
      const texture = resolve('./map.png');
      expect(texture).toMatch(/^blob:/); expect(resolve('map.png')).toBe(texture);
      handle.revoke(); handle.revoke();
      expect(revoke.mock.calls.flat()).toEqual([handle.url,texture]);
      expect(resolve('map.png')).toBe('map.png'); // a late failed-loader callback cannot mint another URL
    } finally { handle.revoke(); revoke.mockRestore(); }
  });
  it("isolates loading managers for two imported packages and resolves parent paths", async () => {
    const scene = (root: string) => withAssetPath(new File(["{}"], "scene.gltf"), `${root}/models/scene.gltf`, root);
    const texture = (root: string) => withAssetPath(new File([root], "顔.png"), `${root}/textures/顔.png`, root);
    const a = scene("a.zip"), b = scene("b.zip"), ta = texture("a.zip"), tb = texture("b.zip");
    const first = createMmdVrGltfLoader(a, [a, b, ta, tb]);
    const second = createMmdVrGltfLoader(b, [a, b, ta, tb]);
    try {
      expect(first.loader.manager).not.toBe(second.loader.manager);
      expect(first.loader.resourcePath).toBe("./");
      const requested = "../textures/%E9%A1%94.png";
      expect(await (await fetch(first.loader.manager.resolveURL(requested))).text()).toBe("a.zip");
      expect(await (await fetch(second.loader.manager.resolveURL(requested))).text()).toBe("b.zip");
    } finally { first.revoke(); second.revoke(); }
  });
  it('uses the explicitly repaired File for this object only, even with identical companion names', async () => {
    const model = (dir: string) => withAssetPath(new File(['{}'], 'scene.gltf'), `${dir}/scene.gltf`);
    const source = (dir: string) => withAssetPath(new File([dir], 'tile map.png'), `${dir}/tile map.png`);
    const first = model('a'), second = model('b'), a = source('first'), b = source('second');
    const files = [first, second, a, b], reference = 'textures/tile map.png';
    bindCompanion(first, reference, b);
    const one = createMmdVrGltfLoader(first, files), two = createMmdVrGltfLoader(second, files);
    try {
      const uri = './textures/tile%20map.png?v=2';
      expect(await (await fetch(one.loader.manager.resolveURL(uri))).text()).toBe('second');
      expect(() => two.loader.manager.resolveURL(uri)).toThrow('Ambiguous glTF resource: textures/tile map.png');
      expect(one.resourceError).toBeNull();
      expect(two.resourceError?.message).toContain(reference);
    } finally { one.revoke(); two.revoke(); }
  });
  it("preflights and reads the same external buffer paths through the real loader", async () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint16Array([2, 1, 0]);
    const buffers = [
      { uri: "./data/vertices%zz.bin?rev=2#mesh", byteLength: positions.byteLength },
      { uri: "./data/tri%20indices.bin#mesh", byteLength: indices.byteLength },
    ];
    const json = {
      asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      buffers,
      bufferViews: buffers.map(({ byteLength }, buffer) => ({ buffer, byteLength })),
      accessors: [
        { bufferView: 0, count: 3, componentType: 5126, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
        { bufferView: 1, count: 3, componentType: 5123, type: "SCALAR" },
      ],
    };
    const main = withAssetPath(new File([JSON.stringify(json)], "scene.gltf"), "pack/scene.gltf");
    const vertices = withAssetPath(new File([positions], "vertices%zz.bin"), "pack/data/vertices%zz.bin");
    const triangles = withAssetPath(new File([indices], "tri indices.bin"), "pack/data/tri indices.bin");
    const files = [main, vertices, triangles];
    expect((await inspectAssets(files)).issues).toEqual([]);

    vi.stubGlobal("ProgressEvent", Event);
    const handle = createMmdVrGltfLoader(main, files);
    try {
      const { scene } = await handle.loader.loadAsync(handle.url);
      const mesh = scene.children[0] as Mesh;
      expect(mesh.geometry.getAttribute("position").array).toEqual(positions);
      expect(mesh.geometry.index?.array).toEqual(indices);
      expect(handle.resourceError).toBeNull();
    } finally {
      handle.revoke();
      vi.unstubAllGlobals();
    }
  });
});
