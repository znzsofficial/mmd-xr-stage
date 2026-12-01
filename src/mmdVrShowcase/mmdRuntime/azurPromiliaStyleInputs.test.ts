import { crc32, deflateSync } from 'node:zlib';
import { ClampToEdgeWrapping, NoColorSpace, RedFormat, RepeatWrapping } from 'three';
import { expect, it, vi } from 'vitest';
// @ts-expect-error renderer-only JS lives outside the normal product graph
import { inspectAzurPromiliaStyle } from '../../../scripts/webgpu-actor/azurPromiliaSlots.js';
// @ts-expect-error optional worker-side PNG reader
import { loadAzurFaceMaps } from '../../../scripts/webgpu-actor/azurFaceMaps.js';
// @ts-expect-error renderer-only JS lives outside the normal product graph
import { disposeActorStyleMaps, loadActorStyleMaps } from '../../../scripts/webgpu-actor/actorStyleMaps.js';

const diffuseName = 'tex_42_09_human_d__y0a3.png';
const fieldName = 'tex_42_09_human_sdf__r0y0_noalpha.png';
const sampling = { wrapS: RepeatWrapping, wrapT: ClampToEdgeWrapping, flipY: true };
const red = (x: number, y: number) => 7 + x * 8 + y * 16;
const expected = Array.from({ length: 16 }, (_, i) => red(i % 4, i >> 2));

