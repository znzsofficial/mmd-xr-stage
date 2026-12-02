import type { ThreeMmdModel } from '@yohawing/three-mmd-loader';
import { RGBAFormat, SRGBColorSpace, UnsignedByteType, type MeshToonMaterial, type Texture } from 'three';
import type { PlacementWork } from '../../diagnostics/placementWork';
import { roomBaseTextureFile } from '../../mmdRuntime/roomBaseTextures';
import type { ModelTextureBitmapReply, ModelTextureBitmapRequest } from './modelTextureBitmap.worker';

type Upload = {
  textures: Texture[];
  model: ThreeMmdModel;
  next: number;
  stale: () => boolean;
  work?: PlacementWork;
  queuedAt: number;
  resolve: () => void;
  reject: (reason: unknown) => void;
};

type Decoding = {
  upload: Upload;
  texture: Texture;
  source: HTMLImageElement;
  id: number;
  deadline: number;
  pending: boolean;
  bitmap?: ImageBitmap;
};

function uploadPng(model: ThreeMmdModel, texture: Texture) {
  const source = texture.image;
  if (typeof HTMLImageElement !== 'function' || !(source instanceof HTMLImageElement)) return;
  const pixels = source.width * source.height;
  if (!(pixels >= 2048 * 1024 && pixels <= 2048 ** 2) || texture.flipY || texture.premultiplyAlpha ||
    texture.format !== RGBAFormat || texture.type !== UnsignedByteType || texture.colorSpace !== SRGBColorSpace) return;
  const file = roomBaseTextureFile(model, texture);
  if (file && /\.png$/i.test(file.name)) return { file, source };
}

/** One queue per XR renderer attachment. The tracked frame does the uploads;
 * a waiting placement owns the model and can still retire it without drawing. */
export function createModelTextureUploads(initTexture: (texture: Texture) => void) {
  const pending: Upload[] = [];
  const initialized = new WeakSet<Texture>();
  let disposed = false;
  let worker: Worker | undefined, decoding: Decoding | undefined, nextId = 0;
  let directOnly = typeof Worker !== 'function' || typeof createImageBitmap !== 'function';

  function stopWorker() {
    worker?.terminate();
    worker = undefined;
  }

  function discardDecode() {
    decoding?.bitmap?.close();
    if (decoding?.pending) stopWorker();
    decoding = undefined;
  }

  function useDirectUploads() {
    directOnly = true;
    discardDecode();
    stopWorker();
  }

  function openWorker() {
    const next = new Worker(new URL('./modelTextureBitmap.worker.ts', import.meta.url), { type: 'module' });
    worker = next;
    next.onmessage = ({ data }: MessageEvent<ModelTextureBitmapReply>) => {
      const { id, bitmap } = data;
      if (next !== worker || decoding?.id !== id || decoding.upload.stale()) {
        bitmap?.close();
        return;
      }
      decoding.pending = false;
      decoding.bitmap = bitmap;
    };
    next.onerror = event => { event.preventDefault(); if (next === worker) useDirectUploads(); };
    next.onmessageerror = () => { if (next === worker) useDirectUploads(); };
    return next;
  }

  // At most one 16 MiB bitmap is in flight. Decode while preceding textures
  // upload; when this image is next, the headset keeps drawing while we wait.
  function prepareNext(upload: Upload) {
    if (directOnly || decoding || upload.stale()) return;
    for (let i = upload.next; i < upload.textures.length; i++) {
      const texture = upload.textures[i];
      if (initialized.has(texture)) continue;
      const candidate = uploadPng(upload.model, texture);
      if (!candidate) continue;
      const { file, source } = candidate, id = ++nextId;
      decoding = { upload, texture, source, id, deadline: performance.now() + 100, pending: true };
      try {
        const request: ModelTextureBitmapRequest = { id, file, width: source.width, height: source.height };
        (worker ?? openWorker()).postMessage(request);
      } catch { useDirectUploads(); }
      return;
    }
  }

  function uploadTexture(texture: Texture, bitmap: ImageBitmap | undefined) {
    if (!bitmap) { initTexture(texture); return; }
    const source = texture.image;
    try { texture.image = bitmap; initTexture(texture); }
    finally { texture.image = source; bitmap.close(); }
  }

  return {
    prepare(model: ThreeMmdModel, stale: () => boolean, work?: PlacementWork): Promise<void> {
      if (disposed) return Promise.reject(new DOMException('Stage changed', 'AbortError'));
      if (stale()) return Promise.resolve();
      const textures = new Set<Texture>();
      for (const material of [model.mesh.material].flat()) {
        // These are the three references retained by the loader's TSL surface.
        const { map, gradientMap } = material as Partial<MeshToonMaterial>;
        for (const texture of [map, gradientMap, material.userData.mmdSphereTexture]) {
          if (texture?.isTexture && texture.image) textures.add(texture);
        }
      }
      if (!textures.size) return Promise.resolve();
      return new Promise((resolve, reject) => {
        pending.push({ model, textures: [...textures], next: 0, stale, work, queuedAt: work ? performance.now() : 0, resolve, reject });
        prepareNext(pending[0]);
      });
    },

    advance() {
      while (pending[0]?.stale()) {
        if (decoding?.upload === pending[0]) discardDecode();
        pending.shift()!.resolve();
      }
      const upload = pending[0];
      if (!upload) return;
      const { textures, work } = upload;
      // Resolving wakes the synchronous actor attachment. Give the last upload
      // its own displayed frame so the two costs cannot land in one gap.
      if (upload.next === textures.length) {
        if (work) work.yieldWallMs += performance.now() - upload.queuedAt;
        pending.shift()!.resolve();
        if (pending[0]) prepareNext(pending[0]);
        return;
      }
      prepareNext(upload);
      const texture = textures[upload.next];
      let bitmap: ImageBitmap | undefined;
      if (decoding?.texture === texture) {
        if (decoding.pending && performance.now() < decoding.deadline) return;
        if (decoding.pending) useDirectUploads();
        else {
          if (decoding.source === texture.image) bitmap = decoding.bitmap;
          else decoding.bitmap?.close();
          decoding = undefined;
        }
      }
      try {
        const at = work ? performance.now() : 0;
        uploadTexture(texture, bitmap);
        initialized.add(texture);
        upload.next++;
        if (work) {
          work.yieldWallMs += at - upload.queuedAt;
          upload.queuedAt = performance.now();
          const elapsed = upload.queuedAt - at;
          work.textureCount++;
          work.initTextureCpuMs += elapsed;
          work.maxInitTextureCpuMs = Math.max(work.maxInitTextureCpuMs, elapsed);
        }
        prepareNext(upload);
      } catch (error) {
        discardDecode();
        pending.shift()!.reject(error);
      }
    },

    dispose() {
      disposed = true;
      discardDecode();
      stopWorker();
      // The owning load releases its model; the queue never disposes textures.
      for (const upload of pending.splice(0)) upload.reject(new DOMException('Stage changed', 'AbortError'));
    },
  };
}
