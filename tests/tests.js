(function () {
  const C = window.Core, I = window.Invoice;
  const log = [];
  let failed = 0;
  const test = (name, fn) => {
    try { fn(); log.push('PASS ' + name); } catch (e) { failed++; log.push(`FAIL ${name} → ${e.message}`); }
  };
  const eq = (a, b, what = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} 預期 ${JSON.stringify(b)}，實得 ${JSON.stringify(a)}`); };
  const throws = (fn, text) => {
    try { fn(); } catch (e) { if (!e.message.includes(text)) throw new Error('錯誤訊息不符：' + e.message); return; }
    throw new Error('應該丟出錯誤');
  };

  function make(docs) {
    const d = C.emptyData();
    d.products = [{ id: 'p', sku: 'X', name: '商品', unit: '個', safety: 0 }];
    d.docs = docs.map((x, i) => Object.assign({ id: 'd' + i, seq: i + 1, no: 'N' + i }, x));
    return d;
  }
  const buy = (date, qty, net, pay = '1102') => ({ type: 'purchase', date, productId: 'p', qty, net, tax: Math.round(net * 0.05), pay });
  const sell = (date, qty, net, pay = '1102') => ({ type: 'sale', date, productId: 'p', qty, net, tax: Math.round(net * 0.05), pay });

  test('移動加權平均成本，賣光後無尾差', () => {
    const l = C.buildLedger(make([buy('2026-01-01', 1, 33), buy('2026-01-02', 2, 67), sell('2026-01-03', 1, 50), sell('2026-01-04', 2, 100)]));
    eq(C.balances(l.entries)['5101'], 100, '銷貨成本');
    eq(l.stock.get('p'), { qty: 0, value: 0 }, '庫存');
  });
  test('庫存不足時拒絕銷貨（含倒填日期）', () => {
    throws(() => C.buildLedger(make([buy('2026-02-01', 5, 500), sell('2026-01-31', 1, 200)])), '庫存不足');
  });
  test('沖帳不可超過未結金額，且不可早於原單據', () => {
    const base = [buy('2026-01-01', 1, 100, 'credit')];
    throws(() => C.buildLedger(make(base.concat({ type: 'payment', date: '2026-01-02', refId: 'd0', amount: 106, account: '1102' }))), '超過未結餘額');
    throws(() => C.buildLedger(make(base.concat({ type: 'payment', date: '2025-12-31', refId: 'd0', amount: 1, account: '1102' }))), '找不到對應');
    eq(C.buildLedger(make(base.concat({ type: 'payment', date: '2026-01-02', refId: 'd0', amount: 105, account: '1102' }))).openItems.length, 0);
  });
  test('拒絕無效日期與非整數金額', () => {
    throws(() => C.buildLedger(make([{ type: 'capital', date: '2026-02-30', amount: 1, account: '1102' }])), '日期');
    throws(() => C.buildLedger(make([{ type: 'capital', date: '2026-02-01', amount: 1.5, account: '1102' }])), '整數');
  });
  test('示範資料：每張傳票借貸平衡', () => {
    C.buildLedger(window.demoData()).entries.forEach((e) => {
      eq(e.lines.reduce((t, l) => t + l.debit - l.credit, 0), 0, e.no);
    });
  });
  test('示範資料：資產＝負債＋權益、現金流量表與帳上現金一致', () => {
    const l = C.buildLedger(window.demoData());
    for (const [from, to] of [['2026-01-01', '2026-12-31'], ['2026-04-01', '2026-06-30']]) {
      const bs = C.balanceSheet(l.entries, to);
      eq(bs.totalAssets, bs.totalLiabilities + bs.totalEquity, '資產負債表');
      eq(C.cashFlow(l.entries, from, to).closing, (bs.b['1101'] || 0) + (bs.b['1102'] || 0), '期末現金');
    }
    const months = C.monthly(l.entries, '2026-01-01', '2026-10-31');
    eq(months.reduce((t, m) => t + m.netIncome, 0), C.incomeStatement(l.entries).netIncome, '月合計');
  });
  test('示範資料：現金與銀行存款全期不為負', () => {
    const run = { '1101': 0, '1102': 0 };
    C.buildLedger(window.demoData()).entries.forEach((e) => {
      e.lines.forEach((x) => { if (x.account in run) run[x.account] += x.debit - x.credit; });
      if (run['1101'] < 0 || run['1102'] < 0) throw new Error(`${e.date} ${JSON.stringify(run)}`);
    });
  });
  const qr = 'AB12345678' + '1151105' + '1234' + '000003e8' + '0000041a' + '00000000' + '04595257' + 'A'.repeat(24) + ':**********:1:1:1';
  test('解析電子發票左側 QR', () => {
    const r = I.parseQR(qr);
    eq([r.invoiceNo, r.date, r.net, r.tax, r.total, r.buyerId, r.sellerId], ['AB12345678', '2026-11-05', 1000, 50, 1050, '', '04595257']);
    eq(I.parseQR('**其他內容'), null);
  });
  test('QR 銷售額為 0 時由總額反推', () => {
    const r = I.parseQR(qr.replace('000003e8', '00000000'));
    eq([r.net, r.tax], [1000, 50]);
  });
  test('OCR 文字擷取（民國日期、忽略小計）', () => {
    const r = I.parseText('電子發票證明聯\nCD-87654321\n115年11月3日\n賣方 04595257\n小計 900\n總 計 : 1,050');
    eq([r.invoiceNo, r.date, r.total, r.net, r.tax, r.sellerId], ['CD87654321', '2026-11-03', 1050, 1000, 50, '04595257']);
  });
  test('統一編號檢查碼', () => {
    eq(I.validTaxId('04595257'), true);
    eq(I.validTaxId('04595253'), false);
    eq(I.validTaxId('1234'), false);
  });

  log.push('', failed ? `${failed} 項失敗` : '全部通過');
  document.getElementById('out').textContent = log.join('\n');
})();
