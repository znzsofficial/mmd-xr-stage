import { azurFaceProfile } from './azurFaceProfile.js';
import type { AzurRole } from './azurPromiliaSlots.js';

type WebGlShader = { vertexShader: string; fragmentShader: string };
const pars = '#include <map_pars_fragment>';
const composite = '  vec3 ywMmdF0 ='; // after stage ambient / AO, before enhancement reflections and emission
const project = '#include <project_vertex>';

const band = /* glsl */ `
float stageAzurBand(float lo, float hi, float signal) {
  float padding = max(fwidth(signal) - (hi - lo), 0.0) * .5;
  return smoothstep(lo - padding, hi + padding, signal);
}
`;

const shoulder = /* glsl */ `
vec3 stageAzurShoulder(vec3 rgb) {
  float peak = max(.83, max(rgb.r, max(rgb.g, rgb.b)));
  float excess = peak - .83;
  return rgb * ((.83 + .17 * excess / (.17 + excess)) / peak);
}
`;

// The inputs and constants match azurPromiliaToon.js. vec2(lit, blush) is the
// only contribution of the field; it never owns opacity or the authored UVs.
const faceLighting = /* glsl */ `
varying vec3 vStageAzurPosition;
uniform vec3 stageAzurHeadOrigin;
uniform vec3 stageAzurHeadUp;
uniform vec3 stageAzurHeadForward;
uniform float stageAzurEyeSpan;
#ifdef STAGE_AZUR_FIELD
varying vec2 vStageAzurUv;
uniform sampler2D stageAzurFaceField;
uniform float stageAzurOriginalDiffuse;
#endif

vec2 stageAzurFaceLighting(vec3 light, float surface) {
  vec3 offset = (vStageAzurPosition - stageAzurHeadOrigin) / max(stageAzurEyeSpan, .0001);
  vec3 across = normalize(cross(stageAzurHeadUp, stageAzurHeadForward));
  float x = dot(offset, across);
  float down = -dot(offset, stageAzurHeadUp);
  vec2 bearing = vec2(dot(across, light), dot(stageAzurHeadForward, light));
  float horizontal = length(bearing);
  vec2 direction = bearing / max(horizontal, .0001);
  float horizontalWeight = smoothstep(.06, .33, horizontal);
  float portrait = smoothstep(.03, .42, dot(offset, stageAzurHeadForward));
  float jaw = smoothstep(${azurFaceProfile.jawBegin.toFixed(6)}, ${azurFaceProfile.jawEnd.toFixed(6)}, down);
  float cheek = clamp(x * (.82 + jaw * .28), -.98, .98);
  vec2 cheekNormal = vec2(cheek, sqrt(1.0 - cheek * cheek));
  float lit = mix(.74, stageAzurBand(-.22, .30, dot(cheekNormal, direction)), horizontalWeight);
#ifdef STAGE_AZUR_FIELD
  if (stageAzurOriginalDiffuse > .5) {
    float u = direction.x < 0.0 ? 1.0 - vStageAzurUv.x : vStageAzurUv.x;
    float arrival = texture2D(stageAzurFaceField, vec2(u, vStageAzurUv.y)).r;
    float azimuth = acos(clamp(direction.y, -1.0, 1.0)) / PI;
    float mapped = stageAzurBand(${azurFaceProfile.fieldBandLow.toFixed(6)}, ${azurFaceProfile.fieldBandHigh.toFixed(6)}, arrival - azimuth);
    float sideWeight = smoothstep(.06, .28, abs(direction.x));
    float fieldWeight = mix(${azurFaceProfile.fieldAtCheek.toFixed(6)}, ${azurFaceProfile.fieldAtChin.toFixed(6)}, jaw);
    lit = mix(lit, mapped, fieldWeight * sideWeight * horizontalWeight);
  }
#endif
  vec2 cheekPatch = vec2((abs(x) - .66) / .42, (down - .38) / .36);
  float blush = (1.0 - smoothstep(.08, 1.0, dot(cheekPatch, cheekPatch))) * portrait;
  return vec2(mix(surface, lit, portrait), blush);
}
`;

