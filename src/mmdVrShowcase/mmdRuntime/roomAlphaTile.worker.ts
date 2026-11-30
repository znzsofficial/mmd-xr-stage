import { sampleMmdTextureAlphaTile } from '@yohawing/three-mmd-loader/three';
import type { AlphaTileReply, AlphaTileRequest } from './roomAlphaTileWorker';

async function sample({ file, width, height }: AlphaTileRequest) {
  const bitmap = await createImageBitmap(file);
  let canvas: OffscreenCanvas | undefined;
  try {
    if (bitmap.width !== width || bitmap.height !== height) return undefined;
    canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    // Read the original texels in the same top-down order as the DOM canvas.
    ctx.drawImage(bitmap, 0, 0);
    return sampleMmdTextureAlphaTile(ctx.getImageData(0, 0, width, height).data, width, height);
  } finally {
    bitmap.close();
    if (canvas) canvas.width = 0;
  }
}

self.onmessage = async ({ data: request }: MessageEvent<AlphaTileRequest>) => {
  const tile = await sample(request).catch(() => undefined);
  const reply: AlphaTileReply = { id: request.id, tile };
  const buffer = tile?.buffer;
  self.postMessage(reply, { transfer: buffer instanceof ArrayBuffer ? [buffer] : [] });
};
