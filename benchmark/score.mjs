import {
  createMaskPlan, DEFAULT_PRIVACY_POLICY, DISCLOSURE_LEVELS, PRIVACY_CATEGORIES, rasterizeImageRegion, validateAnnotations,
} from '../packages/privacy-core/dist/index.js';

export const IOU_THRESHOLD = 0.5;

function ratio(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : null;
}

function area(region) {
  return region.kind === 'text' ? region.end - region.start : region.width * region.height;
}

function overlap(left, right) {
  if (left.kind !== right.kind) return 0;
  if (left.kind === 'text') return Math.max(0, Math.min(left.end, right.end) - Math.max(left.start, right.start));
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x));
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  return width * height;
}

function sumArea(regions) {
  return regions.reduce((total, region) => total + area(region), 0);
}

function intersectionUnits(left, right) {
  let total = 0;
  for (const a of left) {
    for (const b of right) total += overlap(a, b);
  }
  return total;
}

export function intersectionOverUnion(left, right, dimensions, cache = new Map()) {
  if (left.kind !== 'image-quad' && right.kind !== 'image-quad') {
    const intersection = overlap(left, right);
    return intersection / (area(left) + area(right) - intersection);
  }
  if (left.kind === 'text' || right.kind === 'text') return 0;
  function runs(region) {
    if (region.kind === 'image') return [region];
    if (!dimensions) throw new Error('Image dimensions are required for raster IoU.');
    if (!cache.has(region)) cache.set(region, rasterizeImageRegion(dimensions, region));
    return cache.get(region);
  }
  const a = runs(left);
  const b = runs(right);
  const intersection = intersectionUnits(a, b);
  return intersection / (sumArea(a) + sumArea(b) - intersection);
}

function byId(left, right) {
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

function typedRegions(annotations, category) {
  return annotations.filter(({ minimumDisclosure }) => Object.hasOwn(minimumDisclosure, category)).sort(byId);
}

/** Maximum-cardinality bipartite matching for one fixture and category. */
export function matchRegions(gold, predictions, category, threshold, dimensions, cache) {
  const targets = typedRegions(gold, category);
  const candidates = typedRegions(predictions, category);
  const edges = candidates.map(({ region }) => targets
    .map(({ region: candidate }, index) => ({ index, iou: intersectionOverUnion(candidate, region, dimensions, cache) }))
    .filter(({ iou }) => iou >= threshold)
    .sort((left, right) => right.iou - left.iou || left.index - right.index));
  const assigned = new Map();

  function augment(prediction, visited) {
    for (const { index } of edges[prediction]) {
      if (visited.has(index)) continue;
      visited.add(index);
      const previous = assigned.get(index);
      if (previous === undefined || augment(previous, visited)) {
        assigned.set(index, prediction);
        return true;
      }
    }
    return false;
  }

  for (const index of candidates.keys()) augment(index, new Set());
  const pairs = [...assigned.entries()].sort(([left], [right]) => left - right).map(([target, prediction]) => ({
    goldId: targets[target].id,
    predictionId: candidates[prediction].id,
    absoluteLevelError: Math.abs(targets[target].minimumDisclosure[category] - candidates[prediction].minimumDisclosure[category]),
  }));
  return {
    truePositive: pairs.length, falsePositive: candidates.length - pairs.length,
    falseNegative: targets.length - pairs.length, pairs,
  };
}

export function scoreMaskUnits(input, gold, predictions, policy) {
  const target = createMaskPlan(input, gold, policy).regions;
  const predicted = createMaskPlan(input, predictions, policy).regions;
  const totalUnits = input.kind === 'text' ? input.text.length : input.width * input.height;
  const goldUnits = sumArea(target);
  const predictedUnits = sumArea(predicted);
  // Core plans are disjoint. Each intersection is counted once across both plans.
  const protectedUnits = intersectionUnits(target, predicted);
  return {
    goldUnits, predictedUnits, totalUnits,
    leakedUnits: goldUnits - protectedUnits,
    overRedactedUnits: predictedUnits - protectedUnits,
  };
}

const policies = [
  ...DISCLOSURE_LEVELS.map((level) => ({
    id: `level-${level}`,
    policy: Object.fromEntries(PRIVACY_CATEGORIES.map((category) => [category, level])),
  })),
  { id: 'default', policy: DEFAULT_PRIVACY_POLICY },
];

function sourceOf(fixture) {
  if (fixture.kind === 'text') return { kind: 'text', text: fixture.text };
  // Scoring requires the source geometry. The browser runner validates and reads the PNG itself.
  return {
    kind: 'image', width: fixture.width, height: fixture.height,
    rgba: new Uint8ClampedArray(fixture.width * fixture.height * 4),
  };
}

function scoreFixture(fixture, attempt) {
  const input = sourceOf(fixture);
  const gold = validateAnnotations(input, fixture.annotations);
  const predictions = validateAnnotations(input, attempt.annotations);
  const primaryThreshold = fixture.kind === 'text' ? 1 : IOU_THRESHOLD;
  const cache = new Map();
  const scores = (threshold) => Object.fromEntries(PRIVACY_CATEGORIES.map((category) => [
    category, matchRegions(gold, predictions, category, threshold, input.kind === 'image' ? input : undefined, cache),
  ]));
  return {
    id: fixture.id, kind: fixture.kind, language: fixture.language, tags: fixture.tags,
    status: attempt.status, elapsedMs: attempt.elapsedMs,
    primary: scores(primaryThreshold),
    ...(fixture.kind === 'text' && { overlapIou50: scores(IOU_THRESHOLD) }),
    masks: Object.fromEntries(policies.map(({ id, policy }) => [id, scoreMaskUnits(input, gold, predictions, policy)])),
  };
}

function combineMatches(scores) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let exactLevel = 0;
  let absoluteLevelError = 0;
  for (const score of scores) {
    tp += score.truePositive;
    fp += score.falsePositive;
    fn += score.falseNegative;
    for (const { absoluteLevelError: error } of score.pairs) {
      if (error === 0) exactLevel += 1;
      absoluteLevelError += error;
    }
  }
  return {
    tp, fp, fn,
    precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), f1: ratio(2 * tp, 2 * tp + fp + fn),
    ordinalExact: ratio(exactLevel, tp), ordinalMaeLevels: ratio(absoluteLevelError, tp),
  };
}

