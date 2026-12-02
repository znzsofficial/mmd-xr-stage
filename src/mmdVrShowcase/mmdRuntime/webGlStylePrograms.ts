import { Group, SkinnedMesh, type BufferGeometry, type Camera, type MeshToonMaterial,
  type Object3D, type Scene, type WebGLRenderer } from 'three';

type Preparation = (renderer: WebGLRenderer, scene: Scene, camera: Camera) => void;
type DrawQueue = { jobs: Set<Preparation>; detach(): void };
const queues = new WeakMap<Scene, DrawQueue>();

// Wait for the room's real color target and camera (the union camera in XR).
// In r187 this hook runs before the main render pushes its light/clipping state.
export function prepareOnStyleDraw(scene: Scene, prepare: Preparation) {
  let queue = queues.get(scene);
  if (!queue) {
    const before = scene.onBeforeRender;
    const jobs = new Set<Preparation>();
    function detach() {
      if (scene.onBeforeRender === onDraw) scene.onBeforeRender = before;
      if (queues.get(scene)?.jobs === jobs) queues.delete(scene);
    }
    const onDraw: Scene['onBeforeRender'] = (...args) => {
      before.apply(scene, args);
      const [renderer, drawnScene, camera] = args;
      if (drawnScene !== scene || scene.overrideMaterial || !('isWebGLRenderer' in renderer) || renderer.isWebGLRenderer !== true) return;
      if (renderer.xr.isPresenting) {
        if (camera !== renderer.xr.getCamera() || renderer.xr.getFrame()?.session.visibilityState !== 'visible') return;
      } else if (renderer.getRenderTarget() !== null) return;
      detach();
      for (const job of jobs) job(renderer, scene, camera);
      jobs.clear();
    };
    scene.onBeforeRender = onDraw;
    queue = { jobs, detach };
    queues.set(scene, queue);
  }
  const { jobs, detach } = queue;
  jobs.add(prepare);
  return () => { jobs.delete(prepare); if (!jobs.size) detach(); };
}

type StagedMaterial = { cacheKey: string; stage(): () => boolean };
type Program = { program?: WebGLProgram; cacheKey: string; isReady(): boolean };
type Programs = { programs?: ReadonlyMap<string, Program> };

export function linkStylePrograms(renderer: WebGLRenderer, scene: Scene, camera: Camera, root: Object3D,
  variants: ReadonlyMap<MeshToonMaterial, StagedMaterial>) {
  const geometries = new Map<BufferGeometry, Set<MeshToonMaterial>>();
  const staged = new Map<MeshToonMaterial, StagedMaterial>();
  root.traverseVisible(object => {
    const mesh = object as SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.layers.test(camera.layers)) return;
    const { geometry, material } = mesh;
    const materials = Array.isArray(material) ? geometry.groups.map(group => material[group.materialIndex!]) : [material];
    for (const slot of materials) {
      const toon = slot as MeshToonMaterial;
      const variant = variants.get(toon);
      // SubTexture can change its shader key in onBeforeRender based on UV1.
      // Leave those draws on their normal draw-time path.
      if (!slot?.visible || !variant || slot.userData.mmdSphereMap?.mode === 'subTexture') continue;
      let group = geometries.get(geometry);
      if (!group) geometries.set(geometry, group = new Set());
      group.add(toon);
      staged.set(toon, variant);
    }
  });
  let valid = true;
  if (staged.size) {
    const compileRoot = new Group();
    // No clones of the materials or GPU buffers. These carriers are never drawn.
    for (const [geometry, slots] of geometries) compileRoot.add(new SkinnedMesh(geometry, [...slots]));
    const restore: (() => boolean)[] = [];
    try {
      for (const variant of staged.values()) restore.push(variant.stage());
      renderer.compile(compileRoot, camera, scene);
    } catch { valid = false; }
    finally { for (const finish of restore) if (!finish()) valid = false; }
  }
  const programs = new Set<Program>();
  for (const [material, variant] of staged) {
    const cache = renderer.properties.get(material) as Programs;
    for (const program of cache.programs?.values() ?? []) {
      if (program.cacheKey.endsWith(variant.cacheKey)) programs.add(program);
    }
  }
  const pending = new Set(programs);
  return {
    current() {
      return [...programs].every(program => program.program && renderer.info.programs?.some((live: unknown) => live === program));
    },
    ready() {
      if (!valid) return false;
      const gl = renderer.getContext();
      for (const program of pending) {
        // Unlike compileAsync's currentProgram lookup, these references stay
        // on the candidate while Three continues to draw the previous style.
        if (!program.isReady()) continue;
        if (!program.program || !gl.getProgramParameter(program.program, gl.LINK_STATUS)) return false;
        pending.delete(program);
      }
      return pending.size ? null : true;
    },
  };
}
