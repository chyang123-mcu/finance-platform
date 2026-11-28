/* 畫面與操作 */
(function () {
  'use strict';
  const C = window.Core;
  const KEY = 'finance-platform-v1';
  const $ = (sel) => document.querySelector(sel);
  const view = $('#view');

  // 所有使用者輸入（含匯入檔、QR、OCR 內容）輸出到畫面前一律跳脫
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v) => (Math.round(v) || 0).toLocaleString('zh-TW'); // || 0 避免顯示 -0
  const pct = (v) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
  const times = (v, unit) => (v == null ? '—' : v.toFixed(2) + unit);
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // ---------- 資料 ----------
  let loadError = '';
  let data = load();
  let ledger = C.buildLedger(data);
  const period = { from: '', to: '' };
  resetPeriod();

  function checkShape(d) {
    if (!d || d.version !== 1 || !Array.isArray(d.docs) || !Array.isArray(d.products) || !d.settings) throw new Error('不是本平台的備份檔');
    const ids = new Set();
    for (const x of d.docs) {
      if (!x || !x.id || ids.has(x.id) || !Number.isInteger(x.seq)) throw new Error('單據編號缺漏或重複');
      ids.add(x.id);
    }
    C.buildLedger(d);
    return d;
  }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { loadError = '瀏覽器禁止儲存，資料關閉分頁後會消失。'; }
    if (!raw) return C.emptyData();
    try { return checkShape(JSON.parse(raw)); } catch (e) {
      // 保留原始內容，避免下次儲存時覆蓋掉
      try { localStorage.setItem(KEY + '-broken', raw); } catch (_) { /* 忽略 */ }
      loadError = `儲存的資料無法讀取（${e.message}），原始內容已另存於 ${KEY}-broken。`;
      return C.emptyData();
    }
  }

  /** 先驗算再寫入：修改後的帳若不合理就整筆放棄 */
  function commit(mutate) {
    const next = JSON.parse(JSON.stringify(data));
    mutate(next);
    const nextLedger = C.buildLedger(next);
    data = next; ledger = nextLedger;
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { toast('無法儲存到瀏覽器，請匯出備份。', true); }
    $('#company').textContent = data.settings.company;
  }

  function addDoc(doc) {
    commit((d) => {
      const seq = d.docs.reduce((m, x) => Math.max(m, x.seq), 0) + 1;
      d.docs.push(Object.assign({ id: uid(), seq, no: `V${doc.date.replace(/-/g, '')}-${String(seq).padStart(4, '0')}` }, doc));
    });
    if (doc.date < period.from) period.from = doc.date;
    if (doc.date > period.to) period.to = doc.date;
  }

  function resetPeriod() {
    const dates = data.docs.map((d) => d.date).sort();
    period.from = dates[0] || today().slice(0, 4) + '-01-01';
    period.to = dates[dates.length - 1] || today();
  }

  const productName = (id) => (data.products.find((p) => p.id === id) || {}).name || '';
  const findInvoice = (no) => no && data.docs.find((d) => d.invoiceNo === no);

  // ---------- 共用元件 ----------
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = (bad ? '✕ ' : '✓ ') + msg;
    t.className = bad ? 'show bad' : 'show';
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.className = ''; }, bad ? 7000 : 2500);
  }

  /** rows 內的字串會跳脫；要放 HTML 時用 {html} */
  function table(headers, rows, numeric = []) {
    if (!rows.length) return '<p class="empty">尚無資料</p>';
    const cls = (i) => (numeric.includes(i) ? ' class="num"' : '');
    return `<div class="scroll"><table><thead><tr>${headers.map((h, i) => `<th${cls(i)}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
      rows.map((r) => `<tr>${r.map((c, i) => `<td${cls(i)}>${c && c.html !== undefined ? c.html : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const card = (title, body, extra = '') => `<section class="card ${extra}"><h2>${esc(title)}</h2>${body}</section>`;
  const field = (label, name, type = 'text', value = '', attrs = '') =>
    `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
  const select = (label, name, options, value) =>
    `<label>${esc(label)}<select name="${name}">${options.map(([v, t]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const cashOptions = () => C.CASH.map((c) => [c, C.ACCOUNTS[c].name]);
  const payOptions = (creditLabel) => [['1102', '銀行存款'], ['1101', '現金'], ['credit', creditLabel]];
  const expenseOptions = () => C.EXPENSE_CHOICES.map((c) => [c, C.ACCOUNTS[c].name]);
  const productOptions = () => data.products.map((p) => [p.id, `${p.sku} ${p.name}（庫存 ${ledger.stock.get(p.id).qty}）`]);
  const form = (id, fields, button) => `<form id="${id}" class="grid">${fields}<button class="primary">${esc(button)}</button></form>`;
  const periodBar = () => `<form id="period" class="period">${field('起日', 'from', 'date', period.from, 'required')}${field('迄日', 'to', 'date', period.to, 'required')}<button>套用期間</button></form>`;

  function bind(id, handler) {
    const f = document.getElementById(id);
    if (!f) return;
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      try { handler(Object.fromEntries(new FormData(f)), f); } catch (e) { toast(e.message, true); }
    });
  }
  function bindPeriod() {
    bind('period', (v) => {
      if (v.from > v.to) throw new Error('起日不可晚於迄日');
      period.from = v.from; period.to = v.to; render();
    });
  }
  const int = (v) => (String(v).trim() === '' ? NaN : Number(v));

  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function downloadCSV(name, rows) {
    const cell = (v) => {
      let s = String(v == null ? '' : v);
      if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // 防 CSV 公式注入
      return `"${s.replace(/"/g, '""')}"`;
    };
    download(name, '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  }

  const docRows = (docs) => C.sortDocs(docs).reverse().map((d) => {
    const total = d.net !== undefined ? d.net + d.tax : d.amount + (d.interest || 0);
    const what = d.productId ? `${productName(d.productId)} × ${d.qty}` : d.expenseAccount ? C.ACCOUNTS[d.expenseAccount].name : '';
    return [d.date, d.no, C.DOC_TYPES[d.type], [what, d.party, d.invoiceNo, d.memo].filter(Boolean).join('／'), fmt(total),
      { html: `<button class="link" data-del="${esc(d.id)}">刪除</button>` }];
  });
  const docTable = (types) => table(['日期', '單號', '類型', '內容', '金額', ''], docRows(data.docs.filter((d) => types.includes(d.type))), [4]);

  // ---------- 儀表板 ----------
  function dashboard() {
    if (!data.docs.length) {
      view.innerHTML = card('歡迎使用', '<p>目前沒有任何資料。可以先載入虛構的示範資料熟悉功能，或到「進銷存」「金流」開始記帳。</p><p><button class="primary" id="demo">載入示範資料</button></p>');
      $('#demo').onclick = () => { commit((d) => Object.assign(d, window.demoData())); resetPeriod(); render(); };
      return;
    }
    const is = C.incomeStatement(ledger.entries, period.from, period.to);
    const bs = C.balanceSheet(ledger.entries, period.to);
    const r = C.ratios(ledger.entries, period.from, period.to);
    const months = C.monthly(ledger.entries, period.from, period.to);
    const g = (c) => bs.b[c] || 0;
    const tile = (label, value, note) => `<div class="tile"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`;

    const expenses = Object.entries(is.balances)
      .filter(([c, v]) => C.ACCOUNTS[c].type === 'expense' && v > 0)
      .map(([c, v]) => [C.ACCOUNTS[c].name, v]).sort((a, b) => b[1] - a[1]);
    const asOf = C.buildLedger({ ...data, docs: data.docs.filter((d) => d.date <= period.to) });
    const inventory = data.products.map((p) => [p.name, asOf.stock.get(p.id).value]).sort((a, b) => b[1] - a[1]);
    const low = data.products.filter((p) => ledger.stock.get(p.id).qty < p.safety);

    const chart = (title, id, headers, rows, empty) => card(title,
      empty ? '<p class="empty">此期間沒有資料</p>' :
      `<div class="chart"><canvas id="${id}" role="img" aria-label="${esc(title)}"></canvas></div><details><summary>查看資料表</summary>${table(headers, rows, headers.map((_, i) => i).slice(1))}</details>`);

    view.innerHTML = periodBar() +
      `<div class="tiles">${tile('營業收入', fmt(is.revenue), '期間合計（未稅）')}${tile('毛利率', pct(r.grossMargin), `毛利 ${fmt(is.grossProfit)}`)}${
        tile('本期淨利', fmt(is.netIncome), `淨利率 ${pct(r.netMargin)}`)}${tile('現金及銀行', fmt(g('1101') + g('1102')), `${period.to} 餘額`)}${
        tile('應收帳款', fmt(g('1144')), `${period.to} 餘額`)}${tile('應付帳款', fmt(-g('2144')), `${period.to} 餘額`)}</div>` +
      (g('1101') < 0 || g('1102') < 0 ? '<p class="warn">⚠ 現金或銀行存款為負數，請檢查是否漏記收款、投資或借款。</p>' : '') +
      (low.length ? `<p class="warn">⚠ 低於安全庫存：${low.map((p) => `${esc(p.name)}（${ledger.stock.get(p.id).qty}／${p.safety}）`).join('、')}</p>` : '') +
      '<div class="charts">' +
      chart('每月收入、成本費用與淨利（元）', 'c-month', ['月份', '收入', '成本及費用', '淨利'], months.map((m) => [m.month, fmt(m.income), fmt(m.cost), fmt(m.netIncome)])) +
      chart('月底現金及銀行餘額（元）', 'c-cash', ['月份', '餘額'], months.map((m) => [m.month, fmt(m.cash)])) +
      chart('費用結構（元，不含銷貨成本）', 'c-exp', ['科目', '金額'], expenses.map(([n, v]) => [n, fmt(v)]), !expenses.length) +
      chart(`各商品存貨金額（元，${period.to}）`, 'c-inv', ['商品', '金額'], inventory.map(([n, v]) => [n, fmt(v)]), !inventory.length) +
      '</div>' +
      card('財務比率', table(['指標', '數值', '算式'], [
        ['流動比率', times(r.currentRatio, ' 倍'), '流動資產 ÷ 流動負債'],
        ['速動比率', times(r.quickRatio, ' 倍'), '（現金＋應收帳款）÷ 流動負債'],
        ['負債比率', pct(r.debtRatio), '負債總額 ÷ 資產總額'],
        ['毛利率', pct(r.grossMargin), '營業毛利 ÷ 營業收入'],
        ['淨利率', pct(r.netMargin), '本期淨利 ÷ 營業收入'],
        ['存貨週轉率', times(r.inventoryTurnover, ' 次'), '期間銷貨成本 ÷（期初＋期末存貨）÷ 2，未年化']
      ], [1]));
    bindPeriod();

    window.Charts.bars('c-month', months.map((m) => m.month), [
      { label: '收入', data: months.map((m) => m.income) },
      { label: '成本及費用', data: months.map((m) => m.cost) },
      { label: '淨利', data: months.map((m) => m.netIncome) }]);
    window.Charts.line('c-cash', months.map((m) => m.month), '餘額', months.map((m) => m.cash));
    window.Charts.hbars('c-exp', expenses.map((e) => e[0]), '金額', expenses.map((e) => e[1]));
    window.Charts.hbars('c-inv', inventory.map((e) => e[0]), '金額', inventory.map((e) => e[1]));
  }

  // ---------- 進銷存 ----------
  function inventoryView() {
    const stockRows = data.products.map((p) => {
      const s = ledger.stock.get(p.id);
      return [p.sku, p.name, p.unit, s.qty, s.qty ? (s.value / s.qty).toFixed(2) : '—', fmt(s.value),
        s.qty < p.safety ? '⚠ 低於安全量' : '正常', { html: `<button class="link" data-delp="${esc(p.id)}">刪除</button>` }];
    });
    const tradeForm = (id, button, creditLabel, partyLabel) => data.products.length ? form(id,
      field('日期', 'date', 'date', today(), 'required') + select('商品', 'productId', productOptions()) +
      field('數量', 'qty', 'number', '', 'min="1" step="1" required') + field('未稅單價', 'price', 'number', '', 'min="0.01" step="0.01" required') +
      select('營業稅', 'taxMode', [['5', '應稅 5%'], ['0', '免稅／零稅率']]) + select('收付方式', 'pay', payOptions(creditLabel)) +
      field(partyLabel, 'party') + field('發票號碼（選填）', 'invoiceNo', 'text', '', 'maxlength="10"'), button)
      : '<p class="empty">請先新增商品</p>';

    view.innerHTML = card('庫存現況（移動加權平均法）', table(['料號', '品名', '單位', '庫存量', '平均成本', '存貨金額', '狀態', ''], stockRows, [3, 4, 5])) +
      card('新增商品', form('f-product', field('料號', 'sku', 'text', '', 'required') + field('品名', 'name', 'text', '', 'required') +
        field('單位', 'unit', 'text', '個', 'required') + field('安全庫存量', 'safety', 'number', '0', 'min="0" step="1" required'), '新增商品')) +
      '<div class="two">' + card('進貨', tradeForm('f-purchase', '登錄進貨', '賒購（應付帳款）', '供應商')) +
      card('銷貨', tradeForm('f-sale', '登錄銷貨', '賒銷（應收帳款）', '客戶')) + '</div>' +
      card('進銷貨紀錄', docTable(['purchase', 'sale']));

    bind('f-product', (v) => {
      if (data.products.some((p) => p.sku === v.sku.trim())) throw new Error('料號已存在');
      commit((d) => d.products.push({ id: uid(), sku: v.sku.trim(), name: v.name.trim(), unit: v.unit.trim(), safety: Number(v.safety) }));
      render(); toast('已新增商品');
    });
    for (const type of ['purchase', 'sale']) {
      bind('f-' + type, (v) => {
        const net = Math.round(int(v.qty) * int(v.price));
        const invoiceNo = v.invoiceNo.trim().toUpperCase();
        if (findInvoice(invoiceNo) && !confirm(`發票 ${invoiceNo} 已登錄過。若為同一張發票的其他品項請按「確定」。`)) return;
        addDoc({ type, date: v.date, productId: v.productId, qty: int(v.qty), net, tax: v.taxMode === '5' ? Math.round(net * C.TAX_RATE) : 0,
          pay: v.pay, party: v.party.trim(), invoiceNo });
        render(); toast('已登錄並自動產生傳票');
      });
    }
  }

  // ---------- 金流 ----------
  function cashView() {
    const open = (kind) => ledger.openItems.filter((o) => o.kind === kind);
    const settle = (id, kind, button) => open(kind).length ? form(id,
      field('日期', 'date', 'date', today(), 'required') +
      select('沖銷單據', 'refId', open(kind).map((o) => [o.doc.id, `${o.doc.date} ${o.doc.party || o.doc.memo || o.doc.no}（未結 ${fmt(o.balance)}）`])) +
      field('金額', 'amount', 'number', '', 'min="1" step="1" required') + select('帳戶', 'account', cashOptions(), '1102'), button)
      : '<p class="empty">目前沒有未結帳款</p>';
    const aging = ledger.openItems.map((o) => {
      const days = Math.max(0, Math.floor((new Date(today()) - new Date(o.doc.date)) / 86400000));
      return [o.kind === 'receivable' ? '應收' : '應付', o.doc.date, o.doc.party || o.doc.memo || '', fmt(o.total), fmt(o.balance), days];
    });

    view.innerHTML = `<div class="tiles">${C.CASH.map((c) => `<div class="tile"><span>${esc(C.ACCOUNTS[c].name)}</span><strong>${fmt(ledger.cashBalances[c])}</strong><small>目前餘額</small></div>`).join('')}</div>` +
      '<div class="two">' + card('收款', settle('f-receipt', 'receivable', '登錄收款')) + card('付款', settle('f-payment', 'payable', '登錄付款')) + '</div>' +
      card('未結帳款與帳齡', table(['類別', '單據日期', '對象／摘要', '原金額', '未結金額', '天數'], aging, [3, 4, 5])) +
      card('費用與設備支出', form('f-expense', field('日期', 'date', 'date', today(), 'required') + select('科目', 'expenseAccount', expenseOptions()) +
        field('未稅金額', 'net', 'number', '', 'min="1" step="1" required') + field('可扣抵進項稅額', 'tax', 'number', '0', 'min="0" step="1" required') +
        select('付款方式', 'pay', payOptions('賒帳（應付帳款）')) + field('摘要', 'memo'), '登錄支出')) +
      '<div class="two">' + card('股東投資／借款', form('f-fund', field('日期', 'date', 'date', today(), 'required') +
        select('類型', 'type', [['capital', '股東投資'], ['borrow', '借入短期借款'], ['repay', '償還借款']]) +
        field('金額（還款時為本金）', 'amount', 'number', '', 'min="0" step="1" required') + field('利息（僅還款）', 'interest', 'number', '0', 'min="0" step="1" required') +
        select('帳戶', 'account', cashOptions(), '1102'), '登錄')) +
      card('資金調撥', form('f-transfer', field('日期', 'date', 'date', today(), 'required') + select('轉出', 'from', cashOptions(), '1102') +
        select('轉入', 'to', cashOptions(), '1101') + field('金額', 'amount', 'number', '', 'min="1" step="1" required'), '登錄調撥')) + '</div>' +
      card('金流紀錄', docTable(['receipt', 'payment', 'expense', 'capital', 'borrow', 'repay', 'transfer']));

    const done = () => { render(); toast('已登錄並自動產生傳票'); };
    for (const type of ['receipt', 'payment']) {
      bind('f-' + type, (v) => { addDoc({ type, date: v.date, refId: v.refId, amount: int(v.amount), account: v.account }); done(); });
    }
    bind('f-expense', (v) => { addDoc({ type: 'expense', date: v.date, expenseAccount: v.expenseAccount, net: int(v.net), tax: int(v.tax), pay: v.pay, memo: v.memo.trim() }); done(); });
    bind('f-fund', (v) => {
      const doc = { type: v.type, date: v.date, amount: int(v.amount), account: v.account };
      if (v.type === 'repay') doc.interest = int(v.interest);
      addDoc(doc); done();
    });
    bind('f-transfer', (v) => { addDoc({ type: 'transfer', date: v.date, from: v.from, to: v.to, amount: int(v.amount) }); done(); });
  }

  // ---------- 發票辨識 ----------
  let draft = null;
  let rawText = '';
  function invoiceView() {
    view.innerHTML = '<div class="two">' +
      card('方法一：電子發票 QR Code（建議）', '<p>上傳清晰的電子發票證明聯照片，讀取左側 QR Code。金額與號碼最準確。</p><input type="file" id="qr-file" accept="image/*" aria-label="上傳 QR 發票照片">' +
        '<p>或貼上掃描器讀到的左側 QR 文字：</p><form id="f-qrtext" class="stack"><textarea name="qr" rows="3" aria-label="QR 文字"></textarea><button>解析文字</button></form>') +
      card('方法二：影像文字辨識（OCR）', '<p>適用傳統發票、收據。辨識可能有誤，<b>入帳前務必逐欄核對</b>。第一次使用需下載中文辨識模型，會花一些時間。</p><input type="file" id="ocr-file" accept="image/*" aria-label="上傳要做 OCR 的照片">') +
      '</div><p id="status" class="status" role="status"></p><div id="result"></div>' +
      card('已入帳發票', table(['日期', '發票號碼', '類型', '含稅金額'], C.sortDocs(data.docs.filter((d) => d.invoiceNo)).reverse()
        .map((d) => [d.date, d.invoiceNo, C.DOC_TYPES[d.type], fmt(d.net + d.tax)]), [3]));

    const status = (msg) => { const s = $('#status'); if (s) s.textContent = msg; };
    const run = async (input, work) => {
      const file = input.files[0];
      if (!file) return;
      try { await work(file); } catch (e) { status(''); toast(e.message || String(e), true); }
      input.value = '';
    };
    $('#qr-file').onchange = (ev) => run(ev.target, async (file) => {
      status('QR Code 辨識中…');
      const found = await window.Invoice.scanQR(file);
      if (!found) { status('找不到電子發票左側 QR Code。請靠近、擺正重拍，或改用 OCR。'); return; }
      status('QR Code 辨識成功'); draft = found; rawText = ''; showDraft();
    });
    $('#ocr-file').onchange = (ev) => run(ev.target, async (file) => {
      status('載入辨識模型…');
      const text = await window.Invoice.ocr(file, (p) => status(`文字辨識中 ${p}%`));
      status('OCR 完成，請核對下方欄位'); draft = window.Invoice.parseText(text); rawText = text; showDraft();
    });
    bind('f-qrtext', (v) => {
      const found = window.Invoice.parseQR(v.qr);
      if (!found) throw new Error('不是有效的電子發票左側 QR 內容');
      draft = found; rawText = ''; showDraft();
    });
    if (draft) showDraft();
  }

  function showDraft() {
    const box = $('#result');
    if (!box) return;
    const d = draft;
    const myId = data.settings.taxId;
    const notes = [];
    if (findInvoice(d.invoiceNo)) notes.push('⚠ 此發票號碼已入帳過，不可重複入帳。');
    if (d.sellerId && !window.Invoice.validTaxId(d.sellerId)) notes.push('⚠ 賣方統一編號檢查碼不符，請核對。');
    if (myId && d.sellerId === myId) notes.push('⚠ 賣方是本公司，這是銷項發票，請改到「進銷存」登錄銷貨。');
    const matched = !!myId && d.buyerId === myId;
    if (!matched) notes.push(myId ? '⚠ 買方統編不是本公司，預設不扣抵進項稅額。' : 'ℹ 尚未在「資料管理」設定本公司統編，預設不扣抵進項稅額。');

    const kinds = [['expense', '費用／設備']].concat(data.products.length ? [['purchase', '進貨（入庫存）']] : []);
    box.innerHTML = card(`辨識結果（${d.source}）— 請核對後入帳`, notes.map((n) => `<p class="warn">${esc(n)}</p>`).join('') +
      form('f-invoice',
        field('發票號碼', 'invoiceNo', 'text', d.invoiceNo, 'required pattern="[A-Za-z]{2}[0-9]{8}" title="2 個英文字母加 8 位數字"') +
        field('發票日期', 'date', 'date', d.date, 'required') + field('含稅總額', 'total', 'number', d.total || '', 'min="1" step="1" required') +
        field('稅額', 'tax', 'number', d.total ? d.tax : '', 'min="0" step="1" required') +
        field('賣方統編', 'sellerId', 'text', d.sellerId) + field('買方統編', 'buyerId', 'text', d.buyerId) +
        select('進項稅額扣抵', 'deduct', [['yes', '可扣抵'], ['no', '不可扣抵（稅額併入成本）']], matched ? 'yes' : 'no') +
        select('入帳類型', 'kind', kinds) + select('費用科目（費用時）', 'expenseAccount', expenseOptions(), '6104') +
        (data.products.length ? select('商品（進貨時）', 'productId', productOptions()) + field('數量（進貨時）', 'qty', 'number', '1', 'min="1" step="1"') : '') +
        select('付款方式', 'pay', payOptions('賒帳（應付帳款）'), '1101') + field('賣方名稱／摘要', 'party'), '確認入帳') +
      (rawText ? `<details><summary>查看 OCR 原始文字</summary><pre>${esc(rawText)}</pre></details>` : ''));

    // 改總額時重算稅額
    const f = $('#f-invoice');
    f.elements.total.addEventListener('input', () => { f.elements.tax.value = C.splitTax(Number(f.elements.total.value) || 0).tax; });

    bind('f-invoice', (v) => {
      const invoiceNo = v.invoiceNo.trim().toUpperCase();
      if (findInvoice(invoiceNo)) throw new Error('此發票號碼已入帳過');
      const total = int(v.total), tax = int(v.tax);
      if (!(tax >= 0 && tax < total)) throw new Error('稅額必須小於含稅總額');
      const claim = v.deduct === 'yes' ? tax : 0;
      const doc = { type: v.kind, date: v.date, net: total - claim, tax: claim, pay: v.pay, party: v.party.trim(), invoiceNo,
        sellerId: v.sellerId.trim(), buyerId: v.buyerId.trim(), recognizedBy: d.source };
      if (v.kind === 'purchase') Object.assign(doc, { productId: v.productId, qty: int(v.qty) });
      else doc.expenseAccount = v.expenseAccount;
      addDoc(doc);
      draft = null; rawText = ''; render(); toast('發票已入帳');
    });
  }

  // ---------- 傳票與報表 ----------
  const journalRows = () => ledger.entries.filter((e) => e.date >= period.from && e.date <= period.to)
    .flatMap((e) => e.lines.slice().sort((a, b) => b.debit - a.debit)
      .map((l) => [e.date, e.no, C.DOC_TYPES[e.type], l.account, C.ACCOUNTS[l.account].name, l.debit || '', l.credit || '', e.party || e.memo]));

  let account = '1102';
  function journalView() {
    let running = 0;
    const ledgerRows = [];
    for (const e of ledger.entries) {
      if (e.date > period.to) break;
      for (const l of e.lines.filter((x) => x.account === account)) {
        running += l.debit - l.credit;
        if (e.date >= period.from) ledgerRows.push([e.date, e.no, e.party || e.memo || C.DOC_TYPES[e.type], l.debit ? fmt(l.debit) : '', l.credit ? fmt(l.credit) : '', fmt(running)]);
      }
    }
    const rows = journalRows().map((r) => r.map((c, i) => ((i === 5 || i === 6) && c !== '' ? fmt(c) : c)));
    view.innerHTML = periodBar() +
      card('分類帳', `<div class="grid">${select('會計科目', 'account', Object.keys(C.ACCOUNTS).sort().map((c) => [c, `${c} ${C.ACCOUNTS[c].name}`]), account)}</div><p class="hint">餘額為借方減貸方，負數代表貸方餘額。</p>` +
        table(['日期', '傳票號', '摘要', '借方', '貸方', '餘額'], ledgerRows, [3, 4, 5])) +
      card('日記簿', '<p><button id="csv-journal">匯出 CSV</button></p>' + table(['日期', '傳票號', '類型', '代號', '科目', '借方', '貸方', '摘要'], rows, [5, 6]));
    bindPeriod();
    view.querySelector('[name=account]').onchange = (ev) => { account = ev.target.value; render(); };
    $('#csv-journal').onclick = () => downloadCSV('日記簿.csv', [['日期', '傳票號', '類型', '代號', '科目', '借方', '貸方', '摘要']].concat(journalRows()));
  }

  function reportsView() {
    const is = C.incomeStatement(ledger.entries, period.from, period.to);
    const bs = C.balanceSheet(ledger.entries, period.to);
    const cf = C.cashFlow(ledger.entries, period.from, period.to);
    const tb = C.balances(ledger.entries, null, period.to);
    const codes = Object.keys(tb).filter((c) => tb[c]).sort();
    const dr = codes.reduce((t, c) => t + Math.max(tb[c], 0), 0);
    const cr = codes.reduce((t, c) => t + Math.max(-tb[c], 0), 0);

    const reports = {
      '綜合損益表': [['營業收入', is.revenue], ['營業成本', -is.cogs], ['營業毛利', is.grossProfit], ['營業費用', -is.opex],
        ['營業利益', is.operatingIncome], ['營業外收入', is.otherIncome], ['利息費用', -is.interest], ['本期淨利（稅前）', is.netIncome]],
      '資產負債表': [].concat(bs.assets.map((a) => [a.name, a.amount]), [['資產總計', bs.totalAssets]],
        bs.liabilities.map((a) => [a.name, a.amount]), [['負債總計', bs.totalLiabilities]],
        bs.equity.map((a) => [a.name, a.amount]), [['權益總計', bs.totalEquity], ['負債及權益總計', bs.totalLiabilities + bs.totalEquity]]),
      '現金流量表（直接法）': [['營業活動淨現金流量', cf.operating], ['投資活動淨現金流量', cf.investing], ['籌資活動淨現金流量', cf.financing],
        ['本期現金增減', cf.net], ['期初現金', cf.opening], ['期末現金', cf.closing]]
    };
    const subtitle = { '資產負債表': `截至 ${period.to}` };

    view.innerHTML = periodBar() + '<p><button id="csv-reports">匯出三大報表 CSV</button> <button id="print">列印／存成 PDF</button></p><div class="two">' +
      Object.entries(reports).map(([name, rows]) => card(name, `<p class="hint">${esc(data.settings.company)}｜${esc(subtitle[name] || `${period.from} 至 ${period.to}`)}｜單位：元</p>` +
        table(['項目', '金額'], rows.map(([n, v]) => [n, fmt(v)]), [1]))).join('') +
      card('試算表', `<p class="hint">截至 ${esc(period.to)}</p>` + table(['科目', '借方餘額', '貸方餘額'],
        codes.map((c) => [`${c} ${C.ACCOUNTS[c].name}`, tb[c] > 0 ? fmt(tb[c]) : '', tb[c] < 0 ? fmt(-tb[c]) : ''])
          .concat(codes.length ? [['合計', fmt(dr), fmt(cr)]] : []), [1, 2])) + '</div>';
    bindPeriod();
    $('#print').onclick = () => window.print();
    $('#csv-reports').onclick = () => downloadCSV(`財務報表_${period.to}.csv`,
      Object.entries(reports).flatMap(([name, rows]) => [[name, subtitle[name] || `${period.from}~${period.to}`]].concat(rows, [[]])));
  }

  // ---------- 資料管理 ----------
  function dataView() {
    view.innerHTML = card('公司設定', form('f-company', field('公司名稱', 'company', 'text', data.settings.company, 'required') +
      field('本公司統一編號', 'taxId', 'text', data.settings.taxId, 'pattern="[0-9]{8}" title="8 位數字"'), '儲存設定')) +
      card('備份與還原', '<p>資料只存在<b>這台電腦的這個瀏覽器</b>。清除瀏覽資料會一併刪除，請定期匯出備份。</p><p><button id="export" class="primary">匯出 JSON 備份</button></p><label>匯入備份（會取代目前資料）<input type="file" id="import" accept=".json,application/json"></label>') +
      card('重設', '<p><button id="load-demo">以示範資料取代</button> <button id="clear" class="danger">清除全部資料</button></p>');
    bind('f-company', (v) => {
      if (v.taxId && !window.Invoice.validTaxId(v.taxId)) throw new Error('統一編號檢查碼不符');
      commit((d) => { d.settings = { company: v.company.trim(), taxId: v.taxId }; });
      toast('已儲存');
    });
    $('#export').onclick = () => download(`帳務備份_${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
    const replace = (next) => { commit((d) => Object.assign(d, next)); draft = null; resetPeriod(); render(); };
    $('#import').onchange = async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try {
        const next = checkShape(JSON.parse(await file.text()));
        if (confirm('匯入會取代目前所有資料，確定？')) { replace(next); toast('匯入完成'); }
      } catch (e) { toast('匯入失敗：' + e.message, true); }
      ev.target.value = '';
    };
    $('#load-demo').onclick = () => { if (!data.docs.length || confirm('目前資料會被示範資料取代，確定？')) { replace(window.demoData()); toast('已載入示範資料'); } };
    $('#clear').onclick = () => { if (confirm('確定清除全部資料？此動作無法復原。')) { replace(C.emptyData()); toast('已清除'); } };
  }

  // ---------- 路由 ----------
  const routes = { dashboard, inventory: inventoryView, cash: cashView, invoice: invoiceView, journal: journalView, reports: reportsView, data: dataView };
  function render() {
    const name = routes[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard';
    window.Charts.destroy();
    document.querySelectorAll('nav a').forEach((a) => a.toggleAttribute('aria-current', a.hash === '#' + name));
    routes[name]();
  }

  view.addEventListener('click', (ev) => {
    const del = ev.target.dataset.del, delp = ev.target.dataset.delp;
    try {
      if (del && confirm('確定刪除此單據？相關傳票與庫存會重新計算。')) {
        if (data.docs.some((d) => d.refId === del)) throw new Error('此單據已有收付款紀錄，請先刪除收付款');
        commit((d) => { d.docs = d.docs.filter((x) => x.id !== del); });
        render(); toast('已刪除');
      }
      if (delp && confirm('確定刪除此商品？')) {
        if (data.docs.some((d) => d.productId === delp)) throw new Error('此商品已有進銷貨紀錄，不能刪除');
        commit((d) => { d.products = d.products.filter((x) => x.id !== delp); });
        render(); toast('已刪除');
      }
    } catch (e) { toast(e.message, true); }
  });

  window.addEventListener('hashchange', render);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
  $('#company').textContent = data.settings.company;
  render();
  if (loadError) toast(loadError, true);
})();
