// Decoders can share one atlas across several draws. Dispose each owned
// texture once, after the adapter has retired everything that samples it.
export function disposeActorStyleMaps(maps) {
  if (!maps) return;
  const textures = new Set(maps.cloth.values());
  for (const t of maps.hair?.values() ?? []) textures.add(t);
  for (const {field,ramp} of maps.face.values()) { textures.add(field); if (ramp) textures.add(ramp); }
  for (const t of textures) t.dispose();
}
