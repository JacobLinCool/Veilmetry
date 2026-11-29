import { ModelError } from './errors';
import { Tokenizer } from '@huggingface/tokenizers';
import type { PrivacyInput, TextInput } from '@veilmetry/privacy-core';
import * as ort from 'onnxruntime-web/webgpu';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { buildPrompt, completeAnnotationArray, lfmAnnotationTool, type PromptMode } from './annotations';
import type { AssetPath } from './assets';
import { preprocessImage, type ImageProcessorConfig } from './image';
import type { LfmSyntheticBenchmarkReport, ModelProgress } from './protocol';
import { decodeRefinement, refinementPrompt } from './refinement';

const PREFILL_CHUNK = 1_024;
const MAX_PROMPT_TOKENS = 8_192;
const MAX_NEW_TOKENS = 1_024;

type Session = ort.InferenceSession;
type Tensor = ort.Tensor;
type TensorMap = Record<string, Tensor>;

interface ModelConfig {
  eos_token_id: number;
  image_token_id: number;
  text_config: {
    conv_L_cache: number;
    head_dim: number;
    hidden_size: number;
    layer_types: readonly ('conv' | 'full_attention' | 'sliding_attention')[];
    num_key_value_heads: number;
    vocab_size: number;
  };
}

interface CacheSlot {
  input: string;
  output: string;
  dims: number[];
}

export async function loadRuntime(adapter: GPUAdapter, files: ReadonlyMap<AssetPath, File>,
  report: (progress: ModelProgress) => void): Promise<LfmRuntime> {
  const file = (path: AssetPath): File => {
    const asset = files.get(path);
    if (!asset) throw new ModelError('asset-missing', { file: path });
    return asset;
  };
  const readJson = async <T>(path: AssetPath): Promise<T> => JSON.parse(await file(path).text()) as T;
  report({ phase: 'load', loaded: 0, total: 4 });
  const config = await readJson<ModelConfig>('config.json');
  const { image_processor: processor } = await readJson<{ image_processor: ImageProcessorConfig }>('processor_config.json');
  const tokenizer = new Tokenizer(await readJson<object>('tokenizer.json'), await readJson<object>('tokenizer_config.json'));
  report({ phase: 'load', loaded: 1, total: 4 });

  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.origin).href };
  ort.env.webgpu.adapter = adapter;

  const create = async (
    name: 'decoder_q4f16' | 'vision_encoder_q8',
    preferredOutputLocation?: Record<string, 'gpu-buffer'>,
  ): Promise<Session> => {
    const executionProvider = { name: 'webgpu', enableMatmulFp32Accumulation: true } as const;
    return ort.InferenceSession.create(await file(`onnx/${name}.onnx`).arrayBuffer(), {
      executionProviders: [executionProvider],
      graphOptimizationLevel: 'all',
      // External-data path must match the exact string stored in the graph.
      externalData: [{ path: `${name}.onnx_data`, data: file(`onnx/${name}.onnx_data`) }],
      ...(preferredOutputLocation && { preferredOutputLocation }),
    });
  };

  const cacheSlots = buildCacheSlots(config);
  const vision = await create('vision_encoder_q8');
  report({ phase: 'load', loaded: 2, total: 4 });
  let decoder: Session | undefined;
  try {
    const onGpu = Object.fromEntries(cacheSlots.map(({ output }) => [output, 'gpu-buffer'] as const));
    decoder = await create('decoder_q4f16', onGpu);
    for (const { input, output } of cacheSlots) {
      if (!decoder.inputNames.includes(input) || !decoder.outputNames.includes(output)) {
        throw new ModelError('model-contract-invalid');
      }
    }
    report({ phase: 'load', loaded: 3, total: 4 });
    return new LfmRuntime(config, processor, tokenizer, vision, decoder, cacheSlots);
  } catch (error) {
    await decoder?.release();
    await vision.release();
    throw error;
  }
}

