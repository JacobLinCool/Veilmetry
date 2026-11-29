# Veilmetry Privacy Benchmark

[Methods and metrics](PROTOCOL.md) · [Dataset card](DATASET.md) · [Measured results](RESULTS.md)

The benchmark runs the production model provider on the repository's synthetic cases using local Google Chrome and WebGPU with `shader-f16`. After model preparation, it disables browser networking and records the generated text, validation results, run environment, and file hashes for each case. The report is computed from the raw JSON. Running the benchmark requires the Node.js version specified in `package.json`, the workspace packages, Chrome, and about 1.5 GB of model storage.

```bash
pnpm install --frozen-lockfile
pnpm build:core
node --test benchmark/score.test.mjs
node benchmark/run.mjs --output benchmark/results/reproduction.json
node benchmark/report.mjs benchmark/results/reproduction.json benchmark/results/reproduction-summary.json
```

The runner fetches the pinned official revision by default. If you already have the official files, pass `--model-dir <pinned-model-directory>` with the same directory layout as the model repository. The runner streams each file to verify its size and SHA-256, then copies it over loopback into isolated browser OPFS. The production provider verifies it again before loading. Choose a new file for the output path.

The runner explicitly enables capture of raw outputs for the repository's synthetic inputs. The raw result's `provenance` records how the model was downloaded and what memory measurements were available.

The paired comparison uses tilted, high-resolution documents to evaluate the two browser pipelines. [OCR comparison protocol and results](OCR-COMPARISON.md)
