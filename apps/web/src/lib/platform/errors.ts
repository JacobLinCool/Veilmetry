type PlatformErrorCode =
  | 'image-type' | 'image-empty' | 'image-byte-limit' | 'image-decode-jpeg' | 'image-decode' | 'image-pixel-limit'
  | 'clipboard-unavailable' | 'clipboard-permission' | 'clipboard-empty' | 'canvas-unavailable' | 'image-encoding'
  | 'output-verification' | 'clipboard-format' | 'share-format';

export class PlatformError extends Error {
  readonly limit?: { kind: 'bytes' | 'pixels'; value: number };

  constructor(readonly code: PlatformErrorCode, options?: ErrorOptions & { limit?: PlatformError['limit'] }) {
    super(code, options);
    this.name = 'PlatformError';
    this.limit = options?.limit;
  }
}
