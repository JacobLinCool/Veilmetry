# Veilmetry architecture

## Execution path

```text
User source ── InputAdapter ──> PrivacyInput ── PrivacyAnalyzer ──> ModelProvider
                                    │                                 │
                                    │                         Validate PrivacyAnnotation
                                    │                                 │
                                    ├──── PolicyEngine <──── policy + annotations + overrides
                                    │          │
                                    │       MaskPlan
                                    │          │
                                    └──── Sanitizer ──── Verifier ────> Preview and export
```

| Module | Responsibility |
| --- | --- |
| `packages/privacy-core` | Defines framework contracts including `InputAdapter`, `ModelProvider`, `ToolProvider`, and `PrivacyAnnotation`. `PrivacyAnalyzer` validates analysis results. `PolicyEngine`, `MaskEngine`, `OverrideManager`, `Sanitizer`, and `Verifier` plan, render, and check redactions. |
| `packages/model-lfm` | Runs inference locally in a web worker using WebGPU, streams model hashes, caches model files in OPFS, locates text with PP-OCRv6 small, and uses LFM for semantic analysis. `lfmAnnotationTool` validates and converts structured output through the `ToolProvider` contract. |
| `apps/web` | Static SvelteKit PWA. Browser adapters decode files, handle canvas pixels, encode PNGs, and detect sharing capabilities. The editor uses Core's original text spans and image coordinates. |

Core processes text or RGBA using standard ECMAScript types. A plain Node.js test verifies the public package. `JointPrivacyAnalyzer` and `PrivacyQuantifier` define contracts for combining evidence and estimating anonymity. The types have fields for the reference population and assumptions. Anonymity estimation is unimplemented. [Standalone test](../packages/privacy-core/test/standalone.node.test.mjs)

The web app translates the interface and formats dates, numbers, and sizes with `Intl`. Models and OCR return stable error codes and, where needed, a pinned asset name or HTTP status. The web app supplies the message shown to users. Each locale file also supplies metadata for one prerendered HTML page and its install manifest. Language switching changes the URL and displayed text while keeping the current workspace and model session. One service worker caches the locale pages for offline use. [Locale files](../apps/web/src/lib/i18n/locales) · [Model error codes](../packages/model-lfm/src/errors.ts)

## Disclosure levels and coordinates

Each category has an independent level from 0 to 4. Higher numbers redact more detail.

| Category | Level 0 | Level 1 | Level 2 | Level 3 | Level 4 |
| --- | --- | --- | --- | --- | --- |
| Identity | Full details | Remove contact details and exact account identifiers | Keep less specific details such as parts of names | Keep general details such as roles | Hide all annotated identity details |
| Location | Full address | Street | City | Country | Hide annotated locations |
| Time | Exact time | Date | Year and month | Year | Hide annotated times |

An annotation contains an ID, a region, and a `minimumDisclosure` per category. This value is **the first level that redacts that category**, from 1 to 4. For example, a country name in the source can use 4, a city 3, a street 2, and a street number 1. When a region belongs to multiple categories, it is automatically redacted as soon as any category's policy reaches its threshold. With manual edits held fixed, raising a level can only add redaction. Changing a policy recalculates the deterministic mask plan.

- Text uses half-open `[start, end)` UTF-16 code unit offsets in the source. A boundary that splits a surrogate pair is rejected. The export keeps unredacted characters in their original order and replaces each contiguous redacted span with one `█`.
- Importing or editing text detects hidden control characters that can affect display. Removing them edits the source and invalidates existing offsets. Export uses the last text and mask plan the user confirmed.
- Image regions use coordinates in the source image. An `ImageBox` is a half-open integer rectangle. An `ImageQuad` uses four ordered vertices to describe a strictly convex quadrilateral. It supports rotated and trapezoidal shapes and allows subpixel coordinates along the image boundary. Existing IndexedDB rectangles can still be read.
- Core redacts each 1 × 1 pixel cell whose intersection with the quadrilateral has positive area. Pixels that only touch an edge or vertex stay as they were. The rasterizer uses exact ratios for binary floating-point values at pixel boundaries and emits non-overlapping integer rectangles. Manual edits, previews, and the verifier all use this mask plan. Redacted pixels are filled with opaque black RGBA `[0, 0, 0, 255]`.
- At each text position or pixel, the most recent applicable manual edit takes priority. `force-protect` redacts, `force-reveal` reveals, and `auto` restores the automatic policy at that position. The original annotations and overrides are stored separately. Removing an override restores the previous applicable edit or the automatic policy.
- Moving an AI annotation preserves the original suggestion and stores the new region as an override. The original region stops contributing to the mask, and other annotations at the same position still follow their own policies. Setting the annotation back to auto restores the model's original region.