function buildCacheSlots({ text_config: config }: ModelConfig): CacheSlot[] {
  return config.layer_types.flatMap((layer, index): CacheSlot[] => {
    if (layer === 'conv') {
      return [{ input: `past_conv.${index}`, output: `present_conv.${index}`, dims: [1, config.hidden_size, config.conv_L_cache] }];
    }
    return ['key', 'value'].map((name) => ({
      input: `past_key_values.${index}.${name}`,
      output: `present.${index}.${name}`,
      dims: [1, config.num_key_value_heads, 0, config.head_dim],
    }));
  });
}

class LfmRuntime {
  constructor(
    private readonly config: ModelConfig,
    private readonly processor: ImageProcessorConfig,
    private readonly tokenizer: Tokenizer,
    private readonly vision: Session,
    private readonly decoder: Session,
    private readonly cacheSlots: readonly CacheSlot[],
  ) {}

  async dispose(): Promise<void> {
    try {
      await this.decoder.release();
    } finally {
      await this.vision.release();
    }
  }

  async analyze(input: PrivacyInput, report: (progress: ModelProgress) => void,
    mode: PromptMode = 'legacy'): Promise<LfmSyntheticBenchmarkReport> {
    report({ phase: 'preprocess', loaded: 0 });
    const prefix = mode === 'ocr-text' ? '[' : '';
    const prompt = this.tokenizer.encode(buildPrompt(input, mode) + prefix, { add_special_tokens: false }).ids;
    const imageToken = this.config.image_token_id;
    const placeholderCount = prompt.filter((token) => token === imageToken).length;
    if (placeholderCount !== (input.kind === 'image' ? 1 : 0)) {
      throw new ModelError('image-features-invalid');
    }
    const hidden = this.config.text_config.hidden_size;
    let imageValues: Float32Array = new Float32Array();
    let imageTokenCount = 0;
    const features = input.kind === 'image' ? await this.#encodeImage(input) : undefined;
    try {
      if (features) {
        if (features.dims.length !== 2 || features.type !== 'float32' || features.dims[1] !== hidden) {
          throw new ModelError('image-features-invalid');
        }
        const count = features.dims[0]!;
        if (count < 1 || !(features.data instanceof Float32Array)) throw new ModelError('image-features-invalid');
        imageValues = features.data;
        imageTokenCount = count;
      }
      const ids = prompt.flatMap((token) => token === imageToken ? Array<number>(imageTokenCount).fill(imageToken) : [token]);
      if (ids.length > MAX_PROMPT_TOKENS) throw new ModelError('input-too-long');
      const { output, capped } = await this.#generate(ids, imageValues, imageTokenCount, report, prefix);
      report({ phase: 'validate', loaded: 0 });
      return { ...lfmAnnotationTool.run({ input, output, capped, mode }), rawOutput: output };
    } finally {
      features?.dispose();
    }
  }

  async refineRedacted(text: string, report: (progress: ModelProgress) => void): Promise<TextInput> {
    report({ phase: 'preprocess', loaded: 0 });
    const ids = this.tokenizer.encode(refinementPrompt(text), { add_special_tokens: false }).ids;
    if (ids.length > MAX_PROMPT_TOKENS || ids.includes(this.config.image_token_id)) {
      throw new ModelError('refinement-input-too-long');
    }
    const { output, capped } = await this.#generate(ids, new Float32Array(), 0, report);
    if (capped) throw new ModelError('refinement-output-limit');
    report({ phase: 'validate', loaded: 0 });
    return decodeRefinement(output);
  }

