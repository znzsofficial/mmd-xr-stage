import type { HybridStyleRole } from './actorStyleSlots.js';
import { injectWebGlStyle, styleViewDirection, type WebGlStyleShader } from './webGlStyleShader';

function skinDiffusion(head: boolean) {
  return /* glsl */ `
  vec3 stageEndfieldIntegral(vec3 x) {
    vec3 t = clamp(x, 0.0, 1.0);
    return t * t * t * (1.0 - .5 * t) + max(x - 1.0, vec3(0.0));
  }
  // Box-filter the cubic band in the light field: preserve both plateaus.
  vec3 stageEndfieldDiffusion(float band, float midpoint, float halfWidth, vec3 radii) {
    vec3 x = vec3(.5 - .5 * abs(midpoint) / halfWidth);
    vec3 r = max(.5 * radii / halfWidth, vec3(.002));
    vec3 dark = clamp((stageEndfieldIntegral(x + r) - stageEndfieldIntegral(x - r)) / (2.0 * r), 0.0, .5);
    return .5 + (.5 - dark) * sign(midpoint) - band;
  }
  vec3 stageEndfieldRadii(vec3 position, float field) {
    ${head ? /* glsl */ `
    vec3 px = dFdx(position), py = dFdy(position);
    float gradient = length(py * dFdx(field) - px * dFdy(field)) / max(length(cross(px, py)), 1e-14);
    float slope = clamp(gradient * stageStyleEyeSpan, 0.0, 1.0);
    ` : 'float slope = .8;'}
    return vec3(.64, .34, .16) * slope;
  }
  `;
}

const face = /* glsl */ `
vec2 stageEndfieldBearing(vec3 light) {
  vec3 across = normalize(cross(stageStyleHeadUp, stageStyleHeadForward));
  return vec2(dot(across, light), dot(stageStyleHeadForward, light));
}
float stageEndfieldCheeks(vec3 light, float nl) {
  vec3 across = normalize(cross(stageStyleHeadUp, stageStyleHeadForward));
  float x = clamp(dot(stageStyleHeadOffset(), across), -1.7, 1.7);
  vec2 bearing = stageEndfieldBearing(light);
  return mix(.80 * bearing.y + .78 * x * bearing.x, nl, .22);
}
`;

const faceField = /* glsl */ `
uniform sampler2D stageStyleFaceField;
uniform sampler2D stageStyleFaceRamp;

vec3 stageEndfieldFaceTone(vec3 light, vec3 key, vec3 position, float nl) {
  vec2 facing = stageEndfieldBearing(light);
  float horizontal = length(facing);
  float azimuth = clamp(facing.y / max(horizontal, .0001), -1.0, 1.0);
  float threshold = acos(azimuth) / PI;
  vec2 uv = vec2(facing.x > 0.0 ? 1.0 - vStageStyleUv.x : vStageStyleUv.x, vStageStyleUv.y);
  vec4 data = texture2D(stageStyleFaceField, uv);
  float field = .5 * (data.r + data.g) - threshold;
  float side = smoothstep(0.0, .18, abs(facing.x) / max(horizontal, .0001));
  float portrait = mix(smoothstep(-.10, .10, azimuth), stageStyleBand(-.13, .13, field), side);
  float surface = smoothstep(-.35, .55, nl);
  float weight = smoothstep(.03, .22, horizontal) * (1.0 - data.b);
  vec3 surfaceDelta = stageEndfieldDiffusion(surface, nl - .10, .45, stageEndfieldRadii(position, nl));
  vec3 fieldDelta = stageEndfieldDiffusion(smoothstep(-.13, .13, field), field, .13, vec3(.32, .18, .09));
  vec3 bands = clamp(vec3(mix(surface, portrait, weight)) + mix(surfaceDelta, fieldDelta * side, weight), 0.0, 1.0);
  vec3 ramp = texture2D(stageStyleFaceRamp, vec2(.13 + .73 * bands.g, .5)).rgb;
  return mix(vec3(.56, .50, .54), vec3(1.28, 1.21, 1.17), mix(bands, ramp, .22 + .28 * data.a) * key);
}
`;

