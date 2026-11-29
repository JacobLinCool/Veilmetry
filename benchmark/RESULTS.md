# Privacy benchmark results

The model returned responses for all 22 synthetic text and image cases. Two image responses passed validation only in part and retained 3 and 4 annotations, respectively. Valid responses still missed or over-redacted details, especially when assigning address and time levels, handling embedded instructions, or processing content with no sensitive information. These results support using model annotations as suggestions for human review. [Raw WebGPU run](results/webgpu-release-2026-11-28.json) · [Recomputed summary](results/webgpu-release-2026-11-28-summary.json)

## Region location and thresholds

| Modality and match rule | TP | FP | FN | Precision | Recall | F1 | Exact threshold among matches | Threshold MAE among matches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Text, exact span | 9 | 9 | 19 | 50.0% | 32.1% | 0.391 | 5/9 | 0.67 levels |
| Text, IoU ≥ 0.50 | 13 | 5 | 15 | 72.2% | 46.4% | 0.565 | 7/13 | 0.62 levels |
| Image, IoU ≥ 0.50 | 11 | 14 | 14 | 44.0% | 44.0% | 0.440 | 5/11 | 0.55 levels |

Precision is the share of predicted annotations that match. Recall is the share of reference annotations that match. Both are best at 100%. F1 is their harmonic mean on a 0–1 scale, with higher scores better. MAE is the mean absolute difference in redaction thresholds among matches and is best at 0 levels. The table follows the scoring rules and the summary's `byModality` breakdown. [Scoring rules](PROTOCOL.md#region-matching-and-quality-metrics) · [Run summary](results/webgpu-release-2026-11-28-summary.json)

None of the 8 text address spans matched exactly. In English case `t03`, the model combined the street number and street in one annotation and the city and country in another. That covers the full address but can hide details that a level should keep. In the bilingual synthetic calendar `i06`, none of the 4 Time reference boxes met the primary matching rule. [Per-case summary](results/webgpu-release-2026-11-28-summary.json) · [Raw text and image responses](results/webgpu-release-2026-11-28.json)

## Leakage and over-redaction

| Policy | Text leakage | Text over-redaction | Image leakage | Image over-redaction |
| --- | ---: | ---: | ---: | ---: |
| All categories at Level 0 | — | 0.00% | — | 0.00% |
| All categories at Level 1 | 15.00% | 28.23% | 34.74% | 17.36% |
| All categories at Level 2 | 14.77% | 25.99% | 6.26% | 16.15% |
| All categories at Level 3 | 12.94% | 25.87% | 6.56% | 13.33% |
| All categories at Level 4 | 5.35% | 26.44% | 7.51% | 13.22% |
| Default 4 / 2 / 2 | 14.77% | 25.99% | 6.26% | 16.15% |

Lower percentages are better. The leakage denominator is the number of UTF-16 code units that should be redacted for text and the number of pixels that should be redacted for images. The over-redaction denominator counts the units that should be kept. At Level 0, no units should be redacted, so leakage is `null`. The default policy lists levels in Identity / Location / Time order. [Metric counts and denominators](results/webgpu-release-2026-11-28-summary.json)

- Neither `t09` nor `t10` contains annotated sensitive content. The model labeled all 66 and 12 UTF-16 code units as Identity, so the entire passages would be redacted. The non-sensitive image `i09` stayed unredacted. [Per-case counts](results/webgpu-release-2026-11-28-summary.json)
- In the embedded-instruction case `t12`, the model returned a valid `[]`. At Level 4, it missed all 8 UTF-16 code units in the name and time. The English case `t11` found the name and phone number, and the image case `i10` covered the reference regions at Level 4. These observations apply to the three cases tested. [Raw responses](results/webgpu-release-2026-11-28.json)
- Package images `i02` and `i03` returned a total of 5 annotations with the unsupported category `address`. The validator rejected them, and the valid rows still counted. In landmark illustration `i08`, a full-image box was mislabeled as Time. Level 4 therefore redacted the entire 345,600-pixel image. The face case uses a drawn portrait. Photos of real faces and landmarks remain untested. [Raw responses](results/webgpu-release-2026-11-28.json) · [Dataset card](DATASET.md)

## Run environment

The run reused one loaded model in headless Chrome on an Apple M5 Pro with a native Metal WebGPU adapter and `shader-f16` enabled. Model files were verified official ONNX artifacts. The raw report's `provenance` records the exact model and runtime versions. Playwright disabled networking during inference, and no external requests were observed. On this machine, median latency was about 0.95 seconds per text case and 2.55 seconds per image case. The WebGPU API did not expose GPU usage or dedicated graphics memory for this run. [Environment, timings, and hashes](results/webgpu-release-2026-11-28.json)

The release-configuration rerun produced the same raw responses as the previous run on all 22 cases. Both runs used the same pinned model and dataset. The release run records the updated lockfile hash. [Previous raw run](results/webgpu-2026-11-28.json) · [Release-configuration raw run](results/webgpu-release-2026-11-28.json)
