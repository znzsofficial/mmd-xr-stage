type Size = { width: number; height: number };

async function checkPng(file: File, size?: Size, plainColor = false) {
  const v = new DataView(await file.slice(0, 4096).arrayBuffer());
  if (v.byteLength < 33 || v.getUint32(0) !== 0x89504e47 || v.getUint32(4) !== 0x0d0a1a0a ||
    v.getUint32(8) !== 13 || v.getUint32(12) !== 0x49484452) return false;
  if (size && (v.getUint32(16) !== size.width || v.getUint32(20) !== size.height)) return false;
  if (plainColor && (v.getUint8(24) !== 8 || (v.getUint8(25) !== 2 && v.getUint8(25) !== 6))) return false;
  // A .png can be SVG or APNG. APNG's acTL must precede IDAT. Long or
  // unrecognised headers go through the existing image path.
  for (let at = 33; at + 8 <= v.byteLength; at += 12 + v.getUint32(at)) {
    const type = v.getUint32(at + 4);
    if (type === 0x6163544c) return false; // acTL
    if (type === 0x49444154) return true; // IDAT
    // Leave embedded profiles, orientation and other colour encodings with
    // the loader's HTML image rather than repeating their interpretation.
    if (plainColor && type !== 0x73424954 && type !== 0x73524742) return false; // sBIT, sRGB
  }
  return false;
}

export function isStaticPng(file: File, size?: Size) {
  return checkPng(file, size);
}

export function isBitmapUploadPng(file: File, size: Size) {
  return checkPng(file, size, true);
}