const hairHead = /* glsl */ `
  vec3 offset = stageStyleHeadOffset();
  float x = dot(offset, stageStyleHeadAcross), y = dot(offset, stageStyleHeadUp), z = dot(offset, stageStyleHeadForward);
  vec2 section = vec2(.76 * x, z + .90);
  vec2 bearing = vec2(dot(stageStyleHeadAcross, stageLightWorld), dot(stageStyleHeadForward, stageLightWorld));
  float panelLight = dot(section, bearing) / max(length(section), .0001);
  float sideLocks = smoothstep(.82, 1.38, abs(x)) * (1.0 - smoothstep(.32, 1.6, y)) * smoothstep(-4.4, -3.1, y);
  float sideLight = smoothstep(.13, .46, abs(bearing.x)) * smoothstep(.18, .48, panelLight);
  float weight = sideLocks * sideLight * smoothstep(-.31, .05, stageNL) * smoothstep(.46, .88, diffuseColor.a) * .80;
  form = mix(form, smoothstep(-.20, .53, panelLight), weight);
  sheen = mix(sheen, smoothstep(.08, .71, panelLight) * .52, weight);
`;

const garment = /* glsl */ `
float stageEndfieldForm(float nl) {
  return .57 * smoothstep(-.46, .48, nl) + .43 * clamp(nl, 0.0, 1.0);
}
vec3 stageEndfieldReflectionLight(float nl, float nv) {
  return stageStyleLightRgb * (smoothstep(0.0, .40, nl) * smoothstep(0.0, .24, nv));
}
vec3 stageEndfieldGarmentShoulder(vec3 rgb) {
  float peak = max(.83, max(rgb.r, max(rgb.g, rgb.b)));
  float excess = peak - .83;
  return rgb * ((.83 + .165 * excess / (.165 + excess)) / peak);
}
`;

const hardware = /* glsl */ `
vec3 stageEndfieldHardware(vec3 N, vec3 L, vec3 V, float nv, float roughness, vec3 paint) {
  vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vec3 forward = (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
  vec3 axis = cross(L, abs(dot(L, up)) > .98 ? forward : up);
  vec3 side = axis / max(length(axis), .0001);
  vec3 ray = 2.0 * nv * N - V;
  float along = dot(ray, side);
  float miss = max(0.0, 1.0 - dot(ray, L)) + 3.0 * along * along;
  float width = .07 + .44 * roughness * roughness;
  float stripe = 1.0 - stageStyleBand(.12 * width, width, miss);
  float bloom = 1.0 - smoothstep(0.0, width + .5, miss);
  return (paint * .79 + .16) * (stripe * (1.18 - .64 * roughness) + .24 * bloom);
}
`;

const cloth = /* glsl */ `
uniform sampler2D stageStyleCloth;

// Match Three's derivative tangent frame on the posed surface. A collapsed
// UV triangle has no trustworthy slope and keeps the original surface normal.
vec3 stageEndfieldClothNormal(vec3 N, vec3 position, vec2 st, vec2 rg) {
  vec3 px = dFdx(position), py = dFdy(position);
  vec2 ux = dFdx(st), uy = dFdy(st);
  vec3 a = cross(py, N), b = cross(N, px);
  vec3 tangent = a * ux.x + b * uy.x, bitangent = a * ux.y + b * uy.y;
  float det = max(dot(tangent, tangent), dot(bitangent, bitangent));
  if (det <= 0.0 || abs(ux.x * uy.y - ux.y * uy.x) < 1e-12) return N;
  vec2 xy = rg * 2.0 - 1.0;
  float z = sqrt(max(0.0, 1.0 - dot(xy, xy)));
  vec3 direction = z * N + (xy.x * tangent - xy.y * bitangent) * (.82 * inversesqrt(det));
  float magnitude = length(direction);
  return magnitude > .0001 ? direction / magnitude : N;
}

vec3 stageEndfieldSatin(vec3 geometryNormal, vec3 N, vec3 H, float nh, float roughness, vec3 paint) {
  vec3 fold = cross(geometryNormal, N);
  float axis = dot(H, fold);
  float along = axis * axis / (dot(fold, fold) + .04);
  float miss = max(0.0, 1.0 - nh * nh - .64 * along);
  float roll = 1.0 - stageStyleBand(0.0, .12 + .35 * roughness, miss);
  float gloss = 1.0 - roughness;
  return mix(vec3(.62), sqrt(paint), .62) * roll * (.44 * gloss * gloss + .045);
}
`;

