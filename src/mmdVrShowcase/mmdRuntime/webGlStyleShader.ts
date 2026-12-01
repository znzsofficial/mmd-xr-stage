export type WebGlStyleShader = { vertexShader: string; fragmentShader: string };

const mapPars = '#include <map_pars_fragment>';
const common = '#include <common>';
const project = '#include <project_vertex>';
const color = '  vec3 ywMmdF0 =';

const band = /* glsl */ `
uniform vec3 stageStyleLightDirection;
uniform vec3 stageStyleLightRgb;

float stageStyleBand(float low, float high, float signal) {
  float pad = max(fwidth(signal) - (high - low), 0.0) * .5;
  return smoothstep(low - pad, high + pad, signal);
}
`;

const headPars = /* glsl */ `
uniform vec3 stageStyleHeadOrigin;
uniform vec3 stageStyleHeadUp;
uniform vec3 stageStyleHeadForward;
uniform vec3 stageStyleHeadAcross;
uniform float stageStyleEyeSpan;

vec3 stageStyleHeadOffset() {
  return (vStageStyleWorld - stageStyleHeadOrigin) / max(stageStyleEyeSpan, .0001);
}
`;

export const styleViewDirection = /* glsl */ `
  vec3 stageV = isOrthographic ? vec3(0.0, 0.0, 1.0) : ywMmdEyeDir;
`;

/** Keep all coverage, skinning, PMX morphs and final material enhancement on
 * the loader's path. Only the gamma-composite RGB changes at this seam. */
export function injectWebGlStyle(shader: WebGlStyleShader, pars: string, lighting: string, head: boolean, detail: boolean) {
  if (!shader.fragmentShader.includes(mapPars) || !shader.fragmentShader.includes(color) ||
      ((head || detail) && !shader.vertexShader.includes(common)) || (head && !shader.vertexShader.includes(project))) return false;

  const varying = [head ? 'varying vec3 vStageStyleWorld;' : '', detail ? 'varying vec2 vStageStyleUv;' : ''].join('\n');
  if (head || detail) {
    shader.vertexShader = shader.vertexShader.replace(common, `${common}\n${varying}`);
    // Use the fully posed position (including SDEF/QDEF and geometric morphs)
    // and the loader's evaluated PMX UV0, before any texture matrix.
    if (head) shader.vertexShader = shader.vertexShader.replace(project,
      `${project}\nvStageStyleWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    if (detail) shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvStageStyleUv = uv;');
  }
  const original = detail ? 'uniform float stageStyleOriginalDiffuse;' : '';
  shader.fragmentShader = shader.fragmentShader.replace(mapPars,
    `${mapPars}\n${varying}\n${band}\n${head ? headPars : ''}\n${original}\n${pars}`);
  shader.fragmentShader = shader.fragmentShader.replace(color, /* glsl */ `
  {
    vec3 stageLightWorld = stageStyleLightDirection;
    vec3 stageL = (viewMatrix * vec4(stageLightWorld, 0.0)).xyz;
    float stageNL = dot(normal, stageL);
    vec3 stageKey = stageStyleLightRgb / max(1.0, max(stageStyleLightRgb.r, max(stageStyleLightRgb.g, stageStyleLightRgb.b)));
    vec3 stageMmd = ywMmdGammaToLinear(ywMmdColor);
    vec3 stageNeutral = clamp(mmdDiffuseColor + mmdMaterialAmbient, 0.0, 1.0);
    vec3 stagePigment = stageNeutral;
    #ifdef USE_MAP
      stagePigment *= ywMmdTex;
    #endif
    #if defined(USE_MMD_SPHERE) && MMD_SPHERE_MODE == 3
      stagePigment *= mix(vec3(1.0), ywMmdSubTexture * mmdSphereFactor.rgb + mmdSphereAddFactor.rgb, mmdSphereFactor.a + mmdSphereAddFactor.a);
    #endif
    float stageOcclusion = mix(1.0, ywMmdEnhanceOcclusion, .35);
    vec3 stagePaint = ywMmdGammaToLinear(stagePigment * stageOcclusion);
    vec3 stageShare = clamp(mmdDiffuseColor / max(stageNeutral, vec3(.000001)), 0.0, 1.0);
    vec3 stageStyled;
    ${lighting}
    ywMmdColor = ywMmdLinearToGamma(mix(stageMmd, clamp(stageStyled, 0.0, 1.0), stageShare));
  }
${color}`);
  return true;
}