function png(width = 4, height = 4, sample = red, rgba = false) {
  const chunk = (name: string, payload: Buffer) => {
    const bytes = Buffer.alloc(payload.length + 12);
    bytes.writeUInt32BE(payload.length);
    bytes.write(name, 4);
    payload.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4);
    return bytes;
  };
  const header = Buffer.alloc(13), channels = rgba ? 4 : 3, stride = 1 + width * channels;
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = rgba ? 6 : 2;
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // Other channels carry independent data, and the RGBA variant has zero alpha.
    rows.set([sample(x, y), 180 - x * 18, y * 53], y * stride + x * channels + 1);
  }
  return Uint8Array.from(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

const fileAt = (path: string, bytes: BlobPart = 'atlas') => Object.defineProperty(
  new File([bytes], path.split('/').at(-1)!), 'webkitRelativePath', { value: path });

it('uses semantic slots and requires a loaded exact-stem hair overlay', () => {
  const material = [
    ['Face_', 'tex/head_018_d.png'], ['Face', `tex/${diffuseName}`], ['face', 'tex/tex_42_08_elfC_d__y0a3.png'],
    ['Cloth_Dress', 'shared.png'], ['Cloth_Skin', 'shared.png'], ['Cloth_Metal', 'shared.png'],
    ['Cloth_Arm', 'shared.png'], ['Body', 'shared.png'], ['Bone', 'shared.png', 'Skin'], ['Cloth_Flower', 'shared.png'],
    ['白', `tex/${diffuseName}`, 'Face'], ['Face', `tex/${diffuseName}`, 'Iris'],
    ['Face_Eyelash', `tex/${diffuseName}`], ['Face_Mouthin', `tex/${diffuseName}`], ['Blush', `tex/${diffuseName}`],
    ['Hair_Bangs', 'tex/hair_042_d.png'], ['Hair_Bangs+', 'TEX\\hair_042_Hi.png'],
    ['Hair_Back+', 'other/hair_042_Hi.png'], ['Hair_Back+', 'tex/hair_002_Hi.png'],
    ['toufa', 'tex/tex_42_hair_002_d__r0y0a3.png'], ['toufa+', 'tex/tex_42_hair_002_d__r0y0a3 hi.png'],
    ['Eye_Hi+', 'tex/hair_042_Hi.png'], ['Hair+', 'tex/hair_042_d.png'], ['unknown', 'tex/hair_042_Hi.png'],
  ].map(([name, texturePath, englishName], materialIndex) => ({
    userData: { mmdMaterial: { name, texturePath, englishName, materialIndex, faceCount: 3 } },
    map: { image: { width: 64, height: 64 }, ...sampling },
  }));
  const { slots, faceInputs } = inspectAzurPromiliaStyle({ mesh: { material } });
  expect([...slots]).toEqual([[0, 'face'], [1, 'face'], [2, 'face'], [3, 'cloth'], [4, 'skin'], [5, 'metal'],
    [15, 'hair'], [16, 'hairHighlight'], [19, 'hair'], [20, 'hairHighlight']]);
  expect(faceInputs).toEqual([1, 2].map(i => ({ i, role: 'azurFace', ref: material[i].userData.mmdMaterial.texturePath,
    width: 64, height: 64, ...sampling })));
});

it('requires a unique companion and a spatially graded red field', async () => {
  const diffuse = fileAt(`pack/tex/${diffuseName}`), good = fileAt(`pack/fields/${fieldName}`, png(4, 4, red, true));
  const slot = { i: 0, role: 'azurFace', ref: `tex/${diffuseName}`, file: 0, width: 64, height: 64, ...sampling };
  const wrongTwin = fileAt(`pack/fields/${diffuseName}`, 'other'), twin = fileAt(`pack/fields/${diffuseName}`);
  const duplicate = fileAt(`pack/other/${fieldName}`), loose = fileAt('pack/fields/sdf.png', png());
  for (const alternatives of [[good, wrongTwin], [good, duplicate], [loose],
    [fileAt(good.webkitRelativePath, png(4, 2))], [fileAt(good.webkitRelativePath, png(4, 4, () => 128))],
    [fileAt(good.webkitRelativePath, png(4, 4, (x, y) => (x + y) % 2 * 255))]]) {
    expect((await loadAzurFaceMaps([slot], [diffuse, ...alternatives])).size).toBe(0);
  }
  const wrongRef = { ...slot, i: 1, ref: 'tex/tex_42_08_human_d__y0a3.png' };
  const maps = await loadAzurFaceMaps([wrongRef, slot, { ...wrongRef, i: 2 }], [diffuse, good, twin]);
  expect([...maps.keys()]).toEqual([0]);
  const { field, ramp } = maps.get(0);
  expect(ramp).toBeUndefined();
  expect(field).toMatchObject({ ...sampling, format: RedFormat, colorSpace: NoColorSpace });
  expect([...field.image.data]).toEqual(expected);
  field.dispose();
});

it('round-trips only the selected pack files and disposes a shared face-only field once', async () => {
  const file = fileAt('pack/actor.pmx'), diffuse = fileAt(`pack/tex/${diffuseName}`);
  const companion = fileAt(`pack/fields/${fieldName}`, png());
  const companionFiles = [file, diffuse, companion, fileAt(`foreign/${fieldName}`), fileAt('pack/nested/other.pmx'),
    fileAt(`pack/nested/${fieldName}`), fileAt('pack/fields/sdf.png'), fileAt('pack/fields/cloth_01_n.png')];
  type Receiver = (event: { data: unknown }) => void;
  const worker = {
    onmessage: undefined as Receiver | undefined,
    postMessage: vi.fn((data: unknown) => { endpoint.onmessage?.({ data }); }),
    terminate: vi.fn(),
  };
  const endpoint = {
    onmessage: undefined as Receiver | undefined,
    postMessage: (value: unknown, transfer: Transferable[]) => { worker.onmessage?.({ data: structuredClone(value, { transfer }) }); },
  };
  vi.stubGlobal('self', endpoint);
  try {
    // @ts-expect-error worker does not have a TypeScript declaration
    await import('../../../scripts/webgpu-actor/actorStyleMaps.worker.js');
    const inputs = [4, 6].map(i => ({ i, role:'azurFace', ref:`tex/${diffuseName}`, width:64, height:64, ...sampling }));
    const signal = new AbortController().signal;
    const source = { file, resolver:{ resolve:() => diffuse }, companionFiles };
    const maps = await loadActorStyleMaps(source, inputs, signal, () => worker);
    const sent = worker.postMessage.mock.lastCall?.[0] as { files: { file: File }[] };
    expect(sent.files.map(entry => entry.file)).toEqual([diffuse, companion]);
    expect(worker.terminate).toHaveBeenCalledOnce();
    const { field, ramp } = maps.face.get(4);
    expect(ramp).toBeUndefined();
    expect([...field.image.data]).toEqual(expected);
    expect(maps.face.get(6).field).toBe(field);
    const disposed = vi.fn(); field.addEventListener('dispose', disposed);
    disposeActorStyleMaps(maps);
    expect(disposed).toHaveBeenCalledOnce();

    // A lookalike File not owned by the pack cannot select its companion.
    const factory = vi.fn();
    const result = await loadActorStyleMaps({ ...source, resolver:{ resolve:() => fileAt(diffuse.webkitRelativePath) } }, inputs, signal, factory);
    expect(result.face.size).toBe(0);
    expect(factory).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
