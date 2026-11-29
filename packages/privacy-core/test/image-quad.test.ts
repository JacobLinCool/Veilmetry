import { describe, expect, it } from 'vitest'
import {
  OverrideManager,
  PrivacyValidationError,
  createMaskPlan,
  rasterizeImageRegion,
  sanitize,
  validateRegion,
  verify,
} from '../src/index.js'
import type { ImageBox, ImageInput, ImageQuad, ImageRegion, MaskPlan, PrivacyAnnotation, PrivacyOverride } from '../src/index.js'

function quad(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): ImageQuad {
  return { kind: 'image-quad', points: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, { x: c[0], y: c[1] }, { x: d[0], y: d[1] }] }
}

function image(width: number, height: number): ImageInput {
  return { kind: 'image', width, height, rgba: new Uint8ClampedArray(width * height * 4).fill(124) }
}

function box(x: number, y: number, width: number, height: number): ImageBox {
  return { kind: 'image', x, y, width, height }
}

function coveredOffsets(width: number, boxes: readonly ImageBox[]): number[] {
  const pixels: number[] = []
  for (const region of boxes) {
    for (let y = region.y; y < region.y + region.height; y += 1) {
      for (let x = region.x; x < region.x + region.width; x += 1) pixels.push(y * width + x)
    }
  }
  return pixels.sort((a, b) => a - b)
}

/** Independent separating-axis oracle. Fixtures use eighths, so scaled dot products are exact integers. */
function occupies(region: ImageRegion, x: number, y: number): boolean {
  if (region.kind === 'image') {
    return region.x <= x && x < region.x + region.width && region.y <= y && y < region.y + region.height
  }
  const vertices = region.points.map((point) => [point.x * 8, point.y * 8] as const)
  const axes = [[1, 0], [0, 1], ...vertices.map(([a, b], index) => {
    const [c, d] = vertices[(index + 1) % 4]!
    return [d - b, a - c]
  })]
  const cell = [[x * 8, y * 8], [x * 8 + 8, y * 8], [x * 8 + 8, y * 8 + 8], [x * 8, y * 8 + 8]]
  return axes.every(([dx, dy]) => {
    const projection = ([col, row]: readonly number[]) => col! * dx! + row! * dy!
    const quadValues = vertices.map(projection)
    const cellValues = cell.map(projection)
    return Math.min(...quadValues) < Math.max(...cellValues) && Math.min(...cellValues) < Math.max(...quadValues)
  })
}

function expectedOffsets(width: number, height: number, includes: (x: number, y: number) => boolean): number[] {
  return Array.from({ length: width * height }, (_, index) => index)
    .filter((index) => includes(index % width, Math.floor(index / width)))
}

const all = { identity: 4, location: 4, time: 4 } as const
const diamond = quad([2, 0], [4, 2], [2, 4], [0, 2])

