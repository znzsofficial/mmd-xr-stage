import { mix, normalView, positionViewDirection, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';
import { actorHeadFrame } from './actorHeadFrame.js';
import { azurFaceProfile } from '../../src/mmdVrShowcase/mmdRuntime/azurFaceProfile.js';
import { actorKeyLight } from './hybridToon.js';
import { mmdStylePigment } from './mmdStylePigment.js';
import { toonBand } from './toonBand.js';

function faceLighting(mesh, light, surface, field, originalDiffuse) {
  const frame = actorHeadFrame(mesh);
  if (!frame) return { lit: .72, blush: 0 };
  const { up, forward, offset } = frame;
  // Recover the bind +X side even if the rig names its eyes in viewer space.
  const across = up.cross(forward).normalize();
  const x = offset.dot(across), down = offset.dot(up).negate();
  const bearing = vec2(across.dot(light), forward.dot(light));
  const horizontal = bearing.length(), direction = bearing.div(horizontal.max(.0001));
  const horizontalWeight = smoothstep(.06, .33, horizontal);

  // A rounded cheek envelope in interocular units keeps the nose triangles
  // from splitting the terminator. Ease back to surface light behind the eyes.
  const portrait = smoothstep(.03, .42, offset.dot(forward));
  const jaw = smoothstep(azurFaceProfile.jawBegin, azurFaceProfile.jawEnd, down);
  const cheek = x.mul(jaw.mul(.28).add(.82)).clamp(-.98, .98);
  const cheekNormal = vec2(cheek, cheek.pow2().oneMinus().sqrt());
  let lit = mix(.74, toonBand(-.22, .30, cheekNormal.dot(direction)), horizontalWeight);
  if (field) {
    // For these R fields, +X cheek vertices have high U and high R. The
    // loader flips Z only and the key points towards the light: mirror for -X.
    const st = uv(), u = direction.x.lessThan(0).select(st.x.oneMinus(), st.x);
    const arrival = texture(field).sample(vec2(u, st.y)).r;
    const azimuth = direction.y.clamp(-1, 1).acos().div(Math.PI);
    const mapped = toonBand(azurFaceProfile.fieldBandLow, azurFaceProfile.fieldBandHigh, arrival.sub(azimuth));
    // Ease through the atlas mirror at front/back and through a light overhead.
    const sideWeight = smoothstep(.06, .28, direction.x.abs());
    const fieldWeight = mix(azurFaceProfile.fieldAtCheek, azurFaceProfile.fieldAtChin, jaw);
    lit = mix(lit, mapped, fieldWeight.mul(sideWeight).mul(horizontalWeight).mul(originalDiffuse));
  }

  // A low-amplitude tint under each eye keeps the authored cheek paint visible.
  const cheekPatch = vec2(x.abs().sub(.66).div(.42), down.sub(.38).div(.36));
  const blush = smoothstep(.08, 1, cheekPatch.dot(cheekPatch)).oneMinus().mul(portrait);
  return { lit: mix(surface, lit, portrait), blush };
}

// Keep headroom above pale pigment with a single RGB scale so bright folds
// and pale hair do not lose their colour to independent channel clipping.
function highlightShoulder(rgb) {
  const peak = rgb.r.max(rgb.g).max(rgb.b).max(.83), excess = peak.sub(.83);
  const compressed = excess.mul(.17).div(excess.add(.17)).add(.83);
  return rgb.mul(compressed.div(peak));
}

export function azurPromiliaColor(mmd, material, role, mesh, faceField) {
  const key = actorKeyLight(material), nl = normalView.dot(key.view);
  const originalDiffuse = material.userData.stageMaterial?.originalDiffuseWeight ?? 1;

  if (role === 'hairHighlight') {
    if (material.userData.mmdTslHasSubTexture) return mmd;
    // The existing overlay supplies the shape, hue and coverage. Light gently
    // modulates its RGB, using the same authored mask from either eye.
    const shape = toonBand(-.24, .62, nl);
    const energy = key.band.r.max(key.band.g).max(key.band.b);
    return mmd.mul(mix(1, shape.mul(energy).mul(.15).add(.88), originalDiffuse));
  }

  const { paint, resolve } = mmdStylePigment(material);
  if (role === 'face' || role === 'skin') {
    const surface = toonBand(-.32, .48, nl);
    const { lit, blush } = role === 'face'
      ? faceLighting(mesh, key.world, surface, faceField, originalDiffuse)
      : { lit: surface, blush: 0 };
    const tone = mix(vec3(.92, .77, .84), vec3(1.14, 1.115, 1.092), key.band.mul(lit));
    const cheekTint = mix(vec3(1), vec3(1.035, .94, .97), blush);
    const colour = highlightShoulder(paint.pow(.90).mul(tone).mul(cheekTint));
    return resolve(mix(colour, mmd, .16), mmd);
  }

  if (role === 'hair') {
    const form = toonBand(-.29, .44, nl), crest = toonBand(.40, .84, nl);
    const tone = vec3(.78, .72, .84).add(key.band.mul(vec3(.26, .29, .205).mul(form).add(crest.mul(.085))));
    const colour = highlightShoulder(paint.pow(.94).mul(tone));
    return resolve(mix(colour, mmd, .27), mmd);
  }

  if (role === 'cloth') {
    const fold = toonBand(-.34, .19, nl), crest = toonBand(.28, .82, nl);
    const tone = vec3(.59, .62, .73).add(key.band.mul(vec3(.39, .37, .29).mul(fold).add(crest.mul(.10))));
    const colour = highlightShoulder(paint.pow(.96).mul(tone));
    return resolve(mix(colour, mmd, .22), mmd);
  }

  if (role === 'metal') {
    // Keep the author's sphere/specular response prominent on fittings.
    const half = key.view.add(positionViewDirection);
    const nh = normalView.dot(half.div(half.length().max(.0001)));
    const glint = toonBand(.74, .96, nh).mul(smoothstep(0, .36, nl));
    const form = toonBand(-.24, .41, nl);
    const tone = vec3(.62, .62, .69).add(key.band.mul(form.mul(.37).add(glint.mul(.22))));
    return resolve(mix(highlightShoulder(paint.mul(tone)), mmd, .60), mmd);
  }

  return mmd;
}
