import type { Matrix4 } from 'three';
import { createBodyDisplay } from '../bodyState/runtime';
import type { PoseSolver } from '../pose/poseSolver';
import type { WardrobeModel } from '../wardrobe/model';
import { fitChestCompression } from './chestCompression';
import { beginFingertipFit } from './fingertipIndent';
import type { RuntimeEntry } from './mmdRuntimeEntry';
import type { RoomActorBinding } from './roomActorBackend';
import type { PhysicsPoseDisplay } from './physicsPoseDisplay';
import { fitPoseSkirt } from './poseSkirtClearance';
import { FINGERTIP_MASK, TrackedPressure } from './trackedPressure';
import { fitSleeveClearance } from './sleeveClearance';
import { releaseAll } from './cleanup';

export type ActorDisplayEntry = RuntimeEntry & {
  actorBinding?: RoomActorBinding;
  editor?: PoseSolver;
  poseSkirt?: ReturnType<typeof fitPoseSkirt>;
  skirtRefitPending?:boolean;
  chest?: ReturnType<typeof fitChestCompression>;
  sleeveClearance?: ReturnType<typeof fitSleeveClearance>;
  bodyDisplay?: ReturnType<typeof createBodyDisplay>;
  wardrobe?: WardrobeModel;
  fingertipFit?: ReturnType<typeof beginFingertipFit>;
  fingertip?: ReturnType<ReturnType<typeof beginFingertipFit>>;
  trackedPressure?: TrackedPressure;
  displayHands: { mask: number; colliders?: () => readonly Matrix4[]; radius?: () => number };
  physicsDisplay?: PhysicsPoseDisplay;
};

export function bodyDisplay(entry: ActorDisplayEntry) {
  if (entry.chest === undefined) entry.chest = fitChestCompression(entry.model.mesh);
  return entry.bodyDisplay ??= createBodyDisplay(entry.model.mesh, entry.chest);
}

function restoreBodyLayers(entry: ActorDisplayEntry) {
  entry.sleeveClearance?.restore();
  entry.chest?.restore();
  entry.bodyDisplay?.restore();
  entry.wardrobe?.restore();
}

export function restorePoseBeforeFrame(entry: ActorDisplayEntry, physicsOn: boolean, reset: boolean, reseed: boolean) {
  if (!physicsOn || reset || !entry.editor) entry.poseSkirt?.clear();
  else entry.poseSkirt?.restore();
  restoreBodyLayers(entry);
  if (!physicsOn || reset || reseed) entry.fingertip?.reset();
  else entry.fingertip?.restore();
  entry.physicsDisplay?.restore(!physicsOn || reset);
}

// A new evaluator or explicit physics reset must not inherit any filter history.
export function clearPoseForRebind(entry: ActorDisplayEntry) {
  entry.skirtRefitPending=false;
  releaseAll('Failed to restore MMD display layers', [
    () => entry.poseSkirt?.clear(),
    () => entry.sleeveClearance?.restore(),
    () => entry.chest?.restore(),
    () => entry.bodyDisplay?.restore(),
    () => entry.wardrobe?.restore(),
    () => entry.chest?.reset(),
    () => entry.sleeveClearance?.reset(),
    () => entry.fingertip?.reset(),
    () => entry.physicsDisplay?.restore(true),
  ]);
}

export function restoreHiddenPose(entry: ActorDisplayEntry) {
  entry.sleeveClearance?.reset();
  entry.fingertip?.reset();
  entry.chest?.restore();
  entry.chest?.reset();
  entry.bodyDisplay?.restore();
  entry.wardrobe?.restore();
}

export function releaseRemovedPose(entry: ActorDisplayEntry) {
  const fingertip = entry.fingertip;
  entry.fingertip = null;
  entry.fingertipFit = undefined;
  // Wardrobe restoration belongs to model disposal, after the backend is released.
  releaseAll('Failed to release MMD display layers', [
    () => entry.sleeveClearance?.reset(),
    () => fingertip?.reset(),
    () => entry.chest?.restore(),
    () => entry.bodyDisplay?.restore(),
    () => entry.physicsDisplay?.restore(true),
  ]);
}

