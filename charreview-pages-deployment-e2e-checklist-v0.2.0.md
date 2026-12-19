# CharReview GitHub Pages 部署與瀏覽器端 E2E 驗收清單

## 文件名稱

CharReview GitHub Pages 部署與瀏覽器端 E2E 驗收清單 v0.2.0

## 文件用途

記錄材料自主檢查照片產生器的候選前端部署、顏色版本、欄位結構、AI Worker 接線與瀏覽器端端到端驗收條件。

## 文件狀態

`CANDIDATE`。本文件不代表 GitHub Pages 已部署、正式採用或 Runtime 已生效。

## 來源與版本

- 工作副本：`/Users/a2/Documents/Manus/2026-11-24/V43BVc/charreview-pages-migration`
- Branch：`migration/charreview-formal-v0.2.0`
- 修改前 HEAD：`6528f87fb4c3f23d6222ae1e526a8a8f80a07c46`
- Cloudflare Worker：`https://charreview-ai-proxy.icashkin-cmyk.workers.dev/api/whiteboard-extract`
- AI 模型：`gemini-3.5-flash-lite`
- 治理正本：`miko-manus-governance` 分支 `manus/governance-acceptance-hardening-v0.1.1`
- 治理 VERSION：`1.2.72`
- manus-core：`v1.74`

## 本次實際完成範圍

1. `app.js` 新增 IndexedDB v2 與 `ai_records` store。
2. `app.js` 新增 Cloudflare Worker multipart request、timeout、AbortController、防重複提交與錯誤保存。
3. `app.js` 保留原圖 Blob、SHA-256、一般 OCR、OCR_RAW、人工逐字核對、Correction Record、TXT／XLSX／PDF 匯出。
4. `index.html` 明確顯示 Cloudflare Worker、`gemini-3.5-flash-lite`、`AI_DRAFT`／`AI_REVIEW_REQUIRED` 與本機 IndexedDB 保存說明。
5. `styles.css` 新增 AI bridge metadata、錯誤訊息與行動版排列樣式。
6. XLSX 新增獨立 `AI視覺草稿` 工作表；AI 草稿不得取代人工確認欄位。

## 顏色版本與 UI 欄位

### 顏色 Token

| Token | 值 | 用途 |
|---|---|---|
| `--bg` | `#08111f` | 頁面背景基準 |
| `--panel` | `#101c2e` | 主要面板 |
| `--line` | `#28405d` | 邊框與分隔線 |
| `--text` | `#e8f0fa` | 主要文字 |
| `--muted` | `#9cb0c6` | 次要文字 |
| `--cyan` | `#42d8e8` | 品牌、主要操作、資訊標記 |
| `--blue` | `#5d8df4` | 主要按鈕漸層 |
| `--amber` | `#f5bd4f` | AI／待確認／候選狀態 |
| `--green` | `#68d39a` | PASS／完成狀態 |
| `--red` | `#ff7585` | BLOCKED／錯誤狀態 |

### 版本與狀態顯示

- 頁面定位：`GitHub Pages 遷移候選 · 證據優先`
- AI 區標題：`AI VISION DRAFT`
- Worker bridge：`Cloudflare Worker`
- AI model：`gemini-3.5-flash-lite`
- 初始 AI 狀態：`NOT_RUN`
- 成功狀態：`AI_DRAFT`
- 失敗或逾時狀態：`AI_REVIEW_REQUIRED`
- 公開頁面正式部署前：保留 `CANDIDATE`，不得顯示為正式採用

### 主要欄位

| 區域 | 欄位／ID | 規則 |
|---|---|---|
| 上傳 | `photoInput` | 原圖保存為 Blob；建立照片 SHA-256 |
| OCR | `rawText` | `readonly`；只顯示一般 OCR 原始結果 |
| 逐字核對 | `correctedText` | 人工確認文字，不覆寫 `rawText` |
| 逐字核對 | `reviewAction` | 保存人工處理決定與 Correction Record |
| AI bridge | `aiBridgeValue` | 顯示 `Cloudflare Worker` |
| AI model | `aiModelValue` | 顯示 `gemini-3.5-flash-lite` |
| AI status | `aiStatusBadge` | 顯示 `NOT_RUN`、`AI_DRAFT` 或 `AI_REVIEW_REQUIRED` |
| AI draft | `aiDraftText` | JSON 草稿，只讀，不是正式確認值 |
| 不確定欄位 | `aiUncertainValue` | 顯示 Worker 回傳的 `uncertain_fields` |
| AI error | `aiErrorText` | 顯示安全錯誤碼，不顯示 Secret |
| 匯出 | `xlsxBtn` | 產出正式主表、OCR 原始結果與獨立 AI 草稿工作表 |

