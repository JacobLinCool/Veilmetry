import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const benchmarkDirectory = dirname(fileURLToPath(import.meta.url));
const repository = dirname(benchmarkDirectory);
const defaultDataset = join(benchmarkDirectory, 'fixtures', 'dataset.json');
const { values } = parseArgs({ options: {
  'model-dir': { type: 'string' }, output: { type: 'string' }, dataset: { type: 'string' },
  'compare-images': { type: 'boolean' },
} });
const modelDirectory = values['model-dir'] ? resolve(values['model-dir']) : undefined;
const suffix = new Date().toISOString().replaceAll(':', '-');
const output = resolve(values.output ?? join(benchmarkDirectory, 'results', `webgpu-${suffix}.json`));
const recordDirectory = dirname(output);
const datasetPath = resolve(values.dataset ?? defaultDataset);
const fixtureDirectory = dirname(datasetPath);
const dataset = JSON.parse(await readFile(datasetPath, 'utf8'));
const compareImages = values['compare-images'] ?? false;
if (compareImages && dataset.cases.some((fixture) => fixture.kind !== 'image')) {
  throw new Error('Paired comparison expects an image-only dataset.');
}
const version = JSON.parse(await readFile(join(repository, 'packages/model-lfm/package.json'), 'utf8'));
const require = createRequire(join(repository, 'apps/web/package.json'));
const { build } = await import(require.resolve('vite'));
const buildDirectory = await mkdtemp(join(tmpdir(), 'veilmetry-synthetic-build-'));

const mediaTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png',
};

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function fingerprints() {
  const roots = ['packages/model-lfm/src', 'packages/privacy-core/src', 'benchmark/fixtures'];
  const members = await Promise.all(roots.map(async (path) => {
    const entries = await readdir(join(repository, path), { withFileTypes: true, recursive: true });
    return entries.filter((entry) => entry.isFile()).map(({ parentPath, name }) => relative(repository, join(parentPath, name)));
  }));
  const names = new Set(['benchmark/browser.ts', 'benchmark/index.html', 'benchmark/run.mjs', 'pnpm-lock.yaml',
    relative(repository, datasetPath), ...members.flat(),
    ...dataset.cases.filter(({ kind }) => kind === 'image').map(({ image }) => relative(repository, resolve(fixtureDirectory, image)))]);
  return Object.fromEntries(await Promise.all([...names].sort().map(async (path) => [path, await fileHash(join(repository, path))])));
}

async function serveFile(response, path) {
  const entry = await stat(path);
  if (!entry.isFile()) return response.writeHead(404).end();
  response.writeHead(200, {
    'Content-Type': mediaTypes[extname(path)] ?? 'application/octet-stream',
    'Content-Length': entry.size,
    'Cache-Control': 'no-store',
  });
  const stream = createReadStream(path);
  stream.once('error', () => response.destroy());
  response.once('close', () => stream.destroy());
  stream.pipe(response);
}

const assetPrefix = '/__model_fixture/';
let exactModelFiles = new Set();
const server = createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (request.method !== 'GET') return response.writeHead(405).end();
  let file;
  if (pathname.startsWith(assetPrefix)) {
    const modelPath = pathname.slice(assetPrefix.length);
    if (!modelDirectory || !exactModelFiles.has(modelPath)) return response.writeHead(404).end();
    file = join(modelDirectory, modelPath);
  } else {
    file = resolve(buildDirectory, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!file.startsWith(`${buildDirectory}${sep}`)) return response.writeHead(404).end();
  }
  void serveFile(response, file).catch(() => response.writeHead(404).end());
});

