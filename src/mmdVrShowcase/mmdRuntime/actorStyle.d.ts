import type { TextureResolver, ThreeMmdModel } from '@yohawing/three-mmd-loader';
import type { Texture } from 'three';
import type { AzurFaceInput, AzurRole } from './azurPromiliaSlots.js';
import type { ActorStyleMode, ActorStyleState } from './roomActorBackend';

export type ActorStyleSource = { file: File; resolver: TextureResolver; companionFiles: readonly File[] };
type StyleMaps = { face: Map<number, { field: Texture }> };
type StylePlan = {
  hasBase: false;
  hybridSlots: Partial<Record<AzurRole, number[]>>;
  azur: { slots: ReadonlyMap<number, AzurRole>; faceInputs: readonly AzurFaceInput[] };
};

export function createActorStyle(model: ThreeMmdModel, source: ActorStyleSource, plan: StylePlan, adapter: {
  prepareStyle(model: ThreeMmdModel, maps: StyleMaps | undefined, mode: ActorStyleMode): boolean;
  setStyle(model: ThreeMmdModel, mode: ActorStyleMode): boolean;
}, notify: () => void): {
  readonly snapshot: ActorStyleState;
  choose(mode: ActorStyleMode): void;
  frame(): boolean;
  dispose(): void;
};
