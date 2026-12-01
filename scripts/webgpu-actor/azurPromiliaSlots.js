const roles = {
  face: /^(?:face|顔|颜|臉|脸)(?:skin|肌|皮肤)?$/u,
  skin: /^(?:skin|bodyskin|skinbody|clothskin|propskin|肌|身体肌|身體肌|上?皮[肤膚])$/u,
  hair: /^(?:hair(?:bangs|back|front|side|tail)?|(?:front|back|side)hair|bangs|toufa|[头頭]?[发髮]|[前後后侧側]?[发髪髮])(?:alpha|透明|透過)?\d*$/u,
  cloth: /^(?:cloth(?:ing)?|fabric|(?:cloth|prop)?(?:dress(?:in|out|nei)?|(?:left|right|outer)?sleeve(?:in|out)?|skirt|cape|coat|hood|scarf|pants|stockings?|tights)|布料?|服[装裝]|衣服|上衣[内內]?|袖[子内內]?|[左右外]袖|裙[子内內]?|[丝絲][袜襪]|スカート)\d*$/u,
  metal: /^(?:(?:cloth|prop)?metal(?:lic)?|金[属屬](?:片|扣|手[铐銬]|(?:[辫辮]子)?[发髮][饰飾]|袖[饰飾]品)?|[发髮][饰飾]金[属屬])\d*$/u,
};
const detail = /eye|iris|pupil|lash|brow|mouth|tooth|teeth|tongue|blush|shadow|highlight|expression|decal|bone|瞳|眼|眉|睫|まつげ|目|口|嘴|唇|齿|歯|牙|舌|鼻线|鼻線|腮[红紅]|[脸臉][红紅]|表情|影|骨|^(?:白|bai|jie|zhi|she)\+*$|^(?:face|顔|颜|臉|脸)\d+$/u;
const word = text => text.normalize('NFKC').trim().toLowerCase()
  .replace(/^mat(?:erial)?[ _.:-]+|[\s_.:#-]/g, '');
const roleOf = name => name.endsWith('+') && roles.hair.test(name.slice(0, -1)) ? 'hairHighlight' :
  Object.keys(roles).find(role => roles[role].test(name));

function authoredRole(meta) {
  const primary = word(meta.name ?? ''), alias = (meta.englishName ?? '').normalize('NFKC').trim();
  const duplicate = /\.\d{3}$/.test(alias);
  const translation = word(duplicate ? alias.slice(0, -4) : alias);
  if (detail.test(primary) || detail.test(translation)) return;
  const role = roleOf(primary), translated = roleOf(translation);
  if ((duplicate && translated && translated !== role) || (role && translated && role !== translated)) return;
  return role ?? translated;
}

const normalizeRef = ref => typeof ref === 'string' ? ref.replaceAll('\\', '/').normalize('NFC').toLowerCase() : '';
const nativeFaceMap = /^(tex_\d{2}_\d{2}_(?:human|elf[a-z]))_(d__y0a3|sdf__r0y0)(?:_noalpha)?\.png$/;

// The exported human/elf face atlases and their fields use the same full stem.
// A head atlas or a generic "sdf.png" doesn't establish this UV relationship.
export function azurFaceStem(ref, type) {
  const match = nativeFaceMap.exec(normalizeRef(ref).split('/').at(-1));
  if (match && match[2] === type) return match[1];
}

function highlightBase(ref) {
  const path = normalizeRef(ref);
  const base = path.replace(/((?:^|\/)hair\d*_\d+)_hi\.png$/, '$1_d.png')
    .replace(/((?:^|\/)tex_\d+_hair_\d+_d__r0y0a3) hi(?: hair)?\.png$/, '$1.png');
  if (base !== path) return base;
}

export function inspectAzurPromiliaStyle(model) {
  const materials = [model.mesh.material].flat();
  const slots = new Map(), faceInputs = [], hair = [];
  for (const [i, material] of materials.entries()) {
    const meta = material?.userData?.mmdMaterial, map = material?.map;
    if (meta?.materialIndex !== i || !(meta.faceCount > 0)) continue;
    const role = authoredRole(meta);
    if (!role) continue;
    slots.set(i, role);
    if (!map?.image?.width || !map.image.height) continue;
    const ref = meta.texturePath;
    if (role === 'hair') hair.push({ ref:normalizeRef(ref), map });
    if (role === 'face' && azurFaceStem(ref, 'd__y0a3')) {
      const { width, height } = map.image, { wrapS, wrapT, flipY } = map;
      faceInputs.push({ i, role:'azurFace', ref, width, height, wrapS, wrapT, flipY });
    }
  }
  // A plus label can mean any extra pass. Only a distinct loaded highlight
  // atlas that matches a labelled hair draw in the same directory qualifies.
  for (const [i, role] of slots) if (role === 'hairHighlight') {
    const { map, userData:{ mmdMaterial } } = materials[i], base = highlightBase(mmdMaterial.texturePath);
    const { width, height } = map?.image ?? {};
    if (!base || !width || !height || !hair.some(draw => draw.ref === base && draw.map !== map &&
      draw.map.image.width === width && draw.map.image.height === height)) slots.delete(i);
  }
  return { slots, faceInputs };
}
