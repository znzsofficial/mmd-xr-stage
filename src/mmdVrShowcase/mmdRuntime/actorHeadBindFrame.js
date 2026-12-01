import { Vector3 } from 'three';

// Bind evidence uses the eye positions, never their current gaze or rig axes.
export function actorHeadBindFrame(mesh) {
  const skeleton = mesh.skeleton;
  const bone = (...names) => skeleton?.bones.findIndex(b => [b.name, b.userData.mmdBoneName, b.userData.mmdEnglishBoneName]
    .some(name => typeof name === 'string' && names.includes(name.toLowerCase()))) ?? -1;
  const head = bone('頭', '头', 'head'), left = bone('左目', 'left eye', 'eye_l'), right = bone('右目', 'right eye', 'eye_r');
  if ([head, left, right].some(i => !skeleton?.boneInverses[i])) return null;
  const toHead = skeleton.boneInverses[head];
  const bindEye = i => new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert()).applyMatrix4(toHead);
  const a = bindEye(left), b = bindEye(right), span = a.clone().sub(b), width = span.length();
  if (!Number.isFinite(width) || width < .0001) return null;
  const up = new Vector3(0, 1, 0).transformDirection(mesh.bindMatrix).transformDirection(toHead);
  span.normalize();
  const forward = span.clone().cross(up);
  if (!(forward.lengthSq() >= .5)) return null;
  forward.normalize();
  // Some rigs label L/R in viewer space. The loader converts PMX forward to +Z.
  const bindFront = new Vector3(0, 0, 1).transformDirection(mesh.bindMatrix).transformDirection(toHead);
  if (forward.dot(bindFront) < 0) forward.negate();
  return { head:skeleton.bones[head], up, forward, span:span.multiplyScalar(width), origin:a.lerp(b, .5) };
}
