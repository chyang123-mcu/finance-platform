/* 發票辨識：台灣電子發票左側 QR Code 解析 + 影像 OCR 文字擷取。
 * 影像只在瀏覽器內處理，不會上傳。 */
(function (root) {
  'use strict';

  const rocToISO = (y, m, d) => {
    const iso = `${Number(y) + 1911}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return root.Core.isDate(iso) ? iso : '';
  };

  /** 統一編號檢查碼（112 年起之「可被 5 整除」規則，向下相容舊號） */
  function validTaxId(id) {
    if (!/^\d{8}$/.test(id)) return false;
    const w = [1, 2, 1, 2, 1, 2, 4, 1];
    const sum = [...id].reduce((t, c, i) => {
      const p = Number(c) * w[i];
      return t + Math.floor(p / 10) + (p % 10);
    }, 0);
    return sum % 5 === 0 || (id[6] === '7' && (sum + 1) % 5 === 0);
  }

  /** 左側 QR 前 77 碼為固定格式：字軌10 民國日期7 隨機碼4 銷售額8(hex) 總計8(hex) 買方8 賣方8 加密24 */
  function parseQR(text) {
    const s = String(text || '').trim();
    const m = /^([A-Z]{2}\d{8})(\d{3})(\d{2})(\d{2})(\d{4})([0-9A-Fa-f]{8})([0-9A-Fa-f]{8})(\d{8})(\d{8})/.exec(s);
    if (!m) return null;
    const date = rocToISO(m[2], m[3], m[4]);
    const total = parseInt(m[7], 16);
    if (!date || !total) return null;
    let net = parseInt(m[6], 16);
    // 部分營業人銷售額欄位填 0，此時由含稅總額反推
    if (!net || net > total) net = root.Core.splitTax(total).net;
    return {
      source: 'QR', invoiceNo: m[1], date, randomCode: m[5], net, tax: total - net, total,
      buyerId: m[8] === '00000000' ? '' : m[8], sellerId: m[9]
    };
  }

  /** 從 OCR 文字抓欄位；抓不到就留空，由使用者補正 */
  function parseText(raw) {
    const text = String(raw || '').replace(/[０-９Ａ-Ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    // OCR 常在中文字之間插入空白
    const compact = text.replace(/[ \t]+/g, '');
    const r = { source: 'OCR', invoiceNo: '', date: '', total: 0, net: 0, tax: 0, buyerId: '', sellerId: '' };

    const no = /(?:^|[^A-Z])([A-Z]{2})[ \t]*[-－—]?[ \t]*(\d{8})(?!\d)/m.exec(text);
    if (no) r.invoiceNo = no[1] + no[2];

    let d = /(20\d{2})[-\/.年](\d{1,2})[-\/.月](\d{1,2})/.exec(compact);
    if (d) {
      const iso = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
      if (root.Core.isDate(iso)) r.date = iso;
    } else {
      d = /(?<!\d)(1[01]\d)[-\/.年](\d{1,2})[-\/.月](\d{1,2})(?!\d)/.exec(compact);
      if (d) r.date = rocToISO(d[1], d[2], d[3]);
    }

    const totals = [...compact.matchAll(/(?:總計|合計|總金額|應付金額|TOTAL)[^\d\n]{0,8}(\d[\d,]*)/gi)]
      .filter((x) => !/小$/.test(compact.slice(0, x.index)));
    if (totals.length) r.total = Number(totals[totals.length - 1][1].replace(/,/g, ''));

    const seller = /(?:賣方|營業人統編|統一編號)[^\d\n]{0,6}(\d{8})(?!\d)/.exec(compact);
    if (seller) r.sellerId = seller[1];
    const buyer = /(?:買方|買受人)[^\d\n]{0,8}(\d{8})(?!\d)/.exec(compact);
    if (buyer) r.buyerId = buyer[1];
    if (r.buyerId && r.sellerId === r.buyerId) r.sellerId = '';

    if (r.total) Object.assign(r, root.Core.splitTax(r.total));
    return r;
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('無法讀取圖片（請使用 JPG 或 PNG）')); };
      img.src = url;
    });
  }

  /** 電子發票有左右兩個 QR，只要左側那個；掃到別的就遮掉或切塊再找 */
  async function scanQR(file) {
    const img = await loadImage(file);
    if ('BarcodeDetector' in root) {
      try {
        const found = await new root.BarcodeDetector({ formats: ['qr_code'] }).detect(img);
        for (const f of found) { const p = parseQR(f.rawValue); if (p) return p; }
      } catch (e) { /* 改用 jsQR */ }
    }
    if (!root.jsQR) throw new Error('QR 解碼元件未載入（需要網路連線）');

    const scale = Math.min(1, 1800 / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    const canvas = document.createElement('canvas');
    // [x, y, 寬, 高] 比例：整張、左半、左下、下半、中段左側
    const regions = [[0, 0, 1, 1], [0, 0, 0.55, 1], [0, 0.45, 0.55, 0.55], [0, 0.5, 1, 0.5], [0, 0.25, 0.55, 0.5]];
    for (const [rx, ry, rw, rh] of regions) {
      canvas.width = Math.round(w * rw); canvas.height = Math.round(h * rh);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, -w * rx, -h * ry, w, h);
      for (let i = 0; i < 3; i++) {
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = root.jsQR(data.data, data.width, data.height);
        if (!code) break;
        const p = parseQR(code.data);
        if (p) return p;
        const pts = Object.values(code.location).filter((q) => q && typeof q.x === 'number');
        const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
        ctx.fillStyle = '#fff';
        ctx.fillRect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      }
    }
    return null;
  }

  async function ocr(file, onProgress) {
    if (!root.Tesseract) throw new Error('OCR 元件未載入（需要網路連線）');
    const worker = await root.Tesseract.createWorker('chi_tra+eng', 1, {
      logger: (m) => { if (m.status === 'recognizing text') onProgress(Math.round(m.progress * 100)); }
    });
    try {
      const { data } = await worker.recognize(file);
      return data.text;
    } finally {
      await worker.terminate();
    }
  }

  root.Invoice = { parseQR, parseText, validTaxId, scanQR, ocr };
})(typeof window !== 'undefined' ? window : globalThis);
