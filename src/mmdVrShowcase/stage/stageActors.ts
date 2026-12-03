import * as THREE from "three";
import { relativePath } from "../../mmdImport/folderFiles";
import { stageFullMessage, useBackpack, type BackpackCommand, type BackpackLive } from "../backpack/store";
import type { AssetLoadFailure, AssetLoadTask } from "./loading/mmdAssetLoadQueue";
import type { MmdModelTransform, MmdProjectModelAssets, MmdRuntimeHandle } from "../mmdRuntime/mmdRuntime";
import { stageAssetLimit, type MmdVrAssetSlot, type MmdVrObjectSlot } from "../backpack/sessionAssets";
import { createMmdVrGltfLoader } from "./loading/mmdVrGltf";
import { setObjectHeadingDegrees } from "./objectHeading";
import { prepareStageObject } from "./loading/prepareStageObject";
import { disposeStageObject } from "./loading/disposeStageObject";
import { firstCharacterScale } from "./loading/firstCharacterScale";
import {createPlacementWork,type PlacementWork} from '../diagnostics/placementWork';
import type {RestoreMotionWork} from '../diagnostics/roomRestoreTiming';
import { wristSockets } from '../play/wristSocket';
import { wandMorphNames } from '../play/wandResponse';
import { useStagePlay } from '../play/stagePlay';
import {
  applySavedModel, applySavedObject, snapshotModel, snapshotObject,
  type SavedModel, type SavedObject, type StageSnapshot,
} from "./stageSnapshot";

type StageObject = {
  slot: MmdVrObjectSlot; group: THREE.Group; name: string; ownsBitmaps: boolean; defaultPosition: [number, number, number];
};
const abort = () => new DOMException("Stage changed", "AbortError");
const savedModel = (m: MmdProjectModelAssets) => snapshotModel({ file: m.modelFile, transform: m.transform,
  visible: m.visible, materialVisible: m.materialVisible, materialOverrides: m.materialOverrides });
const modelBindings = (m: MmdProjectModelAssets) => ({ body: m.bodyMotionFile ?? undefined, face: m.faceMotionFile ?? undefined });

// Rest-geometry proxy: measure only when a root first goes live. Applying the
// current root matrix later tracks move/turn/scale without skinning vertices.
const localBounds = new WeakMap<THREE.Object3D, THREE.Box3>();
const morphLists = new WeakMap<THREE.Object3D, readonly string[]>();
function propMorphs(root:THREE.Object3D){
  let list=morphLists.get(root);
  if(!list){const names=new Set<string>();root.traverse(child=>{
    const mesh=child as THREE.SkinnedMesh;
    if(mesh.isSkinnedMesh)for(const name of wandMorphNames(mesh))names.add(name);
  });list=[...names];morphLists.set(root,list);}return list;
}
function liveBounds(root: THREE.Object3D | null) {
  if (!root) return undefined;
  let local = localBounds.get(root);
  if (!local) {
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert(), matrix = new THREE.Matrix4(), box = new THREE.Box3();
    local = new THREE.Box3();
    root.traverse(child => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      box.copy(mesh.geometry.boundingBox).applyMatrix4(matrix.multiplyMatrices(inverse, child.matrixWorld));
      local!.union(box);
    });
    localBounds.set(root, local);
  }
  if (local.isEmpty()) return undefined;
  root.updateWorldMatrix(true, false);
  const world = local.clone().applyMatrix4(root.matrixWorld);
  const center = world.getCenter(new THREE.Vector3()).toArray(), size = world.getSize(new THREE.Vector3()).toArray();
  return [...center, ...size].every(Number.isFinite) ? { center, size } : undefined;
}

