import { materialOpacity, mix, normalView, positionViewDirection, smoothstep, vec2, vec3 } from 'three/tsl';
import { actorHeadFrame } from './actorHeadFrame.js';
import { toonBand } from './toonBand.js';

export function endfieldHairColor(paint, base, material, mesh, key) {
  const surface = normalView.dot(key.view);
  let form = smoothstep(-.34, .53, surface);
  const half = key.view.add(positionViewDirection);
  const reflection = normalView.dot(half.div(half.length().max(.0001)));
  let sheen = toonBand(.69, .95, reflection);

  const head = actorHeadFrame(mesh);
  if (head) {
    const x = head.offset.dot(head.across), y = head.offset.dot(head.up), z = head.offset.dot(head.forward);
    // Light the cross-section of a hanging lock as a broad face. The guide
    // follows the head and changes across the lock, not down each small fold.
    const crossSection = vec2(x.mul(.76), z.add(.90));
    const bearing = vec2(head.across.dot(key.world), head.forward.dot(key.world));
    const panelLight = crossSection.dot(bearing).div(crossSection.length().max(.0001));
    const sideLocks = smoothstep(.82, 1.38, x.abs())
      .mul(smoothstep(.32, 1.6, y).oneMinus()).mul(smoothstep(-4.4, -3.1, y));
    const sideLight = smoothstep(.13, .46, bearing.x.abs()).mul(smoothstep(.18, .48, panelLight));
    // Keep unlit folds and feathered ends on their original RGB response.
    // This reads the live coverage only; it never changes the opacity node.
    const coverage = material.opacityNode ?? materialOpacity;
    const blend = sideLocks.mul(sideLight).mul(smoothstep(-.31, .05, surface))
      .mul(smoothstep(.46, .88, coverage)).mul(.80);
    form = mix(form, smoothstep(-.20, .53, panelLight), blend);
    sheen = mix(sheen, smoothstep(.08, .71, panelLight).mul(.52), blend);
  }

  const light = form.mul(key.band);
  const strand = smoothstep(.10, .43, paint.dot(vec3(.28, .58, .14)));
  const glint = sheen.mul(strand).mul(light);
  const body = paint.pow(.83).mul(mix(vec3(.64, .53, .58), vec3(1.42, 1.31, 1.16), light));
  return mix(body, base, .12).add(paint.mul(vec3(.42, .36, .26)).mul(glint)).clamp();
}
