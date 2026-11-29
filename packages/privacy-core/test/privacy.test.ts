import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  MaskEngine,
  OverrideManager,
  PRIVACY_CATEGORIES,
  PrivacyAnalyzer,
  PrivacyValidationError,
  createMaskPlan,
  sanitize,
  validateAnnotations,
  validateInput,
  validateRegion,
  verify,
} from '../src/index.js'
import type {
  DisclosureLevel,
  ImageBox,
  ImageInput,
  PrivacyAnnotation,
  PrivacyOverride,
  PrivacyPolicy,
  TextSpan,
} from '../src/index.js'

const none = { identity: 0, location: 0, time: 0 } as const
const all = { identity: 4, location: 4, time: 4 } as const
const levels: readonly DisclosureLevel[] = [0, 1, 2, 3, 4]

function span(start: number, end: number): TextSpan {
  return { kind: 'text', start, end }
}

function box(x: number, y: number, width: number, height: number): ImageBox {
  return { kind: 'image', x, y, width, height }
}

function image(width: number, height: number): ImageInput {
  return {
    kind: 'image',
    width,
    height,
    rgba: Uint8ClampedArray.from({ length: width * height * 4 }, (_, index) => 17 + index % 200),
  }
}

function coveredOffsets(regions: readonly TextSpan[]): number[] {
  return regions.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, index) => start + index))
}

function coveredPixels(input: ImageInput, boxes: readonly ImageBox[]): number[] {
  const covered: number[] = []
  for (const region of boxes) {
    for (let row = region.y; row < region.y + region.height; row += 1) {
      for (let col = region.x; col < region.x + region.width; col += 1) {
        covered.push(row * input.width + col)
      }
    }
  }
  return covered.sort((a, b) => a - b)
}

describe('Input and annotation validation', () => {
  it('requires real UTF-16 boundaries and preserves exact spans in mixed text', () => {
    const source = { kind: 'text', text: 'a😀字\n' } as const
    expect(validateRegion(source, span(1, 3))).toEqual(span(1, 3))
    expect(validateRegion(source, span(3, 5))).toEqual(span(3, 5))
    for (const bad of [span(0, 2), span(2, 4), span(3, 3), span(-1, 3), span(3, 6), span(1.2, 3), box(0, 0, 1, 1)]) {
      expect(() => validateRegion(source, bad)).toThrow(PrivacyValidationError)
    }
  })

  it('validates integer, in-bounds pixel rectangles against the original image', () => {
    const source = image(4, 3)
    expect(validateRegion(source, box(2, 1, 2, 2))).toEqual(box(2, 1, 2, 2))
    expect(validateRegion(source, box(3, 2, 1, 1))).toEqual(box(3, 2, 1, 1))
    for (const bad of [box(-1, 0, 1, 1), box(0, 0, 1.5, 1), box(3, 0, 2, 1), box(0, 2, 1, 2), box(0, 0, 0, 1), span(0, 1)]) {
      expect(() => validateRegion(source, bad)).toThrow(PrivacyValidationError)
    }
    expect(() => validateInput({ ...source, rgba: new Uint8ClampedArray(47) })).toThrow(PrivacyValidationError)
    expect(() => validateInput({ ...source, rgba: new Uint8Array(48) })).toThrow(PrivacyValidationError)
  })

  it('validates actual pixel storage and rejects invalid source dimensions in direct region checks', () => {
    const source = image(1, 1)
    const spoofed = Object.setPrototypeOf(new Uint8Array(4), Uint8ClampedArray.prototype)
    const wrongLength = Object.defineProperty(new Uint8ClampedArray(3), 'length', { value: 4 })
    const shared = new Uint8ClampedArray(new SharedArrayBuffer(4))
    for (const rgba of [spoofed, wrongLength, shared]) {
      expect(() => validateInput({ ...source, rgba })).toThrow(PrivacyValidationError)
    }
    expect(() => validateRegion({ ...source, width: NaN }, box(400, 0, 200, 1))).toThrow(PrivacyValidationError)
    expect(() => validateInput(Object.create(source))).toThrow(PrivacyValidationError)

    const foreignPixels: unknown = runInNewContext('new Uint8ClampedArray([3, 2, 1, 255])')
    let reads = 0
    const validated = validateInput(Object.defineProperty({ ...source }, 'rgba', {
      get() {
        reads += 1
        return foreignPixels
      },
    }))
    expect(reads).toBe(1)
    expect(validated.kind).toBe('image')
    if (validated.kind === 'image') {
      expect(validated.rgba).toEqual(new Uint8ClampedArray([3, 2, 1, 255]))
    }
  })

  it('requires unique IDs, known categories and thresholds in levels 1 through 4', () => {
    const source = { kind: 'text', text: 'Paris' } as const
    const annotation = { id: 'paris', region: span(0, 5), minimumDisclosure: { location: 3, identity: 2 } }
    expect(validateAnnotations(source, [annotation])).toEqual([annotation])
    for (const invalid of [{}, { location: 0 }, { time: 1.5 }, { time: 5 }, { identity: 1, purpose: 2 }]) {
      expect(() => validateAnnotations(source, [{ ...annotation, minimumDisclosure: invalid }])).toThrow(PrivacyValidationError)
    }
    expect(() => validateAnnotations(source, [annotation, annotation])).toThrow(PrivacyValidationError)
    expect(() => validateAnnotations(source, [, annotation])).toThrow(PrivacyValidationError)
  })
})

