import {
  OverrideManager, PRIVACY_CATEGORIES, type MaskPlan, type PrivacyAnnotation,
  type PrivacyInput, type PrivacyOverride, type Region,
} from '@veilmetry/privacy-core';
import { imageMaskState, sameImageRegion, type MaskState } from './editor/image-geometry';
import type { I18n } from './i18n';
import { categoryLabel, describeRegion } from './workbench';

export type ReviewRegion<T extends Region = Region> = {
  id: string;
  region: T;
  label: string;
  masked: boolean;
  maskState: MaskState;
  origin: 'annotation' | 'override';
  annotation?: PrivacyAnnotation;
  override?: PrivacyOverride;
};

const annotationKey = (annotation: PrivacyAnnotation): string => `annotation:${annotation.id}`;

export function sameRegion(a: Region, b: Region): boolean {
  if (a.kind === 'text' && b.kind === 'text') return a.start === b.start && a.end === b.end;
  return a.kind !== 'text' && b.kind !== 'text' && sameImageRegion(a, b);
}

function maskState(input: PrivacyInput, region: Region, plan: MaskPlan): MaskState {
  if (input.kind === 'image' && region.kind !== 'text' && plan.kind === 'image') {
    return imageMaskState(input, region, plan.regions);
  }
  if (region.kind === 'text' && plan.kind === 'text') {
    const covered = plan.regions.reduce((total, mask) =>
      total + Math.max(0, Math.min(region.end, mask.end) - Math.max(region.start, mask.start)), 0);
    if (covered) return covered === region.end - region.start ? 'masked' : 'partial';
  }
  return 'revealed';
}

export function annotationsForPlan(
  annotations: readonly PrivacyAnnotation[], overrides: readonly PrivacyOverride[],
): readonly PrivacyAnnotation[] {
  const edits = new Map(overrides.map((override) => [override.id, override]));
  return annotations.filter((annotation) => {
    const edit = edits.get(annotationKey(annotation));
    return !edit || sameRegion(annotation.region, edit.region);
  });
}

export function mergeVerifiedFindings(previous: readonly PrivacyAnnotation[], additional: readonly PrivacyAnnotation[]): PrivacyAnnotation[] {
  const combined = new Map(previous.map((annotation) => [annotation.id, annotation]));
  for (const annotation of additional) {
    const existing = combined.get(annotation.id);
    if (!existing) {
      combined.set(annotation.id, annotation);
      continue;
    }
    const minimumDisclosure = { ...existing.minimumDisclosure };
    for (const category of PRIVACY_CATEGORIES) {
      const current = minimumDisclosure[category];
      const candidate = annotation.minimumDisclosure[category];
      if (candidate !== undefined && (current === undefined || candidate < current)) minimumDisclosure[category] = candidate;
    }
    combined.set(annotation.id, { ...existing, minimumDisclosure });
  }
  return [...combined.values()];
}

export function buildReviewRegions(
  i18n: I18n, input: PrivacyInput, annotations: readonly PrivacyAnnotation[], overrides: readonly PrivacyOverride[], plan: MaskPlan,
): ReviewRegion[] {
  const edits = new Map(overrides.map((override) => [override.id, override]));
  const labelFor = (region: Region): string => {
    if (input.kind === 'text' && region.kind === 'text') {
      const text = input.text.slice(region.start, region.end).replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    return describeRegion(i18n, region);
  };
  const fromModel: ReviewRegion[] = annotations.map((annotation) => {
    const id = annotationKey(annotation);
    const override = edits.get(id);
    edits.delete(id);
    const region = override?.region ?? annotation.region;
    const state = maskState(input, region, plan);
    return {
      id, region, annotation, override, masked: state !== 'revealed', maskState: state, origin: override ? 'override' : 'annotation',
      label: region.kind === 'text' ? labelFor(region) : annotationLabels(i18n, annotation).join(i18n.t('common.listSeparator')),
    };
  });
  return [...fromModel, ...Array.from(edits.values(), (override): ReviewRegion => {
    const state = maskState(input, override.region, plan);
    return {
      id: override.id, region: override.region, override, masked: state !== 'revealed', maskState: state,
      label: labelFor(override.region), origin: 'override',
    };
  })];
}

export function annotationLabels({ t }: I18n, annotation: PrivacyAnnotation): string[] {
  return PRIVACY_CATEGORIES.filter((category) => annotation.minimumDisclosure[category] !== undefined)
    .map((category) => categoryLabel(t, category));
}

export function setReviewOverride(overrides: readonly PrivacyOverride[], override: PrivacyOverride): readonly PrivacyOverride[] {
  const manager = new OverrideManager();
  for (const existing of overrides) manager.set(existing);
  manager.set(override);
  return manager.overrides;
}
