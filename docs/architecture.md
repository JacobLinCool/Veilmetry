# Veilmetry 架構

## 執行路徑

```text
使用者來源 ── InputAdapter ──> PrivacyInput ── PrivacyAnalyzer ──> ModelProvider
                                    │                                 │
                                    │                         驗證 PrivacyAnnotation
                                    │                                 │
                                    ├──── PolicyEngine <──── policy + annotations + overrides
                                    │          │
                                    │       MaskPlan
                                    │          │
                                    └──── Sanitizer ──── Verifier ────> 預覽與匯出
```

| 模組 | 責任 |
| --- | --- |
| `packages/privacy-core` | 定義 `InputAdapter`、`ModelProvider`、`ToolProvider`、`PrivacyAnnotation` 等框架契約。`PrivacyAnalyzer` 驗證分析結果。`PolicyEngine`、`MaskEngine`、`OverrideManager`、`Sanitizer` 和 `Verifier` 決定、渲染並檢查遮蔽。 |
| `packages/model-lfm` | 本機 Web Worker 和 WebGPU 推論、模型串流雜湊、OPFS 快取、PP-OCRv6 small 文字定位與 LFM 語意分析。`lfmAnnotationTool` 依 `ToolProvider` 契約驗證並轉換結構化輸出。 |
| `apps/web` | SvelteKit 靜態 PWA。瀏覽器 adapter 負責檔案解碼、Canvas 像素、PNG 編碼及分享能力偵測。互動編輯器以 Core 的原文區間和原圖座標工作。 |

Core 以 ES 標準型別處理文字或 RGBA。公開套件由純 Node 測試驗證。`JointPrivacyAnalyzer` 與 `PrivacyQuantifier` 保留多項資料及量化匿名估計的契約。估計值預留參考人口和假設欄位，目前沒有匿名性估計實作。 [獨立測試](../packages/privacy-core/test/standalone.node.test.mjs)

## 揭露等級與座標

每個類別各有一個 0–4 的級別。數字越大，保護程度越高。

| 類別 | Level 0 | Level 1 | Level 2 | Level 3 | Level 4 |
| --- | --- | --- | --- | --- | --- |
| 身分 | 完整線索 | 去除聯絡方式與精確帳號 | 保留姓名片段等較粗線索 | 保留角色等一般線索 | 依標註隱藏全部身分線索 |
| 地點 | 完整地址 | 街道 | 城市 | 國家 | 依標註隱藏地點 |
| 時間 | 精確時間 | 日期 | 年月 | 年份 | 依標註隱藏時間 |

一筆標註包含 ID、範圍，及各類別的 `minimumDisclosure`。此值是該類別**從哪一級起需要遮蔽**的門檻，取值 1–4。譬如出現在原文中的國名可設為 4、城市設為 3、街道設為 2、門牌設為 1。若同一範圍符合多個類別，任一類別的政策達到門檻，就會進入自動遮蔽。固定手動修改時，提高政策級別至多增加遮蔽區域。改變政策只重算確定性的遮蔽計畫。

- 文字以原文 UTF-16 code unit 索引表示 `[start, end)`，跨越 UTF-16 surrogate pair 中間的邊界會遭拒絕。保留片段依原順序、原字元輸出。每一段連續遮蔽以一個 `█` 取代。
- 匯入及編輯會偵測可能影響顯示的隱藏控制字元。移除操作透過原文修改路徑執行，會使既有字元座標失效。輸出使用使用者最後確認的文字及遮蔽計畫。
- 圖片區域使用原圖座標。既有 `ImageBox` 是半開的整數矩形。新增的 `ImageQuad` 以四個環向頂點表示嚴格凸四邊形，支援旋轉及梯形，允許圖片邊界上的次像素座標。IndexedDB 既有矩形資料可直接讀取。
- Core 將所有與四邊形有正面積交集的 1 × 1 像素格納入遮蔽。僅接觸邊或頂點的像素保持原樣。Rasterizer 以二進位浮點值的精確比例處理像素邊界，再輸出不重疊的整數矩形。手動修改、預覽與 Verifier 一律使用這份遮蔽計畫。遮蔽像素填入不透明黑色 RGBA `[0, 0, 0, 255]`。
- 對每一文字位置或像素，最後套用的手動編輯優先。`force-protect` 遮蔽、`force-reveal` 揭露、`auto` 恢復該座標的自動政策。完整的原始標註與 Override 分開保存。移除一筆 Override 後，該位置由前一筆適用編輯或自動政策決定。
- 編輯器移動 AI 標註時保留原始建議，並用局部覆寫保存新範圍。該標註的舊範圍退出運算，同一位置其他標註的遮蔽仍由其策略決定。將該標註恢復為自動時，會回到原始模型範圍。