## GitHub Pages 部署驗收

| ID | 驗收項目 | 預期 | 狀態 |
|---|---|---|---|
| DEP-01 | 目標 Repository | `icashkin-cmyk/charreview-pages` | NOT_RUN |
| DEP-02 | 目標 Branch | `migration/charreview-formal-v0.2.0` 候選分支 | NOT_RUN |
| DEP-03 | Commit | 遠端 Branch HEAD 等於預期 Commit | NOT_RUN |
| DEP-04 | GitHub Pages HTTP | 公開 URL 回 HTTP 200 | NOT_RUN |
| DEP-05 | 靜態資源 | `index.html`、`styles.css`、`app.js`、`ocr-pipeline.js` 可載入 | NOT_RUN |
| DEP-06 | Cache busting | 公開 URL 使用新的 `?v=<commit-or-version>` | NOT_RUN |
| DEP-07 | 公開內容安全 | 不含 API Key、Token、密碼、原始工程照片或未授權資料 | NOT_RUN |
| DEP-08 | 回復 | 可使用 `git revert <commit>` 建立回復 Commit，再 Push 候選分支 | NOT_RUN |

## 瀏覽器端 E2E 驗收

### E2E-A：首次載入與 UI

- [ ] 開啟 GitHub Pages 公開網址。
- [ ] 頁面標題為「材料自主檢查照片產生器」。
- [ ] 深色配色、青色主要操作、琥珀色 AI 區、綠／紅狀態 badge 無重疊或裁切。
- [ ] AI 區顯示 `Cloudflare Worker` 與 `gemini-3.5-flash-lite`。
- [ ] 未選照片時 AI 按鈕維持 disabled，狀態為 `NOT_RUN`。

### E2E-B：照片與原始證據

- [ ] 選擇一張測試白板照片。
- [ ] 頁面顯示原檔名、尺寸、照片編號與 SHA-256。
- [ ] 原圖可在頁面預覽。
- [ ] DevTools IndexedDB 可看到 `jobs` 與 `photos`。
- [ ] 不因 AI 失敗而刪除原圖或 OCR 資料。

### E2E-C：一般 OCR 與逐字核對

- [ ] 執行一般 OCR。
- [ ] `rawText` 顯示 OCR 原始結果且為唯讀。
- [ ] `correctedText` 可人工修改。
- [ ] 保存後建立 `review_sessions`、`review_cells` 與 `correction_records`。
- [ ] 人工文字不覆寫 OCR_RAW。
- [ ] 重新整理頁面後，照片、OCR 與人工核對紀錄仍可讀回。

### E2E-D：AI Worker

- [ ] 選取照片後 AI 按鈕啟用。
- [ ] 點擊一次後按鈕進入「AI 辨識中」，重複點擊不新增重複 request。
- [ ] Network request 使用 `POST /api/whiteboard-extract`。
- [ ] Request 使用 `multipart/form-data`，包含 `image` 與 `meta`。
- [ ] `meta` 包含 `photo_id`、`sha256`、`ocr_raw`。
- [ ] 成功回應顯示 `AI_DRAFT`、模型、`uncertain_fields`、SHA match 與 OCR_RAW preserved。
- [ ] AI 草稿寫入 `ai_records`。
- [ ] AI 草稿不覆寫 `rawText` 或人工確認文字。
- [ ] `ai_records` 重新整理後可讀回。

### E2E-E：AI 失敗出口

- [ ] 模擬 timeout 或取消，頁面不鎖死。
- [ ] 顯示 `AI_REVIEW_REQUIRED` 或安全錯誤碼。
- [ ] 失敗紀錄寫入 `ai_records`。
- [ ] 照片、OCR_RAW、人工核對與 Correction Record 仍可使用。
- [ ] Worker 403／429／5xx 不被誤標為 `AI_DRAFT`。
- [ ] CORS 拒絕不被誤稱為 API authentication 成功。

### E2E-F：XLSX／TXT／PDF

