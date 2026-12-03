export type AssetLoadPhase = "model" | "body" | "face" | "object";

export type AssetLoadFailure = {
  id: string;
  fileName: string;
  phase: AssetLoadPhase;
  message: string;
};

export type AssetLoadProgress = {
  running: boolean;
  completed: number;
  total: number;
  fileName: string;
  phase: AssetLoadPhase | null;
  failures: AssetLoadFailure[];
};

export type AssetLoadTask = {
  id: string;
  fileName: string;
  phase: AssetLoadPhase;
  requires?: string;
  /** The room has removed this asset or replaced this slot. Its error no longer applies. */
  obsolete?: () => boolean;
  run: () => Promise<void>;
};

export function emptyAssetLoadProgress(): AssetLoadProgress {
  return { running: false, completed: 0, total: 0, fileName: "", phase: null, failures: [] };
}

/** Successful tasks stay committed; retries execute only failed or blocked tasks. */
export function createAssetLoadQueue(tasks: readonly AssetLoadTask[]) {
  const succeeded = new Set<string>();
  const failed = new Map<string, AssetLoadFailure>();
  let active: Promise<void> | null = null;

  function failures() {
    const unresolved: AssetLoadFailure[] = [];
    for (const task of tasks) {
      const failure = failed.get(task.id);
      if (failure && !task.obsolete?.()) unresolved.push(failure);
    }
    return unresolved;
  }

  async function execute(publish: (progress: AssetLoadProgress) => void, isCancelled: () => boolean) {
    const pending = tasks.filter(task => !succeeded.has(task.id) && !task.obsolete?.());
    let completed = 0;
    for (const task of pending) {
      if (isCancelled()) return;
      // A model failure already explains why its motions could not be applied.
      if (task.obsolete?.() || (task.requires && !succeeded.has(task.requires))) {
        completed += 1;
        continue;
      }
      publish({
        running: true, completed, total: pending.length,
        fileName: task.fileName, phase: task.phase, failures: failures(),
      });
      try {
        await task.run();
        if (isCancelled()) return;
        succeeded.add(task.id);
        failed.delete(task.id);
      } catch (error) {
        if (isCancelled()) return;
        failed.set(task.id, { id: task.id, fileName: task.fileName, phase: task.phase,
          message: error instanceof Error ? error.message : String(error) });
      }
      completed += 1;
    }
    if (!isCancelled()) {
      publish({ running: false, completed, total: pending.length, fileName: "", phase: null, failures: failures() });
    }
  }

  return {
    failures,
    run(publish: (progress: AssetLoadProgress) => void, isCancelled: () => boolean = () => false) {
      if (active) return active;
      active = execute(publish, isCancelled).finally(() => { active = null; });
      return active;
    },
  };
}
