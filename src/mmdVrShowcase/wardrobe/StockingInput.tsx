import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { type Group, Ray, Vector3 } from 'three';
import { useBackpack } from '../backpack/store';
import { xrPoseSampler } from '../pose/xrPoseSample';
import { FloorInputContext } from '../xr/floorInput';
import { bindStockingPointer } from './stockingPointer';
import { stockingGripSampler } from './stockingGrip';
import { stockingPull } from './stockingPull';
import { disarmStockingTear, recordStockingTear, setStockingCue, useStockings, type StockingActor } from './stockingState';
import { pickStockingSurface, readStockingFitOwner, subscribeStockingFit } from './stockingSurface';

type Capture = { setPointerCapture(id: number): void; releasePointerCapture(id: number): void; hasPointerCapture?(id: number): boolean };
type XRPointer = ThreeEvent<PointerEvent> & { pointerState?: { inputSource?: XRInputSource } };
type RayAction = {
  source: XRInputSource;
  startFrame: XRFrame;
  ray: Ray;
  emulated: boolean;
  release?: Ray | null;
  ended: boolean;
};
type Pull = ReturnType<typeof stockingPull>;
type PointerPress = { kind: 'pointer'; id: number; capture: Capture; rayAction?: RayAction; pull: Pull };
type Press = PointerPress | { kind: 'near'; source: XRInputSource; action: 'select' | 'squeeze'; pull: Pull };
const rayOnly = { allow: ['ray'] };
const xrStarts = ['selectstart', 'squeezestart'] as const;
const xrEnds = ['select', 'selectend', 'squeeze', 'squeezeend'] as const;

