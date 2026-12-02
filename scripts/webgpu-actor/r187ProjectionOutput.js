// r187 resolves its internal eye 0/1 linear-color targets through a mono quad
// per eye (_renderOutputLayers). WebGPUBackend honors the binding's descriptor
// for ArrayCamera draws, but for that quad picks the destination by source eye
// ordinal. Preserve the source index; remap only the external attachment view.
// Confined to the active WebGPU room renderer; remove after verifying both slice
// orders on a Three release that uses xrViewDescriptors in the mono branch.
export function bindR187ProjectionOutput(renderer) {
  const backend = renderer.backend, original = backend._createExternalTextureViews;
  if (!backend.isWebGPUBackend || typeof original !== 'function') throw Error('Unexpected r187 projection attachment API');
  backend._createExternalTextureViews = function(context, texture) {
    const ordinal = context.activeCubeFace, descriptor = texture.xrViewDescriptors?.[ordinal];
    if (renderer.xr.isPresenting && context.renderTarget === renderer.getOutputRenderTarget() &&
        !context.camera?.isArrayCamera && descriptor && descriptor.baseArrayLayer !== ordinal) {
      context.activeCubeFace = descriptor.baseArrayLayer;
      try { return original.call(this, context, texture); }
      finally { context.activeCubeFace = ordinal; }
    }
    return original.call(this, context, texture);
  };
  return () => { backend._createExternalTextureViews = original; };
}

export function getR187ColorConversionTarget(renderer, output) {
  try { return renderer._frameBufferTargets?.get(output) ?? null; }
  catch { return null; }
}

// With color conversion Three resolves scene MSAA before the projection draw.
// Read only allocated scene attachments; the projection texture can report 1x
// even when the actual scene is multisampled. These fields are diagnostic only.
export function readR187SceneSamples(renderer) {
  try {
    const output = renderer.getOutputRenderTarget();
    if (!output) return null;
    const target = renderer.needsFrameBufferTarget ? getR187ColorConversionTarget(renderer, output) : output;
    if (!target?.texture || !renderer.backend.has(target.texture)) return null;
    const data = renderer.backend.get(target.texture);
    const samples = data.msaaTextures ? Array.from(data.msaaTextures, t => t?.sampleCount) : [data.msaaTexture?.sampleCount ?? data.texture?.sampleCount];
    const first = samples[0];
    return Number.isInteger(first) && first > 0 && samples.every(n => n === first) ? first : null;
  } catch { return null; }
}