/** One room's owned actors. File references and snapshots, never their renderables, survive a switch. */
export function createStageActors(scene: THREE.Scene, runtime: MmdRuntimeHandle, physicsEnabled: () => boolean, currentTime: () => number) {
  const objects = new Map<string, StageObject>();
  const committedModels = new Map<File, string>();
  const repairs = new Map<File, AssetLoadFailure>();
  let nextRepair = 0;
  const forgotten = new Set<File>(); // Retired restore tasks cannot resurrect a put-away item on retry.
  const editedSlots = new WeakMap<File, Set<'body'|'face'>>();
  const models = () => runtime.exportProjectModels().filter(m => committedModels.get(m.modelFile) === m.id);
  let nextObject = 0;

  function mountedId(kind: MmdVrAssetSlot["kind"], file: File) {
    if (kind === "model") return committedModels.get(file);
    for (const [id, object] of objects) if (object.slot.objectFile === file) return id;
  }

  function canInsert(kind: MmdVrAssetSlot["kind"], file: File, stale: () => boolean, source: "place" | "restore") {
    if (stale()) throw abort();
    if (mountedId(kind, file) !== undefined) {
      if (source === "place") throw abort(); // A previously confirmed fresh drop cannot move a different instance.
      return false;
    }
    const count = kind === "model" ? committedModels.size : objects.size;
    if (count >= stageAssetLimit(kind)) throw new Error(stageFullMessage());
    return true;
  }

  function listModels() {
    const ids = new Set(committedModels.values());
    return runtime.listModels().filter(model => ids.has(model.id));
  }

  function retireModel(id: string) {
    try {
      runtime.removeModel(id);
    } catch (error) {
      // Release can report a cleanup error after detaching the instance.
      if (runtime.getModelRoot(id)) throw error;
      console.error("[mmdVr] model cleanup failed", error);
    }
  }

  async function loadModel(file: File, companions: readonly File[], options: {
    transform: Partial<MmdModelTransform>;
    saved?: SavedModel;
    stale: () => boolean;
    work?: PlacementWork;
  }) {
    const { saved, stale, transform, work } = options;
    if (stale()) throw abort();
    const report = await runtime.addModel(file, companions, {
      physics: physicsEnabled(), transform: saved?.transform ?? transform, isStale: stale, work,
    });
    try {
      if (stale()) throw abort();
      if (saved) applySavedModel(runtime, report.modelId, saved);
      const warning = [...new Set([...report.missingTextures, ...report.textureWarnings])].join("\n");
      return { modelId: report.modelId, warning };
    } catch (error) {
      retireModel(report.modelId);
      throw error;
    }
  }

  function releaseObject(id: string, obj: StageObject) {
    objects.delete(id);
    try {
      scene.remove(obj.group);
    } catch (error) {
      console.error("[mmdVr] stage object detach failed", error);
    } finally {
      disposeStageObject(obj.group, obj.ownsBitmaps);
    }
  }

  async function loadObject(slot: MmdVrObjectSlot, x: number, stale: () => boolean, saved?: SavedObject, place?: Extract<BackpackCommand, {type:"place"}>, y=0) {
    const source = place ? "place" : "restore";
    if (!canInsert("object", slot.objectFile, stale, source)) return;
    const request = createMmdVrGltfLoader(slot.objectFile, slot.companionFiles);
    let ownsBitmaps = !THREE.Cache.enabled;
    let group: THREE.Group | undefined;
    try {
      group = (await request.loader.loadAsync(request.url)).scene;
      ownsBitmaps &&= !THREE.Cache.enabled;
      if (!canInsert("object", slot.objectFile, stale, source)) return;
      if (request.resourceError) throw request.resourceError;
      prepareStageObject(group);
      group.userData.stagePropSolid = true;
      const defaultPosition: [number, number, number] = [x, y, place?.z ?? -2.2];
      group.position.set(...defaultPosition);
      if (saved) applySavedObject(group, saved);
      if (place) {
        group.position.set(place.x, y, place.z);
        setObjectHeadingDegrees(group, place.yaw);
        group.visible = true;
      }
      scene.add(group);
      objects.set(`object:${++nextObject}`, { group, slot, ownsBitmaps, defaultPosition, name: slot.objectFile.name.replace(/\.(gltf|glb)$/i, "") });
      group = undefined; // The room now owns the decoded group.
    } finally {
      try { if (group) disposeStageObject(group, ownsBitmaps); }
      finally { request.revoke(); }
    }
  }

  function capture(): Pick<StageSnapshot, "assets" | "models" | "objects"> {
    const active = models();
    // Bag slots resolve companions from the current page library on restore.
    // Keeping the old whole-library array here would pin unrelated, deleted files
    // in every inactive room. Explicit non-bag sessions still own their files.
    const bagFiles = new Set(useBackpack.getState().entries.map(e => e.file));
    const assets: MmdVrAssetSlot[] = active.map(m => ({ kind: "model", modelFile: m.modelFile,
      companionFiles: bagFiles.has(m.modelFile) ? [] : m.companionFiles, bodyMotionFile: m.bodyMotionFile, faceMotionFile: m.faceMotionFile }));
    return { assets: [...assets, ...Array.from(objects.values(), o => bagFiles.has(o.slot.objectFile) ? { ...o.slot, companionFiles: [] } : o.slot)], models: active.map(savedModel),
      objects: Array.from(objects.values(), o => snapshotObject(o.slot.objectFile, o.group)) };
  }

  function publishLive() {
    const s = useBackpack.getState(), ids = new Map(s.entries.map(e => [e.file, e.id]));
    const live: Record<string, BackpackLive> = {};
    const bindings = { ...s.bindings };
    for (const m of models()) {
      const id = ids.get(m.modelFile);
      if (!id) continue;
      const t = m.transform;
      const root = runtime.getModelRoot(m.id), bounds = liveBounds(root);
      const sockets = root ? wristSockets(root) : {};
      bindings[id] = modelBindings(m);
      live[id] = { runtimeId: m.id, position: [t.positionX, t.positionY, t.positionZ], visible: m.visible, wrists:{left:!!sockets.left,right:!!sockets.right}, ...(root && {propMorphs:propMorphs(root)}), ...(bounds && { bounds }) };
    }
    for (const [runtimeId, o] of objects) {
      const id = ids.get(o.slot.objectFile);
      if (!id) continue;
      const bounds = liveBounds(o.group);
      live[id] = { runtimeId, position: o.group.position.toArray(), visible: o.group.visible, ...(bounds && { bounds }) };
    }
    // The same character may have different actions in two rooms. Publish the
    // files actually bound to the active instance atomically with its new id.
    useBackpack.setState({ live, bindings });
    const carrier=useStagePlay.getState().character?.assetId;
    if(carrier && live[carrier]?.visible===false)useStagePlay.getState().stow();
  }

  function putAway(runtimeId: string) {
    const obj = objects.get(runtimeId), m = models().find(m => m.id === runtimeId);
    if (!m && !obj) return;
    const saved = m ? savedModel(m) : snapshotObject(obj!.slot.objectFile, obj!.group);
    const id = useBackpack.getState().entries.find(e => e.file === saved.file)?.id;
    if (id && useStagePlay.getState().character?.assetId === id) useStagePlay.getState().stow();
    if (id && useBackpack.getState().draft === id) useBackpack.getState().cancelPlace();
    if (obj) releaseObject(runtimeId, obj);
    else {
      retireModel(runtimeId);
      committedModels.delete(saved.file);
    }
    forgotten.add(saved.file);
    repairs.delete(saved.file);
    if (id) useBackpack.setState(s => ({
      stored: { ...s.stored, [id]: saved },
      bindings: m ? { ...s.bindings, [id]: modelBindings(m) } : s.bindings,
    }));
  }

  function companions(file: File, fallback: File[]) {
    const bag = useBackpack.getState();
    return bag.entries.some(e => e.file === file) ? [...bag.files] : fallback;
  }

  function warn(file: File, message: string) {
    repairs.set(file, { id: repairs.get(file)?.id ?? `repair:${++nextRepair}`, phase: "model", fileName: relativePath(file), message });
  }

  function repairTasks(stale: () => boolean): AssetLoadTask[] {
    return Array.from(repairs, ([file, failure]) => ({ ...failure, run: async () => {
      if (stale()) throw abort();
      if (repairs.get(file) !== failure) return;
      const old = models().find(m => m.modelFile === file);
      if (!old) { repairs.delete(file); return; }
      const superseded = () => committedModels.get(file) !== old.id || repairs.get(file) !== failure;
      const isStale = () => stale() || superseded();
      let provisionalId: string | undefined;
      try {
        const { modelId, warning } = await loadModel(file, companions(file, old.companionFiles), {
          stale: isStale, saved: savedModel(old), transform: old.transform,
        });
        provisionalId = modelId;
        if (isStale()) throw abort();
        if (warning) throw new Error(warning);
        // A failed repair leaves the previous instance (including current
        // user-chosen motions) visible; swap only once fully rebound.
        runtime.setModelVisible(modelId, false);
        if (old.bodyMotionFile) await runtime.loadMotion(old.bodyMotionFile, "body", modelId, isStale);
        if (old.faceMotionFile) await runtime.loadMotion(old.faceMotionFile, "face", modelId, isStale);
        if (isStale()) throw abort();
        runtime.setModelVisible(modelId, old.visible);
        retireModel(old.id);
        committedModels.set(file, modelId);
        repairs.delete(file);
        provisionalId = undefined;
      } catch (error) {
        if (superseded()) return;
        if (!stale()) warn(file, error instanceof Error ? error.message : String(error));
        throw error;
      } finally {
        if (provisionalId !== undefined) retireModel(provisionalId);
      }
    } }));
  }

  function restoreTasks(slots: readonly MmdVrAssetSlot[], saved: StageSnapshot | null, stale: () => boolean, trace?:{modelWork:PlacementWork[];motionWork:RestoreMotionWork[]}): AssetLoadTask[] {
    const tasks: AssetLoadTask[] = [], chars = slots.filter(s => s.kind === "model"), props = slots.filter(s => s.kind === "object");
    chars.forEach((slot, i) => {
      const file = slot.modelFile, id = `model:${i}`, removed = () => forgotten.has(file);
      const isStale = () => stale() || removed();
      let ownsRestoredModel = false;
      const work=trace?createPlacementWork():undefined;if(work)trace?.modelWork.push(work);
      tasks.push({ id, fileName: relativePath(file), phase: "model", obsolete: removed, run: async () => {
        if (removed() || !canInsert("model", file, stale, "restore")) return;
        let provisionalId: string | undefined;
        try {
          const { modelId, warning } = await loadModel(file, companions(file, slot.companionFiles), {
            work, stale: isStale, saved: saved?.models.find(model => model.file === file),
            transform: { positionX: (i - (chars.length - 1) / 2) * 1.1 },
          });
          provisionalId = modelId;
          if (removed() || !canInsert("model", file, stale, "restore")) return;
          committedModels.set(file, modelId);
          ownsRestoredModel = true;
          provisionalId = undefined;
          // Only the separate texture repair can replace a committed actor.
          if (warning) warn(file, warning);
        } catch (error) {
          if (!removed()) throw error;
        } finally {
          if (provisionalId !== undefined) retireModel(provisionalId);
        }
      } });
      for (const [phase, motion] of [["body", slot.bodyMotionFile], ["face", slot.faceMotionFile]] as const) {
        if (!motion) continue;
        const obsolete = () => removed() || editedSlots.get(file)?.has(phase) === true;
        tasks.push({ id: `${id}:${phase}`, requires: id, phase, obsolete, fileName: `${relativePath(file)} → ${relativePath(motion)}`,
          run: async () => {
            // A no-op model restore satisfies the queue dependency, but does not own a manually placed rig.
            if (!ownsRestoredModel || obsolete()) return;
            const target = committedModels.get(file);
            if (!target) throw new Error("Model not loaded");
            const motionWork = trace ? { slot: phase } : undefined;
            if (motionWork) trace?.motionWork.push(motionWork);
            try {
              await runtime.loadMotion(motion, phase, target, () => stale() || obsolete(), motionWork);
            } catch (error) {
              if (!obsolete()) throw error;
            }
          } });
      }
    });
    props.forEach((slot, i) => {
      const removed = () => forgotten.has(slot.objectFile);
      tasks.push({ id: `object:${i}`, fileName: relativePath(slot.objectFile), phase: "object", obsolete: removed,
        run: async () => {
          if (removed()) return;
          try {
            await loadObject({ ...slot, companionFiles: companions(slot.objectFile, slot.companionFiles) }, (i - (props.length - 1) / 2) * 1.4,
              () => stale() || removed(), saved?.objects.find(o => o.file === slot.objectFile));
          } catch (error) {
            if (!removed()) throw error;
          }
        } });
    });
    return tasks;
  }

  async function execute(command: BackpackCommand, stale: () => boolean, work?: PlacementWork, y=0) {
    const s = useBackpack.getState(), entry = s.entries.find(e => e.id === command.id);
    if (!entry || entry.kind === "motion" || stale()) throw abort();
    const runtimeId = mountedId(entry.kind, entry.file);
    if (command.type === "remove") {
      if (runtimeId) putAway(runtimeId);
      return;
    }
    if (command.type === "motion") {
      if (entry.kind !== "model" || runtimeId !== command.runtimeId) throw abort();
      if (command.file) await runtime.loadMotion(command.file, command.kind, runtimeId, stale);
      else runtime.clearMotion(runtimeId, command.kind);
      if (stale()) throw abort();
      // A retry from the initial restore queue must not put a superseded VMD back.
      const edited = editedSlots.get(entry.file) ?? new Set<'body'|'face'>();
      edited.add(command.kind); editedSlots.set(entry.file, edited);
      return;
    }
    const {x, z, yaw} = command;
    // A move confirmed just before a removal cannot turn into a fresh drop.
    if (command.moveRuntimeId !== runtimeId) throw abort();
    const transform = { positionX:x, positionY:y, positionZ:z, rotationY:yaw };
    if (runtimeId !== undefined) {
      if (entry.kind === "model") {
        runtime.setModelTransform(runtimeId, transform);
        runtime.setModelVisible(runtimeId, true);
        if (physicsEnabled()) runtime.resetPhysics(currentTime(), runtimeId);
      } else {
        const group = objects.get(runtimeId)!.group;
        group.position.set(x, y, z);
        setObjectHeadingDegrees(group, yaw);
        group.visible = true;
      }
      return;
    }
    const companionFiles = s.files.length ? [...s.files] : [entry.file], saved = s.stored[entry.id];
    if (entry.kind === "object") {
      await loadObject({ kind:"object", objectFile:entry.file, companionFiles }, x, stale, saved && "quaternion" in saved ? saved : undefined, command,y);
      return;
    }
    canInsert("model", entry.file, stale, "place");
    const { body, face } = s.bindings[entry.id] ?? {};
    const savedAppearance = saved && "transform" in saved
      ? { ...saved, transform: { ...saved.transform, ...transform }, visible: true }
      : undefined;
    let provisionalId: string | undefined;
    try {
      const { modelId, warning } = await loadModel(entry.file, companionFiles, {
        work, transform, stale, saved: savedAppearance,
      });
      provisionalId = modelId;
      if (stale()) throw abort();
      const scale = saved ? undefined : firstCharacterScale(runtime.getModelRoot(modelId));
      if (scale != null) runtime.setModelTransform(modelId, { scale });
      // Keep a provisional actor out of snapshots and ray selection until its bindings also succeed.
      const hasMotion = Boolean(body || face);
      if (hasMotion) {
        runtime.setModelVisible(modelId, false);
        if (body) await runtime.loadMotion(body, "body", modelId, stale);
        if (face) await runtime.loadMotion(face, "face", modelId, stale);
      }
      canInsert("model", entry.file, stale, "place");
      if (hasMotion) runtime.setModelVisible(modelId, true);
      if (scale != null && physicsEnabled()) runtime.resetPhysics(currentTime(), modelId);
      committedModels.set(entry.file, modelId);
      provisionalId = undefined;
      if (warning) warn(entry.file, warning);
      return warning; // Texture diagnostics allow the same partial preview as initial restore.
    } finally {
      if (provisionalId !== undefined) retireModel(provisionalId);
    }
  }

  return { objects, models, listModels, capture, execute, publishLive, putAway, restoreTasks, repairTasks, repairFailures: () => [...repairs.values()],
    disposeObjects: () => { for (const [id, obj] of objects) releaseObject(id, obj); } };
}
