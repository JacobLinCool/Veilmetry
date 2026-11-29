# Veilmetry

Veilmetry 是分享前的本機隱私工作區。輸入文字或匯入圖片，手動遮蔽或用本機 AI 找敏感資訊，確認預覽後再輸出。沒有下載模型或裝置不支援 WebGPU 時，仍可手動完成整個流程。

公開版部署在 GitHub Pages。 [開啟 Veilmetry](https://jacoblincool.github.io/Veilmetry/)

## 啟動與安裝

```sh
pnpm install --frozen-lockfile
pnpm dev
```

使用 `package.json` 指定的 Node.js 與 pnpm 版本。驗證安裝、Service Worker 或離線行為時，先執行 `pnpm build`，再執行 `pnpm --filter @veilmetry/web preview`。開啟 HTTPS 網址或 localhost，從「應用程式設定」或瀏覽器選單安裝。手機的安裝與系統分享介面依瀏覽器及平台提供。 [安裝支援](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable#browser_support)

## 編輯與保存

1. 首頁可輸入或貼上文字，也可選擇多張 PNG、JPEG 或 WebP。圖片每張上限為 32 MB、1,200 萬像素。圖片可直接新增遮蔽框，並支援拖曳、縮放和鍵盤調整。OCR 建議的斜框可逐角調整，既有矩形可在「進階範圍」設定座標。
2. 在文字上點選或選取區域後，可選擇「遮蔽」、「顯示原文」或「依 AI 等級」。AI 找到區域後，可從「敏感區域」調整三類獨立滑桿或切換設定檔。Level 0 不套用該類的 AI 遮蔽，Level 4 遮蔽該類全部已驗證的建議。手動調整優先。`Ctrl`／`⌘` + `Z` 復原，加 `Shift` 重做。
3. 項目預設留在分頁記憶體。從「項目」選擇「儲存到此裝置」才會儲存原文或原圖、標註、局部覆寫與分析狀態。可選擇「從裝置取消儲存」並保留本次編輯。舊版預設儲存的項目在首次開啟時移入記憶體並刪除舊存檔，需要保留的項目請重新選擇儲存。
4. 匯入或輸入含隱藏控制字元的文字時，介面會提示。按下移除會修改原文，並重設原座標的標註及覆寫。保留原文時，匯出照原樣保留未遮蔽字元。
5. 「預覽輸出」顯示將要下載、複製或分享的內容。輸出前可看到分析狀態，以及目前是否套用了遮蔽。PNG 使用重新編碼的原圖像素及不透明黑色遮蔽。新檔不帶入來源 EXIF、GPS 或 PNG 文字中繼資料。文字使用 `█` 取代每段連續遮蔽。

從其他 App 分享取決於平台的已安裝 Web Share Target 支援。接收暫存的有效期為三分鐘，讀取時和刪除在同一筆交易完成。過期項目在後續收件或開啟工作區時清理。原文不會出現在網址。「應用程式設定」中的「清除本機資料」會清除工作區、模型及離線資源，並回報個別清除失敗。 [Web Share Target](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target)

## 本機模型與實驗潤飾

「應用程式設定」的「本機 AI」顯示下載與載入進度，提供取消與移除下載選項。裝置能力和網站用量可在「模型與儲存細節」查看。LFM3-VL-2B 與 PP-OCRv6 small 首次共下載約 1.56 GB。LFM 使用 WebGPU 和 `shader-f16`，OCR 使用同一個 Worker 裡的 WebAssembly，檔案由 OPFS 與 Web Locks 管理。所有模型檔的 SHA-256 在載入前串流驗證，已有的快取也會重驗。下載完成且離線資源已快取後，可以離線分析。

圖片先由 PP-OCRv6 small 定位文字，LFM 使用辨識到的文字判斷敏感片段，然後映回原圖斜框。LFM 的影像流程處理人臉、地標等畫面特徵。瀏覽器比較了兩種流程在高解析度斜圖上的表現。 [OCR Benchmark](benchmark/OCR-COMPARISON.md)

介面區分未執行分析、分析完成但無標註，以及部分結果無法驗證。可驗證的標註會保留。模型仍有漏遮和過遮，匯出前請閱讀預覽。舊版流程的 22 筆合成資料實測中，Level 4 的文字漏遮率為 5.35%，影像為 7.51%。完整分母、原始回應與測試環境見 [Benchmark 報告](benchmark/RESULTS.md)。

模型已載入且預覽有遮蔽時，可選擇實驗文字潤飾。使用者先確認遮蔽，模型才收到已驗證的文字。候選結果通過遮蔽符號與隱藏片段檢查後會再分析一次，並列出新辨識區域。接受後才可另行輸出潤飾副本。遮蔽變更會使該副本失效。驗證包含一則真實離線模型改寫和獨立的拒絕測試，還不足以證明各語言的改寫品質。 [模型授權](docs/model-license.md)

## 建置與發布

```sh
pnpm check
pnpm test
pnpm test:node
node --test benchmark/score.test.mjs
pnpm exec playwright install chromium
pnpm test:integration
pnpm test:static
pnpm test:model
```

`pnpm test:static` 使用最近一次的正式建置。`pnpm test:model` 需要本機 Google Chrome、可執行 FP16 的 WebGPU 裝置，以及足夠的網路與儲存空間。它會下載並使用固定版次的官方模型。

將 `pnpm build` 產生的 `apps/web/build` 放到純靜態 HTTPS 主機。子路徑使用 `VEILMETRY_BASE_PATH=/Veilmetry pnpm build`。本專案的 GitHub Pages 發布來源是 GitHub Actions，網站位於 `/Veilmetry/`。**Release to GitHub Pages** 工作流程以手動啟動，建置時使用 GitHub 回報的網站子路徑。`_headers` 提供可自訂回應標頭的主機設定範例。現有 Wasm 超過 Cloudflare Workers 預設的單檔上限，請見發布說明。GitHub Pages 的文件 `<meta>` 無法替 Worker 回應加上 CSP。部署範例與邊界見 [發布和隱私檢查](docs/release.md)。

## 獨立使用 Privacy Core

`pnpm build:core` 產生 ES Modules 與型別宣告。`pnpm --filter @veilmetry/privacy-core pack` 產生可離線安裝的套件。Core 接受文字或 RGBA，透過 `ModelProvider` 注入分析器。它在純 Node.js 的 `node:test` 驗證中執行，適合獨立整合。

```ts
import { createMaskPlan, sanitize, verify } from '@veilmetry/privacy-core';

const input = { kind: 'text', text: 'Contact Alex.' } as const;
const policy = { identity: 0, location: 0, time: 0 } as const;
const plan = createMaskPlan(input, [], policy, [
  { id: 'manual-1', mode: 'force-protect', region: { kind: 'text', start: 8, end: 12 } }
]);
const output = sanitize(input, plan);
console.log(output.text, verify(input, plan, output)); // Contact █. true
```

[架構](docs/architecture.md) · [需求與證據](docs/requirements.md) · [路線圖](docs/roadmap.md) · [Benchmark 規格](benchmark/PROTOCOL.md)
