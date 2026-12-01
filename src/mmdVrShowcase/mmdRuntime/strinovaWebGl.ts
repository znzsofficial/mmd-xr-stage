import type { HybridStyleRole } from './actorStyleSlots.js';
import { injectWebGlStyle, type WebGlStyleShader } from './webGlStyleShader';

const faceLight = /* glsl */ `
float stageStrinovaFaceLight(vec3 light) {
  vec3 offset = stageStyleHeadOffset();
  float jaw = smoothstep(.15, 1.0, -dot(offset, stageStyleHeadUp));
  float cheek = clamp(dot(offset, stageStyleHeadAcross) * (.85 + .30 * jaw), -.98, .98);
  vec2 bearing = vec2(dot(stageStyleHeadAcross, light), dot(stageStyleHeadForward, light));
  float horizontal = length(bearing);
  vec2 direction = bearing / max(horizontal, .0001);
  float lit = stageStyleBand(-.10, .12, dot(vec2(cheek, sqrt(1.0 - cheek * cheek)), direction) - .12);
  return mix(.77, lit, smoothstep(.05, .32, horizontal));
}
`;

export function injectStrinova(shader: WebGlStyleShader, role: HybridStyleRole, head: boolean, mask: boolean) {
  if (role === 'face' || role === 'skin') {
    const lit = role === 'skin' ? 'stageStyleBand(-.16, .16, stageNL)' : head ? 'stageStrinovaFaceLight(stageLightWorld)' : '.77';
    return injectWebGlStyle(shader, head ? faceLight : '', /* glsl */ `
      float lit = ${lit};
      vec3 tone = mix(vec3(.80, .63, .63), vec3(1.16, 1.13, 1.08), lit * stageKey);
      stageStyled = mix(pow(stagePaint, vec3(.91)) * tone, stageMmd, .14);
    `, head, false);
  }
  if (role === 'hair') {
    // The linear R field is optional, and the original map identity protects
    // a wardrobe replacement from inheriting unrelated highlight marks.
    const strand = mask ? /* glsl */ `
      if (stageStyleOriginalDiffuse > .5) {
        float mark = texture2D(stageStyleStrandMask, vStageStyleUv).r;
        float coverage = mix(mark, smoothstep(.22, .76, mark), .50);
        vec3 amount = coverage * (.35 + .60 * lightSide) * stageKey;
        vec3 highlight = mix(sqrt(stagePaint), vec3(1.0), .27);
        stageStyled += max(highlight - stageStyled, vec3(0.0)) * amount;
      }
    ` : '';
    return injectWebGlStyle(shader, mask ? 'uniform sampler2D stageStyleStrandMask;' : '', /* glsl */ `
      float lightSide = stageStyleBand(-.08, .16, stageNL);
      vec3 tone = mix(vec3(.66, .57, .65), vec3(1.15, 1.09, 1.06), lightSide * stageKey);
      stageStyled = mix(pow(stagePaint, vec3(.93)) * tone, stageMmd, .23);
      ${strand}
    `, false, mask);
  }
  // Two painted bands (no controller- or view-facing stripes on the fabric).
  return injectWebGlStyle(shader, '', /* glsl */ `
    vec3 mid = stageStyleBand(-.27, -.06, stageNL) * stageKey;
    vec3 top = stageStyleBand(.34, .51, stageNL) * stageKey;
    vec3 shadow = ${role === 'leather' ? 'vec3(.35, .33, .43)' : 'vec3(.46, .49, .63)'};
    vec3 tone = mix(mix(shadow, vec3(.79, .79, .87), mid), vec3(1.13, 1.11, 1.10), top);
    stageStyled = mix(stagePaint * tone, stageMmd, ${role === 'metal' ? '.68' : '.15'});
  `, false, false);
}
