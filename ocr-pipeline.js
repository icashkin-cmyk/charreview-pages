/* CharReview OCR candidate pipeline: raw evidence stays separate from derived candidates. */
(function () {
  function imageMeta(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { const result = {width: img.naturalWidth, height: img.naturalHeight}; URL.revokeObjectURL(url); resolve(result); };
      img.onerror = () => { URL.revokeObjectURL(url); resolve({width: null, height: null}); };
      img.src = url;
    });
  }

  function canvasBlob(canvas, type = 'image/png', quality) {
    return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('CANVAS_BLOB_FAILED')), type, quality));
  }

  async function makeVariants(blob) {
    const meta = await imageMeta(blob);
    if (!meta.width || !meta.height) return [{name: 'original', blob, derived: false}];
    const maxSide = Math.max(meta.width, meta.height);
    const scale = maxSide < 1800 ? Math.min(2, 1800 / maxSide) : 1;
    const width = Math.round(meta.width * scale);
    const height = Math.round(meta.height * scale);
    const source = document.createElement('canvas');
    source.width = width; source.height = height;
    const ctx = source.getContext('2d', {willReadFrequently: true});
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    URL.revokeObjectURL(url);
    ctx.drawImage(img, 0, 0, width, height);
    const original = await canvasBlob(source);
    const pixels = ctx.getImageData(0, 0, width, height);
    const grayData = new Uint8ClampedArray(pixels.data);
    const contrastData = new Uint8ClampedArray(pixels.data);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const gray = Math.round(0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2]);
      grayData[i] = grayData[i + 1] = grayData[i + 2] = gray;
      const contrast = Math.max(0, Math.min(255, ((gray - 128) * 1.35) + 128));
      contrastData[i] = contrastData[i + 1] = contrastData[i + 2] = contrast;
    }
    const grayCanvas = document.createElement('canvas'); grayCanvas.width = width; grayCanvas.height = height;
    grayCanvas.getContext('2d').putImageData(new ImageData(grayData, width, height), 0, 0);
    const contrastCanvas = document.createElement('canvas'); contrastCanvas.width = width; contrastCanvas.height = height;
    contrastCanvas.getContext('2d').putImageData(new ImageData(contrastData, width, height), 0, 0);
    return [
      {name: 'original_scaled', blob: original, derived: scale !== 1, width, height},
      {name: 'grayscale', blob: await canvasBlob(grayCanvas), derived: true, width, height},
      {name: 'contrast', blob: await canvasBlob(contrastCanvas), derived: true, width, height},
    ];
  }

  function assess(meta) {
    const shortSide = Math.min(meta.width || 0, meta.height || 0);
    const status = shortSide && shortSide < 900 ? 'LOW_RESOLUTION_REVIEW_REQUIRED' : 'QUALITY_CHECK_REQUIRED';
    return {status, shortSide, readableByHuman: null, note: '品質檢查只提示風險，不產生或補寫文字'};
  }

  async function recognizeCandidates(blob, Tesseract, onProgress) {
    const variants = await makeVariants(blob);
    const candidates = [];
    for (const variant of variants) {
      let result;
      try {
        result = await Tesseract.recognize(variant.blob, 'chi_tra+eng', {logger: onProgress});
      } catch (error) {
        result = await Tesseract.recognize(variant.blob, 'eng', {logger: onProgress});
      }
      const text = result?.data?.text || '';
      candidates.push({variant: variant.name, text, confidence: result?.data?.confidence ?? null, derived: variant.derived, width: variant.width || null, height: variant.height || null});
    }
    return candidates;
  }

  window.CharReviewOCR = {makeVariants, assess, recognizeCandidates};
})();
