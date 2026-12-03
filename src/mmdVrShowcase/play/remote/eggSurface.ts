import { Box3, BufferAttribute, Matrix4, Triangle, Vector3, type BufferGeometry, type Material, type Object3D, type SkinnedMesh } from 'three';
import { modelColorDrawRanges, modelDrawBodies } from '../../mmdRuntime/modelDrawRange';
import { createWandPose, type PositionMorphs } from '../wandPose';
import { visibleTexel } from '../wandOpacity';
import type { WandModel } from '../wandSurface';
import type { EggOffset, EggSite } from './remoteMotor';
import { eggUnitSize } from './eggSocket';

type Attr = BufferGeometry['attributes'][string];
export type EggPatch = { indices: number[]; weights: number[]; materialSlots: readonly number[] };
/** The sparse renderer owns the original CPU attributes and its display offset. */
export type EggSurfaceBackend = {
  position: Attr;
  uv: Attr;
  readonly morphs: PositionMorphs;
  sampleable(ids: number[]): boolean;
  apply(patch: EggPatch, worldDelta: Vector3): void;
  restore(): void;
};
type Chunk = { start: number; end: number; bounds: Box3 };
type Draw = { mesh: SkinnedMesh; owner: Object3D; material: Material; position: Attr; bindPosition: Attr; chunks: Chunk[] };
type Seat = { draw: Draw; bary: Vector3; rest: Vector3; triangle: Triangle; ids: number[] };
type PreparedSeat = { seat: Seat; patch: EggPatch; weight: number; bindMotion: Vector3 };
type Work<T> = Generator<void, T>;
type Request = {
  key: string;
  epoch: number;
  search: Work<Seat[]>;
  candidates?: Seat[];
  patch?: { seat: Seat; work: Work<PreparedSeat>; ready?: PreparedSeat };
};
const chunkSize = 288; // index slots, a whole number of triangles

function workUntil<T>(work: Work<T>, deadline: number) {
  do {
    const step = work.next();
    if (step.done) return step;
  } while (performance.now() < deadline);
  return null;
}

function frontSeat(candidates: readonly Seat[]) {
  return candidates.find(({ draw: { material, owner } }) => {
    if (!(material.visible && material.colorWrite && material.opacity > 0 && material.opacity >= material.alphaTest)) return false;
    for (let p: Object3D | null = owner; p; p = p.parent) if (!p.visible) return false;
    return true;
  });
}

function fitKey(site: EggSite, x: number, y: number) {
  return `${site}:${x.toFixed(4)}:${y.toFixed(4)}`;
}

/** Bind at the visible authored outfit. Only the room's frame advances the
 * search; Bullet and display may independently read the same finished seat. */
