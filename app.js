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
function draftOnlyExport() { return hasAiDraftOutput() && !canExportFormalXlsx(); }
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
    for (const photo of state.photos.filter((item) => aiFailed(state.ai.get(item.photoId)))) {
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
function aiFailed(record) { return Boolean(record && record.status !== 'AI_DRAFT'); }
function confirmedForCurrentDraft(photoId) {
  const ai = state.ai.get(photoId); const confirmation = state.aiConfirmations.get(photoId);
  return ai?.status === 'AI_DRAFT' && confirmation?.status === 'CONFIRMED' && confirmation.aiRecordId === ai.aiRecordId ? confirmation : null;
}
function pickField(object, ...keys) { for (const key of keys) { const raw = object?.[key]; const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw; if (value !== undefined && value !== null && String(value).trim() !== '') return value; } return ''; }
function normalizedProject(fields = {}) {
  const p = fields.project || fields;
  return {
    projectName: pickField(p, 'projectName', 'project_name'), inspectionItem: pickField(p, 'inspectionItem', 'inspection_item'),
    contractor: pickField(p, 'contractor', 'contractor_name'), supervisor: pickField(p, 'supervisor', 'supervising_unit'),
    inspector: pickField(p, 'inspector', 'inspector_name'), inspectionDate: pickField(p, 'inspectionDate', 'date'),
    capturedAt: pickField(p, 'capturedAt', 'captured_at'), captureLocation: pickField(p, 'captureLocation', 'location'),
    building: pickField(p, 'building'), floor: pickField(p, 'floor'), spaceId: pickField(p, 'spaceId', 'space_id'), spaceLocation: pickField(p, 'spaceLocation', 'space_location'),
    materials: (Array.isArray(fields.materials) ? fields.materials : (Array.isArray(fields.items) ? fields.items : [])).map((m) => ({
      specification: pickField(m, 'specification', 'spec_model', 'name'), quantity: pickField(m, 'quantity', 'qty'), unit: pickField(m, 'unit'),
      standardValue: pickField(m, 'standardValue', 'standard_value', 'design_value'), measuredValue: pickField(m, 'measuredValue', 'measured_value')
    }))
  };
}
function addTableSheet(workbook, name, headers, rows) {
  const sheet = workbook.addWorksheet(name); sheet.addRow(headers); rows.forEach((r) => sheet.addRow(r));
  sheet.views = [{ state: 'frozen', ySplit: 1 }]; sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + headers.length)}${Math.max(1, rows.length + 1)}` };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF27445F' } };
  sheet.getRow(1).alignment = { vertical: 'middle', wrapText: true }; sheet.columns = headers.map((h) => ({ header: h, width: Math.min(42, Math.max(14, String(h).length * 2 + 4)) }));
  return sheet;
}
async function buildFormalWorkbook(formal = false) {
  const ExcelJS = await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js', 'ExcelJS');
  const workbook = new ExcelJS.Workbook(); workbook.creator = 'CharReview'; workbook.created = new Date();
  const main = workbook.addWorksheet('材料自主檢查照片', { views: [{ showGridLines: false }] });
  main.pageSetup = { orientation: 'portrait', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .25, right: .25, top: .4, bottom: .4, header: .2, footer: .2 } };
  [16,16,16,16,16,16,15,15,15].forEach((w,i)=>main.getColumn(i+1).width=w);
  const thin={style:'thin',color:{argb:'FF444444'}}, medium={style:'medium',color:{argb:'FF222222'}}, border={top:thin,left:thin,bottom:thin,right:thin};
  main.mergeCells('A1:I1'); main.getCell('A1').value = formal ? '材料自主檢查照片｜正式確認版' : '材料自主檢查照片｜AI 草稿（非正式）';
  main.getCell('A1').font={name:'Microsoft JhengHei',size:16,bold:true}; main.getCell('A1').alignment={horizontal:'center',vertical:'middle'}; main.getCell('A1').border={top:medium,left:medium,bottom:medium,right:medium}; main.getRow(1).height=32;
  const rows=rowsForExport(), basisRows=[], rawRows=[], aiRows=[], confirmRows=[], correctionRows=[], materialRows=[];
  const auditRecords=(await getAll('correction_records')).filter((record)=>record.jobId===state.job.jobId);
  let cursor=4;
  for (const photo of state.photos) {
    const row=rows.find(r=>r.照片編號===photo.photo_nnn)||{}, ai=state.ai.get(photo.photoId), confirmation=confirmedForCurrentDraft(photo.photoId);
    const sourceFields=formal ? (confirmation?.confirmedFields||{}) : (ai?.fields||{}); const f=normalizedProject(sourceFields);
    const exportStatus=formal?'CONFIRMED':(ai?.status==='AI_DRAFT'?'AI_DRAFT':'AI_REVIEW_REQUIRED');
    main.mergeCells(`A${cursor-1}:I${cursor-1}`); main.getCell(`A${cursor-1}`).value=`材料自主檢查照片｜${photo.originalName}｜${formal?'已確認正式報表':'AI 草稿／非正式'}`; main.getCell(`A${cursor-1}`).font={bold:true,size:11}; main.getCell(`A${cursor-1}`).alignment={vertical:'middle',wrapText:true}; main.getRow(cursor-1).height=24;
    const end=cursor+13; main.mergeCells(`A${cursor}:E${cursor+8}`); const photoCell=main.getCell(`A${cursor}`); photoCell.value=`照片 ${photo.photo_nnn}\n${photo.originalName}\nSHA-256：${photo.sha256}`; photoCell.alignment={horizontal:'center',vertical:'middle',wrapText:true}; photoCell.font={name:'Microsoft JhengHei',size:9,color:{argb:'FF555555'}}; photoCell.border={top:medium,left:medium,bottom:medium,right:medium};
    const lines=[`工程名稱：${f.projectName}`,`檢查項目：${f.inspectionItem}`,`承造單位：${f.contractor}`,`監造單位：${f.supervisor}`,`檢查人員：${f.inspector}`].join('\n'); main.mergeCells(`F${cursor}:I${cursor+1}`); main.getCell(`F${cursor}`).value=lines; main.getCell(`F${cursor}`).alignment={vertical:'middle',wrapText:true};
    main.mergeCells(`F${cursor+2}:G${cursor+2}`); main.getCell(`F${cursor+2}`).value='設計／標準值'; main.mergeCells(`H${cursor+2}:I${cursor+2}`); main.getCell(`H${cursor+2}`).value='實測值';
    for (const addr of [`F${cursor+2}:G${cursor+2}`,`H${cursor+2}:I${cursor+2}`]) { const cell=main.getCell(addr.split(':')[0]); cell.font={bold:true}; cell.alignment={horizontal:'center',vertical:'middle'}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE8EEF3'}}; }
    const matText=f.materials.map(m=>`${m.specification}｜數量：${m.quantity} ${m.unit}\n設計／標準：${m.standardValue}`).join('\n\n') || (formal?'':'（尚未辨識；此為草稿）');
    main.mergeCells(`F${cursor+3}:G${cursor+8}`); main.getCell(`F${cursor+3}`).value=matText; main.getCell(`F${cursor+3}`).alignment={vertical:'top',wrapText:true}; main.mergeCells(`H${cursor+3}:I${cursor+8}`); main.getCell(`H${cursor+3}`).value=f.materials.map(m=>m.measuredValue).filter(Boolean).join('\n') || '未提供'; main.getCell(`H${cursor+3}`).alignment={vertical:'top',wrapText:true};
    const foot=[`查驗日期：${f.inspectionDate}`,`拍攝時間：${f.capturedAt}`,`拍攝位置：${f.captureLocation}`,`棟別／層別／空間編號／空間位置：${[f.building,f.floor,f.spaceId,f.spaceLocation].filter(Boolean).join('／')}`];
    for(let i=0;i<4;i++){const r=cursor+9+i;main.mergeCells(`F${r}:I${r}`);main.getCell(`F${r}`).value=foot[i];main.getCell(`F${r}`).alignment={wrapText:true,vertical:'middle'};}
    main.mergeCells(`A${cursor+13}:I${cursor+13}`); const c=confirmedForCurrentDraft(photo.photoId); main.getCell(`A${cursor+13}`).value=`Photo SHA-256：${photo.sha256}｜狀態：${exportStatus}｜確認人：${formal?(c?.reviewer||''):'未確認'}｜確認時間：${formal?(c?.confirmedAt||''):''}`; main.getCell(`A${cursor+13}`).font={size:9};
    for(let r=cursor;r<=end;r++){main.getRow(r).height=r===cursor+13?22:26;for(let col=1;col<=9;col++){const cell=main.getCell(r,col);cell.border=border;cell.alignment={...cell.alignment,vertical:cell.alignment?.vertical||'middle',wrapText:true};}}
    const img=await photo.blob.arrayBuffer(); const ext=(photo.mimeType||'').includes('png')?'png':(photo.mimeType||'').includes('gif')?'gif':'jpeg'; const imgId=workbook.addImage({buffer:img,extension:ext}); main.addImage(imgId,{tl:{col:0,row:cursor-1},br:{col:5,row:cursor+8},editAs:'oneCell'});
    basisRows.push(['工程名稱',f.projectName,formal?'CONFIRMED':exportStatus,photo.photo_nnn],['承造單位',f.contractor,formal?'CONFIRMED':exportStatus,photo.photo_nnn],['監造單位',f.supervisor,formal?'CONFIRMED':exportStatus,photo.photo_nnn]);
    rawRows.push([photo.photo_nnn,photo.originalName,photo.sha256,row.OCR原始結果||'',state.ocr.get(photo.photoId)?.ocrRecordId||'']);
    aiRows.push([photo.photo_nnn,ai?.status||'NOT_RUN',JSON.stringify(ai?.fields||{}),ai?.receivedAt||'',ai?.model||'',JSON.stringify(ai?.uncertainFields||[])]);
    confirmRows.push([exportStatus,formal?(c?.reviewer||''):'',formal?(c?.confirmedAt||''):'',photo.sha256,photo.photo_nnn,ai?.aiRecordId||'']);
    for(const record of auditRecords.filter((item)=>item.photoId===photo.photoId)){let payload={};try{payload=record.payloadJson?JSON.parse(record.payloadJson):{};}catch(_){} correctionRows.push([record.correctionId||'',record.fieldPath||record.fieldName||'document',record.originalValue??payload.original??'',record.correctedValue??payload.corrected??'',record.reason??payload.action??'',formal?(record.confirmedBy||c?.reviewer||''):'',formal?(record.confirmedAt||c?.confirmedAt||''):'',record.source||payload.action||'manual-review',photo.sha256]);}
    for(const m of f.materials) materialRows.push([photo.photo_nnn,m.specification,m.quantity,m.unit,m.standardValue,m.measuredValue,exportStatus]);
    cursor+=15;
  }
  main.printArea=`A1:I${cursor-1}`;
  addTableSheet(workbook,'基準',['欄位','值','狀態','照片編號'],basisRows);
  addTableSheet(workbook,'原文',['照片編號','原檔名','SHA-256','OCR 原始結果','OCR紀錄ID'],rawRows);
  addTableSheet(workbook,'AI 草稿',['照片編號','狀態','結構化 JSON','建立時間','模型','不確定欄位'],aiRows);
  addTableSheet(workbook,'確認紀錄',['狀態','確認人','確認時間','照片 SHA-256','照片編號','AIRecordID'],confirmRows);
  addTableSheet(workbook,'Correction Record',['Record ID','Field Path','Original Value','Corrected Value','Reason','Confirmed By','Confirmed At','Source','Photo SHA-256'],correctionRows);
  addTableSheet(workbook,'材料明細',['照片編號','材料規格','數量','單位','設計／標準值','實測值','狀態'],materialRows);
  return workbook;
}
async function exportXlsx(formal = false) {
  if (formal && !canExportFormalXlsx()) { toast('尚未完成所有照片的 AI 結構化確認，暫不能輸出正式 Excel'); return; }
  try { const wb = await buildFormalWorkbook(formal); const out = await wb.xlsx.writeBuffer(); const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); const fileName = formal ? '材料自主檢查照片.xlsx' : '材料自主檢查照片_AI草稿.xlsx'; const artifact = await saveArtifact('xlsx', fileName, blob); downloadBlob(blob, artifact.fileName); $('#exportStatus').textContent = `${formal ? '正式 XLSX' : 'AI 草稿 XLSX'} 已產出 · ${artifact.sha256.slice(0, 12)}…`; toast(`${formal ? '正式' : 'AI 草稿'}版面 XLSX 已下載，照片已嵌入左側區塊`); } catch (error) { $('#exportStatus').textContent = `XLSX 產製失敗：${error.message || error}`; toast(`XLSX 產製失敗：${error.message || error}`); }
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
function validConfirmedFields(fields) { return Boolean(fields && String(fields.project_name?.value ?? fields.project_name ?? fields.project?.projectName ?? '').trim() && String(fields.inspection_item?.value ?? fields.inspection_item ?? fields.project?.inspectionItem ?? '').trim() && Array.isArray(fields.items || fields.materials) && (fields.items || fields.materials).length && (fields.items || fields.materials).every((item) => String(item.spec_model?.value ?? item.specification ?? item.spec_model ?? '').trim() && String(item.qty?.value ?? item.quantity ?? item.qty ?? '').trim() && String(item.unit?.value ?? item.unit ?? '').trim())); }
function canExportFormalXlsx() { return state.photos.length > 0 && state.photos.every((photo) => { const ai = state.ai.get(photo.photoId); const confirmation = confirmedForCurrentDraft(photo.photoId); return Boolean(ai?.status === 'AI_DRAFT' && confirmation && validConfirmedFields(confirmation.confirmedFields)); }); }
function flattenAuditValues(value, path = '', output = {}) { if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && 'value' in value) return flattenAuditValues(value.value, path, output); if (Array.isArray(value)) value.forEach((item,index)=>flattenAuditValues(item,`${path}[${index}]`,output)); else if (value && typeof value === 'object') Object.entries(value).forEach(([key,item])=>flattenAuditValues(item,path?`${path}.${key}`:key,output)); else output[path||'value']=value ?? ''; return output; }
async function confirmAiStructured() { const photo = selectedPhoto(); const ai = selectedAi(); if (!photo || !ai || ai.status !== 'AI_DRAFT') return; let fields; try { fields = JSON.parse($('#aiConfirmedText').value || '{}'); } catch (error) { toast(`確認資料不是有效 JSON：${error.message}`); return; } if (!validConfirmedFields(fields)) { toast('請確認工程名稱、檢查項目，以及每筆材料的規格、數量與單位'); return; } const confirmedAt=now(), reviewer='local-browser-user', original=flattenAuditValues(ai.fields||{}), corrected=flattenAuditValues(fields); for(const fieldPath of new Set([...Object.keys(original),...Object.keys(corrected)])){if(JSON.stringify(original[fieldPath]??'')===JSON.stringify(corrected[fieldPath]??''))continue;const record={correctionId:uid('correction'),jobId:state.job.jobId,photoId:photo.photoId,aiRecordId:ai.aiRecordId,fieldPath,originalValue:original[fieldPath]??'',correctedValue:corrected[fieldPath]??'',reason:'人工確認 AI 結構化欄位',confirmedBy:reviewer,confirmedAt,source:'ai-structured-confirmation',createdAt:confirmedAt};await put('correction_records',record);} const confirmation = { confirmationId: uid('aiconfirm'), jobId: state.job.jobId, photoId: photo.photoId, aiRecordId: ai.aiRecordId, status: 'CONFIRMED', confirmedFields: fields, reviewer, confirmedAt }; await put('ai_confirmations', confirmation); state.aiConfirmations.set(photo.photoId, confirmation); state.job.status = canExportFormalXlsx() ? 'ai_confirmed' : 'ai_confirmation_in_progress'; state.job.updatedAt = now(); await put('jobs', state.job); toast('AI 結構化結果已確認；異動與確認時間已記入稽核紀錄'); render(); }
function render() {
  const p = selectedPhoto(); const o = selectedOcr(); const r = selectedReview();
  $('#jobBadge').textContent = state.job ? `${state.job.jobId.slice(0, 18)}… · ${state.job.status}` : '尚未建立 Job'; $('#photoCount').textContent = state.photos.length; $('#ocrBtn').disabled = !state.photos.length || state.busy; $('#clearJobBtn').disabled = !state.job;
  const ai = selectedAi(); const aiAttempted = Boolean(ai); const aiDraft = hasAiDraftOutput(); const hasExportData = Boolean(state.photos.length && (state.ocr.size || aiDraft)); const fallbackReady = Boolean(p && aiFailed(state.ai.get(p.photoId))); $('#ocrBtn').disabled = !fallbackReady || state.busy || state.aiBusy; $('#ocrBtn').textContent = fallbackReady ? 'AI 失敗後進入一般 OCR' : 'AI 失敗後才可進入一般 OCR'; $('#txtBtn').disabled = !hasExportData; $('#xlsxBtn').disabled = !hasExportData; $('#pdfBtn').disabled = !hasExportData; $('#saveReviewBtn').disabled = !o; $('#txtBtn').querySelector('span').textContent = draftOnlyExport() ? 'AI 草稿；不代表正式確認' : '可讀文字與原始 OCR 關聯'; $('#xlsxBtn').querySelector('span').textContent = '七張範本工作表的 AI 草稿；正式報表請用上方確認後匯出'; $('#pdfBtn').querySelector('span').textContent = draftOnlyExport() ? 'AI 草稿預覽；不代表正式確認' : '瀏覽器產生的可讀預覽檔'; $('#formalXlsxBtn').disabled = !canExportFormalXlsx();
  $('#photoList').innerHTML = state.photos.length ? state.photos.map((x) => `<button class="photo-item ${x.photoId === state.selectedPhotoId ? 'active' : ''}" data-photo="${x.photoId}"><strong>${esc(x.photo_nnn)} · ${esc(x.originalName)}</strong><small>${x.sha256.slice(0, 16)}… · ${x.width || '?'}×${x.height || '?'}</small></button>`).join('') : '<div class="empty">尚未上傳照片</div>';
  document.querySelectorAll('[data-photo]').forEach((b) => b.onclick = () => { state.selectedPhotoId = b.dataset.photo; render(); });
  if (!p) { $('#photoTitle').textContent = '等待照片'; $('#photoPreview').removeAttribute('src'); $('#photoPreview').classList.remove('visible'); $('#photoEmpty').style.display = 'grid'; $('#photoMeta').textContent = ''; $('#qualityStatus').textContent = ''; $('#ocrCandidates').textContent = ''; $('#rawText').value = ''; $('#correctedText').value = ''; $('#reviewStatus').textContent = '尚未選擇照片'; $('#ocrBadge').textContent = '未執行 OCR'; renderAi(); return; }
  $('#photoTitle').textContent = p.originalName; const url = URL.createObjectURL(p.blob); $('#photoPreview').src = url; $('#photoPreview').classList.add('visible'); $('#photoEmpty').style.display = 'none'; $('#photoMeta').innerHTML = `照片編號：<code>${p.photo_nnn}</code> · ${p.mimeType || 'image'} · ${p.width || '?'}×${p.height || '?'} · SHA-256：<code>${p.sha256}</code>`; $('#qualityStatus').textContent = o?.quality ? `品質提示：${o.quality.status}；品質檢查不會補寫文字。` : '尚未執行品質／OCR 檢查'; $('#ocrCandidates').innerHTML = o?.candidates?.length ? `<strong>OCR 候選（不自動投票）</strong><small>${o.candidates.map((c) => `${esc(c.variant)}：${esc((c.text || '').slice(0, 80))} · confidence=${c.confidence ?? 'UNKNOWN'}`).join('<br>')}</small>` : ''; $('#rawText').value = o?.rawText || ''; $('#correctedText').value = r?.cell?.correctedValue || o?.rawText || ''; $('#reviewAction').value = r?.cell?.action || 'KEEP_UNKNOWN'; $('#reviewStatus').textContent = r ? `已保存：${r.cell.action} · ${r.correction.correctionId}` : (o ? '尚未保存逐字核對' : '請先執行一般 OCR'); $('#ocrBadge').textContent = o ? `OCR：${o.reviewStatus}` : '未執行 OCR'; $('#ocrBadge').className = `status-badge ${o ? 'pass' : ''}`; renderAi();
}
async function boot() {
  try {
    state.db = await openDB(); const jobs = await getAll('jobs');
    if (jobs.length) {
      state.job = jobs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]; state.photos = (await getAll('photos')).filter((p) => p.jobId === state.job.jobId); state.selectedPhotoId = state.photos[0]?.photoId || null; const ocr = (await getAll('ocr_records')).filter((x) => x.jobId === state.job.jobId); for (const record of ocr.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) state.ocr.set(record.photoId, record);
      const ai = (await getAll('ai_records')).filter((x) => x.jobId === state.job.jobId); for (const record of ai.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) state.ai.set(record.photoId, record);
      const confirmations = (await getAll('ai_confirmations')).filter((x) => x.jobId === state.job.jobId); for (const record of confirmations.sort((a, b) => a.confirmedAt.localeCompare(b.confirmedAt))) state.aiConfirmations.set(record.photoId, record);
      const sessions = (await getAll('review_sessions')).filter((x) => x.jobId === state.job.jobId); const cells = (await getAll('review_cells')).filter((x) => x.jobId === state.job.jobId); const corrections = (await getAll('correction_records')).filter((x) => x.jobId === state.job.jobId);
      for (const photo of state.photos) { const cell = cells.filter((x) => x.photoId === photo.photoId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; if (!cell) continue; const correction = corrections.filter((x) => x.photoId === photo.photoId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; const review = sessions.find((x) => x.reviewId === cell.reviewId) || sessions[0] || { reviewId: cell.reviewId, jobId: state.job.jobId }; state.reviews.set(photo.photoId, { review, cell, correction }); }
    }
    render();
  } catch (e) { $('#persistStatus').textContent = 'INDEXEDDB_ERROR'; toast(`初始化失敗：${e.message}`); }
}
$('#photoInput').onchange = (e) => uploadFiles([...e.target.files]); $('#ocrBtn').onclick = runOCR; $('#aiRunBtn').onclick = () => runAiDraft(); $('#aiConfirmBtn').onclick = confirmAiStructured; $('#formalXlsxBtn').onclick = () => exportXlsx(true); $('#saveReviewBtn').onclick = saveReview; $('#txtBtn').onclick = exportTxt; $('#xlsxBtn').onclick = () => exportXlsx(false).catch((e) => toast(`XLSX 失敗：${e.message}`)); $('#pdfBtn').onclick = () => exportPdf().catch((e) => toast(`PDF 失敗：${e.message}`)); $('#sampleBtn').onclick = () => loadSample().catch((e) => toast(`fixture 失敗：${e.message}`)); $('#clearJobBtn').onclick = clearCurrent; bootReady = boot();
