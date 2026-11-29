import type { ImageInput, ImageMaskPlan, MaskPlan, PrivacyInput, TextInput, TextMaskPlan } from './contracts.js'
import { unionIntervals } from './geometry.js'
import { validateInput, validateMaskPlan } from './validation.js'

export const TEXT_MASK = '█'

function sanitizeText(input: TextInput, plan: TextMaskPlan): TextInput {
  const segments: string[] = []
  let cursor = 0
  for (const { start, end } of unionIntervals(plan.regions)) {
    segments.push(input.text.slice(cursor, start), TEXT_MASK)
    cursor = end
  }
  segments.push(input.text.slice(cursor))
  return { kind: 'text', text: segments.join('') }
}

function sanitizeImage(input: ImageInput, plan: ImageMaskPlan): ImageInput {
  const rgba = input.rgba.slice()
  for (const { x, y, width, height } of plan.regions) {
    for (let row = y; row < y + height; row += 1) {
      const start = (row * input.width + x) * 4
      const end = start + width * 4
      rgba.fill(0, start, end)
      for (let alpha = start + 3; alpha < end; alpha += 4) {
        rgba[alpha] = 255
      }
    }
  }
  return { ...input, rgba }
}

export function sanitize(input: TextInput, plan: MaskPlan): TextInput
export function sanitize(input: ImageInput, plan: MaskPlan): ImageInput
export function sanitize(input: PrivacyInput, plan: MaskPlan): PrivacyInput
export function sanitize(input: PrivacyInput, plan: MaskPlan): PrivacyInput {
  const source = validateInput(input)
  return source.kind === 'text'
    ? sanitizeText(source, validateMaskPlan(source, plan))
    : sanitizeImage(source, validateMaskPlan(source, plan))
}

export class Sanitizer {
  readonly sanitize = sanitize
}
