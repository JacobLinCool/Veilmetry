import { describe, expect, it } from 'vitest';
import { matchesAsset, verifyAssetStream } from './integrity';

const abc = { bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' };
const encode = new TextEncoder();

describe('pinned model asset integrity', () => {
  it('verifies cached blobs and rejects equal-size corruption', async () => {
    const progress: number[] = [];
    expect(await matchesAsset(new Blob(['ab', 'c']), abc, 'model', (bytes) => progress.push(bytes))).toBe(true);
    expect(progress.at(-1)).toBe(3);
    expect(await matchesAsset(new Blob(['abd']), abc, 'model', () => {})).toBe(false);
    expect(await matchesAsset(new Blob(['ab']), abc, 'model', () => {})).toBe(false);
  });

  it('validates all streamed chunks before closing the download sink', async () => {
    const chunks = (last: string) => new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode.encode('a'));
        controller.enqueue(encode.encode('b'));
        controller.enqueue(encode.encode(last));
        controller.close();
      },
    });
    let committed = false;
    let aborted = false;
    const sink = () => new WritableStream<Uint8Array>({
      close() { committed = true; },
      abort() { aborted = true; },
    });
    await expect(chunks('d').pipeThrough(verifyAssetStream(abc, 'model', () => {})).pipeTo(sink())).rejects.toMatchObject({
      code: 'asset-integrity-failed', params: { file: 'model' },
    });
    expect(committed).toBe(false);
    expect(aborted).toBe(true);
    await chunks('c').pipeThrough(verifyAssetStream(abc, 'model', () => {})).pipeTo(sink());
    expect(committed).toBe(true);
  });
});
