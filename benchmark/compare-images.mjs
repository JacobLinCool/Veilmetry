import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreRun } from './score.mjs';

const [datasetPath, recordPath, outputPath] = process.argv.slice(2);
if (!datasetPath || !recordPath || !outputPath) {
  throw new Error('Usage: node benchmark/compare-images.mjs <image-dataset.json> <paired-raw.json> <summary.json>');
}
const repository = fileURLToPath(new URL('../', import.meta.url));
const datasetBytes = await readFile(datasetPath);
const rawBytes = await readFile(recordPath);
const dataset = JSON.parse(datasetBytes);
const record = JSON.parse(rawBytes);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const confirm = (path, bytes) => {
  const name = relative(repository, resolve(path));
  if (record.provenance?.sha256?.[name] !== hash(bytes)) throw new Error(`Fixture fingerprint differs from the raw run: ${name}`);
};
if (!Array.isArray(record.paired?.ocr) || dataset.cases.some(({ kind }) => kind !== 'image')) {
  throw new Error('Expected paired results for an image dataset.');
}
confirm(datasetPath, datasetBytes);
for (const fixture of dataset.cases) {
  const path = resolve(dirname(datasetPath), fixture.image);
  confirm(path, await readFile(path));
}
const legacy = scoreRun(dataset, record);
const ocr = scoreRun(dataset, { ...record, cases: record.paired.ocr });
const latency = record.paired.ocr.map(({ id, elapsedMs, ocr: details }) => ({
  id, elapsedMs, ocrMs: details?.recognition?.timings.totalMs ?? null,
  detectionMs: details?.recognition?.timings.detectMs ?? null,
  recognitionMs: details?.recognition?.timings.recognizeMs ?? null,
  postprocessMs: details?.recognition?.timings.postprocessMs ?? null,
  recognizedLines: details?.recognition?.lines.length ?? null,
  skippedLines: details?.recognition?.skippedLines ?? null,
  fallbackAlignmentLines: details?.recognition?.lines.filter(({ alignment }) => alignment === 'line').length ?? null,
  textInferenceMs: details?.text.reduce((total, attempt) => total + attempt.elapsedMs, 0) ?? null,
  visualInferenceMs: details?.visual.elapsedMs ?? null,
}));
const ordered = latency.map(({ ocrMs }) => ocrMs).filter(Number.isFinite).sort((a, b) => a - b);
const percentile = (p) => ordered[Math.ceil(p * ordered.length) - 1] ?? null;
await writeFile(outputPath, `${JSON.stringify({
  dataset: legacy.dataset, startedAt: record.runStartedAt,
  sourceSha256: {
    raw: hash(rawBytes), dataset: hash(datasetBytes),
    scorer: hash(await readFile(new URL('./score.mjs', import.meta.url))),
  },
  legacy: legacy.byModality.image,
  ocr: ocr.byModality.image, cases: { legacy: legacy.cases, ocr: ocr.cases },
  latency: { observed: ordered.length, medianNearestRank: percentile(0.5), p95NearestRank: percentile(0.95), cases: latency },
}, null, 2)}\n`);
