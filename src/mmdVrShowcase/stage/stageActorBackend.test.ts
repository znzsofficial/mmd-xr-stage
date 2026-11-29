import { BoxGeometry, Group, Scene, SkinnedMesh } from 'three';
import { beforeEach, expect, it, vi } from 'vitest';
import { authoredSurface } from '../play/authoredSurface';
// @ts-expect-error The lazily loaded WebGPU renderer has a JavaScript entry.
import { createStageActorBackend } from '../../../scripts/webgpu-actor/stageActorBackend.js';

const fixtures = vi.hoisted(() => ({
  attach: vi.fn(), detach: vi.fn(), disposeAdapter: vi.fn(),
  disposeCloth: vi.fn(), disposeStyle: vi.fn(), createSkirt: vi.fn(),
}));

vi.mock('../../../scripts/webgpu-actor/materialAdapter.js', () => ({
  createActorMaterialAdapter: () => ({ attach: fixtures.attach, detach: fixtures.detach, dispose: fixtures.disposeAdapter }),
}));
vi.mock('../../../scripts/webgpu-actor/roomCloth.js', () => ({
  prepareRoomCloth: () => ({ handSamples: { faces: [{}] } }),
  roomCloth: () => ({ dispose: fixtures.disposeCloth }),
}));
vi.mock('../../../scripts/webgpu-actor/actorStyleSlots.js', () => ({ inspectActorStyle: () => ({ hasBase: false }) }));
vi.mock('../../../scripts/webgpu-actor/actorStyle.js', () => ({
  createActorStyle: () => ({ dispose: fixtures.disposeStyle, snapshot: { mode: 'mmd' } }),
}));
vi.mock('../../../scripts/webgpu-actor/poseSkirtDisplay.js', () => ({ createFloorPoseSkirt: fixtures.createSkirt }));

function actor() {
  const mesh = new SkinnedMesh(new BoxGeometry());
  mesh.userData.mmdMorphs = [];
  const root = new Group();
  root.add(mesh);
  return { mesh, root };
}

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.createSkirt.mockImplementation(() => ({ dispose() {} }));
});

it('rolls back a partially attached display and can place the same model again', async () => {
  const backend = await createStageActorBackend({}, new Scene(), undefined, {});
  const model = actor();
  try {
    fixtures.createSkirt.mockImplementationOnce(() => { throw new Error('skirt setup failed'); });
    expect(() => backend.attach(model)).toThrow('skirt setup failed');
    expect(authoredSurface.has(model.mesh)).toBe(false);
    expect(fixtures.detach).toHaveBeenCalledWith(model);
    expect(fixtures.disposeCloth).toHaveBeenCalledTimes(1);
    expect(fixtures.disposeStyle).toHaveBeenCalledTimes(1);
    expect(backend.status.actors).toHaveLength(0);

    backend.attach(model);
    expect(authoredSurface.has(model.mesh)).toBe(true);
    expect(backend.status.actors).toHaveLength(1);
  } finally {
    backend.dispose();
    model.mesh.geometry.dispose();
  }
});

it('releases other resources and actors even when one disposer fails', async () => {
  const backend = await createStageActorBackend({}, new Scene(), undefined, {});
  const actors = [actor(), actor()];
  try {
    fixtures.createSkirt.mockReturnValueOnce({ dispose() { throw new Error('skirt release failed'); } });
    for (const model of actors) backend.attach(model);
    expect(() => backend.dispose()).toThrow('skirt release failed');
    expect(backend.status.actors).toHaveLength(0);
    expect(actors.every(({ mesh }) => !authoredSurface.has(mesh))).toBe(true);
    expect(fixtures.detach).toHaveBeenCalledTimes(2);
    expect(fixtures.disposeCloth).toHaveBeenCalledTimes(2);
    expect(fixtures.disposeStyle).toHaveBeenCalledTimes(2);
    expect(fixtures.disposeAdapter).toHaveBeenCalledTimes(1);
  } finally {
    backend.dispose();
    for (const { mesh } of actors) mesh.geometry.dispose();
  }
});
