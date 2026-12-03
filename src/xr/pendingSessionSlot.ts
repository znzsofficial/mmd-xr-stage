import type { WebGLRenderer } from "three";
import { hasRetiringImmersiveSession, ownImmersiveSession } from "./immersiveSessionRetirement";
import { buildQuestVrSessionInit, getXrDiagnostics, getXrSystem } from "./xrDetect";
import { waitForXrOperation } from "./waitForXrOperation";

export type XrStartupPhase = "idle" | "requesting" | "created" | "bound" | "presenting";
export type XrSessionSnapshot = Readonly<{
  generation: number;
  phase: XrStartupPhase;
  session: XRSession | null;
}>;
export type XrAttachOptions = {
  signal?: AbortSignal;
  beforeAttach?: () => void;
};

export type PendingSessionSlot = {
  getSnapshot: () => XrSessionSnapshot;
  beginFromClick: (init?: XRSessionInit) => Promise<XRSession>;
  attachToRenderer: (gl: WebGLRenderer, onAttached?: (session: XRSession) => void, options?: XrAttachOptions) => Promise<boolean>;
  markFrame: (gl: WebGLRenderer, session: XRSession) => boolean;
  waitForPresentation: (signal?: AbortSignal) => Promise<XRSession>;
  end: (generation?: number) => Promise<void>;
};

export function createPendingSessionSlot(options: { onSessionEnd?: () => void } = {}): PendingSessionSlot {
  let snapshot: XrSessionSnapshot = { generation: 0, phase: "idle", session: null };
  let boundRenderer: WebGLRenderer | null = null;
  let sessionOwner: ReturnType<typeof ownImmersiveSession> | null = null;
  const listeners = new Set<() => void>();
  const attachChains = new WeakMap<WebGLRenderer, Promise<unknown>>();

  function publish(phase: XrStartupPhase, session = snapshot.session, generation = snapshot.generation) {
    snapshot = { generation, phase, session };
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  function waitFor(ready: (state: XrSessionSnapshot) => boolean, signal?: AbortSignal): Promise<XRSession> {
    const generation = snapshot.generation;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        unsubscribe();
        signal?.removeEventListener("abort", cancel);
      };
      const cancel = () => {
        cleanup();
        reject(new DOMException("XR entry cancelled", "AbortError"));
      };
      const check = () => {
        if (signal?.aborted || snapshot.generation !== generation || snapshot.phase === "idle") {
          cancel();
        } else if (snapshot.session && ready(snapshot)) {
          cleanup();
          resolve(snapshot.session);
        }
      };
      const unsubscribe = subscribe(check);
      signal?.addEventListener("abort", cancel, { once: true });
      check();
    });
  }

  function beginFromClick(init?: XRSessionInit): Promise<XRSession> {
    if (snapshot.phase !== "idle" || hasRetiringImmersiveSession()) {
      return Promise.reject(new DOMException("An XR entry or session is already in progress", "InvalidStateError"));
    }
    const generation = snapshot.generation + 1;
    publish("requesting", null, generation);
    const xr = getXrSystem();
    const diagnostics = getXrDiagnostics();
    if (!xr || !diagnostics.secure) {
      publish("idle");
      return Promise.reject(new Error(`WebXR unavailable (${diagnostics.summary})`));
    }
    let request: Promise<XRSession>;
    try {
      request = xr.requestSession("immersive-vr", init ?? buildQuestVrSessionInit());
    } catch (error) {
      publish("idle");
      return Promise.reject(error);
    }
    return request.then((session) => {
      const owner = ownImmersiveSession(session, () => {
        if (snapshot.generation !== generation || snapshot.session !== session) return;
        sessionOwner = null;
        boundRenderer = null;
        publish("idle", null, generation + 1);
        options.onSessionEnd?.();
      });
      if (generation !== snapshot.generation) {
        owner.end();
        throw new DOMException("XR entry cancelled", "AbortError");
      }
      sessionOwner = owner;
      publish("created", session);
      return session;
    }, (error) => {
      if (snapshot.generation === generation) publish("idle");
      throw error;
    });
  }

  function attachToRenderer(
    gl: WebGLRenderer,
    onAttached?: (session: XRSession) => void,
    attachOptions: XrAttachOptions = {},
  ): Promise<boolean> {
    const generation = snapshot.generation;
    const sessionReady = waitFor((state) => state.session !== null, attachOptions.signal);
    const run = async (session: XRSession): Promise<boolean> => {
      const current = () => snapshot.generation === generation && snapshot.session === session;
      if (!current() || attachOptions.signal?.aborted) return false;
      if (!(gl.xr.isPresenting && gl.xr.getSession() === session)) {
        attachOptions.beforeAttach?.();
        gl.xr.enabled = true;
        await gl.xr.setSession(session);
      }
      if (!current() || attachOptions.signal?.aborted) return false;
      if (!gl.xr.isPresenting || gl.xr.getSession() !== session) {
        throw new Error("XR renderer did not bind the requested session");
      }
      const sameRenderer = boundRenderer === gl;
      boundRenderer = gl;
      if (!sameRenderer || snapshot.phase !== "presenting") publish("bound");
      onAttached?.(session);
      return true;
    };
    const next = sessionReady.then((session) => {
      // The stored tail always settles successfully; this caller still sees its own error.
      const chain = attachChains.get(gl) ?? Promise.resolve();
      const operation = chain.then(() => run(session));
      attachChains.set(gl, operation.catch(() => undefined));
      return operation;
    });
    return waitForXrOperation(next, { signal: attachOptions.signal });
  }

  function markFrame(gl: WebGLRenderer, session: XRSession): boolean {
    if (snapshot.session !== session || boundRenderer !== gl || !gl.xr.isPresenting || gl.xr.getSession() !== session) return false;
    if (snapshot.phase === "bound") publish("presenting");
    return snapshot.phase === "presenting";
  }

  function end(generation = snapshot.generation): Promise<void> {
    if (generation !== snapshot.generation || snapshot.phase === "idle") return Promise.resolve();
    const owner = sessionOwner;
    sessionOwner = null;
    boundRenderer = null;
    // Block new immersive requests before this slot becomes idle. Native end
    // runs asynchronously so the stage can still capture its live layout.
    owner?.end();
    publish("idle", null, generation + 1);
    return owner?.retired ?? Promise.resolve();
  }

  return {
    getSnapshot: () => snapshot,
    beginFromClick,
    attachToRenderer,
    markFrame,
    waitForPresentation: (signal) => waitFor((state) => state.phase === "presenting", signal),
    end,
  };
}
