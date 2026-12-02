import type { ThreeMmdModel } from '@yohawing/three-mmd-loader';
import { Mesh, MeshToonMaterial, SRGBColorSpace, Texture } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { createModelTextureUploads } from './modelTextureUploads';

const sourceFile = vi.hoisted(() => vi.fn<(model: ThreeMmdModel, texture: Texture) => File | undefined>());
vi.mock('../../mmdRuntime/roomBaseTextures', () => ({ roomBaseTextureFile: sourceFile }));
afterEach(() => { vi.unstubAllGlobals(); sourceFile.mockReset(); });

function fixture() {
  const map = new Texture({ width: 8, height: 8 });
  const toon = new Texture({ width: 8, height: 8 });
  const material = new MeshToonMaterial({ map, gradientMap: toon });
  material.userData.mmdSphereTexture = map;
  const model = { mesh: new Mesh(undefined, [material, material]) } as unknown as ThreeMmdModel;
  return { model, map, toon };
}

it('uploads each referenced texture once and releases placement on the following tracked frame', async () => {
  const init = vi.fn(), queue = createModelTextureUploads(init);
  const { model, map, toon } = fixture();
  const placed = vi.fn();
  const ready = queue.prepare(model, () => false).then(placed);
  expect(init).not.toHaveBeenCalled();
  queue.advance();
  await Promise.resolve();
  expect(init.mock.calls).toEqual([[map]]);
  expect(placed).not.toHaveBeenCalled();
  queue.advance();
  await Promise.resolve();
  expect(init.mock.calls).toEqual([[map], [toon]]);
  expect(placed).not.toHaveBeenCalled();
  queue.advance();
  await ready;
  expect(placed).toHaveBeenCalledOnce();
});

it('skips the rest of a retired room and settles pending work on XR exit', async () => {
  const init = vi.fn(), queue = createModelTextureUploads(init);
  const original = fixture(), next = fixture();
  let stale = false;
  const abandoned = queue.prepare(original.model, () => stale);
  const ready = queue.prepare(next.model, () => false);
  queue.advance();
  stale = true;
  queue.advance();
  await abandoned;
  expect(init.mock.calls).toEqual([[original.map], [next.map]]);
  const finished = expect(ready).rejects.toMatchObject({ name: 'AbortError' });
  queue.dispose();
  await finished;
  queue.advance();
  expect(init).toHaveBeenCalledTimes(2);
});

function bitmapFixture() {
  const { model, map, toon } = fixture();
  class AtlasImage { width = 2048; height = 2048; }
  vi.stubGlobal('HTMLImageElement', AtlasImage);
  const original = new AtlasImage();
  map.image = original;
  map.flipY = false;
  map.colorSpace = SRGBColorSpace;
  const file = new File([], 'base.png');
  sourceFile.mockImplementation((_model, texture) => texture === map ? file : undefined);
  const worker = {
    postMessage: vi.fn<({ id }: { id: number }) => void>(),
    terminate: vi.fn(),
    onmessage: undefined as ((event: { data: { id: number; bitmap?: ImageBitmap } }) => void) | undefined,
  };
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  vi.stubGlobal('Worker', class { constructor() { return worker; } });
  vi.stubGlobal('createImageBitmap', vi.fn());
  return { model, map, toon, original, worker, bitmap, reply() {
    worker.onmessage?.({ data: { id: worker.postMessage.mock.calls[0][0].id, bitmap } });
  } };
}

it('uploads a prepared bitmap on a tracked frame and immediately restores the loader image', async () => {
  const { model, map, toon, original, worker, bitmap, reply } = bitmapFixture();
  const seen: unknown[] = [], init = vi.fn((texture: Texture) => seen.push(texture.image));
  const queue = createModelTextureUploads(init);
  const placed = vi.fn(), ready = queue.prepare(model, () => false).then(placed);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  queue.advance();
  expect(init).not.toHaveBeenCalled();
  reply();
  queue.advance();
  expect(seen).toEqual([bitmap]);
  expect(map.image).toBe(original);
  expect(bitmap.close).toHaveBeenCalledOnce();
  queue.advance();
  expect(seen).toEqual([bitmap, toon.image]);
  expect(placed).not.toHaveBeenCalled();
  queue.advance();
  await ready;
  queue.dispose();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('closes a late bitmap without uploading it after the requesting room retires', async () => {
  const { model, worker, reply, bitmap } = bitmapFixture();
  const init = vi.fn(), queue = createModelTextureUploads(init);
  let retired = false;
  const ready = queue.prepare(model, () => retired);
  retired = true;
  queue.advance();
  await ready;
  reply();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(init).not.toHaveBeenCalled();
  queue.dispose();
});
