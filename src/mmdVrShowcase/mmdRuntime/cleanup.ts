export function attemptCleanup(errors: unknown[], steps: Iterable<() => void>) {
  for (const step of steps) {
    try { step(); } catch (error) { errors.push(error); }
  }
}

export function cleanupError(errors: readonly unknown[], message: string): unknown {
  return errors.length === 1 ? errors[0] : new AggregateError(errors, message, { cause: errors[0] });
}

export function releaseAll(message: string, steps: Iterable<() => void>) {
  const errors: unknown[] = [];
  attemptCleanup(errors, steps);
  if (errors.length) throw cleanupError(errors, message);
}
