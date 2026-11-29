import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { scoreRun } from './score.mjs';

const [, , input, output] = process.argv;
if (!input || !output) throw new Error('Usage: node benchmark/report.mjs <raw.json> <summary.json>');

const source = new URL('./fixtures/dataset.json', import.meta.url);
const datasetBytes = await readFile(source);
const dataset = JSON.parse(datasetBytes);
const rawBytes = await readFile(input);
const record = JSON.parse(rawBytes);
const expected = record.provenance.sha256['benchmark/fixtures/dataset.json'];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
if (sha256(datasetBytes) !== expected) throw new Error('Dataset hash does not match the recorded run.');
for (const fixture of dataset.cases.filter(({ kind }) => kind === 'image')) {
  const file = new URL(`./fixtures/${fixture.image}`, import.meta.url);
  if (sha256(await readFile(file)) !== record.provenance.sha256[`benchmark/fixtures/${fixture.image}`]) {
    throw new Error(`Image hash does not match the recorded run: ${fixture.image}`);
  }
}
const summary = scoreRun(dataset, record);
const evidence = { rawSha256: sha256(rawBytes), scorerSha256: sha256(await readFile(new URL('./score.mjs', import.meta.url))) };
await writeFile(output, `${JSON.stringify({ evidence, ...summary }, null, 2)}\n`, { flag: 'wx' });