- [ ] TXT 仍可下載。
- [ ] XLSX 仍包含 `材料自主檢查照片`、`檢查人員`、`OCR原始結果`。
- [ ] `OCR原始結果` 維持獨立且唯讀語意。
- [ ] XLSX 新增 `AI視覺草稿`。
- [ ] AI 草稿欄位標示需人工確認，不進正式人工確認欄位。
- [ ] PDF 仍可下載。
- [ ] 匯出紀錄寫入 `artifacts`。

### E2E-G：手機／行動版

- [ ] iPhone Safari 或等效行動瀏覽器可開啟頁面。
- [ ] 上傳按鈕可操作。
- [ ] AI panel、逐字核對與匯出按鈕不水平溢出。
- [ ] 長 SHA-256、錯誤訊息與不確定欄位可換行。
- [ ] 上傳、OCR、AI、人工核對與匯出按鈕可在觸控下完成。

## 已完成的非瀏覽器證據

- `node --check app.js`：PASS
- `node --check ocr-pipeline.js`：PASS
- `node --check worker/whiteboard-extract.js`：PASS
- `git diff --check`：PASS
- HTML／JavaScript DOM ID 綁定：PASS，33 個 ID
- 前端明文 Secret 掃描：PASS
- Worker 白名單 Origin live smoke test：PASS，HTTP 200、`AI_DRAFT`
- Worker SHA-256：PASS，`sha256_match=true`
- Worker OCR 保留：PASS，`ocr_raw_preserved=true`
- 非白名單 Origin：PASS，HTTP 403、`ORIGIN_NOT_ALLOWED`

## 未完成／未知／阻塞項目

- GitHub Pages 候選 Commit／Push：本文件建立時尚未完成。
- 公開頁面瀏覽器 E2E：NOT_RUN。
- IndexedDB read-back：NOT_RUN，需瀏覽器工具或使用者實機。
- 手機實機：NOT_RUN。
- 獨立稽核：`INDEPENDENT_AUDIT_NOT_RUN`。
- GitHub Pages Runtime：UNKNOWN，必須在 Push 後以公開 URL、資源載入與瀏覽器操作驗證。

## 回復方式

若公開頁面驗收失敗，保留原始 Commit 與失敗證據，使用：

```bash
git revert <candidate-commit>
git push origin migration/charreview-formal-v0.2.0
```

回復後必須重新讀回遠端 Branch HEAD、GitHub Pages HTTP、資源版本與瀏覽器狀態，不得直接宣稱已回復成功。

## 後續動作

1. 完成只包含本輪候選檔案的 Commit。
2. Push 至 `migration/charreview-formal-v0.2.0`。
3. 讀回遠端 HEAD。
4. 依 DEP-01～DEP-08 與 E2E-A～E2E-G 執行公開頁面驗收。
5. 在所有必要驗收 PASS 前，不停用 Manus SOURCE，不宣稱正式採用。

## v0.2.1 AI-first 流程決策追加

### 決策紀錄

- 決策時間：2026-12-19 Asia/Taipei
- 授權者：MIKO
- 採用方案：A
- 決策：上傳照片後先執行 Cloudflare Worker／`gemini-3.5-flash-lite` AI；若回傳 `AI_DRAFT`，可立即產生帶有 `_AI草稿` 標記的 TXT／XLSX／PDF；正式 XLSX 仍需人工確認。
- AI 失敗、逾時、被拒絕或回傳 `AI_REVIEW_REQUIRED` 時，才啟用一般 OCR、逐字核對與人工確認出口。
- 不變更：原始照片、SHA-256、OCR_RAW、`ai_records`、Correction Record、修改歷史、匯出紀錄與既有正式 XLSX 工作表。
- 可逆性：移除本輪 AI-first gating 與草稿檔名邏輯即可回復原流程；原始 v0.2.0 Commit 保留，不覆寫歷史。

### 新增驗收條件

- AI 未執行時，一般 OCR 不作為第一步；UI 應優先要求執行 AI。
- `AI_DRAFT` 可啟用 AI 草稿 TXT／XLSX／PDF，檔名必須包含 `_AI草稿`。
- AI 草稿輸出不得被命名為正式材料自主檢查 XLSX。
- AI 草稿 XLSX 必須保留 `AI視覺草稿` 工作表，且人工確認欄位不得被 AI 直接填入。
- AI 成功後一般 OCR 不應覆蓋 AI-first 流程；只有 AI 非 `AI_DRAFT` 時才顯示一般 OCR／人工確認出口。
- 正式 XLSX 仍須有人工確認或既有 Correction Record，並使用原正式檔名。
