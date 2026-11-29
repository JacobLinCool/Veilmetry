import type { ImageInput, ImageMaskPlan, MaskPlan, PrivacyInput, TextInput, TextMaskPlan, VerifiedRedactedText } from './contracts.js'
import { imageBands, unionIntervals } from './geometry.js'
import { TEXT_MASK } from './sanitizer.js'
import { PrivacyValidationError, validateInput, validateMaskPlan } from './validation.js'

const verifiedRedactions = new WeakSet<VerifiedRedactedText>()

function verifyText(source: TextInput, plan: TextMaskPlan, output: TextInput): boolean {
  let sourceCursor = 0
  let outputCursor = 0
  for (const { start, end } of unionIntervals(plan.regions)) {
    const retained = source.text.slice(sourceCursor, start)
    if (!output.text.startsWith(retained + TEXT_MASK, outputCursor)) {
      return false
    }
    sourceCursor = end
    outputCursor += retained.length + TEXT_MASK.length
  }
  return output.text.slice(outputCursor) === source.text.slice(sourceCursor)
}

function sameBytes(source: Uint8ClampedArray, output: Uint8ClampedArray, start: number, end: number): boolean {
  for (let index = start; index < end; index += 1) {
    if (source[index] !== output[index]) {
      return false
    }
  }
  return true
}

function opaqueBlack(output: Uint8ClampedArray, start: number, end: number): boolean {
  for (let index = start; index < end; index += 4) {
    if (output[index] !== 0 || output[index + 1] !== 0 || output[index + 2] !== 0 || output[index + 3] !== 255) {
      return false
    }
  }
  return true
}

function verifyImage(source: ImageInput, plan: ImageMaskPlan, output: ImageInput): boolean {
  if (source.width !== output.width || source.height !== output.height) {
    return false
  }
  let cursor = 0
  for (const { top, bottom, spans } of imageBands(plan.regions)) {
    for (let row = top; row < bottom; row += 1) {
      for (const span of spans) {
        const start = (row * source.width + span.start) * 4
        const end = (row * source.width + span.end) * 4
        if (!sameBytes(source.rgba, output.rgba, cursor, start) || !opaqueBlack(output.rgba, start, end)) {
          return false
        }
        cursor = end
      }
    }
  }
  return sameBytes(source.rgba, output.rgba, cursor, source.rgba.length)
}

export function verify(input: PrivacyInput, plan: MaskPlan, output: PrivacyInput): boolean {
  try {
    const source = validateInput(input)
    const candidate = validateInput(output)
    if (source.kind === 'text' && candidate.kind === 'text') {
      return verifyText(source, validateMaskPlan(source, plan), candidate)
    }
    if (source.kind === 'image' && candidate.kind === 'image') {
      return verifyImage(source, validateMaskPlan(source, plan), candidate)
    }
    return false
  } catch (error) {
    if (error instanceof PrivacyValidationError) {
      return false
    }
    throw error
  }
}

export function verifyRedactedText(input: TextInput, plan: TextMaskPlan, output: TextInput): VerifiedRedactedText {
  const candidate = validateInput(output)
  if (candidate.kind !== 'text' || !verify(input, plan, candidate)) {
    throw new PrivacyValidationError('Redacted text does not match the verified mask plan')
  }
  const fragments = withheldFragments(input, plan)
  if (!fragments.length || containsConcealedText(candidate.text, fragments)) {
    throw new PrivacyValidationError('Refinement requires a nonempty mask and no retained copies of withheld text')
  }
  const snapshot = Object.freeze(candidate) as VerifiedRedactedText
  verifiedRedactions.add(snapshot)
  return snapshot
}

export function isVerifiedRedactedText(value: unknown): value is VerifiedRedactedText {
  return typeof value === 'object' && value !== null && verifiedRedactions.has(value as VerifiedRedactedText)
}

export type RefinementReview = { readonly accepted: true } | {
  readonly accepted: false
  readonly reason: 'no-masks' | 'mask-count' | 'concealed-text'
}

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\p{Default_Ignorable_Code_Point}/gu, '')
}

function withheldFragments(source: TextInput, plan: TextMaskPlan): string[] {
  return unionIntervals(validateMaskPlan(source, plan).regions).map(({ start, end }) => source.text.slice(start, end))
}

function containsConcealedText(text: string, fragments: readonly string[]): boolean {
  const normalized = normalize(text)
  const compact = normalized.replace(/[^\p{L}\p{N}]/gu, '')
  return fragments.some((segment) => {
    const fragment = normalize(segment).trim()
    const words = fragment.match(/[\p{L}\p{N}]+/gu) ?? []
    const joined = words.join('')
    return (fragment.length > 0 && normalized.includes(fragment)) ||
      (joined.length > 1 && compact.includes(joined)) ||
      words.some((word) => [...word].length > 1 && normalized.includes(word))
  })
}

/** Checks withheld text locally. Never pass the source, plan, or these comparisons to a refiner. */
export function reviewTextRefinement(
  source: TextInput,
  plan: TextMaskPlan,
  verified: VerifiedRedactedText,
  candidate: TextInput,
): RefinementReview {
  const input = validateInput(source)
  const output = validateInput(candidate)
  if (input.kind !== 'text' || output.kind !== 'text' || !isVerifiedRedactedText(verified) || !verify(input, plan, verified)) {
    throw new PrivacyValidationError('Refinement requires the verified text and its matching mask plan')
  }
  const fragments = withheldFragments(input, plan)
  if (!fragments.length) return { accepted: false, reason: 'no-masks' }
  if (output.text.split(TEXT_MASK).length !== verified.text.split(TEXT_MASK).length) {
    return { accepted: false, reason: 'mask-count' }
  }
  return containsConcealedText(output.text, fragments) ? { accepted: false, reason: 'concealed-text' } : { accepted: true }
}

export class Verifier {
  readonly verify = verify
  readonly verifyRedactedText = verifyRedactedText
}
