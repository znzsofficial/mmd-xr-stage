import { Euler, Matrix4, Triangle, Vector3, type Bone, type Material } from 'three';
import type { WandModel } from '../play/wandSurface';
import { visibleTexel } from '../play/wandOpacity';
import { garmentKeys } from '../wardrobe/slots';
import { shownMaterial, shownObject, stockingDraws, type StockingDraw } from '../wardrobe/stockingDraws';
import { defaultPelvicCalibration, type PelvicCalibration, type PelvicFrame, type PelvicSocket } from './contract';
import { isPelvicGarment } from './garment';
import { pelvicSkinBones } from './socket';

const skin = /(?:\b(?:body|skin)(?=\b|\d)|肌|素体|素體|皮肤|皮膚|身体|身體)/i;
const overlay = /cloth|fabric|outfit|costume|makeup|cover|wear|suit|armor|衣|服|甲/i;
function skinMaterial(material: Material) {
  const meta = material.userData.mmdMaterial;
  const names = [material.name, meta?.name, meta?.englishName].filter((name): name is string => typeof name === 'string')
    .map(name => name.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]/g, ' '));
  return !isPelvicGarment(material) && !names.some(name => overlay.test(name)) && names.some(name => skin.test(name));
}

// A bounded patch around the reference entrance, in calibrated metres. Each
// sample is a real barycentric point, not a fresh nearest triangle each pose.
const spanX = .067, lower = -.071, upper = .094;
const marks = [-spanX, 0, spanX].flatMap(x => [lower, 0, upper].map(y => new Vector3(x, y, 0)));
const center = 4;
const cells = [[0, 3, 4], [0, 4, 1], [1, 4, 2], [2, 4, 5], [3, 6, 4], [4, 6, 7], [4, 7, 8], [4, 8, 5]];
type Seat = { draw: StockingDraw; face: number; ids: number[]; bary: Vector3; height: number; vertical: Vector3 };
export type PelvicSkinBed = { readonly version: number; depthAt(x: number, y: number): number | undefined };
const rad = Math.PI / 180;
const radians = (pitch: number, yaw: number) => new Euler(pitch * rad, yaw * rad, 0, 'YXZ');

function* locate(model: WandModel, socket: PelvicSocket, calibration: PelvicCalibration) {
  const hits: (Seat | undefined)[] = Array(marks.length), lowest = new Float64Array(marks.length).fill(Infinity);
  const draws = stockingDraws(model).filter(d => skinMaterial(d.author));
  if (draws.some(d => d.position.count > 450_000) || draws.reduce((n, d) => n + d.end - d.start, 0) > 2_400_000) return hits;
  const local = new Triangle(), authored = new Triangle(), p = new Vector3(), bary = new Vector3(), normal = new Vector3();
  const basis = new Matrix4().makeRotationFromEuler(radians(calibration.pitchDeg, calibration.yawDeg))
    .setPosition(...calibration.offsetM).premultiply(socket.basisInAnchor);
  for (const draw of draws) {
    const { body, position, start, end } = draw, g = body.geometry;
    const w = g.attributes.skinWeight, j = g.attributes.skinIndex;
    if (start % 3 || end % 3) continue;
    const i = body.skeleton?.bones.indexOf(socket.anchor as Bone) ?? -1;
    const automatic = socket.kind === 'bones';
    const toFit = basis.clone().invert();
    if (i >= 0 && body.skeleton.boneInverses[i]) toFit.multiply(body.skeleton.boneInverses[i]).multiply(body.bindMatrix);
    else if (socket.kind === 'manual' && socket.anchor === model.root) {
      // Manual origin is already in the actor's coordinates. With no named
      // pelvic bone only the rim can borrow its adjacent, authored skin.
      body.updateWorldMatrix(true, false);
      toFit.multiply(model.root.matrixWorld.clone().invert()).multiply(body.matrixWorld);
    } else continue;
    if (automatic && (!w || !j)) continue;
    const bones = automatic ? pelvicSkinBones(body.skeleton, socket.anchor) : undefined;
    const weight = (vertex: number) => {
      if (!bones || !w || !j) return 1;
      let sum = 0;
      for (let n = 0; n < 4; n++) if (bones.has(j.getComponent(vertex, n))) sum += w.getComponent(vertex, n);
      return sum;
    };
    for (let face = start; face + 2 < end; face += 3) {
      if ((face - start) % 384 === 0) yield;
      const a = g.index?.getX(face) ?? face, b = g.index?.getX(face + 1) ?? face + 1, c = g.index?.getX(face + 2) ?? face + 2;
      authored.a.fromBufferAttribute(position, a); authored.b.fromBufferAttribute(position, b); authored.c.fromBufferAttribute(position, c);
      local.copy(authored); local.a.applyMatrix4(toFit); local.b.applyMatrix4(toFit); local.c.applyMatrix4(toFit);
      const { a: A, b: B, c: C } = local;
      if (Math.min(A.x, B.x, C.x) > spanX || Math.max(A.x, B.x, C.x) < -spanX ||
          Math.min(A.y, B.y, C.y) > upper || Math.max(A.y, B.y, C.y) < lower ||
          local.getNormal(normal).z < .32 || Math.min(weight(a), weight(b), weight(c)) < .45) continue;
      const dxBA = B.x - A.x, dxCA = C.x - A.x, dyBA = B.y - A.y, dyCA = C.y - A.y;
      const det = dxBA * dyCA - dxCA * dyBA;
      if (!(det > 1e-10)) continue;
      for (const [m, { x, y }] of marks.entries()) {
        const v = ((x - A.x) * dyCA - (y - A.y) * dxCA) / det, t = ((y - A.y) * dxBA - (x - A.x) * dyBA) / det;
        const u = 1 - v - t;
        if (Math.min(u, v, t) < -1e-6) continue;
        const z = u * A.z + v * B.z + t * C.z;
        if (z < -.060 || z > .065) continue;
        bary.set(u, v, t);
        p.copy(authored.a).multiplyScalar(u).addScaledVector(authored.b, v).addScaledVector(authored.c, t);
        if (!visibleTexel(draw.material(), g, face, authored, p, draw.uv)) continue;
        // Duplicated corners at UV seams agree in depth; separated front
        // layers are ambiguous and should retain the actor's existing fit.
        lowest[m] = Math.min(lowest[m], z);
        if (hits[m] && hits[m]!.height >= z) continue;
        hits[m] = { draw, face, ids: [a, b, c], bary: bary.clone(), height: z,
          vertical: new Vector3(dxCA - dxBA, -dxCA, dxBA).divideScalar(det) };
      }
    }
  }
  return hits.map((hit, i) => hit && hit.height - lowest[i] <= .014 ? hit : undefined);
}

