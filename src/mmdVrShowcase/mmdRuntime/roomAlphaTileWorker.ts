type Size = { width: number; height: number };
type Tile = Uint8Array | null | undefined;
export type AlphaTileRequest = Size & { id: number; file: File };
export type AlphaTileReply = { id: number; tile: Tile };
type Job = { request: AlphaTileRequest; pixels: number; promise: Promise<Tile>;
  resolve: (tile: Tile) => void; timeout?: ReturnType<typeof setTimeout> };

const MAX_EDGE = 4096; // at most 64 MiB of RGBA readback per job
const REPLY_TIMEOUT_MS = 10_000;

/** Overlap two small decodes, with at most one 4K atlas worth of pixels in flight. */
export function createRoomAlphaTileWorker(isStaticPng: (file: File, size: Size) => Promise<boolean>) {
  const pending = new Map<File, Job>();
  const active = new Map<number, Job>();
  let worker: Worker | undefined;
  let activePixels = 0;
  let disabled = false;
  let nextId = 0;

  function reset(disableWorker: boolean) {
    disabled = disableWorker;
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      worker = undefined;
    }
    for (const job of pending.values()) {
      clearTimeout(job.timeout);
      job.resolve(undefined);
    }
    active.clear();
    activePixels = 0;
    pending.clear();
  }

  function finish(job: Job, tile: Tile) {
    clearTimeout(job.timeout);
    active.delete(job.request.id);
    activePixels -= job.pixels;
    pending.delete(job.request.file);
    job.resolve(tile);
    sendNext();
  }

  function openWorker() {
    const current = new Worker(new URL('./roomAlphaTile.worker.ts', import.meta.url), { type: 'module' });
    worker = current;
    current.onmessage = ({ data }: MessageEvent<AlphaTileReply>) => {
      if (worker !== current || !data) return;
      const job = active.get(data.id);
      if (!job) return;
      const { tile } = data;
      const valid = tile === null || (tile instanceof Uint8Array && tile.length === 512 * 512);
      finish(job, valid ? tile : undefined);
    };
    current.onerror = event => {
      event.preventDefault();
      if (worker === current) reset(true);
    };
    current.onmessageerror = () => { if (worker === current) reset(true); };
    return current;
  }

  function sendNext() {
    for (const job of pending.values()) {
      if (active.has(job.request.id)) continue;
      if (active.size === 2 || activePixels + job.pixels > MAX_EDGE ** 2) break;
      active.set(job.request.id, job);
      activePixels += job.pixels;
      void send(job);
    }
  }

  async function send(job: Job) {
    const { request } = job;
    const valid = await isStaticPng(request.file, request).catch(() => false);
    if (!active.has(request.id)) return;
    if (!valid) {
      finish(job, undefined);
      return;
    }
    try {
      const target = worker ?? openWorker();
      job.timeout = setTimeout(() => { if (active.has(request.id)) reset(true); }, REPLY_TIMEOUT_MS);
      target.postMessage(request);
    } catch {
      reset(true);
    }
  }

  return {
    read(file: File, width: number, height: number) {
      if (disabled || typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' ||
          typeof createImageBitmap !== 'function') return undefined;
      if (!Number.isInteger(width) || !Number.isInteger(height) ||
          width < 1 || height < 1 || width > MAX_EDGE || height > MAX_EDGE) return undefined;
      const existing = pending.get(file);
      if (existing) {
        return existing.request.width === width && existing.request.height === height ? existing.promise : undefined;
      }
      let resolve!: Job['resolve'];
      const promise = new Promise<Tile>(done => { resolve = done; });
      pending.set(file, { request: { id: ++nextId, file, width, height }, pixels: width * height, promise, resolve });
      sendNext();
      return promise;
    },
    clear() { reset(false); },
  };
}
