import type { ImmersiveFrameRate } from "./qualityAxes";

const RATE_FRACTIONS = { low: 0, mid: 0.5, high: 1 } as const;

/** Apply an optional rate hint. The device still reports the actual rate. */
export async function requestXrFrameRate(session: XRSession, policy: ImmersiveFrameRate): Promise<void> {
  if (policy === false) return;
  try {
    const supported = session.supportedFrameRates;
    if (!supported?.length || typeof session.updateTargetFrameRate !== "function") return;
    const rates = Array.from(supported).sort((a, b) => a - b);
    const target = typeof policy === "function"
      ? policy(rates)
      : rates[Math.ceil((rates.length - 1) * RATE_FRACTIONS[policy])];
    if (target !== false && target !== session.frameRate) await session.updateTargetFrameRate(target);
  } catch {
    // A device can reject the hint, including when the session ends mid-request.
  }
}
