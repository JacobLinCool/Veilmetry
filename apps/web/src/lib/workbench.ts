import { DISCLOSURE_LEVELS, PRIVACY_CATEGORIES, type DisclosureLevel, type PrivacyCategory, type PrivacyPolicy, type Region } from '@veilmetry/privacy-core';

import type { I18n, Translator } from './i18n';
import type { StoredWorkspaceItem } from './platform/workspace';

export function categoryLabel(t: Translator, category: PrivacyCategory): string {
  return t(`category.${category}`);
}

export function levelLabel(t: Translator, category: PrivacyCategory, level: DisclosureLevel): string {
  return t(`level.${category}.${level}`);
}

export function workspaceTitle({ t }: I18n, { title, generatedTitle }: StoredWorkspaceItem): string {
  if (!generatedTitle) return title;
  const key = `workspace.title.${generatedTitle.kind}`;
  return t(key, generatedTitle.kind === 'clipboard-image'
    ? { count: generatedTitle.count, extension: generatedTitle.extension }
    : undefined);
}

export type PrivacyProfile = { id: string; name: string; policy: PrivacyPolicy };

export function uniformPolicy(level: DisclosureLevel): PrivacyPolicy {
  return Object.fromEntries(PRIVACY_CATEGORIES.map((category) => [category, level])) as PrivacyPolicy;
}

export function equalPolicies(a: PrivacyPolicy, b: PrivacyPolicy): boolean {
  return PRIVACY_CATEGORIES.every((category) => a[category] === b[category]);
}

export const maxDisclosureLevel = DISCLOSURE_LEVELS.at(-1)!;

export function describeRegion({ t, formatNumber }: I18n, region: Region): string {
  if (region.kind === 'text') return t('editor.textCoordinates', { start: region.start, end: region.end });
  if (region.kind === 'image-quad') {
    const number = (value: number): string => formatNumber(value, { maximumFractionDigits: 2 });
    const corners = region.points.map(({ x, y }) => t('editor.coordinatePair', { x: number(x), y: number(y) }));
    return t('editor.quadCoordinates', { points: corners.join(' ') });
  }
  return t('editor.boxCoordinates', { x: region.x, y: region.y, width: region.width, height: region.height });
}
