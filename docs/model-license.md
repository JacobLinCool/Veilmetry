# Model licenses

The Veilmetry app and Privacy Core code use the MIT license. When a user prepares the models, the browser downloads official weights and configuration from Liquid AI's `LiquidAI/LFM3-VL-2B-ONNX`, pinned to revision `66c9ffac70c3d986fe762cb59fb82372c58e97a9`. The static release includes the app, inference runtime, and model file identifiers. [Code license](../LICENSE) · [Official model card](https://huggingface.co/LiquidAI/LFM3-VL-2B-ONNX)

The model and its weights are subject to Liquid AI, Inc.'s **LFM Open License v1.0**. Section 4 describes redistribution and Section 5 sets out commercial use restrictions. Section 1 defines a threshold of $10 million in annual revenue and gives separate conditions for qualifying nonprofits engaged in noncommercial or research uses. [Official license at the pinned revision](https://huggingface.co/LiquidAI/LFM3-VL-2B-ONNX/resolve/66c9ffac70c3d986fe762cb59fb82372c58e97a9/LICENSE)

Image OCR uses PaddlePaddle's official PP-OCRv6 small ONNX models. The detector is pinned to revision `28fe5895c24fd108c19eb3e8479f4ab385fbfc62`, and the recognizer and character dictionary to revision `b8f84f0b80c529de40b4fbb3544b84fa7233a513`. Both official model cards list Apache-2.0. The app downloads and verifies three files from the pinned revisions, totaling 31,190,469 bytes. [Official detector at the pinned revision](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/tree/28fe5895c24fd108c19eb3e8479f4ab385fbfc62) · [Official recognizer at the pinned revision](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/tree/b8f84f0b80c529de40b4fbb3544b84fa7233a513)

The benchmark dataset card documents the source and license of the synthetic fixtures. [Dataset card](../benchmark/DATASET.md)
