import type { MmdRuntimeHandle } from "../mmdRuntime/mmdRuntime";
import { transformRequiresPhysicsReseed } from "./mmdVrPhysicsReseed";
import type { useMmdVrStore } from "../mmdVrStore";
import type { SceneryId } from "../scenery/catalog";
import { resolvePlacementHeight } from "../scenery/placementAreas";
import { setObjectHeadingDegrees } from "./objectHeading";
import type { createStageActors } from "./stageActors";

type CommandQueues = Pick<ReturnType<typeof useMmdVrStore.getState>,
  "takeModelRemovals" | "takeVisibilityToggles" | "takeModelTransformRequests">;
type MountedActors = Pick<ReturnType<typeof createStageActors>, "objects" | "putAway" | "listModels">;
type ModelRuntime = Pick<MmdRuntimeHandle, "setModelVisible" | "setModelTransform">;

/** The current room drains one queue at a time: publish its changes before taking the next queue. */
export function consumeRoomModelCommands(
  scenery: SceneryId, queues: CommandQueues, actors: MountedActors, runtime: ModelRuntime,
  publishRemovals: () => void, publishEdits: (modelShown: boolean) => void,
): boolean {
  const removals = queues.takeModelRemovals();
  if (removals.length) {
    for (const id of removals) actors.putAway(id);
    publishRemovals();
  }

  const toggles = queues.takeVisibilityToggles();
  if (toggles.length) {
    let modelShown = false;
    for (const id of toggles) {
      const object = actors.objects.get(id);
      if (object) {
        object.group.visible = !object.group.visible;
      } else {
        const model = actors.listModels().find(model => model.id === id);
        if (model) {
          const visible = !model.visible;
          runtime.setModelVisible(id, visible);
          modelShown ||= visible;
        }
      }
    }
    publishEdits(modelShown);
  }

  const transforms = queues.takeModelTransformRequests();
  if (!transforms.length) return false;
  const models = actors.listModels();
  let physicsReseedNeeded = false;
  for (const request of transforms) {
    const object = actors.objects.get(request.id);
    if (object) {
      if (request.reset) {
        const [x, supportY, z] = object.defaultPosition;
        const y = resolvePlacementHeight(scenery, x, z, supportY);
        if (y !== null) object.group.position.set(x, y, z);
        object.group.scale.setScalar(request.scale ?? 1);
        setObjectHeadingDegrees(object.group, request.rotationY ?? 0);
      } else {
        if (request.scale != null) object.group.scale.setScalar(request.scale);
        if (request.rotationY != null) setObjectHeadingDegrees(object.group, request.rotationY);
      }
      continue;
    }

    const index = models.findIndex(model => model.id === request.id);
    if (index < 0) continue;
    if (request.reset) {
      const x = (index - (models.length - 1) / 2) * 1.1;
      const z = 0;
      const y = resolvePlacementHeight(scenery, x, z);
      runtime.setModelTransform(request.id, {
        ...(y === null ? {} : { positionX: x, positionY: y, positionZ: z }),
        rotationX: 0, rotationY: request.rotationY ?? 0, rotationZ: 0,
        scale: request.scale ?? 1,
      });
    } else {
      runtime.setModelTransform(request.id, {
        ...(request.scale == null ? {} : { scale: request.scale }),
        ...(request.rotationY == null ? {} : { rotationY: request.rotationY }),
      });
    }
    physicsReseedNeeded ||= transformRequiresPhysicsReseed(request);
  }
  publishEdits(false);
  return physicsReseedNeeded;
}
