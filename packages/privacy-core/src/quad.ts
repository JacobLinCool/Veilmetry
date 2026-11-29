import type { ImagePoint, ImageQuad } from './contracts.js'
import type { Interval } from './geometry.js'

interface ScaledPoint {
  x: bigint
  y: bigint
}

const floatBits = new DataView(new ArrayBuffer(8))
const fractionMask = (1n << 52n) - 1n

function dyadic(value: number): { coefficient: bigint; exponent: number } {
  if (Number.isInteger(value)) return { coefficient: BigInt(value), exponent: 0 }
  floatBits.setFloat64(0, value)
  const bits = floatBits.getBigUint64(0)
  const exponent = Number(bits >> 52n)
  const fraction = bits & fractionMask
  return exponent === 0
    ? { coefficient: fraction, exponent: -1074 }
    : { coefficient: (1n << 52n) | fraction, exponent: exponent - 1075 }
}

function scalePoints(points: readonly ImagePoint[]): { scale: bigint; points: ScaledPoint[] } {
  const coordinates = points.flatMap(({ x, y }) => [dyadic(x), dyadic(y)])
  const commonExponent = Math.min(0, ...coordinates.map(({ exponent }) => exponent))
  const scaled = coordinates.map(({ coefficient, exponent }) => coefficient << BigInt(exponent - commonExponent))
  return {
    scale: 1n << BigInt(-commonExponent),
    points: points.map((_, index) => ({ x: scaled[index * 2]!, y: scaled[index * 2 + 1]! })),
  }
}

export function isConvexQuad(points: ImageQuad['points']): boolean {
  // Scale to exact integers to distinguish collinearity from a narrow positive area.
  const { points: scaled } = scalePoints(points)
  let winding: boolean | undefined
  for (let index = 0; index < scaled.length; index += 1) {
    const a = scaled[index]!
    const b = scaled[(index + 1) % 4]!
    const c = scaled[(index + 2) % 4]!
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (cross === 0n || (winding !== undefined && winding !== (cross > 0n))) return false
    winding = cross > 0n
  }
  return true
}

interface SlopedEdge {
  lowY: number
  highY: number
  denominator: bigint
  numeratorStep: bigint
  numeratorOrigin: bigint
}

export interface ImageRaster {
  readonly top: number
  readonly bottom: number
  readonly span: Interval | ((row: number) => Interval)
}

/** Covers every pixel cell whose interior intersects the validated quadrilateral. */
export function quadRaster(quad: ImageQuad): ImageRaster {
  const vertices = quad.points.map(({ x, y }) => ({ y, start: Math.floor(x), end: Math.ceil(x) }))
  const top = Math.floor(Math.min(...vertices.map(({ y }) => y)))
  const bottom = Math.ceil(Math.max(...vertices.map(({ y }) => y)))
  if (quad.points.every(({ x, y }, index) => {
    const next = quad.points[(index + 1) % 4]!
    return x === next.x || y === next.y
  })) {
    return {
      top, bottom,
      span: { start: Math.min(...vertices.map(({ start }) => start)), end: Math.max(...vertices.map(({ end }) => end)) },
    }
  }

  const { scale, points } = scalePoints(quad.points)
  const edges: SlopedEdge[] = []
  for (let index = 0; index < 4; index += 1) {
    const next = (index + 1) % 4
    let low = points[index]!
    let high = points[next]!
    const firstY = quad.points[index]!.y
    const nextY = quad.points[next]!.y
    if (low.y === high.y) continue
    if (low.y > high.y) [low, high] = [high, low]
    const dx = high.x - low.x
    const dy = high.y - low.y
    edges.push({
      lowY: Math.min(firstY, nextY), highY: Math.max(firstY, nextY),
      denominator: dy * scale,
      numeratorStep: dx * scale,
      numeratorOrigin: low.x * dy - dx * low.y,
    })
  }

  return {
    top, bottom,
    span(row) {
      let start = Infinity
      let end = -Infinity
      const nextRow = row + 1
      for (const vertex of vertices) {
        if (vertex.y < row || vertex.y > nextRow) continue
        start = Math.min(start, vertex.start)
        end = Math.max(end, vertex.end)
      }
      // The projection of the quad clipped to a row is an interval. Its extrema
      // occur at original vertices or edge crossings on either row boundary.
      for (const edge of edges) {
        for (let boundary = row; boundary <= nextRow; boundary += 1) {
          if (boundary <= edge.lowY || boundary >= edge.highY) continue
          const numerator = edge.numeratorOrigin + edge.numeratorStep * BigInt(boundary)
          const left = Number(numerator / edge.denominator)
          const right = Number((numerator + edge.denominator - 1n) / edge.denominator)
          start = Math.min(start, left)
          end = Math.max(end, right)
        }
      }
      return { start, end }
    },
  }
}
