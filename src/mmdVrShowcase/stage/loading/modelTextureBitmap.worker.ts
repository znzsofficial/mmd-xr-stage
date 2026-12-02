import { isBitmapUploadPng } from '../../mmdRuntime/staticPng';

export type ModelTextureBitmapRequest = { id: number; file: File; width: number; height: number };
export type ModelTextureBitmapReply = { id: number; bitmap?: ImageBitmap };

self.onmessage = async ({ data: request }: MessageEvent<ModelTextureBitmapRequest>) => {
  let bitmap: ImageBitmap | undefined;
  try {
    if (await isBitmapUploadPng(request.file, request)) {
      bitmap = await createImageBitmap(request.file, { premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
      if (bitmap.width !== request.width || bitmap.height !== request.height) {
        bitmap.close();
        bitmap = undefined;
      }
    }
  } catch { /* The owner still has the loader's original image. */ }
  const reply: ModelTextureBitmapReply = { id: request.id, bitmap };
  try { self.postMessage(reply, { transfer: bitmap ? [bitmap] : [] }); }
  catch { bitmap?.close(); }
};