/** The room owns one fit per displayed model and manual origin. Bone and
 * sparse morph sampling use the draw's own source and vertex numbering. */
export function createPelvicSurface(model: WandModel, socket: PelvicSocket, calibration: PelvicCalibration) {
  let builder: ReturnType<typeof locate> | undefined = locate(model, socket, calibration);
  let seats: (Seat | undefined)[] = [];
  let tick = 0, version = 0, seated = false;
  const posed = marks.map(() => new Vector3()), local = marks.map(() => new Vector3());
  const valid = new Array<boolean>(marks.length).fill(false), sampled = valid.slice();
  const triangle = new Triangle(), point = new Vector3(), right = new Vector3(), up = new Vector3(), normal = new Vector3();
  const orientation = new Matrix4(), tilt = new Matrix4();
  function advance() {
    if (builder) {
      const deadline = performance.now() + .65;
      for (let i = 0; i < 24 && performance.now() < deadline; i++) {
        const next = builder.next();
        if (next.done) { seats = next.value; builder = undefined; break; }
      }
    }
    tick++;
    let points = 0;
    for (let i = 0; i < marks.length; i++) {
      sampled[i] = false;
      const seat = seats[i];
      if (!seat) continue;
      const { draw, face, ids, bary } = seat, m = draw.material();
      if (!shownObject(draw.owner) || !shownMaterial(m) || garmentKeys(model.mesh)?.has(draw.key) ||
          draw.source && !draw.source.sampleable(ids, m)) continue;
      draw.body.updateWorldMatrix(true, false);
      const sampler = draw.posed(tick), { a, b, c } = triangle;
      sampler.vertex(ids[0], a); sampler.vertex(ids[1], b); sampler.vertex(ids[2], c);
      point.copy(a).multiplyScalar(bary.x).addScaledVector(b, bary.y).addScaledVector(c, bary.z);
      if (!Number.isFinite(point.x + point.y + point.z) || !visibleTexel(m, draw.body.geometry, face, triangle, point, draw.uv)) continue;
      if (i === center) {
        triangle.getNormal(normal);
        // Derivative of the bound surface in the reference +Y direction.
        up.copy(a).multiplyScalar(seat.vertical.x).addScaledVector(b, seat.vertical.y).addScaledVector(c, seat.vertical.z).normalize();
        right.crossVectors(up, normal).normalize();
        if (right.lengthSq() < .99 || up.lengthSq() < .99) continue;
        orientation.makeBasis(right, up, normal);
      }
      posed[i].copy(point); sampled[i] = true; points++;
    }
    seated = sampled[center] && points >= 4;
    return seated;
  }
  function frame(reference: PelvicFrame, c: PelvicCalibration, out: PelvicFrame) {
    if (!seated) return null;
    point.fromArray(c.offsetM).multiplyScalar(reference.scale).applyMatrix4(orientation).add(posed[center]);
    tilt.makeRotationFromEuler(radians(c.pitchDeg - defaultPelvicCalibration.pitchDeg, c.yawDeg));
    out.world.multiplyMatrices(orientation, tilt).setPosition(point);
    out.inverse.copy(out.world).invert(); out.scale = reference.scale; out.lengthM = reference.lengthM; out.radiusM = reference.radiusM;
    return out;
  }
  // This height field is only a rim/rendering aid. It confers no evidence of
  // exposure, even when every underlying skin marker is visible to the CPU.
  const bed: PelvicSkinBed = { get version() { return version; }, depthAt(x, y) {
    for (const [i, j, k] of cells) {
      if (!valid[i] || !valid[j] || !valid[k]) continue;
      const a = local[i], b = local[j], c = local[k];
      const u = b.x - a.x, v = c.x - a.x, p = b.y - a.y, q = c.y - a.y, det = u * q - v * p;
      if (!(det > 1e-9)) continue;
      const s = ((x - a.x) * q - (y - a.y) * v) / det, t = ((y - a.y) * u - (x - a.x) * p) / det;
      if (Math.min(s, t, 1 - s - t) >= -1e-6) return a.z + (b.z - a.z) * s + (c.z - a.z) * t;
    }
  } };
  return { advance, frame, get pending() { return !!builder; }, rebase(f: PelvicFrame): PelvicSkinBed | undefined {
    if (!seated) return;
    for (let i = 0; i < marks.length; i++) {
      if (valid[i] !== sampled[i]) { valid[i] = sampled[i]; version++; }
      if (!valid[i]) continue;
      point.copy(posed[i]).applyMatrix4(f.inverse);
      if (point.distanceToSquared(local[i]) > 1e-12) { local[i].copy(point); version++; }
    }
    return bed;
  } };
}
