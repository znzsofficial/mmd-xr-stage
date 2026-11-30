import { Vector3, type DirectionalLight } from 'three';
import type { WardrobeModel } from '../wardrobe/model';

/** Only the simple plinth opts in. Its light uses Three's fixed orthographic
 * projection. Settle the decision after the room's last display writes. */
export function createFloorShadow() {
  let shadow: DirectionalLight['shadow'] | null = null;
  let layers: number | undefined;
  const sunPosition = new Vector3(), targetPosition = new Vector3();
  const wardrobes = new WeakSet<WardrobeModel>();

  function invalidate() {
    if (shadow) shadow.needsUpdate = true;
  }

  function observeWardrobe(wardrobe: WardrobeModel) {
    if (wardrobes.has(wardrobe)) return;
    wardrobes.add(wardrobe);
    // The bound wardrobe clears skin listeners when its actor retires. The
    // slot finder also writes wireframe directly, which WebGL copies to depth.
    wardrobe.skin.subscribe(invalidate);
    const preview = wardrobe.preview;
    wardrobe.preview = key => { preview(key); invalidate(); };
  }

  function restore() {
    if (shadow) shadow.autoUpdate = true;
    shadow = null;
  }

  function prepare(sun: DirectionalLight, reuse: boolean, viewLayers: number) {
    const next = sun.shadow;
    const newLight = shadow !== next;
    if (newLight) { restore(); shadow = next; }
    if (!reuse || !sun.castShadow) {
      next.autoUpdate = true;
      return;
    }

    const mask = next.camera.layers.mask;
    const casterLayers = (mask & ~1) !== 0 ? mask : viewLayers;
    const map = next.map;
    // Both r187 shadow passes consume the per-light request. Never clear it
    // here: the renderer may not have reached the pass on the previous frame.
    if (newLight || next.autoUpdate || casterLayers !== layers || !map ||
      map.width !== next.mapSize.x || map.height !== next.mapSize.y ||
      !sunPosition.equals(sun.position) || !targetPosition.equals(sun.target.position)) {
      next.needsUpdate = true;
      sunPosition.copy(sun.position);
      targetPosition.copy(sun.target.position);
      layers = casterLayers;
    }
    next.autoUpdate = false;
  }

  return { invalidate, observeWardrobe, prepare, restore };
}
