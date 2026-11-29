# Veilmetry Privacy Benchmark

[方法與指標](PROTOCOL.md) · [資料卡](DATASET.md) · [實測報告](RESULTS.md)

Benchmark 使用本機 Google Chrome 與 `shader-f16` WebGPU，依正式模型 Provider 測試版本庫中的合成案例。準備完模型就關閉瀏覽器網路，保存每筆生成文字、驗證結果、環境與檔案雜湊。報告由 raw JSON 重新計算。執行需要 `package.json` 指定的 Node.js、工作區套件、Chrome 和約 1.5 GB 模型空間。

```bash
pnpm install --frozen-lockfile
pnpm build:core
node --test benchmark/score.test.mjs
node benchmark/run.mjs --output benchmark/results/reproduction.json
node benchmark/report.mjs benchmark/results/reproduction.json benchmark/results/reproduction-summary.json
```

Runner 預設取得官方固定 revision。已有官方權重時可加 `--model-dir <pinned-model-directory>`，檔案位置須與模型倉庫一致。Runner 先串流驗證大小與 SHA-256，再經 loopback 複製至隔離的瀏覽器 OPFS，正式 Provider 載入時再次驗證。輸出路徑須為新檔案。

原始輸出由 Benchmark runner 顯式啟用，僅針對版本庫合成資料。模型下載與記憶體觀測條件見原始結果的 `provenance`。

高解析度斜角文件的新舊瀏覽器比較另見 [OCR 比較規格與實測](OCR-COMPARISON.md)。
