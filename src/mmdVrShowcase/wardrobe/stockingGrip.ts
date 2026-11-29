import { Vector3, type Object3D } from 'three';

/** World-space point held by the controller or between the pinching fingers. */
export function stockingGripSampler() {
  const point = new Vector3(), end = new Vector3();
  return (source: XRInputSource, session: XRSession | null, frame: XRFrame | undefined, space: XRReferenceSpace | null, origin: Object3D | null) => {
    if (!session || !frame || !space || frame.session !== session || session.visibilityState !== 'visible' ||
      !Array.prototype.includes.call(session.inputSources, source)) return null;
    try {
      if (source.hand) {
        const finger = source.hand.get('index-finger-tip'), thumb = source.hand.get('thumb-tip');
        const a = finger && frame.getJointPose?.(finger, space), b = thumb && frame.getJointPose?.(thumb, space);
        if (!a || !b || a.emulatedPosition || b.emulatedPosition) return null;
        point.copy(a.transform.position).lerp(end.copy(b.transform.position), .5);
      } else {
        const pose = source.gripSpace && frame.getPose(source.gripSpace, space);
        if (!pose || pose.emulatedPosition) return null;
        point.copy(pose.transform.position);
      }
      if (origin) { origin.updateWorldMatrix(true, false); point.applyMatrix4(origin.matrixWorld); }
      return point;
    } catch { return null; }
  };
}