const relight = {
  skin: /* glsl */ `
    vec3 stageTone = mix(vec3(.92, .77, .84), vec3(1.14, 1.115, 1.092), stageKey * stageFace.x);
    vec3 stageCheek = mix(vec3(1.0), vec3(1.035, .94, .97), stageFace.y);
    vec3 stageStyled = mix(stageAzurShoulder(pow(stagePaint, vec3(.90)) * stageTone * stageCheek), stageMmd, .16);
  `,
  hair: /* glsl */ `
    float stageForm = stageAzurBand(-.29, .44, stageNL);
    float stageCrest = stageAzurBand(.40, .84, stageNL);
    vec3 stageTone = vec3(.78, .72, .84) + stageKey * (vec3(.26, .29, .205) * stageForm + stageCrest * .085);
    vec3 stageStyled = mix(stageAzurShoulder(pow(stagePaint, vec3(.94)) * stageTone), stageMmd, .27);
  `,
  cloth: /* glsl */ `
    float stageFold = stageAzurBand(-.34, .19, stageNL);
    float stageCrest = stageAzurBand(.28, .82, stageNL);
    vec3 stageTone = vec3(.59, .62, .73) + stageKey * (vec3(.39, .37, .29) * stageFold + stageCrest * .10);
    vec3 stageStyled = mix(stageAzurShoulder(pow(stagePaint, vec3(.96)) * stageTone), stageMmd, .22);
  `,
  metal: /* glsl */ `
    vec3 stageHalf = stageLightView + (isOrthographic ? vec3(0.0, 0.0, 1.0) : ywMmdEyeDir);
    float stageNH = dot(normal, stageHalf / max(length(stageHalf), .0001));
    float stageGlint = stageAzurBand(.74, .96, stageNH) * smoothstep(0.0, .36, stageNL);
    float stageForm = stageAzurBand(-.24, .41, stageNL);
    vec3 stageTone = vec3(.62, .62, .69) + stageKey * (stageForm * .37 + stageGlint * .22);
    vec3 stageStyled = mix(stageAzurShoulder(stagePaint * stageTone), stageMmd, .60);
  `,
};

/** Patch the pinned MMD composite after the existing hooks have run. */
export function injectAzurPromilia(shader: WebGlShader, role: AzurRole, headFrame: boolean, field: boolean) {
  const faceFrame = role === 'face' && headFrame;
  const highlight = role === 'hairHighlight';
  if (!shader.fragmentShader.includes(composite) || !shader.fragmentShader.includes(pars) ||
      (faceFrame && (!shader.vertexShader.includes(project) || !shader.vertexShader.includes('#include <common>')))) return false;

  const fragmentPars = ['uniform vec3 stageAzurLightDirection;', 'uniform vec3 stageAzurLightRgb;', band];
  if (!highlight) fragmentPars.push(shoulder);
  if (faceFrame) fragmentPars.push(faceLighting);
  if (highlight) fragmentPars.push('uniform float stageAzurOriginalDiffuse;');
  if (field) fragmentPars.unshift('#define STAGE_AZUR_FIELD');
  shader.fragmentShader = shader.fragmentShader.replace(pars, `${pars}\n${fragmentPars.join('\n')}`);

  if (faceFrame) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vStageAzurPosition;
        ${field ? 'varying vec2 vStageAzurUv;' : ''}`)
      .replace(project, `${project}
        vStageAzurPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
        ${field ? 'vStageAzurUv = uv;' : ''}`);
  }

  // Keep the linear style blend separate from the loader's gamma-space PMX
  // factors. The enhancement pipeline still applies its AO to the new pigment.
  const skinLight = role === 'skin' ? 'vec2(stageAzurBand(-.32, .48, stageNL), 0.0)' : faceFrame ?
    'stageAzurFaceLighting(stageLightWorld, stageAzurBand(-.32, .48, stageNL))' : 'vec2(.72, 0.0)';
  const paint = highlight ? /* glsl */ `
    float stageShape = stageAzurBand(-.24, .62, stageNL);
    ywMmdColor = ywMmdLinearToGamma(ywMmdGammaToLinear(ywMmdColor) * (.88 + stageShape * min(stagePeak, 1.0) * .15));
  ` : /* glsl */ `
    vec3 stageMmd = ywMmdGammaToLinear(ywMmdColor);
    vec3 stageNeutral = clamp(mmdDiffuseColor + mmdMaterialAmbient, 0.0, 1.0);
    vec3 stagePigment = stageNeutral;
    #ifdef USE_MAP
      stagePigment *= ywMmdTex;
    #endif
    #if defined(USE_MMD_SPHERE) && MMD_SPHERE_MODE == 3
      stagePigment *= mix(vec3(1.0), ywMmdSubTexture * mmdSphereFactor.rgb + mmdSphereAddFactor.rgb, mmdSphereFactor.a + mmdSphereAddFactor.a);
    #endif
    stagePigment *= mix(1.0, ywMmdEnhanceOcclusion, .35);
    vec3 stagePaint = ywMmdGammaToLinear(stagePigment);
    vec3 stageDirectShare = clamp(mmdDiffuseColor / max(stageNeutral, vec3(.000001)), 0.0, 1.0);
    ${role === 'face' || role === 'skin' ? `vec2 stageFace = ${skinLight};` : ''}
    ${relight[role === 'face' ? 'skin' : role]}
    ywMmdColor = ywMmdLinearToGamma(mix(stageMmd, stageStyled, stageDirectShare));
  `;
  shader.fragmentShader = shader.fragmentShader.replace(composite, /* glsl */ `
  ${highlight ? 'if (stageAzurOriginalDiffuse > .5)' : ''} {
    vec3 stageLightWorld = stageAzurLightDirection;
    vec3 stageLightView = (viewMatrix * vec4(stageLightWorld, 0.0)).xyz;
    float stageNL = dot(normal, stageLightView);
    vec3 stageKey = stageAzurLightRgb;
    float stagePeak = max(stageKey.r, max(stageKey.g, stageKey.b));
    stageKey /= max(stagePeak, 1.0);
    ${paint}
  }
${composite}`);
  return true;
}
