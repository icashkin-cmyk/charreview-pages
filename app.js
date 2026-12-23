/* CharReview GitHub Pages migration candidate
 * Source parity: Manus Streamlit Job -> browser Job
 * Persistence: IndexedDB only (same device/browser); no cloud database claim.
 * AI bridge: GitHub Pages -> Cloudflare Worker -> Gemini 3.5 Flash-Lite.
 */
const DB_NAME = 'charreview-pages';
const DB_VERSION = 3;
const AI_WORKER_ENDPOINT = 'https://charreview-ai-proxy.icashkin-cmyk.workers.dev/api/whiteboard-extract';
const AI_MODEL = 'gemini-3.5-flash-lite';
const AI_TIMEOUT_MS = 90000;
const STORE_NAMES = ['jobs', 'photos', 'ocr_records', 'ai_records', 'ai_confirmations', 'review_sessions', 'review_cells', 'correction_records', 'artifacts'];
const state = { db: null, job: null, photos: [], selectedPhotoId: null, ocr: new Map(), ai: new Map(), aiConfirmations: new Map(), reviews: new Map(), busy: false, aiBusy: false };
let bootReady = Promise.resolve();
const $ = (s) => document.querySelector(s);
const now = () => new Date().toISOString();
const uid = (prefix) => `${prefix}_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`}`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2600); }
function requestPromise(req) { return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); }); }
function txPromise(tx) { return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted')); }); }
function keyPathForStore(name) { return ({ jobs: 'jobId', photos: 'photoId', ocr_records: 'ocrRecordId', ai_records: 'aiRecordId', ai_confirmations: 'confirmationId', review_sessions: 'reviewId', review_cells: 'reviewCellId', correction_records: 'correctionId', artifacts: 'artifactId' })[name]; }
async function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => { const db = req.result; for (const name of STORE_NAMES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: keyPathForStore(name) }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function put(store, value) { const tx = state.db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); await txPromise(tx); return value; }
async function getAll(store) { return new Promise((resolve, reject) => { const tx = state.db.transaction(store, 'readonly'); const request = tx.objectStore(store).getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted')); }); }
async function clearStore(store) { const tx = state.db.transaction(store, 'readwrite'); tx.objectStore(store).clear(); await txPromise(tx); }
async function sha256(blob) { const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()); return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
function readImageMeta(blob) { return new Promise((resolve) => { const url = URL.createObjectURL(blob); const img = new Image(); img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url); }; img.onerror = () => { resolve({ width: null, height: null }); URL.revokeObjectURL(url); }; img.src = url; }); }
async function ensureJob() { if (state.job) return state.job; state.job = { jobId: uid('job'), status: 'uploaded', createdAt: now(), updatedAt: now(), schemaVersion: 2, source: 'github-pages', persistence: 'indexeddb-local-device', expiresAt: null }; await put('jobs', state.job); return state.job; }
function selectedPhoto() { return state.photos.find((p) => p.photoId === state.selectedPhotoId) || null; }
function selectedOcr() { const p = selectedPhoto(); return p ? state.ocr.get(p.photoId) : null; }
function selectedAi() { const p = selectedPhoto(); return p ? state.ai.get(p.photoId) : null; }
function selectedReview() { const p = selectedPhoto(); return p ? state.reviews.get(p.photoId) : null; }
function hasAiDraftOutput() { return [...state.ai.values()].some((record) => record.status === 'AI_DRAFT'); }
function draftOnlyExport() { return hasAiDraftOutput() && state.reviews.size === 0; }
async function uploadFiles(files) {
  if (!files.length) return;
  await bootReady;
  state.job = null; state.photos = []; state.ocr.clear(); state.ai.clear(); state.reviews.clear(); state.selectedPhotoId = null;
  await ensureJob();
  for (let i = 0; i < files.length; i++) {
    const file = files[i]; const blob = new Blob([await file.arrayBuffer()], { type: file.type || 'application/octet-stream' }); const meta = await readImageMeta(blob);
    const photo = { photoId: uid('photo'), jobId: state.job.jobId, photo_nnn: String(i + 1).padStart(3, '0'), originalName: file.name, mimeType: file.type, size: file.size, width: meta.width, height: meta.height, sha256: await sha256(blob), blob, createdAt: now() };
    state.photos.push(photo); await put('photos', photo);
  }
  state.job.status = 'review_required'; state.job.updatedAt = now(); await put('jobs', state.job); state.selectedPhotoId = state.photos[0].photoId; render(); toast(`已建立 Job，保存 ${state.photos.length} 張原圖`);
}
function loadScript(src, globalName) { return new Promise((resolve, reject) => { if (window[globalName]) return resolve(window[globalName]); const script = document.createElement('script'); script.src = src; script.async = true; script.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} 載入後不存在`)); script.onerror = () => reject(new Error(`無法載入 ${src}`)); document.head.appendChild(script); }); }
async function getTesseract() { return loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', 'Tesseract'); }
async function runOCR() {
  if (!state.photos.length || state.busy) return; state.busy = true; $('#ocrBtn').disabled = true; $('#ocrBadge').textContent = 'OCR 候選執行中'; $('#ocrBadge').className = 'status-badge running';
  try {
    const Tesseract = await getTesseract();
    for (const photo of state.photos) {
      $('#photoTitle').textContent = `${photo.originalName} · OCR 候選中`;
      const meta = { width: photo.width, height: photo.height }; const quality = window.CharReviewOCR.assess(meta);
      const candidates = await window.CharReviewOCR.recognizeCandidates(photo.blob, Tesseract, (m) => { if (m.status === 'recognizing text') $('#ocrBadge').textContent = `OCR ${Math.round((m.progress || 0) * 100)}%`; });
      const rawCandidate = candidates.find((x) => x.variant === 'original_scaled') || candidates[0] || { text: '', confidence: null }; const rawText = rawCandidate.text || '';
      const record = { ocrRecordId: uid('ocr'), jobId: state.job.jobId, photoId: photo.photoId, ocrVersion: 'tesseract.js-5-browser-candidates-v1', mode: 'GENERAL_OCR_CANDIDATE', rawText, normalizedText: rawText.replace(/\r\n/g, '\n'), rawSha256: await sha256(new Blob([rawText])), reviewStatus: rawText.trim() ? 'review_required' : 'empty_requires_manual', quality, candidates, readerResultJson: JSON.stringify({ engine: 'Tesseract.js', confidence: rawCandidate.confidence ?? null, candidateCount: candidates.length, noAutomaticVoting: true }), createdAt: now() };
      state.ocr.set(photo.photoId, record); await put('ocr_records', record);
    }
    state.job.status = 'ocr_complete'; state.job.updatedAt = now(); await put('jobs', state.job); $('#ocrBadge').textContent = 'OCR 候選完成，需人工核對'; $('#ocrBadge').className = 'status-badge pass'; toast('已保存多版本 OCR 候選；未自動猜測或覆蓋原文');
  } catch (error) { const detail = error?.message || String(error || 'UNKNOWN_ERROR'); $('#ocrBadge').textContent = 'OCR 失敗，請人工輸入'; $('#ocrBadge').className = 'status-badge blocked'; toast(`OCR 失敗：${detail}`); }
  finally { state.busy = false; render(); }
}
function aiRecordFromEnvelope(envelope, photo) {
  return { aiRecordId: uid('ai'), jobId: state.job.jobId, photoId: photo.photoId, provider: envelope.provider || 'gemini-api-free-tier', model: envelope.model || AI_MODEL, status: envelope.status || 'AI_REVIEW_REQUIRED', contractId: envelope.contract_id || 'F-AI-CONTRACT-01', clientSha256: envelope.client_sha256 || photo.sha256, serverSha256: envelope.server_sha256 || null, sha256Match: Boolean(envelope.sha256_match), ocrRawPreserved: Boolean(envelope.ocr_raw_preserved), fields: envelope.fields || null, uncertainFields: Array.isArray(envelope.uncertain_fields) ? envelope.uncertain_fields : ['ALL_FIELDS_PENDING_MANUAL_REVIEW'], rawModelText: envelope.trace?.raw_model_text || null, error: envelope.error || null, receivedAt: envelope.trace?.received_at || now() };
}
async function runAiDraft() {
  const photo = selectedPhoto(); if (!photo || state.aiBusy) return;
  state.aiBusy = true; render();
  const controller = new AbortController(); const timeoutId = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    const ocr = selectedOcr() || {}; const form = new FormData(); form.append('image', photo.blob, photo.originalName || 'photo.jpg'); form.append('meta', JSON.stringify({ photo_id: photo.photoId, sha256: photo.sha256, ocr_raw: ocr.rawText || '' }));
    const response = await fetch(AI_WORKER_ENDPOINT, { method: 'POST', body: form, signal: controller.signal });
    const envelope = await response.json(); const record = aiRecordFromEnvelope(envelope, photo);
    state.ai.set(photo.photoId, record); await put('ai_records', record); state.job.status = envelope.status === 'AI_DRAFT' ? 'ai_draft_review_required' : 'ai_review_required'; state.job.updatedAt = now(); await put('jobs', state.job);
    if (!response.ok || envelope.status !== 'AI_DRAFT') throw new Error(envelope.error?.code || 'AI_REVIEW_REQUIRED');
    toast('AI 草稿已保存；可先匯出草稿，正式 XLSX 仍需人工確認');
  } catch (error) {
    const message = error?.name === 'AbortError' ? 'AI_REQUEST_TIMEOUT' : (error?.message || 'AI_REQUEST_FAILED');
    const failedRecord = { aiRecordId: uid('ai'), jobId: state.job.jobId, photoId: photo.photoId, provider: 'Cloudflare Worker', model: AI_MODEL, status: 'AI_REVIEW_REQUIRED', contractId: 'F-AI-CONTRACT-01', clientSha256: photo.sha256, serverSha256: null, sha256Match: false, ocrRawPreserved: true, fields: null, uncertainFields: ['ALL_FIELDS_PENDING_MANUAL_REVIEW'], rawModelText: null, error: { code: message, message: 'AI request did not produce a usable draft' }, receivedAt: now() };
    state.ai.set(photo.photoId, failedRecord); await put('ai_records', failedRecord); state.job.status = 'ai_review_required'; state.job.updatedAt = now(); await put('jobs', state.job); toast(`AI 辨識未完成：${message}`);
  } finally { clearTimeout(timeoutId); state.aiBusy = false; render(); }
}
async function saveReview() {
  const photo = selectedPhoto(); const ocr = selectedOcr(); if (!photo || !ocr) return;
  const correctedValue = $('#correctedText').value; const action = $('#reviewAction').value; const reviewId = selectedReview()?.reviewId || uid('review');
  const review = { reviewId, jobId: state.job.jobId, status: 'saved', reviewer: 'local-browser-user', createdAt: selectedReview()?.createdAt || now(), completedAt: now() };
  const cell = { reviewCellId: uid('cell'), reviewId, jobId: state.job.jobId, photoId: photo.photoId, ocrRecordId: ocr.ocrRecordId, fieldName: 'document', originalValue: ocr.rawText, candidateValue: null, correctedValue, action, evidenceIds: [], createdAt: now() };
  const correction = { correctionId: uid('correction'), jobId: state.job.jobId, photoId: photo.photoId, ocrRecordId: ocr.ocrRecordId, payloadJson: JSON.stringify({ original: ocr.rawText, corrected: correctedValue, action }), createdAt: now() };
  await put('review_sessions', review); await put('review_cells', cell); await put('correction_records', correction); state.reviews.set(photo.photoId, { review, cell, correction });
  ocr.reviewStatus = action === 'KEEP_UNKNOWN' ? 'review_required' : 'human_confirmed'; await put('ocr_records', ocr); state.ocr.set(photo.photoId, ocr); state.job.status = 'review_in_progress'; state.job.updatedAt = now(); await put('jobs', state.job); $('#reviewStatus').textContent = `已保存 correction record：${correction.correctionId}`; toast('逐字核對已寫入 IndexedDB；OCR raw 未覆寫'); render();
}
function rowsForExport() {
  return state.photos.map((p) => {
    const o = state.ocr.get(p.photoId) || {}; const r = state.reviews.get(p.photoId); const ai = state.ai.get(p.photoId); const fields = ai?.fields || {};
    return { 照片編號: p.photo_nnn, 原檔名: p.originalName, 照片SHA256: p.sha256, 寬度: p.width || '', 高度: p.height || '', OCR原始結果: o.rawText || '', 人工確認文字: r?.cell?.correctedValue || '', 處理方式: r?.cell?.action || 'NOT_REVIEWED', AI狀態: ai?.status || 'NOT_RUN', AI模型: ai?.model || '', AI工程名稱草稿: fields.project_name?.value || '', AI檢查人員草稿: fields.supervisor?.value || '', AI承包商草稿: fields.contractor?.value || '', AI檢查項目草稿: fields.inspection_item?.value || '', AI日期草稿: fields.date?.value || '', AI材料項目草稿: JSON.stringify(fields.items || []), AI不確定欄位: JSON.stringify(ai?.uncertainFields || []), AI需人工確認: ai ? 'YES' : 'NOT_RUN', OCR紀錄ID: o.ocrRecordId || '', CorrectionRecordID: r?.correction?.correctionId || '', AIRecordID: ai?.aiRecordId || '' };
  });
}
function textPayload() { return [`Job ID：${state.job.jobId}`, `狀態：${state.job.status}`, '', ...rowsForExport().map((r) => Object.entries(r).map(([k, v]) => `${k}：${v}`).join('\n'))].join('\n\n'); }
async function saveArtifact(type, fileName, blob) { const artifact = { artifactId: uid('artifact'), jobId: state.job.jobId, artifactType: type, fileName, sha256: await sha256(blob), blob, createdAt: now() }; await put('artifacts', artifact); return artifact; }
function downloadBlob(blob, fileName) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
async function exportTxt() { const draft = draftOnlyExport(); const blob = new Blob([textPayload()], { type: 'text/plain;charset=utf-8' }); const artifact = await saveArtifact('txt', draft ? '材料自主檢查照片_AI草稿.txt' : '材料自主檢查照片.txt', blob); downloadBlob(blob, artifact.fileName); $('#exportStatus').textContent = `${draft ? 'AI 草稿 TXT' : 'TXT'} 已產出 · ${artifact.sha256.slice(0, 12)}…`; }
function formalFieldValue(row, key) { return row?.[key] || ''; }
async function buildFormalWorkbook() {
  const ExcelJS = await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js', 'ExcelJS');
  const workbook = new ExcelJS.Workbook(); workbook.creator = 'CharReview'; workbook.created = new Date();
  const sheet = workbook.addWorksheet('材料自主檢查照片', { views: [{ showGridLines: false }] });
  sheet.pageSetup = { orientation: 'portrait', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const widths = [15, 15, 15, 15, 18, 18, 18, 18]; widths.forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  const thin = { style: 'thin', color: { argb: 'FF222222' } }; const medium = { style: 'medium', color: { argb: 'FF222222' } };
  const allThin = { top: thin, left: thin, bottom: thin, right: thin }; const outer = { top: medium, left: medium, bottom: medium, right: medium };
  sheet.mergeCells('A1:H1'); sheet.getCell('A1').value = '材料自主檢查照片'; sheet.getCell('A1').font = { name: 'Microsoft JhengHei', size: 16, bold: true }; sheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }; sheet.getCell('A1').border = outer; sheet.getRow(1).height = 30;
  const rows = rowsForExport(); const rowByPhoto = new Map(rows.map((row) => [row.照片編號, row]));
  let start = 3;
  for (let index = 0; index < state.photos.length; index += 1) {
    const photo = state.photos[index]; const row = rowByPhoto.get(photo.photo_nnn) || {}; const end = start + 15; const ai = state.ai.get(photo.photoId); const confirmation = state.aiConfirmations.get(photo.photoId); const confirmed = confirmation?.confirmedFields || {};
    sheet.mergeCells(start, 1, start + 1, 4); const photoCell = sheet.getCell(start, 1); photoCell.value = `照片 ${photo.photo_nnn}`; photoCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; photoCell.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FF666666' } }; photoCell.border = outer;
    sheet.mergeCells(start + 2, 1, end - 3, 4); const imageCell = sheet.getCell(start + 2, 1); imageCell.value = '（原始照片嵌入區）'; imageCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; imageCell.font = { name: 'Microsoft JhengHei', size: 9, color: { argb: 'FF999999' } }; imageCell.border = outer;
    [[end - 2, photo.originalName], [end - 1, 'SHA-256'], [end, photo.sha256]].forEach(([r, value]) => { sheet.mergeCells(r, 1, r, 4); const cell = sheet.getCell(r, 1); cell.value = value; cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; cell.font = { name: 'Microsoft JhengHei', size: 8, color: { argb: 'FF666666' } }; cell.border = outer; });
    for (let r = start; r <= end; r += 1) for (let c = 5; c <= 8; c += 1) { sheet.getCell(r, c).border = allThin; sheet.getCell(r, c).alignment = { vertical: 'top', wrapText: true }; }
    const project = confirmed.project_name || formalFieldValue(row, 'AI工程名稱草稿'); const inspection = confirmed.inspection_item || formalFieldValue(row, 'AI檢查項目草稿'); const supervisor = confirmed.supervisor || formalFieldValue(row, 'AI檢查人員草稿');
    let materials = ''; const confirmedItems = Array.isArray(confirmed.items) ? confirmed.items : null; try { materials = (confirmedItems || JSON.parse(formalFieldValue(row, 'AI材料項目草稿') || '[]')).map((item) => `${item.spec_model || ''} (${item.qty || ''}${item.unit || ''})`).join('\n'); } catch (_) { materials = formalFieldValue(row, 'AI材料項目草稿'); }
    const labelFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6F6F6' } }; const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEDED' } };
    [[start, '分項工程名稱：', project], [start + 2, '檢查項目：', inspection]].forEach(([r, label, value]) => { sheet.mergeCells(r, 5, r, 8); sheet.getCell(r, 5).value = label; sheet.getCell(r, 5).fill = labelFill; sheet.getCell(r, 5).font = { bold: true }; sheet.mergeCells(r + 1, 5, r + 1, 8); sheet.getCell(r + 1, 5).value = value; });
    sheet.mergeCells(start + 4, 5, start + 4, 8); sheet.getCell(start + 4, 5).value = '設計／標準值'; sheet.getCell(start + 4, 5).fill = headerFill; sheet.getCell(start + 4, 5).font = { bold: true }; sheet.getCell(start + 4, 5).alignment = { horizontal: 'center' };
    sheet.mergeCells(start + 5, 5, start + 9, 8); sheet.getCell(start + 5, 5).value = materials || '（尚無 AI／人工確認資料，保留空白）'; sheet.getCell(start + 5, 5).note = 'AI 草稿來源；規格與數量須人工確認。';
    [[10, '檢查人員', supervisor], [11, '實測值', confirmed.measured_value || ''], [12, '拍攝時間', confirmed.captured_at || formalFieldValue(row, 'AI日期草稿')], [13, '拍攝位置', confirmed.location || ''], [14, '棟別／層別／空間位置', confirmed.building_floor_space || ''], [15, '確認狀態', confirmation?.status === 'CONFIRMED' ? 'CONFIRMED／正式輸出' : 'AI_DRAFT／需人工確認']].forEach(([offset, label, value]) => { const r = start + offset; sheet.getCell(r, 5).value = label; sheet.getCell(r, 5).fill = labelFill; sheet.getCell(r, 5).font = { bold: true, size: 9 }; sheet.mergeCells(r, 6, r, 8); sheet.getCell(r, 6).value = value; });
    for (let r = start; r <= end; r += 1) sheet.getRow(r).height = 23; for (let r = start + 2; r <= end - 3; r += 1) sheet.getRow(r).height = 30; sheet.getRow(start + 1).height = 28; sheet.getRow(start + 3).height = 28;
    const buffer = await photo.blob.arrayBuffer(); const extension = (photo.mimeType || '').includes('png') ? 'png' : 'jpeg'; const imageId = workbook.addImage({ buffer, extension }); sheet.addImage(imageId, { tl: { col: 0, row: start + 2 }, br: { col: 4, row: end - 3 }, editAs: 'oneCell' });
    start += 17;
  }
  sheet.printArea = `A1:H${start - 1}`;
  const inspectors = workbook.addWorksheet('檢查人員', { state: 'hidden' }); inspectors.addRow(['照片編號', '人工確認文字', '確認狀態', '來源', 'AI需人工確認']); rows.forEach((r) => inspectors.addRow([r.照片編號, r.人工確認文字, r.處理方式, r.人工確認文字 ? 'browser-review' : 'NOT_REVIEWED', r.AI需人工確認]));
  const raw = workbook.addWorksheet('OCR原始結果', { state: 'hidden' }); raw.addRow(['照片編號', '原檔名', '照片 SHA-256', 'OCR 原始結果', 'OCR紀錄ID']); rows.forEach((r) => raw.addRow([r.照片編號, r.原檔名, r.照片SHA256, r.OCR原始結果, r.OCR紀錄ID]));
  const aiSheet = workbook.addWorksheet('AI視覺草稿', { state: 'hidden' }); aiSheet.addRow(['照片編號', 'AI狀態', 'AI模型', 'AI工程名稱草稿', 'AI檢查人員草稿', 'AI承包商草稿', 'AI檢查項目草稿', 'AI日期草稿', 'AI材料項目草稿', 'AI不確定欄位', 'AI需人工確認', 'AIRecordID']); rows.forEach((r) => aiSheet.addRow([r.照片編號, r.AI狀態, r.AI模型, r.AI工程名稱草稿, r.AI檢查人員草稿, r.AI承包商草稿, r.AI檢查項目草稿, r.AI日期草稿, r.AI材料項目草稿, r.AI不確定欄位, r.AI需人工確認, r.AIRecordID]));
  const mapping = workbook.addWorksheet('欄位映射與證據', { state: 'hidden' }); mapping.addRows([['正式欄位', '來源', '狀態'], ['分項工程名稱', 'AI工程名稱草稿', 'AI_DRAFT／需人工確認'], ['檢查項目', 'AI檢查項目草稿', 'AI_DRAFT／需人工確認'], ['設計／標準值', 'AI材料項目草稿', 'AI_DRAFT／需人工確認'], ['實測值', '人工確認輸入', 'NOT_REVIEWED'], ['照片來源', '原始照片 blob／SHA-256', '原圖保留']]);
  return workbook;
}
async function exportXlsx(formal = false) {
  if (formal && !canExportFormalXlsx()) { toast('尚未完成所有照片的 AI 結構化確認，暫不能輸出正式 Excel'); return; }
  try { const wb = await buildFormalWorkbook(); const out = await wb.xlsx.writeBuffer(); const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); const fileName = formal ? '材料自主檢查照片.xlsx' : '材料自主檢查照片_AI草稿.xlsx'; const artifact = await saveArtifact('xlsx', fileName, blob); downloadBlob(blob, artifact.fileName); $('#exportStatus').textContent = `${formal ? '正式 XLSX' : 'AI 草稿 XLSX'} 已產出 · ${artifact.sha256.slice(0, 12)}…`; toast(`${formal ? '正式' : 'AI 草稿'}版面 XLSX 已下載，照片已嵌入左側區塊`); } catch (error) { $('#exportStatus').textContent = `XLSX 產製失敗：${error.message || error}`; toast(`XLSX 產製失敗：${error.message || error}`); }
}
function drawWrapped(ctx, text, x, y, maxWidth, lineHeight) { let line = ''; for (const ch of String(text)) { const next = line + ch; if (ctx.measureText(next).width > maxWidth && line) { ctx.fillText(line, x, y); y += lineHeight; line = ch; } else line = next; } if (line) { ctx.fillText(line, x, y); y += lineHeight; } return y; }
async function exportPdf() { const jsPDF = (await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', 'jspdf')).jsPDF; const doc = new jsPDF({ unit: 'pt', format: 'a4' }); const lines = textPayload().split('\n'); const page = document.createElement('canvas'); page.width = 1240; page.height = 1754; const ctx = page.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, page.width, page.height); ctx.fillStyle = '#111'; ctx.font = '24px -apple-system, PingFang TC, sans-serif'; let y = 60; for (const line of lines) { if (y > 1680) { doc.addImage(page.toDataURL('image/jpeg', .92), 'JPEG', 0, 0, 595, 842); doc.addPage(); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, page.width, page.height); ctx.fillStyle = '#111'; y = 60; } y = drawWrapped(ctx, line, 56, y, 1120, 34); } doc.addImage(page.toDataURL('image/jpeg', .92), 'JPEG', 0, 0, 595, 842); const blob = doc.output('blob'); const draft = draftOnlyExport(); const artifact = await saveArtifact('pdf', draft ? '材料自主檢查照片_AI草稿.pdf' : '材料自主檢查照片.pdf', blob); downloadBlob(blob, artifact.fileName); $('#exportStatus').textContent = `${draft ? 'AI 草稿 PDF' : 'PDF'} 已產出 · ${artifact.sha256.slice(0, 12)}…`; }
async function loadSample() { const data = await fetch('data/review-data.json').then((r) => r.json()); const record = data.records[0]; const response = await fetch(record.image); const blob = await response.blob(); const file = new File([blob], record.file, { type: blob.type || 'image/svg+xml' }); await uploadFiles([file]); const text = record.field_analysis?.item?.winner || '合成測試白板 Fixture'; const ocr = { ocrRecordId: uid('ocr'), jobId: state.job.jobId, photoId: state.photos[0].photoId, ocrVersion: 'synthetic-fixture-v1', rawText: text, normalizedText: text, rawSha256: await sha256(new Blob([text])), reviewStatus: 'review_required', readerResultJson: JSON.stringify({ fixture: true }), createdAt: now() }; await put('ocr_records', ocr); state.ocr.set(state.photos[0].photoId, ocr); render(); toast('已載入合成 fixture；此資料不代表真實工程 OCR'); }
async function clearCurrent() { if (!state.job || !confirm('清除本機 IndexedDB 中目前 Job 與其照片、OCR、AI 草稿、AI 確認、修正及匯出紀錄？')) return; for (const store of STORE_NAMES) await clearStore(store); state.job = null; state.photos = []; state.ocr.clear(); state.ai.clear(); state.aiConfirmations.clear(); state.reviews.clear(); state.selectedPhotoId = null; render(); toast('本機資料已清除'); }
function renderAi() {
  const ai = selectedAi(); const badge = $('#aiStatusBadge'); if (!badge) return;
  const status = ai?.status || 'NOT_RUN'; badge.textContent = status; badge.className = `status-badge ${status === 'AI_DRAFT' ? 'pass' : status === 'NOT_RUN' ? '' : 'blocked'}`;
  $('#aiBridgeValue').textContent = 'Cloudflare Worker'; $('#aiModelValue').textContent = ai?.model || AI_MODEL; $('#aiRecordValue').textContent = ai ? `${ai.aiRecordId.slice(0, 18)}…` : '尚未建立'; $('#aiUncertainValue').textContent = ai?.uncertainFields?.length ? ai.uncertainFields.join(', ') : '無／尚未執行';
  const confirmation = selectedAiConfirmation(); const confirmedFields = confirmation?.confirmedFields || null; $('#aiDraftText').value = ai ? JSON.stringify(ai.fields || ai.error || {}, null, 2) : ''; $('#aiConfirmedText').value = JSON.stringify(confirmedFields || ai?.fields || {}, null, 2); $('#aiErrorText').textContent = ai?.error ? `錯誤：${ai.error.code || 'UNKNOWN'}${ai.error.upstream_body ? ` · ${JSON.stringify(ai.error.upstream_body)}` : ''}` : (confirmation?.status === 'CONFIRMED' ? 'AI 結構化欄位已確認，可輸出正式 Excel。' : (ai ? 'AI 草稿已保存，請確認右側 JSON 欄位。' : '選擇照片後可執行 AI 辨識。'));
  $('#aiRunBtn').disabled = !selectedPhoto() || state.aiBusy; $('#aiRunBtn').textContent = state.aiBusy ? 'AI 辨識中…' : ai?.status === 'AI_DRAFT' ? '重新執行 AI 辨識' : '執行 AI 辨識';
  $('#aiConfirmBtn').disabled = !ai || ai.status !== 'AI_DRAFT'; $('#aiConfirmBtn').textContent = confirmation?.status === 'CONFIRMED' ? '重新確認 AI 結構化結果' : '確認 AI 結構化結果'; $('#formalXlsxBtn').disabled = !canExportFormalXlsx();
}
function selectedAiConfirmation() { const p = selectedPhoto(); return p ? state.aiConfirmations.get(p.photoId) : null; }
function validConfirmedFields(fields) { return Boolean(fields && String(fields.project_name || '').trim() && String(fields.inspection_item || '').trim() && Array.isArray(fields.items) && fields.items.length && fields.items.every((item) => String(item.spec_model || '').trim() && String(item.qty ?? '').trim())); }
function canExportFormalXlsx() { return state.photos.length > 0 && state.photos.every((photo) => { const ai = state.ai.get(photo.photoId); const confirmation = state.aiConfirmations.get(photo.photoId); return ai?.status === 'AI_DRAFT' && confirmation?.status === 'CONFIRMED' && validConfirmedFields(confirmation.confirmedFields); }); }
async function confirmAiStructured() { const photo = selectedPhoto(); const ai = selectedAi(); if (!photo || !ai || ai.status !== 'AI_DRAFT') return; let fields; try { fields = JSON.parse($('#aiConfirmedText').value || '{}'); } catch (error) { toast(`確認資料不是有效 JSON：${error.message}`); return; } if (!validConfirmedFields(fields)) { toast('請確認工程名稱、檢查項目，以及每筆材料的規格與數量'); return; } const confirmation = { confirmationId: uid('aiconfirm'), jobId: state.job.jobId, photoId: photo.photoId, aiRecordId: ai.aiRecordId, status: 'CONFIRMED', confirmedFields: fields, reviewer: 'local-browser-user', confirmedAt: now() }; await put('ai_confirmations', confirmation); state.aiConfirmations.set(photo.photoId, confirmation); state.job.status = canExportFormalXlsx() ? 'ai_confirmed' : 'ai_confirmation_in_progress'; state.job.updatedAt = now(); await put('jobs', state.job); toast('AI 結構化結果已確認；所有照片確認後可輸出正式 Excel'); render(); }
function render() {
  const p = selectedPhoto(); const o = selectedOcr(); const r = selectedReview();
  $('#jobBadge').textContent = state.job ? `${state.job.jobId.slice(0, 18)}… · ${state.job.status}` : '尚未建立 Job'; $('#photoCount').textContent = state.photos.length; $('#ocrBtn').disabled = !state.photos.length || state.busy; $('#clearJobBtn').disabled = !state.job;
  const ai = selectedAi(); const aiAttempted = Boolean(ai); const aiDraft = hasAiDraftOutput(); const hasExportData = Boolean(state.photos.length && (state.ocr.size || aiDraft)); $('#ocrBtn').disabled = !state.photos.length || state.busy || (ai && ai.status === 'AI_DRAFT'); $('#ocrBtn').textContent = ai && ai.status !== 'AI_DRAFT' ? '進入一般 OCR／人工確認' : 'AI 失敗後進入一般 OCR'; $('#txtBtn').disabled = !hasExportData; $('#xlsxBtn').disabled = !hasExportData; $('#pdfBtn').disabled = !hasExportData; $('#saveReviewBtn').disabled = !o; $('#txtBtn').querySelector('span').textContent = draftOnlyExport() ? 'AI 草稿；不代表正式確認' : '可讀文字與原始 OCR 關聯'; $('#xlsxBtn').querySelector('span').textContent = draftOnlyExport() ? 'AI 草稿；正式 XLSX 仍需人工確認' : '正式主表、檢查人員、OCR 原始結果'; $('#pdfBtn').querySelector('span').textContent = draftOnlyExport() ? 'AI 草稿預覽；不代表正式確認' : '瀏覽器產生的可讀預覽檔'; $('#formalXlsxBtn').disabled = !canExportFormalXlsx();
  $('#photoList').innerHTML = state.photos.length ? state.photos.map((x) => `<button class="photo-item ${x.photoId === state.selectedPhotoId ? 'active' : ''}" data-photo="${x.photoId}"><strong>${esc(x.photo_nnn)} · ${esc(x.originalName)}</strong><small>${x.sha256.slice(0, 16)}… · ${x.width || '?'}×${x.height || '?'}</small></button>`).join('') : '<div class="empty">尚未上傳照片</div>';
  document.querySelectorAll('[data-photo]').forEach((b) => b.onclick = () => { state.selectedPhotoId = b.dataset.photo; render(); });
  if (!p) { $('#photoTitle').textContent = '等待照片'; $('#photoPreview').removeAttribute('src'); $('#photoPreview').classList.remove('visible'); $('#photoEmpty').style.display = 'grid'; $('#photoMeta').textContent = ''; $('#qualityStatus').textContent = ''; $('#ocrCandidates').textContent = ''; $('#rawText').value = ''; $('#correctedText').value = ''; $('#reviewStatus').textContent = '尚未選擇照片'; $('#ocrBadge').textContent = '未執行 OCR'; renderAi(); return; }
  $('#photoTitle').textContent = p.originalName; const url = URL.createObjectURL(p.blob); $('#photoPreview').src = url; $('#photoPreview').classList.add('visible'); $('#photoEmpty').style.display = 'none'; $('#photoMeta').innerHTML = `照片編號：<code>${p.photo_nnn}</code> · ${p.mimeType || 'image'} · ${p.width || '?'}×${p.height || '?'} · SHA-256：<code>${p.sha256}</code>`; $('#qualityStatus').textContent = o?.quality ? `品質提示：${o.quality.status}；品質檢查不會補寫文字。` : '尚未執行品質／OCR 檢查'; $('#ocrCandidates').innerHTML = o?.candidates?.length ? `<strong>OCR 候選（不自動投票）</strong><small>${o.candidates.map((c) => `${esc(c.variant)}：${esc((c.text || '').slice(0, 80))} · confidence=${c.confidence ?? 'UNKNOWN'}`).join('<br>')}</small>` : ''; $('#rawText').value = o?.rawText || ''; $('#correctedText').value = r?.cell?.correctedValue || o?.rawText || ''; $('#reviewAction').value = r?.cell?.action || 'KEEP_UNKNOWN'; $('#reviewStatus').textContent = r ? `已保存：${r.cell.action} · ${r.correction.correctionId}` : (o ? '尚未保存逐字核對' : '請先執行一般 OCR'); $('#ocrBadge').textContent = o ? `OCR：${o.reviewStatus}` : '未執行 OCR'; $('#ocrBadge').className = `status-badge ${o ? 'pass' : ''}`; renderAi();
}
async function boot() {
  try {
    state.db = await openDB(); const jobs = await getAll('jobs');
    if (jobs.length) {
      state.job = jobs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]; state.photos = (await getAll('photos')).filter((p) => p.jobId === state.job.jobId); const ocr = (await getAll('ocr_records')).filter((x) => x.jobId === state.job.jobId); for (const record of ocr.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) state.ocr.set(record.photoId, record);
      const ai = (await getAll('ai_records')).filter((x) => x.jobId === state.job.jobId); for (const record of ai.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) state.ai.set(record.photoId, record);
      const confirmations = (await getAll('ai_confirmations')).filter((x) => x.jobId === state.job.jobId); for (const record of confirmations.sort((a, b) => a.confirmedAt.localeCompare(b.confirmedAt))) state.aiConfirmations.set(record.photoId, record);
      const sessions = (await getAll('review_sessions')).filter((x) => x.jobId === state.job.jobId); const cells = (await getAll('review_cells')).filter((x) => x.jobId === state.job.jobId); const corrections = (await getAll('correction_records')).filter((x) => x.jobId === state.job.jobId);
      for (const photo of state.photos) { const cell = cells.filter((x) => x.photoId === photo.photoId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; if (!cell) continue; const correction = corrections.filter((x) => x.photoId === photo.photoId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; const review = sessions.find((x) => x.reviewId === cell.reviewId) || sessions[0] || { reviewId: cell.reviewId, jobId: state.job.jobId }; state.reviews.set(photo.photoId, { review, cell, correction }); }
    }
    render();
  } catch (e) { $('#persistStatus').textContent = 'INDEXEDDB_ERROR'; toast(`初始化失敗：${e.message}`); }
}
$('#photoInput').onchange = (e) => uploadFiles([...e.target.files]); $('#ocrBtn').onclick = runOCR; $('#aiRunBtn').onclick = () => runAiDraft(); $('#aiConfirmBtn').onclick = confirmAiStructured; $('#formalXlsxBtn').onclick = () => exportXlsx(true); $('#saveReviewBtn').onclick = saveReview; $('#txtBtn').onclick = exportTxt; $('#xlsxBtn').onclick = () => exportXlsx(false).catch((e) => toast(`XLSX 失敗：${e.message}`)); $('#pdfBtn').onclick = () => exportPdf().catch((e) => toast(`PDF 失敗：${e.message}`)); $('#sampleBtn').onclick = () => loadSample().catch((e) => toast(`fixture 失敗：${e.message}`)); $('#clearJobBtn').onclick = clearCurrent; bootReady = boot();
