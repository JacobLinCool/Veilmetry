import { DISCLOSURE_LEVELS, PRIVACY_CATEGORIES } from './contracts.js'
import type {
  DisclosureLevel,
  ImageBox,
  ImageInput,
  ImageMaskPlan,
  ImagePoint,
  ImageQuad,
  ImageRegion,
  MaskPlan,
  MinimumDisclosureLevel,
  PrivacyAnnotation,
  PrivacyCategory,
  PrivacyInput,
  PrivacyOverride,
  PrivacyPolicy,
  Region,
  TextInput,
  TextMaskPlan,
  TextSpan,
} from './contracts.js'
import { isConvexQuad } from './quad.js'

type ImageDimensions = Pick<ImageInput, 'width' | 'height'>

export class PrivacyValidationError extends Error {
  override readonly name = 'PrivacyValidationError'
}

function intrinsicGetter(prototype: object, key: PropertyKey): (this: unknown) => unknown {
  // These accessors are defined by ECMAScript and read internal slots across realms.
  return Reflect.getOwnPropertyDescriptor(prototype, key)!.get!
}

const typedArrayPrototype = Object.getPrototypeOf(Uint8ClampedArray.prototype) as object
const readTypedArrayKind = intrinsicGetter(typedArrayPrototype, Symbol.toStringTag)
const readTypedArrayLength = intrinsicGetter(typedArrayPrototype, 'length')
const readTypedArrayBuffer = intrinsicGetter(typedArrayPrototype, 'buffer')
const readTypedArrayOffset = intrinsicGetter(typedArrayPrototype, 'byteOffset')
const readBufferLength = intrinsicGetter(ArrayBuffer.prototype, 'byteLength')

function record(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PrivacyValidationError(`${name} must be an object`)
  }
  return value as Record<string, unknown>
}

function own(value: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined
}

function id(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new PrivacyValidationError(`${name} must be a non-empty string`)
  }
  return value
}

function integer(value: unknown, minimum: number, maximum: number, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new PrivacyValidationError(`${name} must be an integer between ${minimum} and ${maximum}`)
  }
  return value
}

function imageDimensions(input: Record<string, unknown>): ImageDimensions {
  const width = integer(own(input, 'width'), 1, Number.MAX_SAFE_INTEGER, 'Image width')
  const height = integer(own(input, 'height'), 1, Number.MAX_SAFE_INTEGER, 'Image height')
  if (!Number.isSafeInteger(width * height * 4)) {
    throw new PrivacyValidationError('Image dimensions exceed the safe pixel range')
  }
  return { width, height }
}

export function validateInput(value: unknown): PrivacyInput {
  const input = record(value, 'Input')
  const kind = own(input, 'kind')
  if (kind === 'text') {
    const text = own(input, 'text')
    if (typeof text === 'string') {
      return { kind: 'text', text }
    }
  }
  if (kind === 'image') {
    const { width, height } = imageDimensions(input)
    const length = width * height * 4
    const rgba = own(input, 'rgba')
    if (!ArrayBuffer.isView(rgba) || readTypedArrayKind.call(rgba) !== 'Uint8ClampedArray'
      || readTypedArrayLength.call(rgba) !== length) {
      throw new PrivacyValidationError('Image must contain exactly width × height × 4 RGBA bytes')
    }
    const buffer = readTypedArrayBuffer.call(rgba) as ArrayBuffer
    const offset = readTypedArrayOffset.call(rgba) as number
    try {
      // The ArrayBuffer accessor rejects shared memory, and the explicit length makes a fixed-size view.
      readBufferLength.call(buffer)
      return { kind: 'image', width, height, rgba: new Uint8ClampedArray(buffer, offset, length) }
    } catch {
      throw new PrivacyValidationError('Image pixels must use an unshared, attached buffer')
    }
  }
  throw new PrivacyValidationError('Input must contain text or intrinsic RGBA image pixels')
}

function isCodePointBoundary(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1)
  const after = text.charCodeAt(offset)
  return !(before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF)
}

function imagePoint(value: unknown, dimensions: ImageDimensions): ImagePoint {
  const point = record(value, 'Image quadrilateral vertex')
  const x = own(point, 'x')
  const y = own(point, 'y')
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > dimensions.width
    || typeof y !== 'number' || !Number.isFinite(y) || y < 0 || y > dimensions.height) {
    throw new PrivacyValidationError('Image quadrilateral vertex must be within the image edges')
  }
  return { x, y }
}

function imageRegionForSize(dimensions: ImageDimensions, value: unknown): ImageRegion {
  const region = record(value, 'Region')
  const kind = own(region, 'kind')
  if (kind === 'image') {
    const x = integer(own(region, 'x'), 0, dimensions.width - 1, 'Image box x')
    const y = integer(own(region, 'y'), 0, dimensions.height - 1, 'Image box y')
    const width = integer(own(region, 'width'), 1, dimensions.width - x, 'Image box width')
    const height = integer(own(region, 'height'), 1, dimensions.height - y, 'Image box height')
    return { kind, x, y, width, height }
  }
  if (kind === 'image-quad') {
    const vertices = own(region, 'points')
    if (!Array.isArray(vertices) || vertices.length !== 4) {
      throw new PrivacyValidationError('Image quadrilateral must have exactly four vertices')
    }
    const pointAt = (index: number) => imagePoint(Object.hasOwn(vertices, index) ? vertices[index] : undefined, dimensions)
    const points: ImageQuad['points'] = [pointAt(0), pointAt(1), pointAt(2), pointAt(3)]
    if (!isConvexQuad(points)) {
      throw new PrivacyValidationError('Image quadrilateral must be strictly convex with vertices in cyclic order')
    }
    return { kind, points }
  }
  throw new PrivacyValidationError('Region modality must match the input')
}