describe('Deterministic policy geometry', () => {
  it('uses independent disclosure thresholds and retains policy coverage on every higher level', () => {
    const source = { kind: 'text', text: '0123456789012345' } as const
    const annotations: readonly PrivacyAnnotation[] = [
      { id: 'identity', region: span(0, 2), minimumDisclosure: { identity: 1 } },
      { id: 'street', region: span(1, 5), minimumDisclosure: { location: 2 } },
      { id: 'city', region: span(6, 8), minimumDisclosure: { location: 3 } },
      { id: 'country', region: span(9, 11), minimumDisclosure: { location: 4 } },
      { id: 'overlap', region: span(10, 12), minimumDisclosure: { location: 3, time: 2 } },
      { id: 'year', region: span(14, 16), minimumDisclosure: { time: 4 } },
    ]
    expect(createMaskPlan(source, annotations, none).regions).toEqual([])
    expect(createMaskPlan(source, annotations, { ...none, time: 2 }).regions).toEqual([span(10, 12)])
    expect(createMaskPlan(source, annotations, { ...none, location: 3 }).regions).toEqual([span(1, 5), span(6, 8), span(10, 12)])
    for (const identity of levels) {
      for (const location of levels) {
        for (const time of levels) {
          const base: PrivacyPolicy = { identity, location, time }
          const original = coveredOffsets(createMaskPlan(source, annotations, base).regions)
          for (const category of PRIVACY_CATEGORIES) {
            const next = levels[base[category] + 1]
            if (next === undefined) continue
            const tighter = { ...base, [category]: next }
            const covered = new Set(coveredOffsets(createMaskPlan(source, annotations, tighter).regions))
            expect(original.every((offset) => covered.has(offset))).toBe(true)
          }
        }
      }
    }
    expect(createMaskPlan(source, annotations, all)).toEqual(createMaskPlan(source, [...annotations].reverse(), all))
  })

  it('composes overlapping image rectangles without losing covered pixels or producing duplicates', () => {
    const source = image(4, 3)
    const annotations: readonly PrivacyAnnotation[] = [
      { id: 'face', region: box(0, 0, 2, 2), minimumDisclosure: { identity: 1 } },
      { id: 'sign', region: box(1, 1, 3, 2), minimumDisclosure: { location: 2 } },
    ]
    const lowPlan = createMaskPlan(source, annotations, { identity: 1, location: 1, time: 0 })
    const highPlan = createMaskPlan(source, annotations, { identity: 1, location: 2, time: 0 })
    expect(coveredPixels(source, lowPlan.regions)).toEqual([0, 1, 4, 5])
    expect(coveredPixels(source, highPlan.regions)).toEqual([0, 1, 4, 5, 6, 7, 9, 10, 11])
    expect(createMaskPlan(source, [...annotations].reverse(), all)).toEqual(createMaskPlan(source, annotations, all))
  })

  it('agrees with a per-pixel oracle across all image policy combinations and overlapping edits', () => {
    const source = image(7, 5)
    const annotations = [
      { id: 'a', region: box(0, 0, 3, 4), minimumDisclosure: { identity: 1, time: 3 } },
      { id: 'b', region: box(2, 1, 3, 3), minimumDisclosure: { identity: 2, location: 4 } },
      { id: 'c', region: box(0, 3, 7, 2), minimumDisclosure: { location: 2, time: 4 } },
      { id: 'd', region: box(4, 0, 3, 5), minimumDisclosure: { identity: 3, location: 1 } },
    ] satisfies readonly (PrivacyAnnotation & { region: ImageBox })[]
    const edits = [
      { id: 'hide', region: box(1, 0, 1, 5), mode: 'force-protect' },
      { id: 'show', region: box(0, 1, 7, 2), mode: 'force-reveal' },
      { id: 'reset', region: box(1, 2, 4, 3), mode: 'auto' },
    ] satisfies readonly (PrivacyOverride & { region: ImageBox })[]
    const latestFirst = [...edits].reverse()
    const pixels = Array.from({ length: source.width * source.height }, (_, index) => index)
    const occupies = (region: ImageBox, pixel: number): boolean => {
      const col = pixel % source.width
      const row = Math.floor(pixel / source.width)
      return col >= region.x && col < region.x + region.width && row >= region.y && row < region.y + region.height
    }
    for (const identity of levels) {
      for (const location of levels) {
        for (const time of levels) {
          const policy = { identity, location, time }
          const automatic = pixels.filter((pixel) => annotations.some((annotation) =>
            occupies(annotation.region, pixel) && Object.entries(annotation.minimumDisclosure).some(([category, threshold]) =>
              policy[category as keyof PrivacyPolicy] >= threshold)))
          const expected = pixels.filter((pixel) => {
            const latest = latestFirst.find(({ region }) => occupies(region, pixel))
            if (latest?.mode === 'force-protect') return true
            if (latest?.mode === 'force-reveal') return false
            return automatic.includes(pixel)
          })
          expect(coveredPixels(source, createMaskPlan(source, annotations, policy).regions)).toEqual(automatic)
          expect(coveredPixels(source, createMaskPlan(source, annotations, policy, edits).regions)).toEqual(expected)
          for (const category of PRIVACY_CATEGORIES) {
            const level = levels[policy[category] + 1]
            if (level === undefined) continue
            const next = createMaskPlan(source, annotations, { ...policy, [category]: level }).regions
            const stronger = new Set(coveredPixels(source, next))
            expect(automatic.every((pixel) => stronger.has(pixel))).toBe(true)
          }
        }
      }
    }
  })

  it('handles a reveal hole in an image mask on exact intrinsic coordinates', () => {
    const source = image(4, 3)
    const annotations: readonly PrivacyAnnotation[] = [
      { id: 'auto', region: box(0, 0, 4, 3), minimumDisclosure: { location: 1 } },
    ]
    const edits: readonly PrivacyOverride[] = [
      { id: 'reveal', region: box(1, 1, 2, 1), mode: 'force-reveal' },
      { id: 'restore', region: box(2, 1, 1, 1), mode: 'auto' },
    ]
    expect(coveredPixels(source, createMaskPlan(source, annotations, all, edits).regions))
      .toEqual([0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11])
  })

  it('applies latest override by coordinate, with Auto restoring policy within its span', () => {
    const source = { kind: 'text', text: '0123456789' } as const
    const annotations: readonly PrivacyAnnotation[] = [
      { id: 'detected', region: span(0, 5), minimumDisclosure: { identity: 1 } },
    ]
    const manager = new OverrideManager()
    manager.set({ id: 'hide', region: span(5, 10), mode: 'force-protect' })
    manager.set({ id: 'show', region: span(2, 8), mode: 'force-reveal' })
    manager.set({ id: 'reset', region: span(4, 6), mode: 'auto' })
    expect(createMaskPlan(source, annotations, all, manager.overrides).regions).toEqual([span(0, 2), span(4, 5), span(8, 10)])
    expect(createMaskPlan(source, annotations, none, manager.overrides).regions).toEqual([span(8, 10)])
    manager.set({ id: 'hide', region: span(5, 10), mode: 'force-protect' })
    expect(manager.overrides.map(({ id }) => id)).toEqual(['show', 'reset', 'hide'])
    expect(createMaskPlan(source, annotations, all, manager.overrides).regions).toEqual([span(0, 2), span(4, 10)])
    expect(manager.remove('show')).toBe(true)
    expect(createMaskPlan(source, annotations, all, manager.overrides).regions).toEqual([span(0, 10)])
    expect(annotations[0]?.region).toEqual(span(0, 5))
  })
})