export function createEggSurface(model: WandModel, gpu?: EggSurfaceBackend) {
  const source = model.mesh, poses = new WeakMap<SkinnedMesh, ReturnType<typeof createWandPose>>();
  const draws: Draw[] = [], landmarks = { cloth: new Vector3(), chest: new Vector3() };
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), point = new Vector3(), basis = new Matrix4();
  const normal = new Vector3(), up = new Vector3(), right = new Vector3(), motion = new Vector3(), localMotion = new Vector3();
  const before: number[] = [];
  let unit = 0, request: Request | undefined, posed: PreparedSeat | undefined;
  let written: PreparedSeat | undefined, touching = false;
  let setup: Work<void> | null = prepareDraws();
  let vertexSlot: Uint32Array | undefined;
  const sharedSlots = new Map<number, number[]>();

  function* prepareDraws() {
    const vertex = new Vector3();
    const authoredPosition = gpu?.position ?? source.geometry.attributes.position;
    const bounds = source.geometry.boundingBox ?? new Box3();
    if (!source.geometry.boundingBox) {
      for (let i = 0; i < authoredPosition.count; i++) {
        bounds.expandByPoint(vertex.fromBufferAttribute(authoredPosition, i));
        if (i % chunkSize === chunkSize - 1) yield;
      }
    }

    const unbind = source.bindMatrix.clone().invert(), center = bounds.getCenter(new Vector3());
    function restBone(name: RegExp) {
      const i = source.skeleton.bones.findIndex(bone =>
        [bone.name, bone.userData.mmdBoneName, bone.userData.mmdEnglishBoneName].some(n => typeof n === 'string' && name.test(n)));
      if (i < 0) return null;
      const rest = source.skeleton.boneInverses[i].clone().invert();
      return new Vector3().setFromMatrixPosition(rest).applyMatrix4(unbind);
    }
    const hip = restBone(/^(下半身|hips?|pelvis|lower body)$/i);
    const neck = restBone(/^(首|neck)$/i), ankle = restBone(/^(左足首|left ankle|ankle_l)$/i);
    const height = neck && ankle ? (neck.y - ankle.y) * 1.28 : bounds.max.y - bounds.min.y;
    unit = eggUnitSize(model.root) * model.root.scale.x / source.matrixWorld.getMaxScaleOnAxis();
    landmarks.chest.set((neck ?? center).x + .050 * height, neck ? neck.y - .085 * height : bounds.min.y + .73 * height, 0);
    landmarks.cloth.set((hip ?? center).x + .012 * height, hip ? hip.y - .038 * height : bounds.min.y + .51 * height, 0);

    const snapshots = new Map<Attr, Attr>();
    for (const mesh of modelDrawBodies(source)) {
      const position = gpu?.position ?? mesh.geometry.attributes.position;
      const index = mesh.geometry.index;
      const ranges = modelColorDrawRanges(model, mesh, position.count);
      if (!ranges.length) continue;
      // WebGL can change the live position attribute with a held-pose or hand
      // display layer. Keep the search positions and their bounds in agreement.
      let bindPosition = gpu?.position ?? snapshots.get(position);
      if (!bindPosition) {
        bindPosition = new BufferAttribute(new Float32Array(position.count * 3), 3);
        for (let i = 0; i < position.count; i++) {
          vertex.fromBufferAttribute(position, i);
          bindPosition.setXYZ(i, vertex.x, vertex.y, vertex.z);
          if (i % chunkSize === chunkSize - 1) yield;
        }
        snapshots.set(position, bindPosition);
      }
      for (const range of ranges) {
        const chunks: Chunk[] = [];
        for (let start = range.start; start < range.end; start += chunkSize) {
          const end = Math.min(range.end, start + chunkSize), bounds = new Box3();
          for (let j = start; j < end; j++) bounds.expandByPoint(vertex.fromBufferAttribute(bindPosition, index?.getX(j) ?? j));
          chunks.push({ start, end, bounds });
          yield;
        }
        draws.push({ mesh, position, bindPosition, owner: range.owner, material: range.material, chunks });
      }
    }

    // The GPU offset must also reach other groups sharing the selected vertex
    // indices (including edge passes). Index that topology only once.
    if (gpu) {
      const { index, groups } = source.geometry;
      const total = index?.count ?? authoredPosition.count;
      vertexSlot = new Uint32Array(authoredPosition.count);
      for (const { start, count, materialIndex = 0 } of groups) {
        const end = Math.min(total, start + count), slot = materialIndex + 1;
        for (let j = start; j < end; j++) {
          const id = index?.getX(j) ?? j;
          const first = vertexSlot[id];
          if (!first) vertexSlot[id] = slot;
          else if (first !== slot) {
            const others = sharedSlots.get(id);
            if (!others) sharedSlots.set(id, [materialIndex]);
            else if (!others.includes(materialIndex)) others.push(materialIndex);
          }
          if ((j - start) % chunkSize === chunkSize - 1) yield;
        }
      }
    }
  }

  function* findSeats(site: EggSite, x: number, y: number) {
    const target = landmarks[site], px = target.x + x, py = target.y + y;
    const triangle = new Triangle(), rest = new Vector3();
    const candidates: Seat[] = [];
    for (const draw of draws) {
      const { bindPosition, material, mesh } = draw, geometry = mesh.geometry, index = geometry.index;
      let front: Seat | undefined;
      for (const { start, end, bounds } of draw.chunks) {
        yield;
        if (px < bounds.min.x || px > bounds.max.x || py < bounds.min.y || py > bounds.max.y) continue;
        for (let j = start; j + 2 < end; j += 3) {
          const i0 = index?.getX(j) ?? j, i1 = index?.getX(j + 1) ?? j + 1, i2 = index?.getX(j + 2) ?? j + 2;
          const a = triangle.a.fromBufferAttribute(bindPosition, i0);
          const b = triangle.b.fromBufferAttribute(bindPosition, i1);
          const c = triangle.c.fromBufferAttribute(bindPosition, i2);
          if (px < Math.min(a.x, b.x, c.x) || px > Math.max(a.x, b.x, c.x) ||
              py < Math.min(a.y, b.y, c.y) || py > Math.max(a.y, b.y, c.y)) continue;
          const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
          if (Math.abs(det) < 1e-12) continue;
          const w0 = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / det;
          const w1 = ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / det, w2 = 1 - w0 - w1;
          if (Math.min(w0, w1, w2) < -1e-6) continue;
          rest.set(px, py, w0 * a.z + w1 * b.z + w2 * c.z);
          if (front && rest.z <= front.rest.z) continue;
          if (!visibleTexel(material, geometry, j, triangle, rest, gpu?.uv)) continue;
          front = { draw, bary: new Vector3(w0, w1, w2), rest: rest.clone(), triangle: triangle.clone(), ids: [i0, i1, i2] };
        }
      }
      if (front) candidates.push(front);
    }
    return candidates.sort((l, r) => r.rest.z - l.rest.z);
  }

  function* prepareSeat(seat: Seat): Work<PreparedSeat> {
    const { bindPosition, mesh, chunks } = seat.draw, index = mesh.geometry.index, radius = unit * .093;
    const vertex = new Vector3(), visited = new Set<number>(), slots = new Set<number>();
    const indices: number[] = [], weights: number[] = [];
    let weight = 0;
    for (const { start, end, bounds } of chunks) {
      yield;
      if (bounds.distanceToPoint(seat.rest) >= radius) continue;
      for (let j = start; j < end; j++) {
        const id = index?.getX(j) ?? j;
        if (visited.has(id)) continue;
        visited.add(id);
        // Keep coincident UV seam vertices in this draw's own vertex space.
        const distance = vertex.fromBufferAttribute(bindPosition, id).distanceToSquared(seat.rest) / (radius * radius);
        if (distance >= 1) continue;
        const influence = (1 - distance) ** 2;
        indices.push(id);
        weights.push(influence);
        const corner = seat.ids.indexOf(id);
        if (corner >= 0) weight += influence * seat.bary.getComponent(corner);
        const first = vertexSlot?.[id];
        if (first) slots.add(first - 1);
        for (const slot of sharedSlots.get(id) ?? []) slots.add(slot);
      }
    }
    const { triangle } = seat;
    axes(triangle.a, triangle.b, triangle.c, triangle);
    const bindMotion = up.clone().multiplyScalar(.016).addScaledVector(right, .006).addScaledVector(normal, .006);
    return { seat, patch: { indices, weights, materialSlots: [...slots] }, weight, bindMotion };
  }

  function axes(a: Vector3, b: Vector3, c: Vector3, triangle: Triangle) {
    right.subVectors(b, a);
    up.subVectors(c, a);
    normal.crossVectors(right, up).normalize();
    const dx1 = triangle.b.x - triangle.a.x, dx2 = triangle.c.x - triangle.a.x;
    const dy1 = triangle.b.y - triangle.a.y, dy2 = triangle.c.y - triangle.a.y;
    const sign = Math.sign(dx1 * dy2 - dx2 * dy1);
    normal.multiplyScalar(sign);
    up.multiplyScalar(dx1 * sign).addScaledVector(right, -dx2 * sign).normalize();
    right.crossVectors(up, normal).normalize();
  }

  function advance(site: EggSite, cm: EggOffset, epoch: number, deadline = performance.now() + 1) {
    restore();
    posed = undefined;
    touching = false;
    const scale = source.matrixWorld.getMaxScaleOnAxis();
    if (!(scale > 0)) return;
    const x = Math.round(cm[0]) * .01 / scale, y = Math.round(cm[1]) * .01 / scale;
    const key = fitKey(site, x, y);
    // Search and patch results belong to this exact request, including a site
    // change and back before the next draw. Replacing it retires both jobs.
    if (request?.key !== key || request.epoch !== epoch) request = { key, epoch, search: findSeats(site, x, y) };
    if (setup) {
      if (!workUntil(setup, deadline)) return;
      setup = null;
    }
    if (!(unit > 0)) return;
    if (!request.candidates) {
      const result = workUntil(request.search, deadline);
      if (!result) return;
      request.candidates = result.value;
    }
    const seat = frontSeat(request.candidates);
    if (!seat) return;
    if (request.patch?.seat !== seat) request.patch = { seat, work: prepareSeat(seat) };
    request.patch.ready ??= workUntil(request.patch.work, deadline)?.value;
  }

  function pose(group: Object3D, site: EggSite, cm: EggOffset, ratio: number, wave: number, epoch: number) {
    touching = false;
    posed = undefined;
    const scale = source.matrixWorld.getMaxScaleOnAxis() * ratio;
    if (!request?.candidates || request.epoch !== epoch || !(scale > 0)) return false;
    const x = Math.round(cm[0]) * .01 / scale, y = Math.round(cm[1]) * .01 / scale;
    if (request.key !== fitKey(site, x, y)) return false;
    const ready = request.patch?.ready;
    if (!ready || ready.seat !== frontSeat(request.candidates)) return false;
    const { draw, ids, bary, triangle } = ready.seat;
    if (gpu && !gpu.sampleable(ids)) return false;

    let skin = poses.get(draw.mesh);
    if (!skin) {
      skin = createWandPose(draw.mesh, source, gpu?.morphs, draw.position);
      poses.set(draw.mesh, skin);
    }
    skin.begin();
    skin.vertex(ids[0], a); skin.vertex(ids[1], b); skin.vertex(ids[2], c);
    point.copy(a).multiplyScalar(bary.x).addScaledVector(b, bary.y).addScaledVector(c, bary.z);
    // The bind triangle's +Y tangent follows the displayed skin, including roll.
    axes(a, b, c, triangle);
    if (right.lengthSq() < .9) return false;
    group.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, normal));
    group.scale.setScalar(unit * scale);
    group.position.copy(point);
    if (ratio !== 1) {
      point.setFromMatrixPosition(model.root.matrixWorld);
      group.position.sub(point).multiplyScalar(ratio).add(point);
    }
    const contact = Math.max(0, 1 - Math.abs(cm[2]) / (1.8 * group.scale.x));
    touching = contact > 0;
    motion.copy(up).multiplyScalar(.016).addScaledVector(right, .006).addScaledVector(normal, .006)
      .multiplyScalar(wave * group.scale.x * contact);
    group.position.addScaledVector(normal, group.scale.x * .013 + cm[2] * .01).addScaledVector(motion, ready.weight);
    group.visible = true;
    posed = ready;
    return true;
  }

  function apply(wave: number) {
    if (!posed || !wave || motion.lengthSq() === 0) return;
    const { patch, bindMotion, seat: { draw } } = posed;
    if (gpu) { gpu.apply(patch, motion); return; }
    const p = draw.position;
    // Set bind-space offsets on top of the other display layers, and unwind
    // the exact vertices written even if the next fit selects a different draw.
    localMotion.copy(bindMotion).setLength(motion.length() / draw.mesh.matrixWorld.getMaxScaleOnAxis() * Math.sign(wave));
    written = posed;
    before.length = 0;
    patch.indices.forEach((id, i) => {
      point.fromBufferAttribute(p, id);
      before.push(point.x, point.y, point.z);
      point.addScaledVector(localMotion, patch.weights[i]);
      p.setXYZ(id, point.x, point.y, point.z);
    });
    p.needsUpdate = true;
  }

  function restore() {
    gpu?.restore();
    if (!written) return;
    const { patch, seat: { draw: { position } } } = written;
    patch.indices.forEach((id, i) => position.setXYZ(id, before[i * 3], before[i * 3 + 1], before[i * 3 + 2]));
    position.needsUpdate = true;
    written = undefined;
  }

  return { advance, pose, apply, restore, get touching() { return touching; } };
}
