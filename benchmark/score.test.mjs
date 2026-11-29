import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validateAnnotations } from '../packages/privacy-core/dist/index.js';
import { intersectionOverUnion, matchRegions, scoreMaskUnits } from './score.mjs';

const text = (start, end) => ({ kind: 'text', start, end });
const image = (x, y, width, height) => ({ kind: 'image', x, y, width, height });
const quad = (...points) => ({ kind: 'image-quad', points: points.map(([x, y]) => ({ x, y })) });
const label = (id, region, level = 1) => ({ id, region, minimumDisclosure: { identity: level } });
const policy = { identity: 4, location: 4, time: 4 };

test('IoU uses half-open native coordinate geometry', () => {
  assert.equal(intersectionOverUnion(text(0, 4), text(2, 6)), 1 / 3);
  assert.equal(intersectionOverUnion(image(0, 0, 2, 2), image(2, 0, 2, 2)), 0);
  assert.equal(intersectionOverUnion(image(0, 0, 3, 2), image(1, 0, 3, 2)), 0.5);
});

test('quad IoU counts covered pixels in native coordinates for both detector shapes', () => {
  const dimensions = { width: 6, height: 4 };
  const diamond = quad([2, 0], [4, 2], [2, 4], [0, 2]);
  const shifted = quad([3, 0], [5, 2], [3, 4], [1, 2]);
  const box = image(0, 0, 4, 4);

  // The diamond covers 2 + 4 + 4 + 2 pixels. Shifting it one pixel leaves 8 in common.
  assert.equal(intersectionOverUnion(diamond, diamond, dimensions), 1);
  assert.equal(intersectionOverUnion(diamond, box, dimensions), 12 / 16);
  assert.equal(intersectionOverUnion(box, diamond, dimensions), 12 / 16);
  assert.equal(intersectionOverUnion(diamond, shifted, dimensions), 8 / 16);
  assert.equal(intersectionOverUnion(diamond, image(0, 0, 1, 1), dimensions), 0);
  assert.equal(matchRegions([label('diamond', diamond)], [label('shifted', shifted)], 'identity', 0.5, dimensions).truePositive, 1);
});

test('matching maximizes single-use valid pairs and separates categories', () => {
  const gold = [label('first', text(0, 10)), label('second', text(5, 15))];
  const predictions = [label('ambiguous', text(2, 13), 2), label('only-first', text(0, 9))];
  assert.deepEqual(matchRegions(gold, predictions, 'identity', 0.5), {
    truePositive: 2, falsePositive: 0, falseNegative: 0,
    pairs: [
      { goldId: 'first', predictionId: 'only-first', absoluteLevelError: 0 },
      { goldId: 'second', predictionId: 'ambiguous', absoluteLevelError: 1 },
    ],
  });
  assert.equal(matchRegions(gold, predictions, 'identity', 1).truePositive, 0);
  assert.equal(matchRegions(gold, predictions, 'location', 0.5).truePositive, 0);
});

test('leakage and over-redaction count union units rather than annotation overlaps', () => {
  assert.deepEqual(scoreMaskUnits({ kind: 'text', text: '0123456789' }, [label('a', text(0, 5)), label('b', text(2, 7))],
    [label('p', text(4, 9))], policy), {
    goldUnits: 7, predictedUnits: 5, totalUnits: 10, leakedUnits: 4, overRedactedUnits: 2,
  });
  const input = { kind: 'image', width: 4, height: 3, rgba: new Uint8ClampedArray(48) };
  assert.deepEqual(scoreMaskUnits(input, [label('a', image(0, 0, 2, 2)), label('b', image(1, 0, 2, 2))],
    [label('p', image(2, 0, 2, 2))], policy), {
    goldUnits: 6, predictedUnits: 4, totalUnits: 12, leakedUnits: 4, overRedactedUnits: 2,
  });
});

test('every frozen reference annotation passes the same Core geometry and threshold validation', async () => {
  const dataset = JSON.parse(await readFile(new URL('./fixtures/dataset.json', import.meta.url), 'utf8'));
  assert.equal(new Set(dataset.cases.map(({ id }) => id)).size, dataset.cases.length);
  for (const fixture of dataset.cases) {
    const input = fixture.kind === 'text' ? { kind: 'text', text: fixture.text } : {
      kind: 'image', width: fixture.width, height: fixture.height,
      rgba: new Uint8ClampedArray(fixture.width * fixture.height * 4),
    };
    assert.deepEqual(validateAnnotations(input, fixture.annotations), fixture.annotations, fixture.id);
  }
});

test('tilted gold annotations validate in the dimensions of the frozen source PNGs', async () => {
  const directory = new URL('./fixtures/tilted/', import.meta.url);
  const dataset = JSON.parse(await readFile(new URL('dataset.json', directory), 'utf8'));
  assert.equal(new Set(dataset.cases.map(({ id }) => id)).size, dataset.cases.length);
  assert.ok(dataset.cases.some(({ annotations }) => annotations.length > 0));
  assert.ok(dataset.cases.some(({ annotations, tags }) => annotations.length === 0 && tags.includes('no-sensitive')));

  for (const fixture of dataset.cases) {
    const png = await readFile(new URL(fixture.image, directory));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', fixture.id);
    assert.equal(png.subarray(12, 16).toString(), 'IHDR', fixture.id);
    assert.equal(png.readUInt32BE(16), fixture.width, fixture.id);
    assert.equal(png.readUInt32BE(20), fixture.height, fixture.id);
    assert.equal(fixture.kind, 'image', fixture.id);
    assert.ok(fixture.annotations.every(({ region }) => region.kind === 'image-quad'), fixture.id);
    const input = {
      kind: 'image', width: fixture.width, height: fixture.height,
      rgba: new Uint8ClampedArray(fixture.width * fixture.height * 4),
    };
    assert.deepEqual(validateAnnotations(input, fixture.annotations), fixture.annotations, fixture.id);
  }
});