## Models and data flow

The official model is pinned to revision `66c9ffac70c3d986fe762cb59fb82372c58e97a9`. The web worker uses the native WebGPU Execution Provider, `decoder_q4f16`, and `vision_encoder_q8`. Prefill runs in batches of up to 1,024 tokens. Each analysis accepts up to 8,192 input tokens, generates up to 1,024 tokens, and limits an image to 512 model tokens. The text path returns spans that can be located in the source. The non-text image path returns normalized boxes with a type label. Every complete JSON row is checked independently for format, category, and geometry. Valid rows are retained, and a row that fails validation makes the result incomplete. [Official WebGPU export guide](https://github.com/Liquid4All/onnx-export#46-lfm3-families-on-webgpu) · [ONNX Runtime external data for large models](https://onnxruntime.ai/docs/tutorials/web/large-models.html)

### Text in images

The official PP-OCRv6 small ONNX detector and recognizer use single-threaded WebAssembly in the same worker as LFM, which uses WebGPU. Detection finds text lines on an image whose longest side is at most 1,280 pixels. Recognition samples the four corners from the original image and estimates character boundaries using CTC positions and stroke contrast. The projection adds a margin when mapping sensitive strings back to quadrilaterals in the source. If alignment is uncertain, a confirmed sensitive span uses the whole line and the analysis is marked incomplete. This can cover a few extra strokes in an adjacent field.

Recognized lines are sorted along the main text direction, then nearby fragments on the same line are merged. The LFM text analysis and validation path identifies sensitive fields in the transcript and keeps UTF-16 offsets for mapping back to the image. Longer transcripts use overlapping windows. Names, street numbers, streets, and times have their own redaction thresholds. If LFM identifies a whole address or date and the string can be located exactly in the transcript, the program splits supported formats into fields. It keeps the full span and marks the analysis incomplete for unfamiliar formats. The worker redacts recognized text lines in an in-memory copy before sending the image to LFM to look for faces and landmarks. Image dimensions and coordinates stay the same, and the response accepts only the listed non-text types. OCR text, confidence, and alignment details stay in local worker memory. Normal analysis returns only verified regions and issue codes. [OCR comparison protocol and results](../benchmark/OCR-COMPARISON.md)

The app and worker handle source data in local memory. New items disappear on reload unless the user saves them to this device. Saving an item stores the source, annotations, local edits, and analysis status in IndexedDB. Transactions compare versions when updating saved items. Cross-tab notifications send only IDs, which the receiving tab uses to read the updated record locally. When upgrading from an earlier version, one transaction reads old records into the current tab and deletes the saved copies. Preferences are stored separately.

The same-origin service worker receives Web Share Target multipart POST requests. It validates each share, writes it to an expiring inbox, and pulls and deletes it in a single transaction when the app reads it. The redirect fragment carries an opaque inbox ID. The service worker caches only the public app shell and runtime assets. On download and reload, all eight LFM files and three OCR files pass an incremental SHA-256 check before inference can use them. OPFS writes and deletions use Web Locks. [Release and request audit](release.md)

## Preview, export, and experimental refinement

The sanitizer produces the final preview and passes it to the verifier. Copying, downloading, and system sharing use the same verified output. The user can separately confirm and start experimental refinement. The verifier creates an immutable `VerifiedRedactedText` only for text that matches a non-empty mask plan and passes the hidden-span check. The provider checks the capability object and builds the worker message. The message contains only the operation type and the redacted string. The source, offsets, and redacted spans stay in the tab. Inference shares the model weights, creates a new prompt, KV cache, and output array for each run, and releases its inference tensors afterward. [Verifier implementation](../packages/privacy-core/src/verifier.ts) · [Worker message test](../tests/model/official-lfm.spec.ts)

The app deterministically compares the number of `█` markers in the candidate and the input. The hidden-span check compares masked spans after NFKC, case, and invisible-character normalization. It also checks entire spans and consecutive words with punctuation removed. The check can miss paraphrases or reject an ordinary word that happens to match a hidden span. A passing candidate goes through fresh analysis. The app compares its annotations with the previously retained spans and categories and lists newly detected regions. The user must accept the refined copy separately. Any change to the mask plan invalidates the refinement result.

`Verifier` checks that the redacted content matches the plan and the source. A street name can still reveal a home address alongside a photo from elsewhere, and a model can miss a face reflected in an image. These cases need manual review and redaction, or future joint analysis.
