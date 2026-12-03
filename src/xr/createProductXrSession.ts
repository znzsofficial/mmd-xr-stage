import type { WebGLRenderer } from "three";
import type { XRStoreOptions } from "@react-three/xr";
import { createAppXrStore, type AppXrStore } from "./createAppXrStore";
import { createPendingSessionSlot, type PendingSessionSlot } from "./pendingSessionSlot";
import type { ImmersiveFrameRate } from "./qualityAxes";
import { requestXrFrameRate } from "./requestXrFrameRate";

export type ProductXrSession<Q> = {
  xrStore: AppXrStore;
  slot: PendingSessionSlot;
  beginFromClick: (init?: XRSessionInit) => Promise<XRSession>;
  attachToRenderer: (gl: WebGLRenderer, quality?: Q, signal?: AbortSignal) => Promise<boolean>;
  end: (generation?: number) => Promise<void>;
};

/**
 * One XR store + pending slot + frame-rate apply for a product surface.
 * Call once per surface (desktop / MMD) — never share the returned instance.
 */
export function createProductXrSession<Q>(opts: {
  resolveFrameRate: (quality: Q) => ImmersiveFrameRate;
  configureRenderer?: (gl: WebGLRenderer, quality: Q) => void;
  controller?: XRStoreOptions["controller"];
  onSessionEnd?: () => void;
}): ProductXrSession<Q> {
  const xrStore = createAppXrStore({ controller: opts.controller });
  const slot = createPendingSessionSlot({ onSessionEnd: opts.onSessionEnd });

  return {
    xrStore,
    slot,
    beginFromClick: slot.beginFromClick,
    attachToRenderer(gl, quality, signal) {
      if (quality === undefined) return slot.attachToRenderer(gl, undefined, { signal });
      return slot.attachToRenderer(gl, (session) => {
        void requestXrFrameRate(session, opts.resolveFrameRate(quality));
      }, { signal, beforeAttach: () => opts.configureRenderer?.(gl, quality) });
    },
    end: slot.end,
  };
}
