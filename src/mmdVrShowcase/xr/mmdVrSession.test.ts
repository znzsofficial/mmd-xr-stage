import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebGLRenderer } from "three";
import { attachPendingMmdVrSessionToRenderer, beginMmdVrSessionFromClick, endMmdVrSession } from "./mmdVrSession";
import { normalizeMmdVrPrefs } from '../settings/preferences';

describe("MMD VR session", () => {
  afterEach(async () => {
    await endMmdVrSession();
    vi.unstubAllGlobals();
  });

  it("attaches without changing renderer XR quality before setSession", async () => {
    const session = Object.assign(new EventTarget(), {
      end: vi.fn().mockResolvedValue(undefined),
    }) as unknown as XRSession;
    vi.stubGlobal("navigator", {
      xr: { requestSession: vi.fn().mockResolvedValue(session) },
    });
    vi.stubGlobal("isSecureContext", true);

    await beginMmdVrSessionFromClick();

    const setSession = vi.fn(async () => { renderer.xr.isPresenting = true; });
    const setFramebufferScaleFactor = vi.fn();
    const setFoveation = vi.fn();
    const renderer = {
      xr: {
        enabled: false,
        isPresenting: false,
        setSession,
        getSession: () => session,
        setFramebufferScaleFactor,
        setFoveation,
      },
    };

    await attachPendingMmdVrSessionToRenderer(renderer as never, "balanced");

    expect(setSession).toHaveBeenCalledWith(session);
    expect(setFramebufferScaleFactor).not.toHaveBeenCalled();
    expect(setFoveation).not.toHaveBeenCalled();
  });

  it("applies renderer overrides only after explicit opt-in", async () => {
    const xrSession = Object.assign(new EventTarget(), {
      end: vi.fn().mockResolvedValue(undefined),
    }) as unknown as XRSession;
    vi.stubGlobal("navigator", { xr: { requestSession: vi.fn().mockResolvedValue(xrSession) } });
    vi.stubGlobal("isSecureContext", true);
    await beginMmdVrSessionFromClick();

    const setFramebufferScaleFactor = vi.fn();
    const setFoveation = vi.fn();
    const renderer = {
      xr: {
        enabled: false,
        isPresenting: false,
        setSession: vi.fn(async () => { renderer.xr.isPresenting = true; }),
        getSession: () => xrSession,
        setFramebufferScaleFactor,
        setFoveation,
      },
    };
    const prefs = normalizeMmdVrPrefs({
      advancedRenderOverrides: true,
      framebufferScalePref: "0.7",
      foveationPref: "high",
    });

    await attachPendingMmdVrSessionToRenderer(renderer as never, prefs);

    expect(setFramebufferScaleFactor).toHaveBeenCalledWith(0.7);
    expect(setFoveation).toHaveBeenCalledWith(1);
  });

  it("uses the bound native session for the rate hint and keeps the binding on rejection", async () => {
    const updateTargetFrameRate = vi.fn().mockRejectedValue(new Error("Device declined the hint"));
    const session = Object.assign(new EventTarget(), {
      end: vi.fn().mockResolvedValue(undefined),
      frameRate: 72,
      supportedFrameRates: Float32Array.of(120, 72, 90),
      updateTargetFrameRate,
    });
    vi.stubGlobal("navigator", { xr: { requestSession: vi.fn().mockResolvedValue(session) } });
    vi.stubGlobal("isSecureContext", true);
    await beginMmdVrSessionFromClick();

    const xr = {
      isPresenting: false,
      getSession: () => session,
      setSession: vi.fn(async () => { xr.isPresenting = true; }),
    };
    const renderer = { xr } as unknown as WebGLRenderer;
    expect(updateTargetFrameRate).not.toHaveBeenCalled();
    await expect(attachPendingMmdVrSessionToRenderer(renderer, "balanced")).resolves.toBe(true);
    expect(updateTargetFrameRate).toHaveBeenCalledExactlyOnceWith(90);
  });
});
