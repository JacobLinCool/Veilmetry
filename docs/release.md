# 發布與隱私檢查

## 靜態部署

根路徑執行 `pnpm build`，將 `apps/web/build` 原樣發布至 HTTPS 靜態主機。子路徑在建置前設定 `VEILMETRY_BASE_PATH`，例如 `/Veilmetry`。根目錄的 `wrangler.toml` 與發布目錄的 `_headers` 示範自訂回應標頭。現有 ONNX Runtime Wasm 為 26,781,914 bytes，超過 Cloudflare Workers 靜態資產預設的 25 MiB 單檔上限。選擇可提供等效標頭且能容納該檔案的主機。 [Cloudflare 回應標頭](https://developers.cloudflare.com/workers/static-assets/headers/) · [靜態資產限制](https://developers.cloudflare.com/workers/platform/limits/#static-assets)

GitHub Pages 請在倉庫設定選擇 GitHub Actions，再執行 **Release to GitHub Pages**。流程使用 Pages 回報的 `base_path`，先驗證靜態產物再發布到 `github-pages` 環境。CI 在 push 和 pull request 執行。實機 WebGPU 測試另外在支援的裝置上執行。 [Pages 工作流程](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

### GitHub Pages 公開站

[公開網站](https://jacoblincool.github.io/Veilmetry/) 使用 HTTPS 與 `/Veilmetry/` 子路徑。GitHub Pages 的來源是 GitHub Actions。CI 驗證程式碼，部署由 **Release to GitHub Pages** 手動觸發。 [主分支 CI](https://github.com/JacobLinCool/Veilmetry/actions/workflows/ci.yml) · [Pages 部署紀錄](https://github.com/JacobLinCool/Veilmetry/actions/workflows/pages.yml)

2026 年 11 月 29 日在 Chrome 實測，公開站的 JS、CSS、Manifest、圖示、Service Worker、模型 Worker 與 `application/wasm` 都從 `/Veilmetry/` 取得，檢查的回應皆為 HTTP 200。Service Worker 的 scope 為 `/Veilmetry/`。安裝離線快取後，斷網重開與手動遮蔽均通過。

模型從空快取起下載。正式站的模型 Worker 成功從 Hugging Face 與 `us.aws.cdn.hf.co` 取得固定版次的 11 個檔案，共 1,559,906,417 bytes，通過 SHA-256 驗證並載入。斷網重開後，Worker 重新驗證 OPFS 快取並完成一張合成斜字圖片的 OCR、分析及不透明像素遮蔽。首次下載需要連線，後續可在支援 WebGPU FP16 的裝置離線載入。


## 文件與 Worker 的 CSP

| 資源 | 頁面與模型連線範圍 |
| --- | --- |
| HTML | SvelteKit 輸出的 CSP `<meta>` 允許同源連線與腳本。自訂標頭主機另外禁止 iframe 嵌入。 |
| 模型 Worker 腳本 | `_headers` 允許同源 Wasm 與模型專用的 Hugging Face 來源及 CDN，並允許 WebAssembly 編譯。 |
| Service Worker 腳本 | `_headers` 限制到同源腳本與連線。 |

以實際 Chromium 和兩個 loopback origin 驗證。只設定文件 `<meta>` 時，文件探針遭拒絕，而獨立 URL 載入的 Dedicated Worker 與 Service Worker 皆能建立探針請求。公開站的文件也以 `connect-src 'self'` 阻擋了直接向 Hugging Face 發出的探針，模型 Worker 的下載仍成功。GitHub Pages 不套用專案的 `_headers`，兩支 Worker 的實際回應沒有自訂 CSP 標頭。把 `connect-src 'self'` 加到各 Worker 腳本回應後，兩者均遭拒絕。GitHub Pages 上仍依賴已稽核的 Worker 程式碼、HTTPS 及模型檔的固定雜湊。需要瀏覽器強制執行 Worker CSP 時，應使用能設定回應標頭的獨立 origin。路徑共用同一 origin 的 IndexedDB 與 OPFS 權限。 [CSP 整合規格](https://w3c.github.io/webappsec-csp/#initialize-global-object-csp) · [實機探針](../tests/browser/csp-workers.spec.ts)

## 對外請求與資料留存

- 應用程式及 Service Worker 讀取同源資產，模型下載器只使用固定的 Hugging Face `resolve` 路徑與其 CDN。下載用公開 GET，省略憑證與 referrer。站台與 CDN 仍可取得一般傳輸資訊，例如請求 IP、時間及權重檔名。外部文件連結由使用者觸發。正常分析、潤飾及標註驗證在本機執行。
- 應用程式只回報模型問題代碼與執行階段。合成 Benchmark 需在診斷入口明示 `synthetic: true` 才會保存原始模型回應。它不使用工作區 UI，也不保存一般使用者的原文。
- 原文及圖片預設留在分頁記憶體。個別 opt-in 原稿以及偏好各自存入 IndexedDB。分享暫存由限時且單次讀取的 inbox 保存。Service Worker 快取含公開資產，OPFS 含固定版次的模型。瀏覽器控制資料驅逐和實體儲存，程式清除操作作用於上述 Veilmetry 所擁有的資料。
- 最初的 `pnpm audit` 在開發依賴中回報 SvelteKit、`cookie` 和 Vitest 公告。升級到 SvelteKit 3.1.1、Vitest 4.1.12 及相容工具後，2026 年 11 月 28 日的 `pnpm audit --json` 和 `pnpm audit --prod --json` 分別回報 0 項公告。已審閱鎖定檔、執行期請求位置、應用程式記錄和各瀏覽器儲存用途。 [發布驗證](requirements.md)

## 版本切換

新版 Service Worker 先以新 release key 快取完整的 App Shell 和模型 Worker。已下載的 Wasm 在適用時會從上版快取搬移。新 Wasm 有變更時，已準備模型的裝置會在新版安裝時同步下載。手動編輯的首次安裝跳過大型 Wasm。新版安裝完成後等待舊分頁全部關閉才接管，原本開著的分頁可繼續使用其版本。啟用後只刪除這個部署路徑的舊快取。

`pnpm test:static` 直接以靜態伺服器提供發布資料夾，測試根路徑或 `VEILMETRY_BASE_PATH` 子路徑、兩種 CSP 回應、舊版分頁、快取更新與離線 Wasm。GitHub Pages 的瀏覽器檢查見上方公開站一節。實體裝置的原生安裝／分享仍需在目標裝置驗證。