  async #encodeImage(input: Extract<PrivacyInput, { kind: 'image' }>): Promise<Tensor> {
    const { data, dims } = preprocessImage(input, this.processor);
    const pixels = new ort.Tensor('float32', data, dims);
    try {
      const result = await this.vision.run({ pixel_values: pixels }, ['image_features']);
      return result.image_features!;
    } finally {
      pixels.dispose();
    }
  }

  async #generate(
    ids: number[], imageValues: Float32Array, imageTokenCount: number, report: (progress: ModelProgress) => void, prefix = '',
  ): Promise<{ output: string; capped: boolean }> {
    const hidden = this.config.text_config.hidden_size;
    const imageToken = this.config.image_token_id;
    const videoFeatures = new ort.Tensor('float32', new Float32Array(), [0, hidden]);
    const keep = int64([1], [1]);
    const outputNames = ['logits', ...this.cacheSlots.map(({ output }) => output)];
    // Each call starts at position zero with new empty caches. Only graph sessions and weights are shared.
    let cache: TensorMap = Object.fromEntries(this.cacheSlots.map(({ input, dims }) => [
      input, new ort.Tensor('float16', new Uint16Array(dims.reduce((size, dim) => size * dim, 1)), dims),
    ]));
    let past = 0;
    let imageOffset = 0;

    const step = async (nextIds: number[], imageCount: number): Promise<number> => {
      const inputIds = int64(nextIds, [1, nextIds.length]);
      const attentionMask = new ort.Tensor('int64', new BigInt64Array(past + nextIds.length).fill(1n), [1, past + nextIds.length]);
      const positionIds = int64(Array.from({ length: nextIds.length }, (_, position) => past + position), [1, nextIds.length]);
      const slice = imageValues.subarray(imageOffset * hidden, (imageOffset + imageCount) * hidden);
      const imageFeatures = new ort.Tensor('float32', slice, [imageCount, hidden]);
      try {
        const outputs = await this.decoder.run({
          input_ids: inputIds,
          attention_mask: attentionMask,
          position_ids: positionIds,
          image_features: imageFeatures,
          video_features: videoFeatures,
          logits_to_keep: keep,
          ...cache,
        }, outputNames);
        disposeTensors(cache);
        cache = Object.fromEntries(this.cacheSlots.map(({ input, output }) => [input, outputs[output]!]));
        past += nextIds.length;
        imageOffset += imageCount;
        const logits = outputs.logits!;
        try {
          return greedyToken(logits, this.config.text_config.vocab_size);
        } finally {
          logits.dispose();
        }
      } finally {
        inputIds.dispose();
        attentionMask.dispose();
        positionIds.dispose();
        imageFeatures.dispose();
      }
    };

    try {
      let token = this.config.eos_token_id;
      report({ phase: 'prefill', loaded: 0, total: ids.length });
      for (let offset = 0; offset < ids.length; offset += PREFILL_CHUNK) {
        const chunk = ids.slice(offset, offset + PREFILL_CHUNK);
        const imageCount = chunk.reduce((total, id) => total + (id === imageToken ? 1 : 0), 0);
        token = await step(chunk, imageCount);
        report({ phase: 'prefill', loaded: past, total: ids.length });
      }
      if (imageOffset !== imageTokenCount) throw new ModelError('image-features-invalid');
      const generated: number[] = [];
      let decoded = prefix;
      let nextReportAt = performance.now() + 100;
      report({ phase: 'generate', loaded: 0 });
      while (token !== this.config.eos_token_id) {
        generated.push(token);
        decoded = prefix + this.tokenizer.decode(generated, {
          skip_special_tokens: true,
          clean_up_tokenization_spaces: false,
        });
        const array = completeAnnotationArray(decoded);
        const now = performance.now();
        if (array !== undefined || now >= nextReportAt) {
          report({ phase: 'generate', loaded: generated.length });
          nextReportAt = now + 100;
        }
        if (array !== undefined) return { output: decoded, capped: false };
        if (generated.length === MAX_NEW_TOKENS) return { output: decoded, capped: true };
        token = await step([token], 0);
      }
      return { output: decoded, capped: false };
    } finally {
      disposeTensors(cache);
      videoFeatures.dispose();
      keep.dispose();
    }
  }
}

function int64(values: number[], dims: number[]): Tensor {
  return new ort.Tensor('int64', BigInt64Array.from(values.map(BigInt)), dims);
}

function greedyToken(logits: Tensor, vocab: number): number {
  if (!(logits.data instanceof Float32Array) || logits.data.length !== vocab) {
    throw new ModelError('inference-output-invalid');
  }
  let topToken = 0;
  let topScore = -Infinity;
  for (let token = 0; token < logits.data.length; token += 1) {
    const score = logits.data[token]!;
    if (!Number.isFinite(score)) throw new ModelError('inference-output-invalid');
    if (score > topScore) {
      topScore = score;
      topToken = token;
    }
  }
  return topToken;
}

function disposeTensors(tensors: TensorMap): void {
  for (const tensor of Object.values(tensors)) tensor.dispose();
}
