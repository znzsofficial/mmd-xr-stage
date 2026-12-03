import type { AzurFaceInput } from './azurPromiliaSlots.js';
import type { ActorStyleMode } from './roomActorBackend';

export type HybridStyleRole = 'face' | 'skin' | 'hair' | 'cloth' | 'leather' | 'metal';
export type ActorStyleInput = Omit<AzurFaceInput, 'role'> & { role: 'cloth' | 'face' | 'hair' };

export function actorStyleMode(value: ActorStyleMode | boolean): ActorStyleMode;

export function inspectActorStyle(model: { mesh: { material: unknown } }): {
  hybridSlots: Record<HybridStyleRole, number[]>;
  inputs: ActorStyleInput[];
  hairInputs: ActorStyleInput[];
  hasBase: boolean;
};
