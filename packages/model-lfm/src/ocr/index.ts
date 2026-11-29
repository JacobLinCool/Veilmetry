import { ModelError } from '../errors';
import type { ImageInput } from '@veilmetry/privacy-core';
import * as ort from 'onnxruntime-web/webgpu';
import { parse } from 'yaml';
import { OCR_ASSETS } from './assets';
import { detectText } from './detection';
import { cropGeometry } from './geometry';
import { detectionInput, recognitionInput } from './preprocess';
import { buildOcrLine, decodeCtc, type OcrLine } from './recognition';

export type { OcrGlyph, OcrLine } from './recognition';
export { ocrSpanRegion } from './recognition';
export { orderOcrLines } from './reading-order';

export interface OcrRecognition {
  readonly backend: 'wasm';
  readonly lines: readonly OcrLine[];
  readonly skippedLines: number;
  readonly timings: {
    readonly detectMs: number;
    readonly recognizeMs: number;
    readonly postprocessMs: number;
    readonly totalMs: number;
  };
}

const OCR_CLASS_COUNT = 18_710;
const MAX_RECOGNIZED_LINES = 128;

function readDictionary(text: string): readonly string[] {
  // PaddleX CTCLabelDecode adds class 0 (blank) and an explicit last space character.
  const config = parse(text) as { PostProcess?: { name?: unknown; character_dict?: unknown } } | null;
  const dict = config?.PostProcess?.character_dict;
  if (config?.PostProcess?.name !== 'CTCLabelDecode' || !Array.isArray(dict)
    || dict.length + 2 !== OCR_CLASS_COUNT || !dict.every((symbol) => typeof symbol === 'string' && symbol.length > 0)) {
    throw new ModelError('ocr-dictionary-invalid');
  }
  return ['', ...dict, ' '];
}

export class PpOcrV6Small {
  private constructor(
    private readonly detector: ort.InferenceSession,
    private readonly recognizer: ort.InferenceSession,
    private readonly dictionary: readonly string[],
  ) {}

  static async prepare(files: ReadonlyMap<string, File>): Promise<PpOcrV6Small> {
    const get = (name: keyof typeof OCR_ASSETS) => {
      const file = files.get(name);
      if (!file) throw new ModelError('asset-missing', { file: name });
      return file;
    };
    const dictionary = readDictionary(await get('ocr-rec.yml').text());
    // Both official OCR graphs run on the local ONNX WebAssembly EP in the same worker/runtime.
    const detector = await createSession(get('ocr-det.onnx'));
    try {
      const recognizer = await createSession(get('ocr-rec.onnx'));
      return new PpOcrV6Small(detector, recognizer, dictionary);
    } catch (error) {
      await detector.release();
      throw error;
    }
  }

  async recognize(input: ImageInput): Promise<OcrRecognition> {
    const started = performance.now();
    const detInput = detectionInput(input);
    const map = await infer(this.detector, detInput);
    const detectMs = performance.now() - started;
    const postStarted = performance.now();
    let detected: ReturnType<typeof detectText>;
    try {
      const [batch, channels, height, width] = map.dims;
      if (map.dims.length !== 4 || batch !== 1 || channels !== 1 || !height || !width || !(map.data instanceof Float32Array)) {
        throw new ModelError('ocr-detection-output-invalid');
      }
      detected = detectText(map.data, width, height, input.width, input.height);
    } finally {
      map.dispose();
    }
    let postprocessMs = performance.now() - postStarted;
    let recognizeMs = 0;
    const lines: OcrLine[] = [];
    let skippedLines = Math.max(0, detected.detections.length - MAX_RECOGNIZED_LINES) + Number(detected.limitHit);
    for (const detection of detected.detections.slice(0, MAX_RECOGNIZED_LINES)) {
      const recognitionStarted = performance.now();
      const crop = cropGeometry(detection.region);
      const prepared = recognitionInput(input, crop);
      const prediction = await infer(this.recognizer, prepared);
      recognizeMs += performance.now() - recognitionStarted;
      const decodeStarted = performance.now();
      try {
        const [batch, steps, classes] = prediction.dims;
        if (prediction.dims.length !== 3 || batch !== 1 || !steps || classes !== OCR_CLASS_COUNT
          || !(prediction.data instanceof Float32Array)) {
          throw new ModelError('ocr-recognition-output-invalid');
        }
        const tokens = decodeCtc(prediction.data, steps, this.dictionary);
        const line = buildOcrLine(detection, crop, tokens, steps, prepared.width, prepared.contentWidth, prepared.columns);
        if (line) lines.push(line);
        else skippedLines += 1;
      } finally {
        prediction.dispose();
      }
      postprocessMs += performance.now() - decodeStarted;
    }
    return { backend: 'wasm', lines, skippedLines,
      timings: { detectMs, recognizeMs, postprocessMs, totalMs: performance.now() - started } };
  }

  async release(): Promise<void> {
    try {
      await this.recognizer.release();
    } finally {
      await this.detector.release();
    }
  }
}

async function createSession(file: File): Promise<ort.InferenceSession> {
  return ort.InferenceSession.create(await file.arrayBuffer(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

async function infer(session: ort.InferenceSession, input: { data: Float32Array; width: number; height: number }): Promise<ort.Tensor> {
  const tensor = new ort.Tensor('float32', input.data, [1, 3, input.height, input.width]);
  try {
    const outputs = await session.run({ x: tensor }, ['fetch_name_0']);
    const output = outputs.fetch_name_0;
    if (!output) throw new ModelError('ocr-output-missing');
    return output;
  } finally {
    tensor.dispose();
  }
}