## 模型與資料流

官方模型版本固定為 `66c9ffac70c3d986fe762cb59fb82372c58e97a9`。Web Worker 使用原生 WebGPU Execution Provider、`decoder_q4f16` 及 `vision_encoder_q8`。Prefill 每批最多 1,024 個 token，單次分析最多輸入 8,192 個 token、生成 1,024 個 token，並將影像限制在 512 個模型 token 內。文字回傳可定位的原文片段，非文字影像路徑回傳有類型標記的歸一化框。每個完整 JSON 列各自使用嚴格的格式、類別與幾何驗證。合法列可保留，無法驗證的列會讓本次結果標為不完整。 [官方 WebGPU 匯出指南](https://github.com/Liquid4All/onnx-export#46-lfm3-families-on-webgpu) · [ONNX Runtime 大模型外部資料](https://onnxruntime.ai/docs/tutorials/web/large-models.html)

### 圖片文字

PP-OCRv6 small 的官方 ONNX 偵測器和辨識器在相同 Worker 裡以單執行緒 WebAssembly 執行，LFM 在 WebGPU 執行。偵測在長邊至多 1,280 像素的圖上找文字行。辨識從原圖按四角取樣，使用 CTC 字元位置及筆畫對比估計字元邊界。定位預留餘量，將敏感字串映回原圖四邊形。對位信心不足時，已判定敏感的片段使用整行範圍，並標示分析不完整。這項取捨可能在相鄰欄位間多遮幾個筆畫。

辨識行依主要文字方向排序，再合併同一列的鄰近片段。逐字稿透過既有 LFM 文字推論及驗證流程取得敏感欄位，保留 UTF-16 偏移以便對回原圖。較長的內容分成重疊視窗。姓名、門牌、街道及時間等類型對應各自的起遮級。若 LFM 判定整段是地址或日期，且字串可在逐字稿精確定位，程式會拆開支援格式。未知格式保留完整範圍並標示不完整。已辨識的文字行先在一份記憶體副本遮蔽，再交給 LFM 辨認人臉及地標。影像尺寸和座標保持一致，回覆只接受列舉的非文字類型。OCR 文字、信心與對位細節均在本機 Worker 記憶體，正常分析只回傳驗證後的區域及問題代碼。 [OCR 比較規格與結果](../benchmark/OCR-COMPARISON.md)

應用程式和 Worker 在本機記憶體處理原始資料。新項目在分頁重載後消失。逐項 opt-in 才會把原稿、標註、局部編輯和分析狀態保存到 IndexedDB。已保存項目使用版本比較的交易，跨分頁通知只傳遞 ID，收到後再讀取本機資料。從早期版本移轉時，舊存檔在同一筆交易讀至當前分頁並刪除。偏好獨立保存。

Web Share Target 的 multipart POST 由同源 Service Worker 接收。驗證後寫入有期限的收件匣，並在同一交易取出與刪除。跳轉片段使用不透明收件識別碼。服務程式只快取公開 App Shell 和執行資源。八個 LFM 檔與三個 OCR 檔在下載及重新載入時，用增量 SHA-256 驗證後交給推論器，OPFS 寫入與刪除使用 Web Locks。 [發布與請求稽核](release.md)

## 預覽、輸出與實驗潤飾

最終預覽由 Sanitizer 產生並交給 Verifier。複製、下載和系統分享使用相同的已驗證輸出。實驗潤飾由使用者確認後另行觸發。Verifier 只為符合非空遮蔽計畫且通過隱藏片段檢查的文字建立不可變的 `VerifiedRedactedText`。Provider 驗證該能力物件並自行建構訊息。潤飾訊息只含操作類型和遮蔽後字串。原稿、座標、被遮蔽片段留在分頁。推論器共享模型權重，每次建立新的提示、KV cache 和輸出陣列，並在結束時釋放推論用張量。 [驗證程式](../packages/privacy-core/src/verifier.ts) · [Worker 訊息測試](../tests/model/official-lfm.spec.ts)

候選文字以確定性程式比較 `█` 的數量。片段檢查比較經 NFKC、大小寫及隱形字元正規化的被遮蔽區間，也比對去除標點後的整段和連續詞。仍可能漏掉語意轉述，或拒絕與隱藏片段碰巧相同的正常詞。通過後以新分析檢查候選文字，對照原先保留的標註片段與類別，列出新辨識的區域。使用者另行接受才會有潤飾副本。遮蔽計畫改變時，實驗結果會失效。

`Verifier` 檢查遮蔽內容是否符合計畫與原始資料。例如，一般路名也可能因與別處的照片並列而讓人識別住所，或者模型忽略圖中的反射人臉。這些風險要透過人工檢查與補遮，或由後續的聯合分析能力處理。
