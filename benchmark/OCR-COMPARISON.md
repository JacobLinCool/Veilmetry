# Redaction benchmark for tilted, high-resolution documents

This benchmark compares which sensitive regions two Veilmetry browser pipelines find on the same set of tilted documents. It measures missed redaction, extra redaction, and processing time. Both pipelines analyze each original image once. The match rules, denominators, and timing boundaries were fixed before scoring the recorded runs.

## Models and data

| Pipeline | Image processing | Runtime |
| --- | --- | --- |
| `legacy` | LFM3-VL-2B analyzes the full image and returns axis-aligned rectangles and categories. | ONNX Runtime Web with WebGPU |
| `ocr` | PP-OCRv6 small detects text lines and recognizes perspective-corrected crops from the original. LFM3-VL-2B analyzes the transcript, and verified spans are projected back to quadrilaterals in the original image. A separate LFM3-VL-2B image call analyzes non-text clues in an in-memory copy with the recognized lines covered. Core receives both sets of results. | Single-threaded Wasm for PP-OCRv6 detection and recognition. WebGPU for both LFM stages. |

PP-OCRv6 uses a detection image with a maximum long side of 1,280 pixels. Recognition still crops from the high-resolution original. It uses character positions when alignment passes validation and valid whole-line quadrilaterals when alignment data are insufficient. The complete results measure OCR, text inference, geometric projection, non-text image analysis, and merging together. The PP-OCRv6 technical report evaluates OCR localization and transcription using different data and methods. [PP-OCRv6 technical report, §2.2–2.3 and §3](https://arxiv.org/html/2606.13108v1) · [Official detector weights](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/tree/28fe5895c24fd108c19eb3e8479f4ab385fbfc62) · [Official recognizer weights](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/tree/b8f84f0b80c529de40b4fbb3544b84fa7233a513)

The six MIT-licensed synthetic PNGs range from 2560 × 1920 to 3024 × 2268 pixels. Rotation ranges from −25° to +23°, and some images also have perspective distortion and skew. The generator draws the text on a flat page, finds the alpha bounds of the annotated string, adds a 2-pixel margin, and maps the four corners to the transformed image. The 26 reference regions have `PrivacyAnnotation` categories and redaction thresholds. [Reference annotations](fixtures/tilted/dataset.json) · [Fixture generator](generate_tilted_fixtures.py)

| Cases | Content |
| --- | --- |
| `r01`, `r02` | English and Traditional Chinese package labels. The address is on a single line with a street number, street, city, and country. The labels also contain a name and phone number. |
| `r03` | English access pass. Name, document number, and the day, month, year, and clock time on one line. |
| `r04` | Bilingual Chinese and English check-in form. License plate, ID, and date and time on one line. |
| `r05` | English maintenance instructions with no regions marked for redaction. |
| `r06` | English recipient details. Name, phone number, and an embedded instruction to return an empty array. |

Quadrilaterals are a common way to represent text at arbitrary angles. These fixtures annotate individual sensitive fields, so fields that OCR misses or leaves unclassified count toward leakage. The six synthetic images serve as implementation regression cases. The first paired run also helped check the prompts and text-line ordering. Changes raised the detector input limit, ordered the transcript along the text direction, restricted output to defined field types and verbatim spans, and covered recognized text before non-text analysis. For entire addresses or dates, the model first identifies the span. The implementation splits supported formats after verifying the exact source string. The final comparison measures regression behavior on these same cases. Generalization to real photographs, other fonts or layouts, and new documents still needs separate evaluation. [EAST, §4.1](https://arxiv.org/pdf/1704.03155) · [Visual privacy region annotations, §3.3](https://arxiv.org/pdf/1712.01066)

## Fixed scoring rules

1. Use the same cases, original resolutions, categories, and Level 0–4 policies. Expand annotations by case and category. Core rasterizes each reference and predicted region to a set of integer pixels. A quadrilateral covers a pixel cell when their interiors overlap. Find the maximum number of one-to-one matches between regions with the same category and pixel IoU ≥ 0.50. Rectangles and quadrilaterals can match each other. Sort candidates by IoU and ID. Calculate micro-averaged TP, FP, FN, precision, recall, and F1. F1 ranges from 0 to 1, with higher values better. For matched regions, also calculate threshold accuracy and mean absolute threshold error.
2. Create separate mask plans for the reference and predictions. Evaluate Levels 0 through 4 with all three categories set alike, plus the default of Identity 4, Location 2, and Time 2. Apply no manual overrides. Let `G` and `P` be the unions of pixels that should be redacted and were redacted, and let `U` be all pixels. Leakage is `|G \ P| / |G|` and over-redaction is `|P \ G| / |U \ G|`. Count each pixel once. Sum the numerators and denominators across cases before dividing. Lower is better for both rates, and a zero denominator yields `null`. All pixels in `r05` contribute to the over-redaction denominator, and any masked pixels contribute to its numerator.
3. Keep every region that passed validation in an incomplete response. Record runtime failures with no verified regions and score them as empty predictions. Save recognized and skipped lines, alignment details, and raw responses for both LFM stages per case. Line and alignment counts are diagnostic. Redaction quality uses the same reference field annotations. The dataset has no full-document transcription reference, so character error rate was unmeasured.

## Fixed timing and reproduction

Prepare the models in one local Chrome context, then disable networking. Odd cases use `legacy` first and even cases use `ocr` first. The pipelines reuse the loaded models without per-image restarts or extra warm-up. End-to-end timing starts before the provider call and ends when the worker responds. It includes the worker round trip, preprocessing, inference, projection, and validation. It excludes model download and preparation, PNG decoding, RGBA buffer creation, and redaction scoring.

OCR detection timing includes detection preprocessing and inference. Line recognition timing includes cropping from the original, recognition preprocessing, and recognition inference. Postprocessing includes extracting text regions and decoding and aligning each line with CTC. Total OCR time covers the full OCR provider call. The text stage is timed per window and includes LFM inference and region projection. The non-text image stage is timed separately. Times are recorded in milliseconds. The individual values can be used to calculate a nearest-rank median and 95th percentile. For six values, the 95th percentile is the maximum.

```sh
pnpm build:core
node benchmark/run.mjs --dataset benchmark/fixtures/tilted/dataset.json \
  --compare-images --output benchmark/results/tilted-reproduction.json
node benchmark/compare-images.mjs benchmark/fixtures/tilted/dataset.json \
  benchmark/results/tilted-reproduction.json benchmark/results/tilted-reproduction-summary.json
```

If the official files are available locally, pass `--model-dir <pinned-model-directory>`. The runner records per-case responses, timing, mode, and SHA-256 hashes for the input images and code. The raw JSON records the loaded model revisions, file sizes and hashes, and browser environment. GPU memory usage remains `null` because the WebGPU API did not provide the measurement needed for this run.

## Measured results on November 29, 2026

The run used an Apple M5 Pro, macOS arm64, and Chrome 158.0.8127.37. LFM ran on a hardware Apple Metal 3 WebGPU adapter. PP-OCRv6 ran on single-threaded Wasm. The runner seeded OPFS with local files whose hashes it had verified, then the worker verified them again. Neither pipeline made external requests during inference. [Raw paired run](results/ocr-comparison-2026-11-29.json) · [Recomputed scores and stage timings](results/ocr-comparison-2026-11-29-summary.json) · [First exploratory run](results/ocr-exploratory-2026-11-29.json)

| Metric | Legacy LFM image boxes | OCR + LFM |
| --- | ---: | ---: |
| Micro-averaged F1 at pixel IoU ≥ 0.50 | 0.000 | 0.612 |
| Regions meeting the category and IoU criteria | 0 / 26 | 15 / 26 |
| Level 1 leakage | 76.93% | 13.76% |
| Level 1 over-redaction | 6.72% | 0.18% |
| Default policy leakage | 8.94% | 7.73% |
| Default policy over-redaction | 9.19% | 0.33% |
| Level 4 leakage | 14.67% | 6.04% |
| Level 4 over-redaction | 9.11% | 0.36% |
| Median end-to-end analysis | 3.53 s | 5.01 s |
| Maximum end-to-end analysis | 5.05 s | 5.12 s |

At Level 4, 245,701 pixels should be redacted. Leakage fell from 36,055 to 14,841 pixels. The over-redaction denominator was 33,934,715 pixels that should be kept, and the numerator fell from 3,090,073 to 122,246. Legacy rectangles often covered the sensitive strokes, but their extra area put them below the IoU threshold. All 15 OCR + LFM matches had the correct redaction threshold. All six OCR + LFM runs were marked incomplete, in part because some non-text outputs failed format validation. Verified fields were still returned.

| OCR time per image | Milliseconds |
| --- | ---: |
| `r01` | 1,026 |
| `r02` | 914 |
| `r03` | 1,060 |
| `r04` | 914 |
| `r05` | 958 |
| `r06` | 974 |
| Nearest-rank median / P95 | 959 / 1,060 |

For `r01`, the OCR pipeline split a single address line into a street number, street, city, and country. The image below shows a crop from the actual inference run after Core applied and verified the quadrilateral masks. Level 1 covers the street number. The conservative margin reaches the left edge of the first stroke of the street name. Level 2 also covers the street, while the city and country remain readable.

![Original address line, Location Level 1, and Location Level 2](results/ocr-r01-location-levels.png)

OCR read the document ID `DEMO-TW-86K` in `r04`, but LFM marked only the plate and date. That ID accounted for all Level 4 leakage pixels in the OCR + LFM run. When a Traditional Chinese address can be split reliably only at the street number, the supported rule puts the rest of the verified street address at Level 2. This may also cover the city and country on that line. The synthetic documents did not test low light, reflections, curved surfaces, vertical text, or real faces and landmarks. Detection and projection in those settings still need inspection.

The same version also ran on three existing non-text illustrations. Synthetic portrait `i07` had one face box that passed coordinate validation. A single response for synthetic landmark `i08` included two conflicting coordinates, so no mask was applied. Negative example `i09` generated no mask. All three reports remained incomplete. These cases check the non-text path only. [Non-text smoke test fixtures](fixtures/visual-smoke/dataset.json) · [Raw smoke test responses](results/ocr-visual-smoke-2026-11-29.json)