describe('Sanitization, verification and analysis boundary', () => {
  it('replaces each contiguous text mask with a block and preserves original characters in order', () => {
    const source = { kind: 'text', text: '😀 Ana\n台北 on 2026.' } as const
    const plan = new MaskEngine().compose(source, [span(3, 6), span(7, 9), span(13, 15), span(15, 17)])
    const output = sanitize(source, plan)
    expect(output.text).toBe('😀 █\n█ on █.')
    expect(source.text).toBe('😀 Ana\n台北 on 2026.')
    expect(verify(source, plan, output)).toBe(true)
    expect(verify(source, plan, { kind: 'text', text: '😀 █\n█ in █.' })).toBe(false)
    expect(verify(source, plan, source)).toBe(false)
  })

  it('writes opaque black pixels, copies all uncovered bytes exactly and detects tampering', () => {
    const source = image(4, 3)
    const original = source.rgba.slice()
    const plan = { kind: 'image', regions: [box(1, 0, 2, 2), box(2, 1, 1, 2)] } as const
    const output = sanitize(source, plan)
    const covered = new Set([1, 2, 5, 6, 10])
    for (let pixel = 0; pixel < 12; pixel += 1) {
      const offset = pixel * 4
      expect([...output.rgba.slice(offset, offset + 4)]).toEqual(
        covered.has(pixel) ? [0, 0, 0, 255] : [...original.slice(offset, offset + 4)],
      )
    }
    expect(output.rgba).not.toBe(source.rgba)
    expect(source.rgba).toEqual(original)
    expect(verify(source, plan, output)).toBe(true)
    output.rgba[7] = 0
    expect(verify(source, plan, output)).toBe(false)
    output.rgba[7] = 255
    output.rgba[0] = 100
    expect(verify(source, plan, output)).toBe(false)
    expect(verify(source, { kind: 'image', regions: [box(3, 0, 2, 2)] }, output)).toBe(false)
  })

  it('calls an injected provider once, validates its output and keeps the source pixel buffer independent', async () => {
    const source = image(4, 3)
    const original = source.rgba.slice()
    let calls = 0
    const analyzer = new PrivacyAnalyzer({
      id: 'core-contract-unit-test',
      async analyze(input) {
        calls += 1
        if (input.kind === 'image') input.rgba.fill(0)
        return [{ id: 'box', region: box(0, 0, 1, 1), minimumDisclosure: { identity: 3 } }]
      },
    })
    const annotations = await analyzer.analyze(source)
    expect(createMaskPlan(source, annotations, none).regions).toEqual([])
    expect(createMaskPlan(source, annotations, all).regions).toEqual([box(0, 0, 1, 1)])
    expect(calls).toBe(1)
    expect(source.rgba).toEqual(original)
    await expect(analyzer.analyze({ kind: 'text', text: 'a' })).rejects.toBeInstanceOf(PrivacyValidationError)
  })

  it('snapshots image pixels before yielding to a provider and copies its returned annotation records', async () => {
    const source = image(1, 1)
    const annotation = { id: 'box', region: box(0, 0, 1, 1), minimumDisclosure: { identity: 1 as const } }
    const analyzer = new PrivacyAnalyzer({
      id: 'snapshot-test',
      async analyze(input) {
        await Promise.resolve()
        if (input.kind !== 'image' || input.rgba[0] !== 17) throw new Error('Wrong input snapshot')
        return [annotation]
      },
    })
    const pending = analyzer.analyze(source)
    source.rgba[0] = 99
    const annotations = await pending
    Reflect.set(annotation.region, 'width', 3)
    expect(annotations[0]?.region).toEqual(box(0, 0, 1, 1))
  })
})
