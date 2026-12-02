export function isXrFrameVisible(session: XRSession) {
  return session.visibilityState === 'visible' && !document.hidden;
}

/** Break cadence even when the runtime pauses callbacks during focus loss. */
export function observeXrVisibilityLoss(session: XRSession, onLoss: () => void) {
  const sessionVisibility = () => { if (session.visibilityState !== 'visible') onLoss(); };
  const pageVisibility = () => { if (document.hidden) onLoss(); };
  session.addEventListener('visibilitychange', sessionVisibility);
  window.addEventListener('blur', onLoss);
  document.addEventListener('visibilitychange', pageVisibility);
  return () => {
    session.removeEventListener('visibilitychange', sessionVisibility);
    window.removeEventListener('blur', onLoss);
    document.removeEventListener('visibilitychange', pageVisibility);
  };
}
