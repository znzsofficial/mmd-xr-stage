// The face field shapes the nose and upper cheek. Towards the chin, follow
// a rounded head-space envelope so the atlas does not draw a straight seam.
export const azurFaceProfile = Object.freeze({
  jawBegin: .23,
  jawEnd: .96,
  fieldAtCheek: .88,
  fieldAtChin: .34,
  fieldBandLow: -.105,
  fieldBandHigh: .125,
});
