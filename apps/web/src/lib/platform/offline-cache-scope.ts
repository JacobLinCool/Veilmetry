export const clearOfflineMessage = 'veilmetry:clear-offline';

export function offlineCachePrefix(base: string): string {
  return `veilmetry-app:${base}:`;
}
