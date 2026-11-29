import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { ModelError } from './errors';

export interface AssetIntegrity {
  readonly bytes: number;
  readonly sha256: string;
}

class AssetIntegrityError extends ModelError {}

export function verifyAssetStream(
  expected: AssetIntegrity,
  name: string,
  onProgress: (bytes: number) => void,
): TransformStream<Uint8Array, Uint8Array> {
  const digest = sha256.create();
  let received = 0;
  return new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > expected.bytes) throw new AssetIntegrityError('asset-size-exceeded', { file: name });
      digest.update(chunk);
      onProgress(received);
      controller.enqueue(chunk);
    },
    flush() {
      if (received !== expected.bytes) throw new AssetIntegrityError('asset-download-incomplete', { file: name });
      if (bytesToHex(digest.digest()) !== expected.sha256) {
        throw new AssetIntegrityError('asset-integrity-failed', { file: name });
      }
    },
  });
}

export async function matchesAsset(
  blob: Blob,
  expected: AssetIntegrity,
  name: string,
  onProgress: (bytes: number) => void,
): Promise<boolean> {
  if (blob.size !== expected.bytes) return false;
  try {
    await blob.stream().pipeThrough(verifyAssetStream(expected, name, onProgress)).pipeTo(new WritableStream());
    return true;
  } catch (error) {
    if (error instanceof AssetIntegrityError) return false;
    throw error;
  }
}
