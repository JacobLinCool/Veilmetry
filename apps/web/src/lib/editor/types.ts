import type { Region } from '@veilmetry/privacy-core';

export type EditorMode = 'original' | 'edit' | 'preview';

export interface EditorRegion<T extends Region = Region> {
  id: string;
  region: T;
  label: string;
  masked: boolean;
  origin: 'annotation' | 'override';
}
