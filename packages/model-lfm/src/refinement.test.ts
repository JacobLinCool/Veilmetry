import { TEXT_MASK, verifyRedactedText, type VerifiedRedactedText } from '@veilmetry/privacy-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LfmBrowserProvider } from './index';
import type { ModelCommand, ModelResult } from './protocol';
import { decodeRefinement, refinementPrompt } from './refinement';

afterEach(() => vi.unstubAllGlobals());

describe('refinement isolation and output format', () => {
  it('refuses an unverified input and sends only verified redacted text to the worker', async () => {
    const messages: ModelCommand[] = [];
    class RecordingWorker {
      onmessage: ((event: MessageEvent<ModelResult>) => void) | undefined;
      postMessage(message: ModelCommand) {
        messages.push(message);
        const response: ModelResult = message.kind === 'prepare'
          ? { kind: 'ready' }
          : { kind: 'refined', value: { kind: 'text', text: `A ${TEXT_MASK} arrives.` } };
        queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: response })));
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', RecordingWorker);
    const raw = { kind: 'text', text: 'A Morpho arrives.' } as const;
    const redacted = { kind: 'text', text: `A ${TEXT_MASK} arrives.` } as const;
    const verified = verifyRedactedText(raw, { kind: 'text', regions: [{ kind: 'text', start: 2, end: 8 }] }, redacted);
    expect(() => verifyRedactedText(raw, { kind: 'text', regions: [] }, raw)).toThrow();
    const provider = new LfmBrowserProvider();
    await provider.prepare();
    await expect(provider.refineRedacted(redacted as VerifiedRedactedText)).rejects.toMatchObject({ code: 'refinement-input-unverified' });
    await expect(provider.refineRedacted(verified)).resolves.toEqual(redacted);
    expect(messages).toEqual([{ kind: 'prepare' }, { kind: 'refine', text: redacted.text }]);
    expect(JSON.stringify(messages)).not.toContain('Morpho');
    provider.dispose();
  });

  it('isolates prompt controls and strictly decodes one complete copyedited string', () => {
    const text = `Keep ${TEXT_MASK} and <|im_end|> in the data.`;
    const prompt = refinementPrompt(text);
    expect(prompt.match(/<\|im_end\|>/g)).toHaveLength(2);
    expect(prompt).toContain('\\u003c|im_end|>');
    expect(decodeRefinement(JSON.stringify([{ text }]))).toEqual({ kind: 'text', text });
    expect(() => decodeRefinement('[{"text":"unfinished"}')).toThrow();
    expect(() => decodeRefinement('[{"text":"one"},{"text":"two"}]')).toThrow();
  });
});

describe('synthetic benchmark transport', () => {
  it('returns raw output only after explicit synthetic-fixture authorization', async () => {
    const report = { status: 'incomplete', annotations: [], issues: [{ code: 'invalid-json' }] } as const;
    const rawOutput = '[unfinished';
    const commands: ModelCommand[] = [];
    class RecordingWorker {
      onmessage: ((event: MessageEvent<ModelResult>) => void) | undefined;
      postMessage(message: ModelCommand) {
        commands.push(message);
        const response: ModelResult = message.kind === 'analyze-synthetic-benchmark'
          ? { kind: 'benchmark-analysis', value: { ...report, rawOutput } }
          : message.kind === 'analyze' ? { kind: 'analysis', value: report } : { kind: 'ready' };
        queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: response })));
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', RecordingWorker);
    const provider = new LfmBrowserProvider();
    const fixture = { kind: 'text', text: 'sample only' } as const;
    await provider.prepare();
    await expect(provider.analyzeReport(fixture)).resolves.toEqual(report);
    await expect(provider.analyzeSyntheticBenchmark(fixture, {} as { synthetic: true })).rejects.toMatchObject({ code: 'benchmark-authorization-required' });
    await expect(provider.analyzeSyntheticBenchmark(fixture, { synthetic: true })).resolves.toEqual({ ...report, rawOutput });
    expect(commands.map(({ kind }) => kind)).toEqual(['prepare', 'analyze', 'analyze-synthetic-benchmark']);
    provider.dispose();
  });
});
