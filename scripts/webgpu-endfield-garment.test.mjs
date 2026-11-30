import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { DataTexture, LinearFilter, Mesh, MeshToonMaterial, PerspectiveCamera, PlaneGeometry,
  RedFormat, RepeatWrapping, Scene, WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu';
import { createMmdTslMaterialFromSource } from '@yohawing/three-mmd-loader/webgpu';
import { disposeActorStyleMaps, loadActorStyleMaps } from './webgpu-actor/actorStyleMaps.js';
import { attachClothNormalVariance, loadClothDetails } from './webgpu-actor/endfieldCloth.js';
import { endfieldColor } from './webgpu-actor/endfieldToon.js';

test('garment graphs fetch each map once and only for its cloth slot', () => {
  // Use Three's CPU WGSL generator. No device, DOM, render submission or private asset.
  const renderer = new WebGPURenderer({canvas:{width:16, height:16}});
  renderer.hasFeature = () => false;
  renderer.backend.capabilities.getUniformBufferLimit = () => 65536;
  renderer._bindings = undefined;
  const texture = new DataTexture(new Uint8Array([128, 128, 128, 64]), 1, 1);
  texture.minFilter = texture.magFilter = LinearFilter;
  const patterned = new DataTexture(new Uint8Array(16).fill(128), 2, 2);
  attachClothNormalVariance(patterned, [{data:new Uint8Array([192]), width:1, height:1}]);
  const maps = {cloth:new Map([[1, texture], [2, patterned]])};
  const source = new MeshToonMaterial(), mat = createMmdTslMaterialFromSource(source);
  const geometry = new PlaneGeometry(), mesh = new Mesh(geometry, mat);
  const original = mat.colorNode, opacity = mat.opacityNode;
  try {
    for (const [role, slot, samples] of [['cloth', 0, 0], ['cloth', 1, 1], ['cloth', 2, 2], ['leather', 2, 0], ['metal', 2, 0]]) {
      mat.colorNode = endfieldColor(original, original, mat, role, mesh, maps, slot);
      const builder = new WGSLNodeBuilder(mesh, renderer);
      builder.material = mat; builder.scene = new Scene(); builder.camera = new PerspectiveCamera();
      builder.build();
      assert.equal(builder.fragmentShader.match(/\btexture(?:Sample\w*|Load)\(/g)?.length ?? 0, samples, `${role} ${slot}`);
      assert.equal(mat.opacityNode, opacity);
    }
  } finally {
    texture.dispose(); patterned.dispose(); geometry.dispose(); mat.dispose(); source.dispose();
  }
});

function fileAt(name, bytes) {
  return Object.defineProperty(new File([bytes], name), 'webkitRelativePath', {value:`fixture/${name}`});
}

function png(name, width, height, pixel) {
  function chunk(type, data) {
    const result = Buffer.alloc(data.length + 12);
    result.writeUInt32BE(data.length);
    result.write(type, 4);
    result.set(data, 8);
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
    return result;
  }
  const header = Buffer.alloc(13), stride = 1 + width * 4, rows = Buffer.alloc(height * stride);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6], 8);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(pixel(x, y), y * stride + 1 + x * 4);
  return fileAt(name, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

function pack(width, height, normal) {
  const diffuse = png('cloth_D.png', width, height, () => [200, 190, 180, 255]);
  const n = png('cloth_N.png', width, height, normal);
  const p = png('cloth_P.png', width, height, x => x < width / 2 ? [0, 7, 24, 32] : [240, 18, 74, 96]);
  const resolver = {resolve:() => diffuse}, files = [diffuse, n, p];
  const slot = {i:0, role:'cloth', ref:diffuse.name, width, height, wrapS:RepeatWrapping, wrapT:RepeatWrapping, flipY:false};
  const model = {mesh:{material:{map:{...slot, image:{width, height}}, userData:{mmdMaterial:{texturePath:slot.ref}}}}};
  return {files, resolver, slot, read:async () => (await loadClothDetails(model, [0], resolver, files)).get(0)};
}

test('normal variance keeps between-fold variation and includes odd atlas edges', async () => {
  const flat = await pack(4, 2, () => [192, 128, 0, 255]).read();
  assert.equal(flat.userData.normalVariance, undefined, 'a constant tilted normal has no variance');
  flat.dispose();

  const fold = await pack(4, 2, x => [x < 2 ? 63 : 192, 128, 0, 255]).read();
  assert.deepEqual(fold.userData.normalVariance.mipmaps.map(m => [...m.data]), [[0, 0], [192]]);
  fold.dispose();

  const odd = await pack(3, 1, x => [x < 2 ? 63 : 192, 128, 0, 255]).read();
  assert.deepEqual([...odd.userData.normalVariance.image.data], [170]);
  odd.dispose();
  assert.equal(await pack(2, 2, () => [128, 128, 255, 255]).read(), undefined, 'RGB is not a validated RG pair');
});

test('optional diagonal weave mips survive the style worker transfer and retire with the shared pack', async () => {
  const {files, resolver, slot} = pack(8, 8, (x,y) => [(x + y) % 2 ? 63 : 192, 128, 0, 255]);
  let transferSizes, terminated = 0;
  const worker = {postMessage:data => globalThis.self.onmessage({data}), terminate:() => terminated++};
  const scope = {postMessage(data, transfer) {
    transferSizes = transfer?.map(buffer => buffer.byteLength);
    worker.onmessage({data:structuredClone(data, {transfer})});
  }};
  const self = globalThis.self;
  try {
    globalThis.self = scope;
    await import('./webgpu-actor/actorStyleMaps.worker.js');
    const maps = await loadActorStyleMaps({file:fileAt('model.pmx', []), resolver, companionFiles:files},
      [slot, {...slot,i:1}], new AbortController().signal, () => worker);
    const cloth = maps.cloth.get(0), variance = cloth.userData.normalVariance;
    assert.equal(cloth, maps.cloth.get(1));
    assert.deepEqual([...cloth.image.data.slice(0, 4)], [192, 128, 0, 32]);
    assert.deepEqual([...cloth.image.data.slice(16, 20)], [192, 128, 240, 96]);
    assert.equal(cloth.generateMipmaps, true);
    assert.equal(variance.format, RedFormat);
    assert.equal(variance.generateMipmaps, false);
    assert.equal(variance.wrapS, cloth.wrapS);
    assert.deepEqual(variance.mipmaps.map(({width,height}) => [width,height]), [[4,4], [2,2], [1,1]]);
    assert.ok(variance.mipmaps.every(m => m.data.every(value => value === 192)));
    assert.deepEqual(transferSizes, [256, 16, 4, 1]);
    assert.equal(terminated, 1);
    let disposed = 0;
    variance.addEventListener('dispose', () => disposed++);
    disposeActorStyleMaps(maps);
    assert.equal(disposed, 1);
  } finally {
    if (self === undefined) delete globalThis.self;
    else globalThis.self = self;
  }
});
