import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const directory = process.argv[2];
if (!directory) throw new Error('Supply the SvelteKit static output directory.');

const workerDirectory = '_app/immutable/workers';
const workers = await readdir(join(directory, workerDirectory));
const assets = await readdir(join(directory, workerDirectory, 'assets'));

function one(matches, part) {
  if (matches.length !== 1) throw new Error(`Expected exactly one ${part}, found ${matches.length}.`);
  return matches[0];
}

const worker = one(workers.filter((name) => /^lfm\.worker-[\w-]+\.js$/.test(name)), 'model worker');
const wasm = one(assets.filter((name) => /^ort-wasm-simd-threaded\.asyncify-[\w-]+\.wasm$/.test(name)), 'ONNX WebGPU runtime');
const runtime = { worker: `${workerDirectory}/${worker}`, wasm: `${workerDirectory}/assets/${wasm}` };
await writeFile(join(directory, 'model-runtime.json'), `${JSON.stringify(runtime)}\n`);
