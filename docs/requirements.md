# Requirements

狀態反映本次實作和本機測試。自動遮蔽的結果由已標註的樣本評估，確定性遮蔽本身由 Core 測試獨立驗證。

| 需求 | 狀態 | 證據與範圍 |
| --- | --- | --- |
| Core 免瀏覽器依賴，資料形狀及模型注入 | 完成 | 公開 ESM 的 `node:test` 在純 Node 執行文字和 RGBA 遮蔽及驗證。[純 Node 測試](../packages/privacy-core/test/standalone.node.test.mjs) |
| 0–4 級單調遮蔽，三類獨立，手動改動優先 | 完成 | 原有 125 種策略組合、增加級別及幾何案例保留。[Core 測試](../packages/privacy-core/test/privacy.test.ts) |
| 保留未遮蔽原文字元，不透明圖片填色 | 完成 | Core 精確字元和 RGBA assertions、PNG 下載與剪貼簿測試。[輸出測試](../tests/browser/manual-redaction.spec.ts) |
| 預覽和匯出使用同一驗證結果 | 完成 | 文字與圖片 Playwright 匯出驗證，PNG 來源 `tEXt` 中繼資料與遮蔽像素實測。[輸出測試](../tests/browser/manual-redaction.spec.ts) |
| 原始資料預設記憶體，逐項 opt-in 與舊資料遷移 | 完成 | 重新載入、刪除已存副本、舊版原稿移入記憶體和 CAS 競態測試。[工作區測試](../tests/browser/manual-redaction.spec.ts) |
| 分享接收讀取即刪除，支援離線操作 | 完成 | 真實 Chromium Service Worker 的 multipart POST、單次接收和逾期測試。[分享測試](../tests/browser/share-target.spec.ts) |
| 系統原生安裝和分享選擇器 | 無法驗證 | 靜態 PWA manifest、scope 與 Share Target 測試通過。實體手機及原生選擇器未在本機自動化環境操作。[靜態測試](../scripts/verify-web-release.mjs) |
| 一次清除工作區、模型與離線快取 | 完成 | Chromium 清除以及保留同源無關項目，另有真實 OPFS 權重刪除測試。[工作區測試](../tests/browser/manual-redaction.spec.ts) · [真實模型測試](../tests/model/official-lfm.spec.ts) |
| 保存未執行、完成無標註、部分失敗的狀態 | 完成 | Browser 測試各狀態及重新載入，真實模型測試完成無標註。[工作區測試](../tests/browser/manual-redaction.spec.ts) · [真實模型測試](../tests/model/official-lfm.spec.ts) |
| 部分列驗證失敗仍保留有效標註 | 完成 | 嚴格字元比對／框座標檢查。2 份實測影像回應保留部分標註。[模型測試](../packages/model-lfm/src/annotations.test.ts) · [Benchmark 報告](../benchmark/RESULTS.md) |
| 11 個 LFM 與 OCR 檔固定 SHA-256 串流驗證 | 完成 | 下載並驗證、快取重新串流驗證及相同檔案大小的損壞拒絕。[實作](../packages/model-lfm/src/assets.ts) · [真實模型測試](../tests/model/official-lfm.spec.ts) |
| CSP、對外請求、依賴、記錄與儲存稽核 | 完成 | 實際核對文件、Dedicated Worker、Service Worker 的獨立回應政策，執行 Registry 審計與真實模型離線請求檢查。[CSP 測試](../tests/browser/csp-workers.spec.ts) · [發布與稽核](release.md) |
| 隱藏控制字元提示和明確移除 | 完成 | 原樣匯出與明確移除導致座標重設的 Browser 測試。[工作區測試](../tests/browser/manual-redaction.spec.ts) |
| 潤飾只接收已驗證遮蔽文字，獨立提示及 KV，遮蔽變更使結果失效 | 完成 | Node 能力驗證、Worker 訊息只含已遮蔽文字、重新分析與另行接受副本。[Node 驗證](../packages/privacy-core/test/standalone.node.test.mjs) · [真實模型測試](../tests/model/official-lfm.spec.ts) |
| 潤飾語意與漏遮品質的一般化 | 部分完成 | 單則合成英文句子的成功改寫，以及遮蔽數、重複原始片段等拒絕測試。中英文跨格式的語意保留尚待評估。[真實模型測試](../tests/model/official-lfm.spec.ts) · [路線圖](roadmap.md) |
| 保留手動流程、不同尺寸、深淺色及裝置狀態 | 完成 | Desktop、tablet、mobile 的 Chromium 操作、主題與離線流程。[操作測試](../tests/browser/workspace-responsive.spec.ts) |
| GitHub Pages／靜態 HTTPS、CI、版本更新、授權與文件 | 完成 | 根路徑及專案子路徑的靜態驗證、GitHub Actions `actionlint`，另提供可加標頭的 Workers 設定。[發布工作流程](../.github/workflows/pages.yml) · [版本測試](../scripts/verify-web-release.mjs) · [模型授權](model-license.md) |
| GitHub Pages 及 GitHub Actions 實際發布 | 完成 | 公開專案子路徑已部署，主分支 CI 已通過。公開站的資源、Service Worker 和離線行為已用 Chrome 驗證。[發布說明](release.md) |
| 公共套件註冊表發布 | 未完成 | 獨立 Core 套件可本機打包。未向註冊表發布。 |
| 聯合分析及量化匿名程度的延伸契約 | 完成 | `JointPrivacyAnalyzer`、`PrivacyQuantifier` 的平台無關介面保留。[Core 契約](../packages/privacy-core/src/contracts.ts) |
| 聯合或量化匿名估計實作 | 未完成 | 需要明確定義參考人口與威脅模式。[路線圖](roadmap.md) |
| 中英文 Benchmark、座標配對、漏遮／過遮及真實結果 | 完成 | 22 筆合成圖文、固定規格、兩輪本機 WebGPU 原始結果與可重算計分。[規格](../benchmark/PROTOCOL.md) · [結果](../benchmark/RESULTS.md) |
| 圖片 OCR 與 LFM 欄位語意分析 | 完成 | 官方 PP-OCRv6 small 與 LFM 在瀏覽器本機執行。文字位置投影與整行備援由單元測試驗證。[OCR 比較](../benchmark/OCR-COMPARISON.md) |
| 四角遮蔽、編輯、像素驗證與舊矩形相容 | 完成 | Core 光柵化、覆寫及篡改檢查。瀏覽器測試包含拖角、鍵盤移動、重新載入四角資料和讀取舊矩形。[Core 光柵化](../packages/privacy-core/src/quad.ts) · [編輯器測試](../tests/browser/image-quad-editor.spec.ts) |
| 高解析度斜角文件的新舊比較與 OCR 耗時 | 完成 | 同批六張影像上配對執行，保留官方檔案雜湊、原始回應、逐階段耗時及像素分母。[OCR 比較](../benchmark/OCR-COMPARISON.md) |
| 真實人臉與地標 Benchmark | 部分完成 | 有可重現的原創合成插圖。沒有用真人照片與真實地標照片驗證。[資料卡](../benchmark/DATASET.md) |
| GPU 記憶體數值 | 無法驗證 | 此 WebGPU 環境未提供運行時 GPU 記憶體量測。原始結果保留 `null`。[實測環境](../benchmark/results/webgpu-release-2026-11-28.json) |
