import { Group, Matrix4, Vector3, type WebGLRenderer } from 'three';
import { expect, it } from 'vitest';
import { xrActionFrame, xrPoseSampler } from './xrPoseSample';

it('uses grip and aim in the XR origin frame, and reports inferred or lost grip even with a valid ray', () => {
  const origin=new Group(); origin.position.set(2,.2,-1); origin.rotation.y=Math.PI/2;
  const source={gripSpace:{},targetRaySpace:{}} as XRInputSource, ref={} as XRReferenceSpace;
  const session={visibilityState:'visible',inputSources:[source]} as unknown as XRSession;
  const pose=(x:number,y:number,z:number) => ({emulatedPosition:false,transform:{matrix:new Matrix4().makeTranslation(x,y,z).elements,position:{x,y,z}}});
  const aim=pose(0,1,.1); let grip: ReturnType<typeof pose> | null=pose(.02,.98,.14);
  const frame={session,getPose:(space:XRSpace)=>space===source.gripSpace?grip:aim} as unknown as XRFrame;
  const sample=xrPoseSampler(), read=()=>sample(source,session,frame,ref,origin);
  expect(read()!.grip.distanceTo(new Vector3(2.14,1.18,-1.02))).toBeLessThan(1e-6);
  expect(read()!.ray.direction.distanceTo(new Vector3(-1,0,0))).toBeLessThan(1e-6);
  grip.emulatedPosition=true; expect(read()?.emulated).toBe(true);
  grip=null; expect(read()).toBeNull();
});

it('replaces an expired pointer action frame but never a tracking miss or a retired session', () => {
  const session = {} as XRSession, source = {} as XRInputSource;
  const current = {session} as XRFrame;
  const gl = {xr:{getReferenceSpace:()=>({}),getFrame:()=>current}} as unknown as WebGLRenderer;
  const expired = {session,getPose(){throw new DOMException('Expired XR frame','InvalidStateError');}} as unknown as XRFrame;
  const miss = {session,getPose:()=>null} as unknown as XRFrame;
  expect(xrActionFrame(gl,session,source,expired)).toBe(current);
  expect(xrActionFrame(gl,session,source,miss)).toBe(miss);
  expect(xrActionFrame(gl,session,source,{...miss,session:{}} as XRFrame)).toBeUndefined();
});
