# 模型授權

Veilmetry 應用程式及 Privacy Core 程式碼採 MIT 授權。使用者選擇準備模型後，瀏覽器會從 Liquid AI 發布的 `LiquidAI/LFM3-VL-2B-ONNX` 下載官方權重及設定，版次固定為 `66c9ffac70c3d986fe762cb59fb82372c58e97a9`。靜態發布內容只含應用程式、推論執行環境與檔案識別資訊。 [程式碼授權](../LICENSE) · [官方模型卡](https://huggingface.co/LiquidAI/LFM3-VL-2B-ONNX)

模型及其權重適用 Liquid AI, Inc. 的 **LFM Open License v1.0**。再散布條件見原文第 4 節，商用限制見第 5 節。第 1 節以年營收一千萬美元界定門檻，原文另列合格非營利機構從事非商業或研究用途的條件。 [固定版次的官方授權全文](https://huggingface.co/LiquidAI/LFM3-VL-2B-ONNX/resolve/66c9ffac70c3d986fe762cb59fb82372c58e97a9/LICENSE)

圖片使用 PaddlePaddle 的官方 PP-OCRv6 small ONNX。偵測器固定版次為 `28fe5895c24fd108c19eb3e8479f4ab385fbfc62`，辨識器及字元字典固定版次為 `b8f84f0b80c529de40b4fbb3544b84fa7233a513`。兩份官方模型卡均標示 Apache-2.0。應用程式按固定版次下載並驗證三個檔案，總計 31,190,469 bytes。 [官方固定版偵測器](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/tree/28fe5895c24fd108c19eb3e8479f4ab385fbfc62) · [官方固定版辨識器](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/tree/b8f84f0b80c529de40b4fbb3544b84fa7233a513)

Benchmark 的合成資料授權及來源另見 [資料卡](../benchmark/DATASET.md)。
