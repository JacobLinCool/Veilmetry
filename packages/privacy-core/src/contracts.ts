export const PRIVACY_CATEGORIES = Object.freeze(['identity', 'location', 'time'] as const)
export const DISCLOSURE_LEVELS = Object.freeze([0, 1, 2, 3, 4] as const)

export type PrivacyCategory = (typeof PRIVACY_CATEGORIES)[number]
export type DisclosureLevel = (typeof DISCLOSURE_LEVELS)[number]
export type MinimumDisclosureLevel = Exclude<DisclosureLevel, 0>
export type PrivacyPolicy = Readonly<Record<PrivacyCategory, DisclosureLevel>>
export const DEFAULT_PRIVACY_POLICY: PrivacyPolicy = Object.freeze({ identity: 4, location: 2, time: 2 })

export interface TextInput {
  readonly kind: 'text'
  readonly text: string
}

declare const verifiedRedaction: unique symbol

/** A text snapshot minted by the Verifier. It carries no source or protected ranges. */
export interface VerifiedRedactedText extends TextInput {
  readonly [verifiedRedaction]: true
}

export interface ImageInput {
  readonly kind: 'image'
  readonly width: number
  readonly height: number
  /** Intrinsic, top-left origin, row-major RGBA pixels in an unshared buffer. */
  readonly rgba: Uint8ClampedArray
}

export type PrivacyInput = TextInput | ImageInput

export interface TextSpan {
  readonly kind: 'text'
  /** UTF-16 code-unit offset, inclusive and on a Unicode code-point boundary. */
  readonly start: number
  /** UTF-16 code-unit offset, exclusive and on a Unicode code-point boundary. */
  readonly end: number
}

export interface ImageBox {
  readonly kind: 'image'
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface ImagePoint {
  readonly x: number
  readonly y: number
}

export interface ImageQuad {
  readonly kind: 'image-quad'
  /** Convex, cyclic vertices in native image coordinates. Either winding is accepted. */
  readonly points: readonly [ImagePoint, ImagePoint, ImagePoint, ImagePoint]
}

export type ImageRegion = ImageBox | ImageQuad
export type Region = TextSpan | ImageRegion

export interface PrivacyAnnotation {
  readonly id: string
  readonly region: Region
  /** The first policy level that masks this region, independently for each category. */
  readonly minimumDisclosure: Readonly<Partial<Record<PrivacyCategory, MinimumDisclosureLevel>>>
}

export type OverrideMode = 'auto' | 'force-protect' | 'force-reveal'

export interface PrivacyOverride {
  readonly id: string
  readonly region: Region
  readonly mode: OverrideMode
}

export interface TextMaskPlan {
  readonly kind: 'text'
  readonly regions: readonly TextSpan[]
}

export interface ImageMaskPlan {
  readonly kind: 'image'
  /** Integer pixel rectangles, including runs rasterized from quadrilaterals. */
  readonly regions: readonly ImageBox[]
}

export type MaskPlan = TextMaskPlan | ImageMaskPlan

export interface InputAdapter<Source, Result extends PrivacyInput = PrivacyInput> {
  adapt(source: Source): Result | Promise<Result>
}

export interface ModelProvider {
  readonly id: string
  analyze(input: PrivacyInput): Promise<readonly PrivacyAnnotation[]>
}

export interface ToolProvider<Args, Result> {
  readonly id: string
  run(args: Args): Result | Promise<Result>
}

/** Extension for annotation sets containing evidence from multiple inputs. */
export interface JointPrivacyAnalyzer {
  analyze(inputs: readonly PrivacyInput[]): Promise<readonly (readonly PrivacyAnnotation[])[]>
}

/** Extension for estimates tied to an explicitly described reference population. */
export interface PrivacyQuantifier {
  assess(inputs: readonly PrivacyInput[]): Promise<{
    readonly estimatedCandidateCount: number
    readonly referencePopulation: string
    readonly assumptions: readonly string[]
  } | undefined>
}

/** Extension for an explicitly requested refinement step. */
export interface TextRefiner {
  refine(sanitized: VerifiedRedactedText): Promise<TextInput>
}
