import { float, fwidth, smoothstep } from 'three/tsl';

// Keep the authored softness unless the whole transition fits inside a pixel.
// Widen around the same threshold, using the current eye's fragment footprint.
export function toonBand(low, high, signal) {
  const padding = fwidth(signal).sub(float(high).sub(low)).max(0).mul(.5);
  return smoothstep(float(low).sub(padding), float(high).add(padding), signal);
}
