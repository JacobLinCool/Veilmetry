import type { ImageBox, ImageRegion, OverrideMode } from './contracts.js'
import { quadRaster, type ImageRaster } from './quad.js'

export interface Interval {
  readonly start: number
  readonly end: number
}

export interface IntervalOverride extends Interval {
  readonly mode: OverrideMode
}

export interface ImageOverride {
  readonly region: ImageRegion
  readonly mode: OverrideMode
}

export interface ImageBand {
  readonly top: number
  readonly bottom: number
  readonly spans: readonly Interval[]
}

export function unionIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end)
  const union: Interval[] = []
  for (const { start, end } of sorted) {
    const previous = union.at(-1)
    if (previous === undefined || start > previous.end) {
      union.push({ start, end })
    } else if (end > previous.end) {
      union[union.length - 1] = { start: previous.start, end }
    }
  }
  return union
}

function subtractInterval(intervals: readonly Interval[], cut: Interval): Interval[] {
  const result: Interval[] = []
  for (const interval of intervals) {
    if (interval.end <= cut.start || interval.start >= cut.end) {
      result.push(interval)
      continue
    }
    if (interval.start < cut.start) {
      result.push({ start: interval.start, end: cut.start })
    }
    if (interval.end > cut.end) {
      result.push({ start: cut.end, end: interval.end })
    }
  }
  return result
}

function intersectInterval(intervals: readonly Interval[], region: Interval): Interval[] {
  const result: Interval[] = []
  for (const interval of intervals) {
    const start = Math.max(interval.start, region.start)
    const end = Math.min(interval.end, region.end)
    if (start < end) {
      result.push({ start, end })
    }
  }
  return result
}

export function composeIntervals(
  automatic: readonly Interval[],
  overrides: readonly IntervalOverride[],
): Interval[] {
  const initial = unionIntervals(automatic)
  let result = initial
  for (const override of overrides) {
    switch (override.mode) {
      case 'force-protect':
        result = unionIntervals([...result, override])
        break
      case 'force-reveal':
        result = subtractInterval(result, override)
        break
      case 'auto':
        result = unionIntervals([...subtractInterval(result, override), ...intersectInterval(initial, override)])
        break
    }
  }
  return result
}

function raster(region: ImageRegion): ImageRaster {
  if (region.kind === 'image-quad') return quadRaster(region)
  const { x, y, width, height } = region
  return { top: y, bottom: y + height, span: { start: x, end: x + width } }
}

function horizontalSpan(region: ImageRaster, row: number): Interval {
  return typeof region.span === 'function' ? region.span(row) : region.span
}

interface RasterLayer {
  region: ImageRaster
  mode: OverrideMode | undefined
  order: number
}

export function* imageBands(
  automatic: readonly ImageRegion[],
  overrides: readonly ImageOverride[] = [],
): IterableIterator<ImageBand> {
  const edges = new Map<number, { enters: RasterLayer[]; leaves: RasterLayer[] }>()
  const atRow = (row: number) => {
    let entry = edges.get(row)
    if (!entry) {
      entry = { enters: [], leaves: [] }
      edges.set(row, entry)
    }
    return entry
  }
  const register = (region: ImageRegion, mode?: OverrideMode, order = 0) => {
    const layer = { region: raster(region), mode, order }
    atRow(layer.region.top).enters.push(layer)
    atRow(layer.region.bottom).leaves.push(layer)
  }
  for (const region of automatic) register(region)
  for (const [order, { region, mode }] of overrides.entries()) register(region, mode, order)

  const active = new Set<RasterLayer>()
  let top: number | undefined
  for (const bottom of Array.from(edges.keys()).sort((a, b) => a - b)) {
    if (top !== undefined && active.size > 0) {
      const layers = [...active]
      const automaticLayers = layers.filter(({ mode }) => mode === undefined)
      const overrideLayers = layers
        .filter((layer): layer is RasterLayer & { mode: OverrideMode } => layer.mode !== undefined)
        .sort((a, b) => a.order - b.order)
      // Rectangles only change at sweep events; active rotated regions can change each row.
      const step = layers.some(({ region }) => typeof region.span === 'function') ? 1 : bottom - top
      for (let row: number = top; row < bottom; row += step) {
        const intervals = automaticLayers.map(({ region }) => horizontalSpan(region, row))
        const rowOverrides = overrideLayers.map(({ mode, region }) => ({ mode, ...horizontalSpan(region, row) }))
        yield { top: row, bottom: row + step, spans: composeIntervals(intervals, rowOverrides) }
      }
    }
    const { enters, leaves } = edges.get(bottom)!
    for (const layer of leaves) active.delete(layer)
    for (const layer of enters) active.add(layer)
    top = bottom
  }
}

export function boxesFromBands(bands: Iterable<ImageBand>): ImageBox[] {
  const boxes: { kind: 'image'; x: number; y: number; width: number; height: number }[] = []
  let previousBoxes = new Map<string, (typeof boxes)[number]>()
  for (const { top, bottom, spans } of bands) {
    const activeBoxes = new Map<string, (typeof boxes)[number]>()
    for (const { start, end } of spans) {
      const key = `${start}:${end}`
      const previous = previousBoxes.get(key)
      if (previous !== undefined && previous.y + previous.height === top) {
        previous.height = bottom - previous.y
        activeBoxes.set(key, previous)
      } else {
        const box = { kind: 'image' as const, x: start, y: top, width: end - start, height: bottom - top }
        boxes.push(box)
        activeBoxes.set(key, box)
      }
    }
    previousBoxes = activeBoxes
  }
  return boxes
}
