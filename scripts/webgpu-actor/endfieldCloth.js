import { NormalRGPacking } from 'three';
import { cameraViewMatrix, dFdx, dFdy, float, mix, normalMap, normalView, positionViewDirection, smoothstep, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { normalStrength, varianceLimit } from './endfieldClothMaps.js';
import { toonBand } from './toonBand.js';

export { attachClothNormalVariance, loadClothDetails, mapDirectory, matchingPack, rgba8, stylePngRows } from './endfieldClothMaps.js';

// A reflected strip on small fittings. Its long axis stays upright relative
// to the room key; turning the viewer cannot rotate the strip with the screen.
function hardwareReflection(N, L, V, nv, rough, paint) {
  const up = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  const forward = cameraViewMatrix.mul(vec4(0, 0, 1, 0)).xyz;
  const axis = L.cross(L.dot(up).abs().greaterThan(.98).select(forward, up));
  const side = axis.div(axis.length().max(.0001));
  const ray = N.mul(nv.mul(2)).sub(V);
  const miss = ray.dot(L).oneMinus().max(0).add(ray.dot(side).pow2().mul(3));
  const width = rough.pow2().mul(.44).add(.07);
  const strip = toonBand(width.mul(.12), width, miss).oneMinus();
  const bloom = smoothstep(0, width.add(.5), miss).oneMinus();
  const conductor = paint.mul(.79).add(.16);
  return conductor.mul(strip.mul(rough.mul(-.64).add(1.18)).add(bloom.mul(.24)));
}

// Where the detail normal departs from the underlying plane, their cross
// product runs along the local fold. Stretch the satin reflection along it.
// Nearly flat texels lose anisotropy continuously (no guessed UV weave axis).
function satinReflection(N, H, nh, rough, paint) {
  const fold = normalView.cross(N);
  const along = H.dot(fold).pow2().div(fold.dot(fold).add(.04));
  const miss = nh.pow2().oneMinus().sub(along.mul(.64)).max(0);
  const roll = toonBand(0, rough.mul(.35).add(.12), miss).oneMinus();
  const fiber = mix(vec3(.62), paint.sqrt(), .62);
  return fiber.mul(roll).mul(rough.oneMinus().pow2().mul(.44).add(.045));
}

function sampleNormalVariance(varianceMap, dataMap, st) {
  const texel = st.mul(vec2(dataMap.image.width, dataMap.image.height));
  const dx = dFdx(texel), dy = dFdy(texel);
  const footprint2 = dx.dot(dx).max(dy.dot(dy));
  // The auxiliary texture starts one level down. Fade in between one and
  // two source texels per pixel; magnified detail keeps its authored sheen.
  // Flip the lookup, since r187's upload flip only handles level zero.
  const sample = texture(varianceMap).sample(dataMap.flipY ? st.flipY() : st);
  return sample.r.mul(varianceLimit).mul(smoothstep(1, 4, footprint2)).toVar();
}

function roughWithVariance(rough, variance) {
  // sqrt(rough² + variance), expressed as an increment to preserve the
  // original roughness exactly when the footprint supplies no variance.
  const summed = rough.pow2().add(variance).sqrt();
  return rough.add(variance.div(summed.add(rough))).min(1);
}

export function endfieldGarment(paint, base, role, incident, dataMap) {
  const { view:L, rgb:light, band:key } = incident;
  const st = uv(), sample = dataMap && texture(dataMap).sample(st);
  let N = normalView;
  if (sample) {
    // UV0 has V down. Reconstruct the slope on the posed surface, including
    // mirrored islands. Use the same packed lookup for R/A, never D's alpha.
    N = normalMap(sample, vec2(normalStrength, -normalStrength));
    N.unpackNormalMode = NormalRGPacking;
  }
  const V = positionViewDirection, half = L.add(V), H = half.div(half.length().max(.0001));
  const nl = N.dot(L), nv = N.dot(V).clamp(), nh = N.dot(H).clamp();
  // The broad form is also the painted underlayer for reflective hardware.
  const fold = sample ? mix(normalView.dot(L), nl, .58) : nl;
  const form = smoothstep(-.46, .48, fold).mul(.57).add(fold.clamp().mul(.43));
  const direct = key.mul(form);
  const ink = mix(paint, base, sample ? .08 : .16);
  // Sheen needs light on this side of the surface. Fade its last few grazing
  // degrees instead of tracing a bright line around the character in stereo.
  const reflectionLight = light.mul(smoothstep(0, .40, nl)).mul(smoothstep(0, .24, nv));

  let rgb;
  if (role === 'leather') {
    const body = ink.mul(direct.mul(.55).add(.34));
    const broad = smoothstep(.64, .98, nh).pow2(), crest = toonBand(.92, .998, nh);
    rgb = body.add(reflectionLight.mul(broad.mul(.082).add(crest.mul(.066))));
  } else {
    if (!sample && role === 'cloth') {
      // Unmapped cloth is matte; reserve the bright roll for authored data.
      const cloth = ink.mul(vec3(.39, .405, .44).add(direct.mul(vec3(.65, .64, .61))));
      const nap = nv.oneMinus().pow2().mul(.035).mul(nl.clamp());
      rgb = cloth.add(reflectionLight.mul(nap).mul(paint.sqrt()));
    } else {
      const normalVariance = dataMap?.userData?.normalVariance;
      const variance = normalVariance ? sampleNormalVariance(normalVariance, dataMap, st) : null;
      const rough = sample ? sample.a.clamp(.12, 1) : float(.32);
      const metal = ink.mul(direct.mul(.44).add(.26))
        .add(reflectionLight.mul(hardwareReflection(N, L, V, nv, variance ? roughWithVariance(rough, variance) : rough, paint)));
      if (sample) {
        // Light the two sides of an authored pleat even when the viewer is
        // outside its satin reflection. The wider second band opens the
        // light-facing slope; the trough retains the shadow pigment.
        const pleat = mix(normalView.dot(L), nl, .80);
        const lit = toonBand(-.24, .44, pleat), slope = toonBand(.18, .84, pleat);
        const diffuse = vec3(.34, .36, .40).add(key.mul(vec3(.82, .80, .77).mul(lit).add(slope.mul(.47))));
        const satinRough = sample.a.pow(1 / 2.2).max(.12);
        const silk = ink.mul(diffuse)
          .add(reflectionLight.mul(satinReflection(N, H, nh, variance ? roughWithVariance(satinRough, variance) : satinRough, paint)));
        rgb = mix(silk, metal, sample.b); // continuous source P.R, before highlight roll-off
      } else rgb = metal;
    }
  }
  // Keep bright diffuse gradients up to .83 linear; compress only the peak
  // of a reflection, with one scale for RGB so a gold fitting stays gold.
  const peak = rgb.r.max(rgb.g).max(rgb.b).max(.83), over = peak.sub(.83);
  return rgb.mul(over.mul(.165).div(over.add(.165)).add(.83).div(peak));
}
