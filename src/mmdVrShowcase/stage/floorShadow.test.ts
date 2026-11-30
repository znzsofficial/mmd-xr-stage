import { BoxGeometry, DirectionalLight, Mesh, MeshBasicMaterial, PerspectiveCamera, RenderTarget, Scene } from 'three';
import { WebGLShadowMap } from 'three/src/renderers/webgl/WebGLShadowMap.js';
import { ShadowNode } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { createFloorShadow } from './floorShadow';

describe('simple floor directional shadow', () => {
  it('reuses the WebGL light frustum across eye motion, then draws the edited pose and resized map immediately', () => {
    const scene = new Scene(), sun = new DirectionalLight(), view = new PerspectiveCamera(25);
    sun.position.set(-3, 4, 5);
    sun.castShadow = true;
    const actor = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    actor.castShadow = true;
    scene.add(sun, actor);

    // Run Three's actual culling, material visibility, matrix and map code.
    // Only the GPU-facing calls are replaced by a pass/draw recorder.
    const pass = vi.fn();
    const draw = vi.fn((_camera, _scene, _geometry, _material, object: Mesh) => object.matrixWorld.elements[12]);
    const renderer = {
      getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
      setRenderTarget: pass, clear: vi.fn(), renderBufferDirect: draw,
      state: {
        setBlending: vi.fn(), setScissorTest: vi.fn(), viewport: vi.fn(),
        buffers: { color: { setClear: vi.fn() }, depth: { setTest: vi.fn(), getReversed: () => false } },
      },
    };
    const objects = { update: (object: Mesh) => object.geometry };
    const shadows = new WebGLShadowMap(renderer as unknown as ConstructorParameters<typeof WebGLShadowMap>[0],
      objects as unknown as ConstructorParameters<typeof WebGLShadowMap>[1],
      { maxTextureSize: 2048 } as ConstructorParameters<typeof WebGLShadowMap>[2]);
    shadows.enabled = true;
    const floor = createFloorShadow();
    const render = () => {
      scene.updateMatrixWorld();
      view.updateMatrixWorld();
      shadows.render([sun], scene, view);
    };

    floor.prepare(sun, true, view.layers.mask);
    render();
    expect(draw).toHaveBeenCalledTimes(1);
    const projection = sun.shadow.matrix.clone();
    const map = sun.shadow.map!;
    expect(pass.mock.calls.filter(([target]) => target === map)).toHaveLength(1);

    // Head/camera turns completely away. A forced pass still sees the actor
    // through the directional light's frustum, with bit-identical projection.
    view.position.set(0, 0, -20);
    floor.prepare(sun, true, view.layers.mask);
    render();
    expect(draw).toHaveBeenCalledTimes(1);
    floor.invalidate(); // An edit may arrive after the room's frame callback.
    render();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(sun.shadow.matrix.equals(projection)).toBe(true);

    actor.position.x = 2;
    floor.invalidate();
    render();
    expect(draw.mock.results.at(-1)?.value).toBe(2);
    actor.material.visible = false;
    floor.invalidate();
    render();
    expect(draw).toHaveBeenCalledTimes(3);
    expect(pass.mock.calls.filter(([target]) => target === map)).toHaveLength(4); // clear the old silhouette

    actor.material.visible = true;
    sun.shadow.mapSize.set(1024, 1024);
    floor.prepare(sun, true, view.layers.mask);
    render();
    expect(draw).toHaveBeenCalledTimes(4);
    expect([map.width, map.height]).toEqual([1024, 1024]);
    expect(sun.shadow.needsUpdate).toBe(false);
    floor.restore();
    expect(sun.shadow.autoUpdate).toBe(true);
    sun.shadow.dispose();
    actor.geometry.dispose();
    actor.material.dispose();
  });

  it('hands the per-light request to the r187 WebGPU node and returns to auto during interruptions', () => {
    const sun = new DirectionalLight(), camera = new PerspectiveCamera();
    sun.castShadow = true;
    sun.shadow.map = new RenderTarget(512, 512);
    const node = new ShadowNode(sun, sun.shadow) as ShadowNode & { updateShadow: () => void };
    const pass = vi.spyOn(node, 'updateShadow').mockImplementation(() => {});
    const floor = createFloorShadow();
    let frameId = 0;
    const render = (eligible: boolean) => {
      floor.prepare(sun, eligible, camera.layers.mask);
      const frame = { frameId: ++frameId, camera, renderer: { _precompilationState: null } };
      node.updateBefore(frame as unknown as Parameters<ShadowNode['updateBefore']>[0]);
    };

    render(true);
    render(true);
    expect(pass).toHaveBeenCalledTimes(1);
    floor.invalidate();
    render(true);
    expect(pass).toHaveBeenCalledTimes(2);
    render(false);
    render(false);
    expect(sun.shadow.autoUpdate).toBe(true);
    expect(pass).toHaveBeenCalledTimes(4);
    render(true);
    render(true);
    expect(pass).toHaveBeenCalledTimes(5);

    camera.layers.enable(3);
    render(true);
    render(true);
    expect(pass).toHaveBeenCalledTimes(6);
    floor.restore();
    sun.shadow.dispose();
  });
});
