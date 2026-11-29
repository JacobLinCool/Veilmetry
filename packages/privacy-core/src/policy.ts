import { PRIVACY_CATEGORIES } from './contracts.js'
import type {
  ImageBox,
  ImageInput,
  ImageMaskPlan,
  ImageRegion,
  MaskPlan,
  PrivacyAnnotation,
  PrivacyInput,
  PrivacyOverride,
  PrivacyPolicy,
  Region,
  TextInput,
  TextMaskPlan,
  TextSpan,
} from './contracts.js'
import { boxesFromBands, composeIntervals, imageBands } from './geometry.js'
import { validateAnnotations, validateImageRegion, validateInput, validateOverrides, validatePolicy, validateRegion } from './validation.js'

function composePlan(
  input: PrivacyInput,
  automatic: readonly Region[],
  overrides: readonly PrivacyOverride[],
): MaskPlan {
  if (input.kind === 'text') {
    const spans = automatic.filter((region): region is TextSpan => region.kind === 'text')
    const textOverrides = overrides.flatMap(({ region, mode }) =>
      region.kind === 'text' ? [{ ...region, mode }] : [])
    return {
      kind: 'text',
      regions: composeIntervals(spans, textOverrides).map((span) => ({ kind: 'text', ...span })),
    }
  }

  const imageRegions = automatic.filter((region): region is ImageRegion => region.kind !== 'text')
  const imageOverrides = overrides.flatMap(({ region, mode }) =>
    region.kind !== 'text' ? [{ region, mode }] : [])
  return { kind: 'image', regions: boxesFromBands(imageBands(imageRegions, imageOverrides)) }
}

/** Converts one region into non-overlapping native pixel runs ordered by row. */
export function rasterizeImageRegion(
  dimensions: Pick<ImageInput, 'width' | 'height'>,
  region: ImageRegion,
): readonly ImageBox[] {
  return boxesFromBands(imageBands([validateImageRegion(dimensions, region)]))
}

export class MaskEngine {
  compose(input: PrivacyInput, automatic: readonly Region[], overrides: readonly PrivacyOverride[] = []): MaskPlan {
    const validated = validateInput(input)
    const regions = Array.from(automatic, (region) => validateRegion(validated, region))
    return composePlan(validated, regions, validateOverrides(validated, overrides))
  }
}

export function createMaskPlan(
  input: TextInput,
  annotations: readonly PrivacyAnnotation[],
  policy: PrivacyPolicy,
  overrides?: readonly PrivacyOverride[],
): TextMaskPlan
export function createMaskPlan(
  input: ImageInput,
  annotations: readonly PrivacyAnnotation[],
  policy: PrivacyPolicy,
  overrides?: readonly PrivacyOverride[],
): ImageMaskPlan
export function createMaskPlan(
  input: PrivacyInput,
  annotations: readonly PrivacyAnnotation[],
  policy: PrivacyPolicy,
  overrides?: readonly PrivacyOverride[],
): MaskPlan
export function createMaskPlan(
  input: PrivacyInput,
  annotations: readonly PrivacyAnnotation[],
  policy: PrivacyPolicy,
  overrides: readonly PrivacyOverride[] = [],
): MaskPlan {
  const validated = validateInput(input)
  const levels = validatePolicy(policy)
  const automatic = validateAnnotations(validated, annotations)
    .filter(({ minimumDisclosure }) => PRIVACY_CATEGORIES.some((category) => {
      const threshold = minimumDisclosure[category]
      return Object.hasOwn(minimumDisclosure, category) && threshold !== undefined && levels[category] >= threshold
    }))
    .map(({ region }) => region)
  return composePlan(validated, automatic, validateOverrides(validated, overrides))
}

export class PolicyEngine {
  readonly evaluate = createMaskPlan
}