export function StockingInput({ actor }: { actor: StockingActor }) {
  const { camera, gl } = useThree(), press = useRef<Press | null>(null);
  const rayActions = useRef(new Map<XRInputSource, RayAction>());
  const floorInput = useContext(FloorInputContext);
  const target = useRef<Group>(null), center = useMemo(() => new Vector3(), []);
  const live = useBackpack(s => s.live[actor.assetId]);
  const tracked = useMemo(xrPoseSampler, []);
  const grip = useMemo(stockingGripSampler, []);
  const nearRay = useMemo(() => new Ray(), []), otherEye = useMemo(() => new Vector3(), []);
  const fitOwner = useMemo(() => readStockingFitOwner(actor.runtimeId), [actor]);
  const valid = () => !!fitOwner && useStockings.getState().armed === actor && readStockingFitOwner(actor.runtimeId) === fitOwner;
  const read = (source: XRInputSource, frame?: XRFrame) => floorInput && !floorInput.tracked() ? null :
    tracked(source, gl.xr.getSession(), frame, gl.xr.getReferenceSpace(), gl.xr.getCamera().parent);
  const readGrip = (source: XRInputSource, frame?: XRFrame) => floorInput && !floorInput.tracked() ? null :
    grip(source, gl.xr.getSession(), frame, gl.xr.getReferenceSpace(), gl.xr.getCamera().parent);
  const cancel = useCallback((id?: number) => {
    const p = press.current;
    if (id !== undefined && (p?.kind !== 'pointer' || id !== p.id)) return;
    rayActions.current.clear();
    if (!p) return;
    press.current = null;
    if (p.kind === 'pointer') {
      try { p.capture.releasePointerCapture(p.id); } catch { /* capture already retired */ }
    }
    setStockingCue(actor, null);
  }, [actor]);
  const pick = (ray: Ray) => pickStockingSurface(actor.runtimeId, ray);
  const height = live?.bounds?.size[1] || 1.6;
  const acquire = (ray: Ray, far?: number) => {
    let uncertain = false;
    const hit = pickStockingSurface(actor.runtimeId, ray, far, () => { uncertain = true; });
    if (!hit) setStockingCue(actor, uncertain ? 'uncertain' : 'miss');
    return hit;
  };
  const begin = (id: number, ray: Ray, capture: Capture, rayAction?: RayAction) => {
    if (press.current || !valid()) return;
    const grab = acquire(ray);
    if (!grab) return;
    try { capture.setPointerCapture(id); if (capture.hasPointerCapture?.(id) === false) return; } catch { return; }
    const p: PointerPress = { kind: 'pointer', id, capture, rayAction, pull: stockingPull(ray, grab, height, pick) };
    press.current = p;
    setStockingCue(actor, grab.side);
    return p;
  };
  const finish = (p: Press, position: Ray | Vector3) => {
    const tear = valid() && p.pull(position);
    cancel();
    if (tear) recordStockingTear(actor, tear); else setStockingCue(actor, 'short');
  };
  const release = (id: number, ray: Ray) => {
    const p = press.current;
    if (p?.kind === 'pointer' && p.id === id && !p.rayAction) finish(p, ray);
  };
  const nearStart = (source: XRInputSource, frame: XRFrame, action: 'select' | 'squeeze') => {
    const point = readGrip(source, frame);
    if (!point) return;
    // Reach from the binocular view through the tracked grip. The ordinary
    // displayed-surface query still checks the actor's clothing and scenery.
    const view = gl.xr.getCamera(), eyes = view.cameras;
    nearRay.origin.setFromMatrixPosition(eyes?.[0]?.matrixWorld ?? view.matrixWorld);
    if (eyes?.length > 1) nearRay.origin.lerp(otherEye.setFromMatrixPosition(eyes[1].matrixWorld), .5);
    const distance = nearRay.direction.subVectors(point, nearRay.origin).length();
    if (distance < .01) return;
    nearRay.direction.divideScalar(distance);
    const reach = source.hand ? .055 : .105;
    const grab = acquire(nearRay, distance + reach);
    if (!grab || grab.point.distanceToSquared(point) > reach * reach) return;
    rayActions.current.clear();
    press.current = { kind: 'near', source, action, pull: stockingPull(nearRay, grab, height, pick, point) };
    setStockingCue(actor, grab.side);
  };
  const startXR = ({ inputSource: source, frame, type }: XRInputSourceEvent) => {
    if (source.targetRayMode !== 'tracked-pointer' || press.current || !valid()) return;
    const primary = type === 'selectstart', nearAction = source.hand ? 'select' : 'squeeze';
    if (primary) rayActions.current.delete(source);
    if (type === `${nearAction}start`) nearStart(source, frame, nearAction);
    if (!primary || press.current) return;
    const sample = read(source, frame);
    if (sample) rayActions.current.set(source, {
      source, startFrame: frame, ray: sample.ray.clone(), emulated: sample.emulated, ended: false,
    });
  };
  const finishRay = (p: PointerPress) => {
    const ray = p.rayAction?.release;
    if (ray) finish(p, ray); else cancel(p.id);
  };
  const endXR = ({ inputSource: source, frame, type }: XRInputSourceEvent) => {
    const p = press.current;
    if (p?.kind === 'near' && p.source === source) {
      if (type === p.action) {
        const point = readGrip(source, frame);
        if (point) finish(p, point); else cancel();
      } else if (type === `${p.action}end`) cancel();
      return;
    }
    const action = rayActions.current.get(source);
    if (!action || action.ended) return;
    // The pointer library forwards selectend even on cancellation. Sample the
    // successful select while its real XRFrame is active, before any replay.
    if (type === 'select') {
      const sample = read(source, frame);
      action.release = sample && (action.emulated || !sample.emulated) ? sample.ray.clone() : null;
    } else if (type === 'selectend') {
      action.ended = true;
      if (!action.release) rayActions.current.delete(source);
      if (p?.kind === 'pointer' && p.rayAction === action) finishRay(p);
    }
  };
  const handlers = useRef({ begin, release, valid, startXR, endXR });
  useLayoutEffect(() => { handlers.current = { begin, release, valid, startXR, endXR }; });

  useLayoutEffect(() => {
    const canvas = gl.domElement, session = gl.xr.getSession();
    const unbind = session ? undefined : bindStockingPointer(canvas, camera, {
      enabled: () => handlers.current.valid(), begin: (r, e) => handlers.current.begin(e.pointerId, r, canvas),
      release: (r, e) => handlers.current.release(e.pointerId, r), cancel,
    });
    const interrupt = () => { cancel(); if (useStockings.getState().armed === actor) disarmStockingTear(actor); };
    const pageVisibility = () => { if (document.hidden) interrupt(); };
    const xrVisibility = () => { if (session?.visibilityState !== 'visible') interrupt(); };
    const inputs = (e: XRInputSourcesChangeEvent) => {
      for (const source of e.removed) rayActions.current.delete(source);
      const p = press.current;
      const owner = p?.kind === 'near' ? p.source : p?.rayAction?.source;
      if (owner && e.removed.includes(owner)) interrupt();
    };
    const fit = subscribeStockingFit(() => { if (!handlers.current.valid()) interrupt(); });
    const off = useStockings.subscribe(s => { if (s.armed !== actor) cancel(); });
    if (!handlers.current.valid()) interrupt();
    // On the external frame loop a missing viewer frame never reaches useFrame.
    // Revoke only this pull on pose loss; focus loss also ends tear mode.
    const offFloor = floorInput?.subscribe(reason => {
      if (reason === 'viewer-pose-lost') cancel();
      if (reason === 'visibility-lost') interrupt();
    });
    const start = (event: XRInputSourceEvent) => handlers.current.startXR(event);
    const end = (event: XRInputSourceEvent) => handlers.current.endXR(event);
    for (const event of xrStarts) session?.addEventListener(event, start, true);
    for (const event of xrEnds) session?.addEventListener(event, end, true);
    if (!floorInput) {
      window.addEventListener('blur', interrupt); document.addEventListener('visibilitychange', pageVisibility);
      session?.addEventListener('visibilitychange', xrVisibility);
    }
    session?.addEventListener('inputsourceschange', inputs); session?.addEventListener('end', interrupt);
    return () => {
      offFloor?.(); off(); fit(); unbind?.(); cancel();
      for (const event of xrStarts) session?.removeEventListener(event, start, true);
      for (const event of xrEnds) session?.removeEventListener(event, end, true);
      window.removeEventListener('blur', interrupt); document.removeEventListener('visibilitychange', pageVisibility);
      session?.removeEventListener('inputsourceschange', inputs); session?.removeEventListener('end', interrupt); session?.removeEventListener('visibilitychange', xrVisibility);
    };
  }, [actor, camera, gl, cancel, floorInput]);

  useFrame((_, __, frame) => {
    const p = press.current;
    if (p?.kind === 'near') {
      if (!readGrip(p.source, frame)) cancel();
    } else if (p?.rayAction) {
      const { source, emulated } = p.rayAction, sample = read(source, frame);
      if (!sample || (!emulated && sample.emulated)) { cancel(); disarmStockingTear(actor); }
    }
  });
  if (!live || !gl.xr.isPresenting) return null;
  const bounds = live.bounds;
  const [x, y, z] = live.position, reach = Math.max(height, ...(bounds?.size ?? []));
  return <group ref={target} name="wardrobe:stocking-input" position={bounds?.center ?? [x, y + height/2, z]} pointerEventsType={rayOnly} pointerEventsOrder={.5}
    raycast={(caster, hits) => {
      const node = target.current;
      if (!node) return;
      // Route XR events at actor depth without checking PMX skinning on hover.
      // Leave room for a raised knee or a foot beyond the idle bounds.
      node.getWorldPosition(center);
      const along = center.sub(caster.ray.origin).dot(caster.ray.direction);
      const radialSq = center.addScaledVector(caster.ray.direction, -along).lengthSq();
      if (radialSq > reach*reach) return;
      const half = Math.sqrt(reach*reach - radialSq), exit = along + half;
      if (exit < caster.near || along - half > caster.far) return;
      // From inside the volume an aimed-at foot can be lower than the hand,
      // with the actor's centre behind the ray. Still route that close press.
      const depth = Math.min(caster.far, along > caster.near ? along : exit);
      hits.push({ distance: depth, point: caster.ray.at(depth, new Vector3()), normal: caster.ray.direction.clone().negate(), object: node });
    }}
    onPointerDown={(e: XRPointer) => {
      e.stopPropagation();
      const native = e.nativeEvent as unknown as Partial<XRInputSourceEvent>;
      const source = e.pointerState?.inputSource ?? native.inputSource;
      if (e.button !== 0 || press.current || !source) return;
      const action = rayActions.current.get(source);
      if (!action || action.startFrame !== native.frame) return;
      const p = begin(e.pointerId, action.ray, e.target as unknown as Capture, action);
      // Both native events can arrive before the pointer replays this down.
      if (action.ended) {
        rayActions.current.delete(source);
        if (p) finishRay(p);
      }
    }} onPointerUp={e => e.stopPropagation()}
    onPointerCancel={e => cancel(e.pointerId)} onLostPointerCapture={e => cancel(e.pointerId)} onClick={e => e.stopPropagation()}/>;
}
