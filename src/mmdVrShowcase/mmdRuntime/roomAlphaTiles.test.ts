import {afterEach,expect,it,vi} from 'vitest';
import type { AlphaTileReply, AlphaTileRequest } from './roomAlphaTileWorker';
import {createRoomAlphaTiles} from './roomAlphaTiles';

function pngHeader(chunk = 'IDAT', width = 2, height = 2) {
  const bytes = new Uint8Array(48);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const header = new DataView(bytes.buffer);
  header.setUint32(16, width);
  header.setUint32(20, height);
  bytes.set(new TextEncoder().encode(chunk), 37);
  return bytes;
}

function stubWorkers() {
  const workers: WorkerStub[] = [];
  class WorkerStub {
    onmessage: ((event: { data: AlphaTileReply }) => void) | null = null;
    onerror: ((event: { preventDefault(): void }) => void) | null = null;
    postMessage = vi.fn<(request: AlphaTileRequest) => void>();
    terminate = vi.fn();
    constructor() { workers.push(this); }
    reply(tile: AlphaTileReply['tile'], id = this.postMessage.mock.lastCall![0].id) {
      this.onmessage?.({ data: { id, tile } });
    }
  }
  vi.stubGlobal('Worker', WorkerStub);
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('createImageBitmap', vi.fn());
  return workers;
}

afterEach(() => vi.unstubAllGlobals());

it('bounds storage, distinguishes opacity from a miss, and rejects retired writes after a clear',async()=>{
  const files=Array.from({length:10},()=>new File([pngHeader()],'same.png'));
  let stale=false;
  const cache=createRoomAlphaTiles(), load=cache.forLoad(()=>stale);
  for(const file of files.slice(0,8)) await load.set(file,400,400,null);
  expect(load.get(files[0],400,400)).toBeNull();await load.set(files[8],400,400,null);
  expect(load.get(files[1],400,400)).toBeUndefined();expect(load.get(files[0],400,800)).toBeUndefined();
  stale=true;load.set(files[9],400,400,null);stale=false;expect(load.get(files[9],400,400)).toBeUndefined();
  const pending=load.set(files[0],400,400,null);cache.clear();await pending;await load.set(files[0],400,400,null);
  expect(cache.forLoad(()=>false).get(files[0],400,400)).toBeUndefined();
});
it('never reuses animated, misnamed or inconclusive PNG sources',async()=>{
  const workers = stubWorkers();
  const load=createRoomAlphaTiles(true).forLoad(()=>false);
  for(const data of [pngHeader('acTL'),new Uint8Array([1]),pngHeader('iTXt')]){
    const file=new File([data],'x.png');
    expect(await load.read!(file, 2, 2)).toBeUndefined();
    await load.set(file,2,2,null);expect(load.get(file,2,2)).toBeUndefined();
  }
  const large = new File([pngHeader('IDAT', 4097)], 'x.png');
  expect(await load.read!(large, 4097, 2)).toBeUndefined();
  expect(await load.read!(large, 2, 2)).toBeUndefined();
  expect(workers).toHaveLength(0);
});

it('shares an in-flight decode, queues a large atlas, and caches only for live loads', async () => {
  const workers = stubWorkers();
  const cache = createRoomAlphaTiles(true);
  let stale = false;
  const old = cache.forLoad(() => stale), live = cache.forLoad(() => false);
  const file = new File([pngHeader()], 'same.png');
  const other = new File([pngHeader('IDAT', 4096, 4096)], 'same.png');
  try {
    expect(workers).toHaveLength(0);
    const first = old.read!(file, 2, 2);
    const joined = live.read!(file, 2, 2);
    const queued = old.read!(other, 4096, 4096);
    expect(await live.read!(file, 2, 1)).toBeUndefined();
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1));
    expect(workers[0].postMessage.mock.lastCall![0].file).toBe(file);

    stale = true;
    const tile = new Uint8Array(512 * 512);
    workers[0].reply(tile);
    expect(await first).toBeUndefined();
    expect(await joined).toBe(tile);
    expect(live.get(file, 2, 2)).toBe(tile);
    await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledTimes(2));
    expect(workers[0].postMessage.mock.lastCall![0].file).toBe(other);
    workers[0].reply(null);
    expect(await queued).toBeUndefined();
    expect(live.get(other, 4096, 4096)).toBeUndefined();
    expect(workers).toHaveLength(1);
  } finally {
    cache.clear();
  }
});

it('settles active and queued reads on clear, ignores late replies, and falls back on Worker failure', async () => {
  const workers = stubWorkers();
  const cache = createRoomAlphaTiles(true);
  const load = cache.forLoad(() => false);
  const file = new File([pngHeader()], 'same.png');
  try {
    const active = load.read!(file, 2, 2);
    const queued = load.read!(new File([pngHeader('IDAT', 4096, 4096)], 'queued.png'), 4096, 4096);
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(1));
    const late = workers[0].onmessage!;
    const { id } = workers[0].postMessage.mock.lastCall![0];
    cache.clear();
    expect(await Promise.all([active, queued])).toEqual([undefined, undefined]);
    expect(workers[0].terminate).toHaveBeenCalledOnce();

    const live = cache.forLoad(() => false);
    const retry = live.read!(file, 2, 2);
    late({ data: { id, tile: null } });
    expect(live.get(file, 2, 2)).toBeUndefined();
    await vi.waitFor(() => expect(workers[1]?.postMessage).toHaveBeenCalledTimes(1));
    workers[1].onerror?.({ preventDefault() {} });
    expect(await retry).toBeUndefined();
    expect(workers[1].terminate).toHaveBeenCalledOnce();
    await live.set(file, 2, 2, null);
    expect(await live.read!(file, 2, 2)).toBeNull();
  } finally {
    cache.clear();
  }
});

it('routes overlapping small decodes by request even when they finish out of order', async () => {
  const workers = stubWorkers();
  const cache = createRoomAlphaTiles(true);
  const load = cache.forLoad(() => false);
  const first = new File([pngHeader()], 'first.png');
  const second = new File([pngHeader()], 'second.png');
  try {
    const reads = [load.read!(first, 2, 2), load.read!(second, 2, 2)];
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledTimes(2));
    const idFor = (file: File) => workers[0].postMessage.mock.calls.find(([request]) => request.file === file)![0].id;
    const tile = new Uint8Array(512 * 512);
    workers[0].reply(tile, idFor(second));
    workers[0].reply(null, idFor(first));
    expect(await Promise.all(reads)).toEqual([null, tile]);
  } finally {
    cache.clear();
  }
});