const clothVariance = /* glsl */ `
uniform sampler2D stageStyleClothVariance;
uniform vec2 stageStyleClothSize;
uniform float stageStyleVarianceFlipY;

float stageEndfieldVariance(vec2 st) {
  vec2 texel = st * stageStyleClothSize;
  vec2 dx = dFdx(texel), dy = dFdy(texel);
  float footprint = max(dot(dx, dx), dot(dy, dy));
  vec2 uv = vec2(st.x, mix(st.y, 1.0 - st.y, stageStyleVarianceFlipY));
  return .25 * texture2D(stageStyleClothVariance, uv).r * smoothstep(1.0, 4.0, footprint);
}
`;

const endfieldBase = 'vec3 base = ywMmdGammaToLinear(ywMmdEnhanceBaseColor * stageOcclusion);';

export function injectEndfield(shader: WebGlStyleShader, role: HybridStyleRole, head: boolean, mapped: boolean, variance: boolean) {
  if (role === 'face' || role === 'skin') {
    const faceRig = role === 'face' && head;
    const diffuse = faceRig ? 'stageEndfieldCheeks(stageLightWorld, stageNL)' : 'stageNL';
    const surfaceTone = /* glsl */ `
      float lightField = ${diffuse};
      vec3 delta = stageEndfieldDiffusion(smoothstep(-.23, .23, lightField), lightField, .23, stageEndfieldRadii(-vViewPosition, lightField));
      vec3 shades = clamp(stageStyleBand(-.23, .23, lightField) + delta, 0.0, 1.0);
      tone = mix(vec3(.78, .64, .67), vec3(1.29, 1.22, 1.19), shades * stageKey);
    `;
    const mappedTone = mapped ? /* glsl */ `
      if (stageStyleOriginalDiffuse > .5) {
        tone = stageEndfieldFaceTone(stageLightWorld, stageKey, -vViewPosition, stageNL);
        stageShare = vec3(1.0);
      } else {
        ${surfaceTone}
      }
    ` : surfaceTone;
    const pars = skinDiffusion(head) + (faceRig ? face : '') + (mapped ? faceField : '');
    return injectWebGlStyle(shader, pars, /* glsl */ `
      ${endfieldBase}
      vec3 tone;
      ${mappedTone}
      stageStyled = mix(pow(stagePaint, vec3(.77)) * tone, base, .09);
    `, head, mapped);
  }

  if (role === 'hair') return injectWebGlStyle(shader, '', /* glsl */ `
    ${endfieldBase}
    ${styleViewDirection}
    float form = smoothstep(-.34, .53, stageNL);
    vec3 H = stageL + stageV;
    float sheen = stageStyleBand(.69, .95, dot(normal, H / max(length(H), .0001)));
    ${head ? hairHead : ''}
    vec3 light = form * stageKey;
    float strand = smoothstep(.10, .43, dot(stagePaint, vec3(.28, .58, .14)));
    vec3 body = pow(stagePaint, vec3(.83)) * mix(vec3(.64, .53, .58), vec3(1.42, 1.31, 1.16), light);
    stageStyled = mix(body, base, .12) + stagePaint * vec3(.42, .36, .26) * sheen * strand * light;
  `, head, false);

  const unmapped = role === 'leather' ? /* glsl */ `
    vec3 H = stageL + stageV;
    float nh = clamp(dot(normal, H / max(length(H), .0001)), 0.0, 1.0);
    float broad = smoothstep(.64, .98, nh), crest = stageStyleBand(.92, .998, nh);
    stageStyled = ink * (.34 + .55 * direct) + reflection * (.082 * broad * broad + .066 * crest);
  ` : role === 'metal' ? /* glsl */ `
    stageStyled = ink * (.26 + .44 * direct) + reflection * stageEndfieldHardware(normal, stageL, stageV, nv, .32, stagePaint);
  ` : /* glsl */ `
    float nap = 1.0 - nv;
    stageStyled = ink * (vec3(.39, .405, .44) + direct * vec3(.65, .64, .61)) + reflection * (.035 * nap * nap * clamp(stageNL, 0.0, 1.0)) * sqrt(stagePaint);
  `;
  const surface = /* glsl */ `
    float nv = clamp(dot(normal, stageV), 0.0, 1.0);
    vec3 reflection = stageEndfieldReflectionLight(stageNL, nv);
    vec3 direct = stageKey * stageEndfieldForm(stageNL);
    vec3 ink = mix(stagePaint, base, .16);
    ${unmapped}
  `;

  const withMaps = mapped ? /* glsl */ `
    if (stageStyleOriginalDiffuse > .5) {
      vec4 texel = texture2D(stageStyleCloth, vStageStyleUv);
      vec3 N = stageEndfieldClothNormal(normal, -vViewPosition, vStageStyleUv, texel.rg);
      vec3 H = stageL + stageV;
      H /= max(length(H), .0001);
      float nl = dot(N, stageL);
      float nr = clamp(dot(N, stageV), 0.0, 1.0), nh = clamp(dot(N, H), 0.0, 1.0);
      vec3 reflectLight = stageEndfieldReflectionLight(nl, nr);
      vec3 pigment = mix(stagePaint, base, .08);
      float width = clamp(texel.a, .12, 1.0);
      float satinWidth = max(pow(texel.a, 1.0 / 2.2), .12);
      ${variance ? /* glsl */ `
      float areaVariance = stageEndfieldVariance(vStageStyleUv);
      width = min(1.0, sqrt(width * width + areaVariance));
      satinWidth = min(1.0, sqrt(satinWidth * satinWidth + areaVariance));
      ` : ''}
      vec3 hardwareLight = stageKey * stageEndfieldForm(mix(stageNL, nl, .58));
      vec3 metal = pigment * (.26 + .44 * hardwareLight) + reflectLight * stageEndfieldHardware(N, stageL, stageV, nr, width, stagePaint);
      float pleat = mix(stageNL, nl, .80);
      float lit = stageStyleBand(-.24, .44, pleat), slope = stageStyleBand(.18, .84, pleat);
      vec3 clothTone = vec3(.34, .36, .40) + stageKey * (vec3(.82, .80, .77) * lit + .47 * slope);
      vec3 silk = pigment * clothTone + reflectLight * stageEndfieldSatin(normal, N, H, nh, satinWidth, stagePaint);
      stageStyled = mix(silk, metal, texel.b);
      stageShare = vec3(1.0);
    } else {
      ${surface}
    }
  ` : surface;
  const pars = garment + (mapped || role === 'metal' ? hardware : '') + (mapped ? cloth : '') + (variance ? clothVariance : '');
  return injectWebGlStyle(shader, pars, /* glsl */ `
    ${endfieldBase}
    ${styleViewDirection}
    ${withMaps}
    stageStyled = stageEndfieldGarmentShoulder(stageStyled);
  `, false, mapped);
}
