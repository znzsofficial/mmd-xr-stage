import { float, mix, normalView, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';
import { actorHeadFrame } from './actorHeadFrame.js';
import { actorKeyLight } from './hybridToon.js';
import { mmdStylePigment } from './mmdStylePigment.js';
import { toonBand } from './toonBand.js';

// Never mirror, threshold or translate the diffuse atlas to find a cheek.
function faceLight(mesh, light) {
  const frame = actorHeadFrame(mesh);
  if (!frame) return float(.77);
  const { across: x, forward: z, up, offset } = frame;
  const jaw = smoothstep(.15,1.0,offset.dot(up).negate());
  const cheek = offset.dot(x).mul(jaw.mul(.30).add(.85)).clamp(-.98,.98);
  const bearing = vec2(x.dot(light),z.dot(light));
  const horizontal = bearing.length(), direction = bearing.div(horizontal.max(.0001));
  const front = cheek.mul(cheek).oneMinus().sqrt();
  const lit = toonBand(-.10,.12,cheek.mul(direction.x).add(front.mul(direction.y)).sub(.12));
  return mix(.77,lit,smoothstep(.05,.32,horizontal));
}

export function strinovaColor(mmd, material, role, mesh, strandMask) {
  const { paint,resolve } = mmdStylePigment(material), key = actorKeyLight(material);
  const nl = normalView.dot(key.view);
  if (role === 'face' || role === 'skin') {
    const lit = role === 'face' ? faceLight(mesh,key.world) : toonBand(-.16,.16,nl);
    // Modest contrast on the entire face leaves painted-in liner and blush
    // intact. Independent eyes/lashes never enter the list of styled draws.
    const tone = mix(vec3(.80,.63,.63),vec3(1.16,1.13,1.08),lit.mul(key.band));
    return resolve(mix(paint.pow(.91).mul(tone),mmd,.14).clamp(),mmd);
  }
  if (role === 'hair') {
    const lightSide = toonBand(-.08,.16,nl), lit = lightSide.mul(key.band);
    let hair = paint.pow(.93).mul(mix(vec3(.66,.57,.65),vec3(1.15,1.09,1.06),lit));
    hair = mix(hair,mmd,.23);
    if (strandMask) {
      const mark = texture(strandMask).sample(uv()).r;
      // Keep some linear coverage for minified edges, with a firmer core
      // and less lift in the faint fringe between painted locks.
      const coverage = mix(mark,smoothstep(.22,.76,mark),.50);
      const amount = coverage.mul(lightSide.mul(.60).add(.35)).mul(key.band)
        .mul(material.userData.stageMaterial?.originalDiffuseWeight ?? 1);
      // Move partway towards the lighter *pigment* only within the UV mark;
      // white painted streaks have no remaining headroom. No view-facing stripe.
      const highlight = mix(paint.sqrt(),vec3(1),.27);
      hair = hair.add(highlight.sub(hair).max(0).mul(amount));
    }
    return resolve(hair.clamp(),mmd);
  }
  // Two cool painted folds and a flatter light-facing panel. Unlike the
  // Endfield textile there is no roughness/gloss reflection lobe on the cloth.
  const mid = toonBand(-.27,-.06,nl).mul(key.band), top = toonBand(.34,.51,nl).mul(key.band);
  const shadow = role === 'leather' ? vec3(.35,.33,.43) : vec3(.46,.49,.63);
  const tone = mix(mix(shadow,vec3(.79,.79,.87),mid),vec3(1.13,1.11,1.10),top);
  // Retain the authored sphere/reflection on identified fittings.
  return resolve(mix(paint.mul(tone),mmd,role === 'metal' ? .68 : .15).clamp(),mmd);
}
