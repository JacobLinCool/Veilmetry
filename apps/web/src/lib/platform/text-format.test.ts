import { expect, it } from 'vitest';
import { countInvisibleFormatting, removeInvisibleFormatting } from './text-format';

it('finds hidden format controls and leaves ordinary text, Unicode combining marks and whitespace intact', () => {
  const text = '\ufeffte\u202est\u200d\u0000\n\t中文 e\u0301 🙂';
  expect(countInvisibleFormatting(text)).toBe(4);
  expect(removeInvisibleFormatting(text)).toBe('test\n\t中文 e\u0301 🙂');
  expect(countInvisibleFormatting('test\n\t中文 e\u0301 🙂')).toBe(0);
});