export type RecordSkirtWork = (phase:'fit'|'display', ms:number)=>void;
export function seedEditedSkirt(entry: ActorDisplayEntry, record?:RecordSkirtWork) {
  const start=record?performance.now():0;
  entry.skirtRefitPending=false;
  if (entry.poseSkirt === undefined) entry.poseSkirt = entry.actorBinding?.fitEditedSkirt
    ? entry.actorBinding.fitEditedSkirt() : fitPoseSkirt(entry.model.mesh);
  entry.poseSkirt?.seed();
  entry.poseSkirt?.present();
  if(record)record('fit',performance.now()-start);
}

// Called only after a successful evaluation, with the visual model scale restored.
export function presentEvaluatedPose(entry: ActorDisplayEntry, seconds: number, physicsDelta: number | undefined,
  prevSeconds: number | undefined, physicsOn: boolean, resetPressure: boolean, dancePressure: boolean, record?:RecordSkirtWork,
  keepSleevesClear = false) {
  const { mask, colliders, radius } = entry.displayHands;
  const handMask = physicsOn ? mask : 0;
  entry.wardrobe?.present();
  let bodyBonesChanged = entry.bodyDisplay?.apply() ?? false;
  const bodyParams = entry.bodyDisplay?.settings;

  // Continue the release even after tracking drops out. Controller-only VR needs no surface query.
  if (dancePressure || handMask || (physicsOn && entry.trackedPressure)) {
    if (entry.chest === undefined) entry.chest = fitChestCompression(entry.model.mesh);
    if (entry.chest && handMask && colliders) {
      entry.trackedPressure ??= new TrackedPressure();
      entry.trackedPressure.prepare(colliders(), handMask, radius?.() ?? .033);
      if ((handMask & FINGERTIP_MASK) && entry.fingertip === undefined) {
        entry.fingertipFit ??= beginFingertipFit(entry.model.mesh, entry.chest.affectedBones, entry.chest.width);
        entry.fingertip = entry.fingertipFit();
        if (entry.fingertip !== undefined) entry.fingertipFit = undefined;
      }
    } else if (entry.trackedPressure) entry.trackedPressure.mask = 0;

    // Blend with the last surface sample, then fit the fingertip on this frame's final bone pose.
    if (entry.chest?.apply(seconds, physicsDelta, resetPressure, dancePressure, entry.trackedPressure,
      entry.fingertip?.tipBroadGain, bodyParams?.compression, bodyParams?.rebound)) bodyBonesChanged = true;
    if (physicsOn && bodyParams?.compression !== 0) {
      entry.fingertip?.apply(entry.trackedPressure, physicsDelta ?? Math.max(0, seconds - (prevSeconds ?? seconds)),
        bodyParams?.compression, bodyParams?.rebound);
    } else if (bodyParams?.compression === 0) entry.fingertip?.reset();
  } else entry.chest?.reset();
  if (keepSleevesClear && !entry.editor) {
    if (entry.sleeveClearance === undefined) entry.sleeveClearance=fitSleeveClearance(entry.model);
    if (entry.sleeveClearance?.present(physicsDelta ?? 0, resetPressure)) bodyBonesChanged = true;
  } else entry.sleeveClearance?.reset();
  if (bodyBonesChanged) entry.model.mesh.skeleton.update();
  if (physicsOn && entry.editor) {
    // A completed foot/torso edit can invalidate the old field without any
    // discontinuity in Bullet. Fit the final displayed pose, once, after IK
    // and the body/wardrobe layers. Don't restart cloth simulation on release.
    if(entry.skirtRefitPending)seedEditedSkirt(entry,record);
    else if(entry.poseSkirt?.hasField){
      const start=record?performance.now():0;
      entry.poseSkirt.present();
      if(record)record('display',performance.now()-start);
    }
  }
}
