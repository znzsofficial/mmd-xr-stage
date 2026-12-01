import type { Bone, SkinnedMesh, Vector3 } from 'three';

export interface ActorHeadBindFrame {
  head: Bone;
  up: Vector3;
  forward: Vector3;
  span: Vector3;
  origin: Vector3;
}

export function actorHeadBindFrame(mesh: SkinnedMesh): ActorHeadBindFrame | null;
