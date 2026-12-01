import type { Wrapping } from 'three';

export type AzurRole = 'face' | 'skin' | 'hair' | 'hairHighlight' | 'cloth' | 'metal';

export interface AzurFaceInput {
  i: number;
  role: 'azurFace';
  ref: string;
  width: number;
  height: number;
  wrapS: Wrapping;
  wrapT: Wrapping;
  flipY: boolean;
}

export function inspectAzurPromiliaStyle(model: { mesh: { material: unknown } }): {
  slots: Map<number, AzurRole>;
  faceInputs: AzurFaceInput[];
};