function combineMasks(scores) {
  const combined = { totalUnits: 0, goldUnits: 0, predictedUnits: 0, leakedUnits: 0, overRedactedUnits: 0 };
  for (const score of scores) {
    for (const key of Object.keys(combined)) combined[key] += score[key];
  }
  return {
    ...combined,
    leakage: ratio(combined.leakedUnits, combined.goldUnits),
    overRedaction: ratio(combined.overRedactedUnits, combined.totalUnits - combined.goldUnits),
  };
}

function quantile(sorted, fraction) {
  return sorted[Math.ceil(fraction * sorted.length) - 1] ?? null;
}

function aggregateModality(cases) {
  const latencies = cases.map(({ elapsedMs }) => elapsedMs).sort((left, right) => left - right);
  const languages = [...new Set(cases.map(({ language }) => language))].sort();
  return {
    count: cases.length,
    statuses: Object.fromEntries(['complete', 'incomplete', 'runtime-error'].map((status) => [status,
      cases.filter((result) => result.status === status).length,
    ])),
    primary: combineMatches(cases.flatMap(({ primary }) => Object.values(primary))),
    ...(cases.some(({ overlapIou50 }) => overlapIou50) && {
      overlapIou50: combineMatches(cases.flatMap(({ overlapIou50 }) => Object.values(overlapIou50))),
    }),
    primaryByCategory: Object.fromEntries(PRIVACY_CATEGORIES.map((category) => [
      category, combineMatches(cases.map(({ primary }) => primary[category])),
    ])),
    primaryByLanguage: Object.fromEntries(languages.map((language) => [language,
      combineMatches(cases.filter((result) => result.language === language).flatMap(({ primary }) => Object.values(primary))),
    ])),
    masks: Object.fromEntries(policies.map(({ id, policy }) => [
      id, { policy, ...combineMasks(cases.map(({ masks }) => masks[id])) },
    ])),
    elapsedMs: { medianNearestRank: quantile(latencies, 0.5), p95NearestRank: quantile(latencies, 0.95) },
  };
}

export function scoreRun(dataset, record) {
  if (!record.complete || dataset.cases.length !== record.cases.length || record.provenance?.dataset.version !== dataset.version
    || record.provenance.dataset.name !== dataset.name) {
    throw new Error('Raw results are incomplete or refer to a different dataset version.');
  }
  const byCase = new Map(record.cases.map((entry) => [entry.id, entry]));
  const details = dataset.cases.map((fixture) => {
    const attempt = byCase.get(fixture.id);
    if (!attempt || !Number.isFinite(attempt.elapsedMs)) throw new Error(`Missing result ${fixture.id}`);
    return scoreFixture(fixture, attempt);
  });
  return {
    model: record.provenance.model.model, modelRevision: record.provenance.model.revision,
    runStartedAt: record.runStartedAt, dataset: record.provenance.dataset,
    byModality: Object.fromEntries(['text', 'image'].map((kind) => [kind, aggregateModality(details.filter((result) => result.kind === kind))])),
    cases: details,
  };
}