export function validateImageRegion(dimensions: ImageDimensions, value: unknown): ImageRegion {
  return imageRegionForSize(imageDimensions(record(dimensions, 'Image dimensions')), value)
}

function regionForInput(input: PrivacyInput, value: unknown): Region {
  if (input.kind === 'image') return imageRegionForSize(input, value)
  const region = record(value, 'Region')
  const kind = own(region, 'kind')
  if (kind === 'text') {
    const start = integer(own(region, 'start'), 0, input.text.length, 'Text span start')
    const end = integer(own(region, 'end'), 0, input.text.length, 'Text span end')
    if (start >= end) {
      throw new PrivacyValidationError('Text span end must follow its start')
    }
    if (!isCodePointBoundary(input.text, start) || !isCodePointBoundary(input.text, end)) {
      throw new PrivacyValidationError('Text span splits a Unicode surrogate pair')
    }
    return { kind: 'text', start, end }
  }
  throw new PrivacyValidationError('Region modality must match the input')
}

export function validateRegion(input: PrivacyInput, value: unknown): Region {
  return regionForInput(validateInput(input), value)
}

function annotationForInput(input: PrivacyInput, value: unknown): PrivacyAnnotation {
  const annotation = record(value, 'Annotation')
  const thresholds = record(own(annotation, 'minimumDisclosure'), 'Minimum disclosure')
  const minimumDisclosure: Partial<Record<PrivacyCategory, MinimumDisclosureLevel>> = {}
  const categories = Object.keys(thresholds)
  if (categories.length === 0) {
    throw new PrivacyValidationError('An annotation must have at least one privacy category')
  }
  for (const category of categories) {
    const knownCategory = PRIVACY_CATEGORIES.find((candidate) => candidate === category)
    if (knownCategory === undefined) {
      throw new PrivacyValidationError(`Unknown privacy category: ${category}`)
    }
    minimumDisclosure[knownCategory] = integer(
      own(thresholds, category), DISCLOSURE_LEVELS[1], DISCLOSURE_LEVELS.at(-1)!, category,
    ) as MinimumDisclosureLevel
  }
  return {
    id: id(own(annotation, 'id'), 'Annotation ID'),
    region: regionForInput(input, own(annotation, 'region')),
    minimumDisclosure,
  }
}

export function validateAnnotation(input: PrivacyInput, value: unknown): PrivacyAnnotation {
  return annotationForInput(validateInput(input), value)
}

function validateList<Result extends { id: string }>(
  value: unknown,
  name: string,
  validate: (item: unknown) => Result,
): Result[] {
  if (!Array.isArray(value)) {
    throw new PrivacyValidationError(`${name} must be an array`)
  }
  const ids = new Set<string>()
  return Array.from({ length: value.length }, (_, index) => {
    const result = validate(Object.hasOwn(value, index) ? value[index] : undefined)
    if (ids.has(result.id)) {
      throw new PrivacyValidationError(`${name} IDs must be unique`)
    }
    ids.add(result.id)
    return result
  })
}

export function validateAnnotations(input: PrivacyInput, value: unknown): readonly PrivacyAnnotation[] {
  const source = validateInput(input)
  return validateList(value, 'Annotations', (annotation) => annotationForInput(source, annotation))
}

function overrideForInput(input: PrivacyInput, value: unknown): PrivacyOverride {
  const override = record(value, 'Override')
  const mode = own(override, 'mode')
  if (mode !== 'auto' && mode !== 'force-protect' && mode !== 'force-reveal') {
    throw new PrivacyValidationError('Override mode must be auto, force-protect or force-reveal')
  }
  return {
    id: id(own(override, 'id'), 'Override ID'),
    region: regionForInput(input, own(override, 'region')),
    mode,
  }
}

export function validateOverride(input: PrivacyInput, value: unknown): PrivacyOverride {
  return overrideForInput(validateInput(input), value)
}

export function validateOverrides(input: PrivacyInput, value: unknown): readonly PrivacyOverride[] {
  const source = validateInput(input)
  return validateList(value, 'Overrides', (override) => overrideForInput(source, override))
}

export function validatePolicy(value: unknown): PrivacyPolicy {
  const policy = record(value, 'Privacy policy')
  const levels = {} as Record<PrivacyCategory, DisclosureLevel>
  for (const category of PRIVACY_CATEGORIES) {
    levels[category] = integer(
      own(policy, category), DISCLOSURE_LEVELS[0], DISCLOSURE_LEVELS.at(-1)!, `${category} policy`,
    ) as DisclosureLevel
  }
  return levels
}

export function validateMaskPlan(input: TextInput, value: unknown): TextMaskPlan
export function validateMaskPlan(input: ImageInput, value: unknown): ImageMaskPlan
export function validateMaskPlan(input: PrivacyInput, value: unknown): MaskPlan
export function validateMaskPlan(input: PrivacyInput, value: unknown): MaskPlan {
  const source = validateInput(input)
  const plan = record(value, 'Mask plan')
  const regions = own(plan, 'regions')
  if (own(plan, 'kind') !== source.kind || !Array.isArray(regions)) {
    throw new PrivacyValidationError('Mask plan must contain regions that match the input modality')
  }
  const valid = Array.from({ length: regions.length }, (_, index) =>
    regionForInput(source, Object.hasOwn(regions, index) ? regions[index] : undefined))
  if (source.kind === 'text') return { kind: 'text', regions: valid as TextSpan[] }
  const boxes: ImageBox[] = valid.map((region) => {
    if (region.kind !== 'image') {
      throw new PrivacyValidationError('Image mask plan must contain rasterized pixel rectangles')
    }
    return region
  })
  return { kind: 'image', regions: boxes }
}
