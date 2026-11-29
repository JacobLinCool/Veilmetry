import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PrivacyAnalyzer, createMaskPlan, sanitize, verify, verifyRedactedText,
  isVerifiedRedactedText, reviewTextRefinement,
} from '@veilmetry/privacy-core';

test('the public package analyzes and masks text and pixels in Node alone', async () => {
  for (const name of ['window', 'document', 'Worker', 'indexedDB', 'OffscreenCanvas']) {
    assert.equal(typeof globalThis[name], 'undefined');
  }
  const source = { kind: 'text', text: 'Meet Lin at noon.' };
  const region = { kind: 'text', start: 5, end: 8 };
  const provider = new PrivacyAnalyzer({ id: 'deterministic-fixture', async analyze() {
    return [{ id: 'name', region, minimumDisclosure: { identity: 2 } }];
  } });
  const annotations = await provider.analyze(source);
  const policy = { identity: 2, location: 0, time: 0 };
  const plan = createMaskPlan(source, annotations, policy);
  const output = sanitize(source, plan);
  assert.equal(output.text, 'Meet █ at noon.');
  assert.equal(verify(source, plan, output), true);

  const image = { kind: 'image', width: 2, height: 1, rgba: new Uint8ClampedArray([7, 8, 9, 10, 11, 12, 13, 14]) };
  const imagePlan = createMaskPlan(image, [], policy, [{
    id: 'pixel', region: { kind: 'image', x: 0, y: 0, width: 1, height: 1 }, mode: 'force-protect',
  }]);
  const result = sanitize(image, imagePlan);
  assert.deepEqual([...result.rgba], [0, 0, 0, 255, 11, 12, 13, 14]);
  assert.equal(verify(image, imagePlan, result), true);
});

test('only the verifier mints refinement input and the local guard rejects reconstructed text', () => {
  const source = { kind: 'text', text: 'Email Alex Chen at noon.' };
  const plan = { kind: 'text', regions: [{ kind: 'text', start: 6, end: 15 }] };
  const redacted = sanitize(source, plan);
  const verified = verifyRedactedText(source, plan, redacted);
  assert.deepEqual(Object.keys(verified), ['kind', 'text']);
  assert.equal(Object.isFrozen(verified), true);
  assert.equal(isVerifiedRedactedText({ ...verified }), false);
  assert.equal(isVerifiedRedactedText(source), false);
  assert.equal(isVerifiedRedactedText(verified), true);
  assert.throws(() => verifyRedactedText(source, plan, source));
  assert.throws(() => verifyRedactedText(source, { kind: 'text', regions: [] }, source));
  const repeated = { kind: 'text', text: 'Alex and Alex' };
  const singleOccurrence = { kind: 'text', regions: [{ kind: 'text', start: 0, end: 4 }] };
  assert.throws(() => verifyRedactedText(repeated, singleOccurrence, sanitize(repeated, singleOccurrence)));

  const review = (text) => reviewTextRefinement(source, plan, verified, { kind: 'text', text });
  assert.deepEqual(review('Contact █ around noon.'), { accepted: true });
  assert.deepEqual(review('Contact the guest.'), { accepted: false, reason: 'mask-count' });
  assert.deepEqual(review('Contact █ or ＡＬＥＸ.'), { accepted: false, reason: 'concealed-text' });
  assert.deepEqual(review('Contact █ or A\u200blex Chen.'), { accepted: false, reason: 'concealed-text' });
  assert.throws(() => reviewTextRefinement(source, plan, { ...verified }, redacted));
});
