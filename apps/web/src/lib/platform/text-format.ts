// Cf covers invisible formatting such as bidirectional overrides, zero-width joiners and BOMs.
// Preserve ordinary tabs and newlines so normalization remains an explicit, narrowly scoped edit.
const invisibleFormatting = /[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu;

export function countInvisibleFormatting(text: string): number {
  let count = 0;
  for (const _match of text.matchAll(invisibleFormatting)) count += 1;
  return count;
}

export function removeInvisibleFormatting(text: string): string {
  return text.replace(invisibleFormatting, '');
}
