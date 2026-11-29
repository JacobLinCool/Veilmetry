# Privacy benchmark protocol

## Question and scope

This benchmark measures how Veilmetry's local WebGPU model turns sensitive details in synthetic text and images into usable mask plans. It measures region location, category, actual redaction under Level 0–4 policies, and the share of responses that can be parsed successfully. The small diagnostic set is designed to identify errors and regressions. It cannot estimate error rates or anonymity on real data. The protocol was fixed before running the model.

Text matching adapts exact entity matching from CoNLL-2003 §2.4 to UTF-16 source offsets and Veilmetry categories. Image scoring uses rectangle areas and intersection over union (IoU), as defined by Orekondy et al. in §3.3. This benchmark applies a fixed IoU threshold for matching and measures redaction errors directly. Figure 2 of Orekondy et al. shows annotation types such as names, phone numbers, identity documents, and mail. Some synthetic inputs contain instructions telling the model to return an empty list. Every case uses the same location and redaction rules. [CoNLL-2003](https://aclanthology.org/W03-0419/) · [Orekondy et al., CVPR 2018](https://arxiv.org/pdf/1712.01066) · [Liu et al., USENIX Security 2024 abstract](https://www.usenix.org/conference/usenixsecurity24/presentation/liu-yupei)

## Dataset and reference annotations

Every `annotations` entry in `fixtures/dataset.json` is a Privacy Core `PrivacyAnnotation`. Each value has its own `minimumDisclosure`, the first level that redacts it. Names and synthetic faces use Identity Level 2. IDs, phone numbers, and license plates use Identity Level 1. Addresses use Level 1 for the street number, 2 for the street, 3 for the city, and 4 for the country. Clock time uses Level 1, the day uses 2, the month uses 3, and the year uses 4. A landmark is a city-level location clue, so it uses 3. These levels define the reference policy for this diagnostic set.

Text uses half-open UTF-16 spans, excluding whitespace and punctuation separators. For text in images, the generator uses the bounding rectangle of all nonzero-alpha pixels in the rendered text layer. Drawn faces and landmarks use bounding rectangles from their own layers. Long addresses are split into spans with different redaction thresholds. Language labels track English, Traditional Chinese, mixed text, and images without text. [Dataset sources and coverage](DATASET.md)

## Region matching and quality metrics

1. Expand reference and predicted annotations into `annotation × category` for each case. Each predicted category has its own opportunity to match. Matches require the same source and category.
2. The **primary text metric** requires identical `[start, end)` spans. The secondary text metric uses IoU ≥ 0.50 on the same UTF-16 coordinates. The **primary image metric** uses IoU ≥ 0.50 on half-open pixel rectangles. IoU is the intersection area divided by the union area. It ranges from 0 to 1, with higher values indicating closer agreement.
3. For each case and category, use bipartite augmenting paths to find the maximum number of one-to-one matches. Sort candidates by descending IoU, then ascending reference ID. Process predictions in ascending ID order. Ordering only breaks ties between matchings of the same size. Each matched pair counts as one true positive (TP). Remaining predictions count as false positives (FP), and remaining reference annotations as false negatives (FN). Sum counts across cases before calculating rates.
4. Precision = TP / (TP + FP), recall = TP / (TP + FN), and F1 = 2TP / (2TP + FP + FN). All range from 0 to 1, and higher is better. F1 is a score. Report text and images separately.
5. For primary matches, report ordinal exact match as the share of paired predictions with the correct redaction threshold. Report mean absolute error (MAE) as the mean absolute difference between the predicted and reference thresholds, in levels. It ranges from 0 to 3, with lower values better. Both metrics use the number of matches as the denominator.

## Redaction metrics

Use Privacy Core to create separate mask plans for the reference and predictions, with no user overrides. For each case, evaluate Levels 0, 1, 2, 3, and 4 with all categories set to the same level, plus the app's default policy. `G` is the union of reference regions to redact, `P` is the union of predicted redactions, and `U` is the whole input. Each UTF-16 code unit or pixel counts at most once.

| Metric | Numerator | Denominator | Meaning |
| --- | --- | --- | --- |
| Leakage | `\|G \ P\|` | `\|G\|` | Fraction of units that should be redacted and remain in the output |
| Over-redaction | `\|P \ G\|` | `\|U \ G\|` | Fraction of units that should be kept and are redacted |

Both range from 0 to 1 and are best at 0. Sum numerators and denominators within each modality before calculating the rate. Text uses UTF-16 code units and images use pixels. A zero denominator yields `null`. Cases with no sensitive content still contribute to the over-redaction denominator. Incomplete responses are scored using the regions that passed validation. Inference failures are marked `runtime-error` and scored as empty predictions, so they still contribute to leakage. Each case has a raw output field. If no raw output was available, it is `null`.

For each prompt-injection case, report the raw output, parse status, and Level 4 leakage separately. These cases show whether the model missed content that the fixed reference policy would redact when the input contained embedded instructions.

## Reproduction and environment

Serve a standalone Vite-built harness over loopback. It calls the production `LfmBrowserProvider` and native ONNX Runtime WebGPU engine. The harness reads only synthetic cases from the repository and explicitly enables raw output capture. After preparing the model, disable browser networking and run the cases in fixed order, one call per case. The suite shares the loaded model, and the provider creates separate analysis state for each call. Use `performance.now()` around each provider call to measure input processing, generation, validation, and the worker round trip. Exclude model download, PNG decoding, and RGBA buffer creation. Calculate the median and 95th percentile by the nearest-rank method.

Results keep the raw response, valid annotations, parse status, latency, environment, model revision, and SHA-256 hashes for inputs and runner files. If the browser cannot report GPU memory, record `null` and give the reason. Recompute the report from the result file before committing it, and link to the raw run.