async function listen() {
  await new Promise((ready, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ready);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function writeRecord(record) {
  const partial = `${output}.partial`;
  await writeFile(partial, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  await rename(partial, output);
}

let browser;
try {
  const sourceDigests = await fingerprints();
  await build({
    configFile: false, root: benchmarkDirectory, publicDir: false,
    build: { outDir: buildDirectory, emptyOutDir: true }, worker: { format: 'es' }, logLevel: 'warn',
  });
  const url = await listen();
  browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  const externalRequests = { preparation: [], inference: [] };
  let inference = false;
  context.on('request', (request) => {
    const { origin } = new URL(request.url());
    if (origin === url) return;
    const requests = inference ? externalRequests.inference : externalRequests.preparation;
    requests.push({ origin, method: request.method() });
  });
  await page.goto(url);
  await page.waitForFunction(() => !!globalThis.veilmetryBenchmark);
  const manifest = await page.evaluate(() => globalThis.veilmetryBenchmark.manifest);
  const browserEnvironment = await page.evaluate(() => globalThis.veilmetryBenchmark.environment());
  if (!browserEnvironment.gpu?.shaderF16 || browserEnvironment.gpu.isFallbackAdapter !== false) {
    throw new Error('This benchmark requires a non-fallback WebGPU adapter with shader-f16.');
  }
  exactModelFiles = new Set(Object.keys(manifest.assets));
  if (modelDirectory) {
    for (const [path, expected] of Object.entries(manifest.assets)) {
      const file = join(modelDirectory, path);
      if ((await stat(file)).size !== expected.bytes || await fileHash(file) !== expected.sha256) {
        throw new Error(`Pinned model manifest mismatch: ${path}`);
      }
    }
  }
  const record = {
    schemaVersion: 1, runStartedAt: new Date().toISOString(), complete: false,
    provenance: {
      environment: {
        browserVersion: browser.version(), browser: browserEnvironment,
        host: { platform: platform(), release: release(), architecture: arch(), cpuModel: cpus()[0]?.model, memoryBytes: totalmem(), nodeVersion: process.version },
      },
      model: { ...manifest, onnxRuntimeWeb: version.dependencies['onnxruntime-web'], backend: 'webgpu', inferenceOffline: true,
        ...(compareImages && { ocrBackend: 'wasm', ocrThreads: 1, comparisonOrder: 'legacy-first on odd fixture positions; OCR-first on even fixture positions' }),
        source: modelDirectory ? 'verified loopback model files, seeded into OPFS before prepare' : 'official pinned Hugging Face files' },
      dataset: { name: dataset.name, version: dataset.version, cases: dataset.cases.length },
      sha256: sourceDigests, externalRequests,
    },
    cases: [],
    ...(compareImages && { paired: { ocr: [] } }),
  };
  await mkdir(recordDirectory, { recursive: true });
  await writeFile(output, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  record.preparation = await page.evaluate((seed) => globalThis.veilmetryBenchmark.prepare(seed), Boolean(modelDirectory));
  await context.setOffline(true);
  inference = true;

  for (const [index, fixture] of dataset.cases.entries()) {
    const input = fixture.kind === 'text' ? { kind: 'text', text: fixture.text } : {
      kind: 'image', width: fixture.width, height: fixture.height,
      png: (await readFile(join(fixtureDirectory, fixture.image))).toString('base64'),
    };
    const modes = !compareImages ? ['legacy'] : index % 2 === 0 ? ['legacy', 'ocr'] : ['ocr', 'legacy'];
    for (const mode of modes) {
      const result = await page.evaluate(({ input, mode }) => globalThis.veilmetryBenchmark.analyze(input, mode), { input, mode });
      const attempts = mode === 'ocr' ? record.paired.ocr : record.cases;
      attempts.push({ id: fixture.id, ...result });
      await writeRecord(record);
      const ocr = result.ocr?.recognition;
      console.log(`${fixture.id} ${mode} ${result.status} ${Math.round(result.elapsedMs)} ms${ocr ? ` (OCR ${Math.round(ocr.timings.totalMs)} ms)` : ''}`);
    }
  }
  record.runFinishedAt = new Date().toISOString();
  if (JSON.stringify(await fingerprints()) !== JSON.stringify(sourceDigests)) {
    throw new Error('Model, benchmark or dataset files changed during the run. Rerun against a stable tree.');
  }
  record.complete = true;
  await writeRecord(record);
  console.log(output);
} finally {
  await browser?.close();
  server.close();
  await rm(buildDirectory, { recursive: true, force: true });
}
