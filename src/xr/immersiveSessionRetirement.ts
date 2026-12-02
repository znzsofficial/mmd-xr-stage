const retiring = new Set<XRSession>();
const listeners = new Set<() => void>();

export const hasRetiringImmersiveSession = () => retiring.size > 0;
export function subscribeToImmersiveRetirement(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Track the actual end of an acquired session independently of its host.
 * A pending permission prompt owns no session and does not close this gate. */
export function ownImmersiveSession(session: XRSession, onEnd: () => void) {
  let ended = false;
  let requestedEnd = false;
  let confirmEnd!: () => void;
  const retired = new Promise<void>(resolve => { confirmEnd = resolve; });

  function finish() {
    if (ended) return;
    ended = true;
    session.removeEventListener('end', nativeEnd);
    confirmEnd();
    if (retiring.delete(session)) for (const listener of listeners) listener();
  }
  function nativeEnd() { finish(); onEnd(); }
  session.addEventListener('end', nativeEnd);

  return {
    retired,
    end() {
      if (ended || requestedEnd) return;
      requestedEnd = true;
      retiring.add(session);
      // A rejected end request does not establish that the headset released
      // the session. Its actual end event can still unblock another click.
      void Promise.resolve().then(() => { if (!ended) return session.end(); }).then(finish, () => {});
      for (const listener of listeners) listener();
    },
  };
}
