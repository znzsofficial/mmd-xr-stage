import type { TextureResolver, ThreeMmdModel } from '@yohawing/three-mmd-loader';
import type { Texture } from 'three';
import type { ActorStyleInput, HybridStyleRole } from './actorStyleSlots.js';
import type { AzurFaceInput, AzurRole } from './azurPromiliaSlots.js';
import type { ActorStyleMode, ActorStyleState } from './roomActorBackend';

export type ActorStyleSource = { file: File; resolver: TextureResolver; companionFiles: readonly File[] };
export type StyledMode = Exclude<ActorStyleMode, 'mmd'>;
export type ActorStyleMaps = {
  face: ReadonlyMap<number, { field: Texture; ramp?: Texture }>;
  cloth: ReadonlyMap<number, Texture>;
  hair: ReadonlyMap<number, Texture>;
};
type StylePlan = {
  hasBase: boolean;
  hybridSlots: Partial<Record<AzurRole | HybridStyleRole, readonly number[]>>;
  inputs: readonly ActorStyleInput[];
  hairInputs: readonly ActorStyleInput[];
  azur: { slots: ReadonlyMap<number, AzurRole>; faceInputs: readonly AzurFaceInput[] };
};

export function createActorStyle(model: ThreeMmdModel, source: ActorStyleSource, plan: StylePlan, adapter: {
  prepareStyle(model: ThreeMmdModel, maps: ActorStyleMaps | undefined, mode: StyledMode): boolean;
  // null while the renderer is linking; false retains the displayed cut on failure.
  prepareStylePrograms?(mode: StyledMode): boolean | null;
  setStyle(model: ThreeMmdModel, mode: ActorStyleMode): boolean;
}, notify: () => void): {
  readonly snapshot: ActorStyleState;
  choose(mode: ActorStyleMode): void;
  frame(): boolean;
  dispose(): void;
};
