import type { AzurFaceInput } from './azurPromiliaSlots.js';

export type HybridStyleRole = 'face' | 'skin' | 'hair' | 'cloth' | 'leather' | 'metal';
export type ActorStyleInput = Omit<AzurFaceInput, 'role'> & { role: 'cloth' | 'face' | 'hair' };

export function inspectActorStyle(model: { mesh: { material: unknown } }): {
  hybridSlots: Record<HybridStyleRole, number[]>;
  inputs: ActorStyleInput[];
  hairInputs: ActorStyleInput[];
  hasBase: boolean;
};
