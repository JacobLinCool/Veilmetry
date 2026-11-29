import { PRIVACY_CATEGORIES, type PrivacyAnnotation, type PrivacyCategory, type TextInput, type TextMaskPlan } from '@veilmetry/privacy-core';

export interface RefinementFinding {
  text: string;
  categories: readonly PrivacyCategory[];
  introduced: boolean;
}

export function findRefinementRisks(
  source: TextInput, plan: TextMaskPlan, redacted: TextInput, original: readonly PrivacyAnnotation[],
  candidate: TextInput, findings: readonly PrivacyAnnotation[],
): RefinementFinding[] {
  const retained = new Map<string, Set<PrivacyCategory>>();
  for (const { region, minimumDisclosure } of original) {
    if (region.kind !== 'text' || plan.regions.some(({ start, end }) => start < region.end && region.start < end)) continue;
    const text = source.text.slice(region.start, region.end);
    const categories = retained.get(text) ?? new Set();
    for (const category of PRIVACY_CATEGORIES) if (minimumDisclosure[category] !== undefined) categories.add(category);
    retained.set(text, categories);
  }

  const risks: RefinementFinding[] = [];
  for (const { region, minimumDisclosure } of findings) {
    if (region.kind !== 'text') continue;
    const text = candidate.text.slice(region.start, region.end);
    const before = retained.get(text);
    const categories = PRIVACY_CATEGORIES.filter((category) => minimumDisclosure[category] !== undefined && !before?.has(category));
    if (categories.length) risks.push({ text, categories, introduced: !redacted.text.includes(text) });
  }
  return risks;
}
