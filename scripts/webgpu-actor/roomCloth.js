import { fitRig } from '../../src/mmdVrShowcase/mmdRuntime/gpuCloth/rig.js';
import { makeHandSamples } from '../../src/mmdVrShowcase/mmdRuntime/gpuCloth/handSamples.js';
import { createClothSurface } from './clothSurface.js';
import { createClothDriver } from './clothDriver.js';

// Capture the authored mesh before the TSL facade replaces morph attributes
// and appends new material groups for outlines. No scene/mesh clone.
/** @param {import('three').SkinnedMesh} mesh */
export function prepareRoomCloth(mesh) {
  const rig = fitRig(mesh);
  return Object.assign(rig, { handSamples: makeHandSamples(mesh, rig, { linearOnly: true }) });
}

/**
 * @typedef {'none' | 'unsupported' | 'waiting' | 'preparing' | 'ready' | 'failed'} ClothState
 * @typedef {{cloth: ClothState, nodes: number, clothSteps: number, handSamples?: number, clothError?: string}} ClothMetrics
 */

// The owning XR callback initializes the Three buffers and performs every
// dispatch. The pipeline's async compile only publishes a handle for later.
/**
 * @param {import('three/webgpu').WebGPURenderer} renderer
 * @param {import('@yohawing/three-mmd-loader').ThreeMmdModel} model
 * @param {ReturnType<typeof prepareRoomCloth>} rig
 * @param {ClothMetrics} log
 * @param {Pick<ReturnType<typeof import('./floorGpuTiming.js').createFloorGpuTiming>, 'clothPass'>} [gpuTiming]
 */
export function roomCloth(renderer, model, rig, log, gpuTiming) {
  /** @type {Awaited<ReturnType<typeof createClothDriver>> | undefined} */
  let driver;
  /** @type {ReturnType<typeof createClothSurface> | undefined} */
  let surface;
  let setup, retired = false, active = false, interrupted = true;
  const abort = new AbortController();
  log.cloth = 'waiting'; log.nodes = rig.nodes.length; log.handSamples = rig.handSamples.faces.length;
  function initialize() {
    try {
      surface = createClothSurface(renderer, model.mesh, rig);
      surface.setEnabled(false);
      log.cloth = 'preparing';
      setup = createClothDriver(renderer, model, rig, surface, abort.signal, gpuTiming).then(d => {
        if (retired) { d.dispose(); return; }
        driver = d; log.cloth = 'ready';
      }).catch(fail);
    } catch (error) { fail(error); }
  }
  function fail(e) {
    if (retired) return;
    log.cloth = 'failed'; log.clothError = String(e?.message ?? e);
    driver?.dispose(); driver = undefined; surface?.dispose(); surface = undefined;
  }
  function suspend() {
    if (active) { surface?.setEnabled(false); driver?.reset(); }
    active = false; interrupted = true;
  }
  return {
    get active() { return active; },
    // Split readiness from submission: the stage must choose its Bullet
    // topology *before* the model evaluates the pose used by the solver.
    /** @param {boolean} enabled */
    ready(enabled) {
      if (!retired && enabled && !driver && !setup && log.cloth !== 'failed') initialize();
      return !!driver && !retired;
    },
    suspend,
    interrupt() { interrupted = true; },
    /**
     * @param {number} dt
     * @param {boolean} enabled
     * @param {readonly (import('three').Vector3|null)[] | null} palms
     */
    frame(dt, enabled, palms) {
      if (retired || log.cloth === 'failed') return;
      if (!driver) { if (enabled && !setup) initialize(); return; }
      try {
        if (!enabled) { suspend(); return; }
        if (!active || interrupted) driver.reset();
        active = true; interrupted = false;
        log.clothSteps += driver.step(dt, palms);
        surface.setEnabled(true);
      } catch (e) { fail(e); }
    },
    dispose() {
      retired = true; driver?.dispose(); abort.abort(); surface?.dispose();
      driver = surface = undefined;
    },
  };
}
