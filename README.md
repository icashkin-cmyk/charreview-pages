# CharReview Pages｜材料自主檢查照片產生器遷移候選

本 Repository `icashkin-cmyk/charreview-pages` 是從 Manus 託管的新版 CharReview 讀回後建立的 GitHub Pages 靜態前端遷移候選。它不是 Manus Streamlit/Python Runtime 的直接複製，也不是正式跨裝置產品。

## 來源與目標

- **Manus SOURCE**：Streamlit/Python，包含照片上傳、一般 OCR、Job、逐字核對、SQLite ReviewStore 與 Python XLSX pipeline；其 Runtime 與檔案系統不能由 GitHub Pages 直接執行。
- **GitHub Pages 目標**：瀏覽器端靜態 HTML/CSS/JavaScript，使用 IndexedDB 保存同一瀏覽器的 Job、原圖 blob、SHA-256、OCR_RAW、逐字修正與匯出 artifact。
- **未遷移為正式能力**：跨裝置資料庫、登入與 owner mapping、伺服器備份復原、正式權限控管及獨立後端。

## 可驗證功能

目前候選介面提供：

1. 照片上傳與原圖 blob 保存。
2. 原圖 SHA-256、MIME、檔案大小與影像尺寸記錄。
3. 一般 OCR：瀏覽器載入 Tesseract.js，優先 `chi_tra+eng`，失敗時嘗試 `eng`。
4. 同一 Job 的 OCR_RAW 唯讀顯示。
5. 人工確認與 correction record；人工文字不覆寫 OCR_RAW。
6. TXT、XLSX、PDF 瀏覽器端匯出，並將輸出 artifact 的 hash 與 blob 保存至 IndexedDB。
7. 重新載入同一瀏覽器後讀回最近 Job、OCR 與逐字核對資料。

上述功能仍須以實際瀏覽器 E2E 與公開網址讀回結果判定，程式存在不等於測試 PASS。

## 資料保存界線

IndexedDB 是**本機瀏覽器資料庫**，不是 GitHub Pages 提供的雲端資料庫。清除瀏覽器網站資料、換裝置、換瀏覽器或私人瀏覽模式，可能使資料不可讀回。未接上獨立持久化服務前，不得宣稱跨裝置歷史資料庫已完成。

原始工程照片、真實 OCR JSON、真實材料參考資料、個人資料與本機工作區 evidence 不得提交至公開 Repository。`data/` 與 `photos/` 內的 fixture 是合成／去識別化測試資料，不代表真實工程照片或真實 OCR 結果。

## 外部依賴與限制

- Tesseract.js：`https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js`
- SheetJS：`https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js`
- jsPDF：`https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js`

若 CDN、traineddata 或瀏覽器網路政策阻擋，對應功能必須標示 `BLOCKED` 或 `FAIL`，不能把按鈕存在當成 OCR／匯出成功。XLSX 目前保存照片檔名與 SHA-256 等證據欄位；是否將原圖二進位完整嵌入 XLSX，需另行驗收，不能由此 README 推定。

## 舊版保護

`https://icashkin-cmyk.github.io/photo-ocr-excel/` 及其 Repository 是既有逐字核對輔助版本，本遷移不覆蓋、不刪除、不修改。此候選的合成 fixture 也不得冒稱正式工程資料。

## 狀態語意

本頁是遷移候選。`LOCAL_DEVICE_ONLY`、`NOT_CONNECTED`、`CANDIDATE` 是刻意保留的限制標籤；它們不代表正式部署、跨裝置資料服務或 Manus 停用已完成。Manus 網站在 GitHub Pages 全部驗收與逐站停用授權前必須保留。
