import type { AssetIntegrity } from '../integrity';

export const OCR_DET_ID = 'PaddlePaddle/PP-OCRv6_small_det_onnx';
export const OCR_DET_REVISION = '28fe5895c24fd108c19eb3e8479f4ab385fbfc62';
export const OCR_REC_ID = 'PaddlePaddle/PP-OCRv6_small_rec_onnx';
export const OCR_REC_REVISION = 'b8f84f0b80c529de40b4fbb3544b84fa7233a513';

// Graph digests match the official pinned LFS SHA-256 OIDs. The recognizer YAML was
// matched to pinned Git blob f1887595d177511e6af56fabd0baa25756d33bd8 before hashing.
export const OCR_ASSETS = {
  'ocr-det.onnx': {
    url: `https://huggingface.co/${OCR_DET_ID}/resolve/${OCR_DET_REVISION}/inference.onnx`,
    bytes: 9_880_512,
    sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e',
  },
  'ocr-rec.onnx': {
    url: `https://huggingface.co/${OCR_REC_ID}/resolve/${OCR_REC_REVISION}/inference.onnx`,
    bytes: 21_159_378,
    sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634',
  },
  'ocr-rec.yml': {
    url: `https://huggingface.co/${OCR_REC_ID}/resolve/${OCR_REC_REVISION}/inference.yml`,
    bytes: 150_579,
    sha256: 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1',
  },
} as const satisfies Record<string, AssetIntegrity & { url: string }>;
