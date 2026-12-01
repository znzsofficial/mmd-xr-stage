import { objectWorldMatrix, positionWorld, vec4 } from 'three/tsl';
import { actorHeadBindFrame } from '../../src/mmdVrShowcase/mmdRuntime/actorHeadBindFrame.js';

// The eyes locate the portrait in the bind pose. Carry that frame with the
// evaluated head, independently of VMD gaze, local bone axes and actor scale.
export function actorHeadFrame(mesh) {
  const bind = actorHeadBindFrame(mesh);
  if (!bind) return null;
  const world = objectWorldMatrix(bind.head);
  const transform = (v, w) => world.mul(vec4(...v.toArray(), w)).xyz;
  const span = transform(bind.span, 0);
  return {
    across: span.div(span.length().max(.0001)),
    forward: transform(bind.forward, 0).normalize(),
    up: transform(bind.up, 0).normalize(),
    offset: positionWorld.sub(transform(bind.origin, 1)).div(span.length().max(.0001)),
  };
}
