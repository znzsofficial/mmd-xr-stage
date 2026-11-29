import { disposeMmdModel, ThreeMmdLoader } from "@yohawing/three-mmd-loader";
import type { DataTexture, MeshToonMaterial } from "three";
import { describe, expect, it, vi } from "vitest";
import { createLocalTextureResolver } from "../mmdVrShowcase/mmdRuntime/localTextureResolver";
import { inspectAssets, readModelTextureReferences } from "./inspectAssets";
import { resolveCompanion, withAssetPath } from "./assetPaths";

function pmx(textures: string[], textured = false) {
  const parts: Uint8Array[] = [];
  const int = (value: number) => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setInt32(0, value, true); parts.push(bytes); };
  const text = (value: string) => { const bytes = new TextEncoder().encode(value); int(bytes.length); parts.push(bytes); };
  parts.push(new TextEncoder().encode("PMX "));
  const version = new Uint8Array(4); new DataView(version.buffer).setFloat32(0, 2, true); parts.push(version);
  parts.push(new Uint8Array([8, 1, 0, 1, 1, 1, 1, 1, 1]));
  for (let i = 0; i < 4; i++) text("");
  int(0); int(0); int(textures.length);
  textures.forEach(text);
  int(textured ? 1 : 0);
  if (textured) {
    text("test material"); text("");
    parts.push(new Uint8Array(Float32Array.of(1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0).buffer));
    parts.push(new Uint8Array(1 + 5 * 4)); // Draw flags and edge settings.
    parts.push(new Uint8Array([0, 0xff, 0, 1, 0])); // Diffuse texture 0, no sphere, shared toon 0.
    text(""); int(0);
  }
  for (let i = 0; i < 5; i++) int(0);
  return withAssetPath(new File(parts as BlobPart[], "model.pmx"), "package/models/model.pmx");
}

describe("asset preflight", () => {
  it("reads actual PMX texture references including parent-relative paths", async () => {
    const model = pmx(["../textures/顔.png"]);
    const read = vi.spyOn(model, "arrayBuffer");
    expect(await readModelTextureReferences(model)).toEqual(["../textures/顔.png"]);
    const texture = withAssetPath(new File(["png"], "顔.png"), "package/textures/顔.png");
    expect((await inspectAssets([model, texture])).issues).toEqual([]);
    expect((await inspectAssets([model])).issues).toEqual([{ kind: "missing", file: "package/models/model.pmx", reference: "../textures/顔.png" }]);
    expect(read).toHaveBeenCalledOnce();
  });

  it.each(["..\\textures/cafe\u0301\\a b#c.tga", "../textures\\caf%C3%A9/a%20b%23c.tga"])(
    "preflights and loads a TGA through the stage resolver: %s",
    async (reference) => {
      const source = withAssetPath(pmx([reference], true), "fixture.zip/models/model.pmx", "fixture.zip");
      const tga = new Uint8Array([
        0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 32, 0x20, 7, 18, 29, 255,
      ]);
      const image = withAssetPath(new File([tga], "a b#c.tga"), "fixture.zip/textures/café/a b#c.tga", "fixture.zip");
      const files = [source, image];
      expect((await inspectAssets(files)).issues).toEqual([]);
      const loader = new ThreeMmdLoader({ textureResolver: createLocalTextureResolver(source, files) });
      const model = await loader.loadModel(source);
      try {
        expect(model.diagnostics.textures).toEqual([]);
        const material = (Array.isArray(model.mesh.material) ? model.mesh.material[0] : model.mesh.material) as MeshToonMaterial;
        const map = material.map as DataTexture;
        expect(map.image.data).toEqual(new Uint8Array([29, 18, 7, 255]));
      } finally {
        disposeMmdModel(model, { textures: "owned" });
      }
    },
  );

  it("reads PMD material textures without treating bundled toon textures as missing", async () => {
    const bytes = new Uint8Array(3 + 4 + 20 + 256 + 4 + 4 + 4 + 70 + 2 + 2 + 2);
    bytes.set(new TextEncoder().encode("Pmd"));
    const view = new DataView(bytes.buffer);
    view.setFloat32(3, 1, true);
    view.setUint32(3 + 4 + 20 + 256 + 8, 1, true);
    bytes.set(new TextEncoder().encode("face.png*env.sph"), 3 + 4 + 20 + 256 + 12 + 50);
    expect(await readModelTextureReferences(new File([bytes], "model.pmd"))).toEqual(["face.png", "env.sph"]);
  });

  it("reports ambiguous basename fallback instead of choosing an arbitrary texture", async () => {
    const model = pmx(["missing/face.png"]);
    const a = withAssetPath(new File(["a"], "face.png"), "package/a/face.png");
    const b = withAssetPath(new File(["b"], "face.png"), "package/b/face.png");
    expect(resolveCompanion(model, "missing/face.png", [model, a, b]).matches).toHaveLength(2);
    expect((await inspectAssets([model, a, b])).issues[0].kind).toBe("ambiguous");
  });

  it("gives literal filenames priority and keeps decoded basename ambiguity", async () => {
    const model = pmx(["tex/a%20b%23c.tga"]);
    const file = (name: string, dir: string) => withAssetPath(new File([], name), `${dir}/${name}`);
    const literal = file("a%20b%23c.tga", "package/models/tex");
    const a = file("a b#c.tga", "package/a");
    const b = file("a b#c.tga", "package/b");
    const reference = "tex/a%20b%23c.tga";
    expect(resolveCompanion(model, reference, [model, a, b, literal])).toEqual({ matches: [literal], fallback: false });
    expect(resolveCompanion(model, reference, [model, a])).toEqual({ matches: [a], fallback: true });
    expect((await inspectAssets([model, a, b])).issues[0].kind).toBe("ambiguous");
    expect(await createLocalTextureResolver(model, [model, a, b]).resolve(reference)).toBeUndefined();
  });

  it("does not let an encoded alias change the path structure or resolve another import's files", () => {
    const model = pmx([]);
    const file = (path: string, root?: string) => withAssetPath(new File([], "a b#c.tga"), path, root);
    const own = file("package/textures/deep/a b#c.tga");
    const otherFolder = file("other/textures/a b#c.tga");
    const otherZip = file("other.zip/textures/a b#c.tga", "other.zip");
    expect(resolveCompanion(model, "../textures/a%20b%23c.tga", [model, otherFolder, otherZip]).matches).toEqual([]);
    expect(resolveCompanion(model, "../../other/textures/a%20b%23c.tga", [model, own, otherFolder]).matches).toEqual([]);
    for (const reference of [
      "%2e%2e/textures/deep/a%20b%23c.tga",
      "../textures%2fdeep/a%20b%23c.tga",
      "../textures%5cdeep/a%20b%23c.tga",
      "../textures/de%00ep/a%20b%23c.tga",
      "https%3Ahost/a%20b%23c.tga",
    ]) {
      expect(resolveCompanion(model, reference, [model, own]).matches, reference).toEqual([]);
    }
  });

  it("checks glTF external buffers and images while keeping malformed models visible", async () => {
    const gltf = withAssetPath(new File([JSON.stringify({ buffers: [{ uri: "scene.bin" }], images: [{ uri: "data:image/png;base64,eA==" }] })], "scene.gltf"), "scene/scene.gltf");
    const report = await inspectAssets([gltf, new File(["broken"], "bad.pmx")]);
    expect(report).toMatchObject({ models: 1, objects: 1 });
    expect(report.issues.map((issue) => issue.kind)).toEqual(["invalid", "missing"]);
  });
});