describe('Native pixel quadrilaterals', () => {
  it('accepts cyclic vertices in either winding and rejects invalid quadrilaterals', () => {
    const source = image(4, 4)
    const reversed = quad([0, 2], [2, 4], [4, 2], [2, 0])
    expect(validateRegion(source, diamond)).toEqual(diamond)
    expect(validateRegion(source, reversed)).toEqual(reversed)
    for (const invalid of [
      quad([0, 0], [4, 4], [4, 0], [0, 4]),
      quad([0, 0], [4, 0], [1, 1], [0, 4]),
      quad([0, 0], [2, 0], [4, 0], [0, 4]),
      quad([0, 0], [0, 0], [4, 4], [0, 4]),
      quad([-0.125, 0], [4, 0], [4, 4], [0, 4]),
      quad([0, 0], [4, 0], [4, Infinity], [0, 4]),
      quad([0, NaN], [4, 0], [4, 4], [0, 4]),
      { kind: 'image-quad', points: [diamond.points[0], , diamond.points[2], diamond.points[3]] },
      { kind: 'image-quad', points: diamond.points.slice(0, 3) },
    ]) {
      expect(() => validateRegion(source, invalid)).toThrow(PrivacyValidationError)
    }
    expect(() => validateRegion({ kind: 'text', text: 'Source' }, diamond)).toThrow(PrivacyValidationError)
    expect(() => rasterizeImageRegion({ width: 4.5, height: 4 }, diamond)).toThrow(PrivacyValidationError)
  })

  it('covers positive-area edge cells and leaves cells sharing only a corner or edge alone', () => {
    const dimensions = { width: 4, height: 4 }
    expect(rasterizeImageRegion(dimensions, diamond)).toEqual([box(1, 0, 2, 1), box(0, 1, 4, 2), box(1, 3, 2, 1)])
    expect(rasterizeImageRegion(dimensions, quad([0, 0], [4, 0], [4, 4], [0, 4]))).toEqual([box(0, 0, 4, 4)])
    expect(rasterizeImageRegion(dimensions, quad([1, 1], [3, 1], [3, 3], [1, 3]))).toEqual([box(1, 1, 2, 2)])
    const tiny = quad([0, 0], [Number.MIN_VALUE, 0], [Number.MIN_VALUE, Number.MIN_VALUE], [0, Number.MIN_VALUE])
    expect(rasterizeImageRegion(dimensions, tiny)).toEqual([box(0, 0, 1, 1)])
  })

  it('preserves slivers closer to an integer edge than a rounded intersection can represent', () => {
    const dimensions = { width: 3, height: 3 }
    const beyond = quad([1, 0], [1 + Number.EPSILON, 2], [1 + Number.EPSILON, 3], [0, 3])
    const touching = quad([1, 0], [1, 2], [0.75, 3], [0, 3])
    expect(coveredOffsets(dimensions.width, rasterizeImageRegion(dimensions, beyond))).toContain(1)
    expect(coveredOffsets(dimensions.width, rasterizeImageRegion(dimensions, touching))).not.toContain(1)
  })

  it('matches an independent pixel intersection oracle across fractional orientations', () => {
    const dimensions = { width: 9, height: 9 }
    const shapes = [
      diamond,
      quad([0.875, 1.25], [6.125, 3.375], [5.125, 5.875], [0.5, 3.125]),
      quad([1, 0], [2.125, 0.25], [7.375, 7.5], [6.25, 7.375]),
      quad([7.875, 1.125], [8.875, 1.25], [2.875, 8], [1, 8.5]),
      quad([0.125, 0.125], [0.875, 0.125], [0.875, 0.875], [0.125, 0.875]),
      quad([0.625, 1.25], [1.375, 0.75], [2.25, 1], [1.75, 1.25]),
    ]
    for (const region of shapes) {
      const expected = expectedOffsets(dimensions.width, dimensions.height, (x, y) => occupies(region, x, y))
      const [a, b, c, d] = region.points
      const reordered: ImageQuad = { kind: 'image-quad', points: [c, b, a, d] }
      expect(coveredOffsets(dimensions.width, rasterizeImageRegion(dimensions, region))).toEqual(expected)
      expect(rasterizeImageRegion(dimensions, reordered)).toEqual(rasterizeImageRegion(dimensions, region))
    }
  })

  it('composes box and quad protection with ordered overrides and remains monotone at fixed edits', () => {
    const source = image(8, 8)
    const annotations = [
      { id: 'diamond', region: diamond, minimumDisclosure: { identity: 2 } },
      { id: 'rectangle', region: box(3, 1, 2, 6), minimumDisclosure: { location: 1 } },
    ] satisfies readonly PrivacyAnnotation[]
    const edits = [
      { id: 'protect', region: quad([0, 4], [3, 4], [4, 5], [1, 6]), mode: 'force-protect' },
      { id: 'reveal', region: box(1, 0, 2, 5), mode: 'force-reveal' },
      { id: 'auto', region: quad([1.5, 1], [3, 1], [3, 4], [1, 3]), mode: 'auto' },
    ] satisfies readonly PrivacyOverride[]
    const latestFirst = [...edits].reverse()
    let previous: readonly number[] = []
    for (const identity of [0, 1, 2, 3, 4] as const) {
      const policy = { ...all, identity }
      const expected = expectedOffsets(source.width, source.height, (x, y) => {
        const latest = latestFirst.find(({ region }) => occupies(region, x, y))
        if (latest?.mode === 'force-protect') return true
        if (latest?.mode === 'force-reveal') return false
        return (identity >= 2 && occupies(diamond, x, y)) || occupies(annotations[1]!.region, x, y)
      })
      const plan = createMaskPlan(source, annotations, policy, edits)
      const observed = coveredOffsets(source.width, plan.regions)
      expect(observed).toEqual(expected)
      expect(previous.every((pixel) => observed.includes(pixel))).toBe(true)
      previous = observed
    }
  })

  it('keeps override points independent from external objects and verifies rasterized output', () => {
    const source = image(4, 4)
    const region = quad([2, 0], [4, 2], [2, 4], [0, 2])
    const manager = new OverrideManager()
    manager.set({ id: 'manual', region, mode: 'force-protect' })
    Reflect.set(region.points[0], 'x', 3)
    const firstCopy = manager.overrides[0]!.region as ImageQuad
    Reflect.set(firstCopy.points[0], 'x', 0)
    expect(manager.overrides[0]!.region).toEqual(diamond)

    const plan = createMaskPlan(source, [], all, manager.overrides)
    const redacted = sanitize(source, plan)
    expect(verify(source, plan, redacted)).toBe(true)
    expect([...redacted.rgba.slice(0, 4)]).toEqual([124, 124, 124, 124])
    expect([...redacted.rgba.slice(4, 8)]).toEqual([0, 0, 0, 255])
    redacted.rgba[7] = 124
    expect(verify(source, plan, redacted)).toBe(false)
    redacted.rgba[7] = 255
    redacted.rgba[0] = 0
    expect(verify(source, plan, redacted)).toBe(false)
    const unrasterized = { kind: 'image', regions: [diamond] } as unknown as MaskPlan
    expect(() => sanitize(source, unrasterized)).toThrow(PrivacyValidationError)
    expect(verify(source, unrasterized, source)).toBe(false)
  })
})
