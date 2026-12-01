import { Vector3 } from 'three';
import { objectWorldMatrix, positionWorld, vec4 } from 'three/tsl';

// The eyes locate the portrait in the bind pose. Carry that frame with the
// evaluated head, independently of VMD gaze, local bone axes and actor scale.
export function actorHeadFrame(mesh) {
  const skeleton = mesh.skeleton;
  const bone = (...names) => skeleton?.bones.findIndex(b => [b.name, b.userData.mmdBoneName, b.userData.mmdEnglishBoneName]
    .some(name => name && names.includes(name.toLowerCase()))) ?? -1;
  const head = bone('頭', '头', 'head'), left = bone('左目', 'left eye', 'eye_l'), right = bone('右目', 'right eye', 'eye_r');
  if ([head, left, right].some(i => !skeleton?.boneInverses[i])) return null;
  const toHead = skeleton.boneInverses[head];
  const bindEye = i => new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert()).applyMatrix4(toHead);
  const a = bindEye(left), b = bindEye(right), across = a.clone().sub(b), width = across.length();
  if (!Number.isFinite(width) || width < .0001) return null;
  const bindUp = new Vector3(0, 1, 0).transformDirection(mesh.bindMatrix).transformDirection(toHead);
  across.normalize();
  const forward = across.clone().cross(bindUp);
  if (forward.lengthSq() < .5) return null;
  forward.normalize();
  // Some rigs label L/R in viewer space. The loader converts PMX forward to +Z.
  const bindFront = new Vector3(0, 0, 1).transformDirection(mesh.bindMatrix).transformDirection(toHead);
  if (forward.dot(bindFront) < 0) forward.negate();
  const world = objectWorldMatrix(skeleton.bones[head]);
  const transform = (v, w) => world.mul(vec4(...v.toArray(), w)).xyz;
  const span = transform(across.multiplyScalar(width), 0);
  return {
    across: span.div(span.length().max(.0001)),
    forward: transform(forward, 0).normalize(),
    up: transform(bindUp, 0).normalize(),
    offset: positionWorld.sub(transform(a.lerp(b, .5), 1)).div(span.length().max(.0001)),
  };
}
