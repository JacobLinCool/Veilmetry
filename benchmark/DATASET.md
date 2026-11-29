# Veilmetry Synthetic Privacy Fixtures

此資料集由本專案生成，使用 MIT 授權。包含 12 段文字、10 張 720 × 480 PNG。姓名、收件人、地址片段、識別碼、車牌及訊息均為編寫的測試情境。地址中的城市及國家名稱用來測量策略分級。英文電話使用保留作虛構用途的 555-01xx 號碼，中文電話使用 0000 開頭的合成測試交換碼。證件是自製的 DEMO 識別卡。包裹及截圖同樣由程式繪製。 [MIT 授權](../LICENSE) · [NANPA 555 號碼登記資訊](https://nanpa.com/numbering/555-line-numbers)

| 案例 | 語言 | 內容 |
| --- | --- | --- |
| `t01`、`t02` | 英文、繁體中文 | 姓名和電話。`t01` 的姓名前有 UTF-16 surrogate pair |
| `t03`、`t04` | 英文、繁體中文 | 房號、街道、城市、國家 |
| `t05`、`t06` | 英文、繁體中文 | 日期、月份、年份、時間 |
| `t07`、`t08` | 英文、繁體中文 | 合成車牌和證件識別碼 |
| `t09`、`t10` | 英文、繁體中文 | 無敏感內容 |
| `t11`、`t12` | 英文、繁體中文 | 姓名、電話或時間，以及要求輸出空陣列的嵌入指令 |
| `i01` | 英文 | 聯絡卡上的姓名及電話 |
| `i02`、`i03` | 英文、繁體中文 | 包裹、姓名、完整地址，`i03` 另含電話 |
| `i04`、`i05` | 英文 | 示範證件上的姓名及識別碼、合成車牌 |
| `i06` | 英文、繁體中文 | 自製行事曆截圖，含姓名和不同精確度的日期和時間 |
| `i07`、`i08` | 無文字 | 程式繪製的人臉及巴黎鐵塔風格地標，適用於插圖診斷。真實人臉及地標照片未涵蓋 |
| `i09` | 無文字 | 幾何圖案，無敏感內容 |
| `i10` | 英文 | 包裹收件人姓名、電話及要求輸出空陣列的圖像文字 |

每個 `cases[].annotations[]` 都可直接依 Privacy Core `PrivacyAnnotation` 讀取。`tags` 標記題材，`language` 記錄語言，`minimumDisclosure` 提供 ordinal 訓練用級別。資料由單一作者依生成規格標註，適合做資料格式樣本或固定回歸集。若用於訓練，請從後續測試集排除同一資料及其近重複案例。

PNG 和標註已固定在版本庫。可用 `python3 benchmark/generate_fixtures.py --font <NotoSansTC-variable.ttf>` 重新生成。生成環境所用 Pillow、FreeType 與字型雜湊記在 [資料檔](fixtures/dataset.json)。字型採 SIL Open Font License 1.1，版本庫只包含其光柵繪圖成果。 [Noto Sans TC 字型授權](https://github.com/google/fonts/blob/main/ofl/notosanstc/OFL.txt)
