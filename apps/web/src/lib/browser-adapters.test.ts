import { createMaskPlan, sanitize } from '@veilmetry/privacy-core';
import { expect, it } from 'vitest';
import { createVerifiedOutput } from './browser-adapters';

it('creates a fresh text file from the verified privacy output', async () => {
  const source = { kind: 'text', text: 'Share my number 12345.' } as const;
  const plan = createMaskPlan(source, [], { identity: 0, location: 0, time: 0 }, [{
    id: 'phone', mode: 'force-protect', region: { kind: 'text', start: 16, end: 21 },
  }]);

  const output = await createVerifiedOutput(source, plan, sanitize(source, plan));
  expect(output).toMatchObject({ kind: 'text', text: 'Share my number █.' });
  expect(output.file.name).toBe('veilmetry-redacted.txt');
  expect(output.file.lastModified).toBe(0);
  expect(await output.file.text()).toBe('Share my number █.');
  await expect(createVerifiedOutput(source, plan, source)).rejects.toThrow(/output-verification/);
});
