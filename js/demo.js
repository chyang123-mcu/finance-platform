/* 虛構示範資料：2026 年 1–10 月的小型文具商 */
(function (root) {
  'use strict';
  root.demoData = function () {
    const data = root.Core.emptyData();
    data.settings = { company: '示範文具股份有限公司', taxId: '' };
    data.products = [
      { id: 'p1', sku: 'A001', name: '工程計算機', unit: '台', safety: 20 },
      { id: 'p2', sku: 'A002', name: '活頁筆記本', unit: '本', safety: 100 },
      { id: 'p3', sku: 'A003', name: '中性筆組', unit: '組', safety: 80 }
    ];
    let seq = 0;
    const add = (type, date, fields) => {
      seq++;
      const doc = Object.assign({ id: 'demo' + seq, seq, no: 'D' + String(seq).padStart(4, '0'), type, date }, fields);
      data.docs.push(doc);
      return doc;
    };
    const trade = (type, date, productId, qty, price, pay, party) => {
      const net = qty * price;
      return add(type, date, { productId, qty, net, tax: Math.round(net * 0.05), pay, party });
    };
    const expense = (date, expenseAccount, net, tax, pay, memo) => add('expense', date, { expenseAccount, net, tax, pay, memo });

    add('capital', '2026-01-02', { account: '1102', amount: 1000000, memo: '設立股本' });
    add('borrow', '2026-01-05', { account: '1102', amount: 300000, memo: '週轉借款' });
    expense('2026-01-08', '1501', 90000, 4500, '1102', '電腦與收銀設備');
    add('transfer', '2026-01-09', { from: '1102', to: '1101', amount: 50000, memo: '提領零用金' });

    for (let m = 1; m <= 10; m++) {
      const mm = String(m).padStart(2, '0');
      const k = [3, 2, 4, 3, 4, 3, 2, 5, 7, 5][m - 1]; // 淡旺季
      const b1 = trade('purchase', `2026-${mm}-03`, 'p1', 12 * k, 420 + m * 3, 'credit', '光華電子');
      trade('purchase', `2026-${mm}-04`, 'p2', 80 * k, 28, '1102', '大安紙業');
      trade('purchase', `2026-${mm}-05`, 'p3', 60 * k, 45, '1102', '文昌筆業');
      const s1 = trade('sale', `2026-${mm}-12`, 'p1', 11 * k, 690, 'credit', '北區書局');
      trade('sale', `2026-${mm}-18`, 'p2', 72 * k, 55, '1102', '校園合作社');
      trade('sale', `2026-${mm}-22`, 'p3', 55 * k, 89, '1101', '門市零售');
      expense(`2026-${mm}-10`, '6101', 15000, 0, '1102', '工讀薪資');
      expense(`2026-${mm}-11`, '6102', 8000, 0, '1102', '店面租金');
      expense(`2026-${mm}-15`, '6103', 1600 + 150 * k, 80, '1101', '水電費');
      add('payment', `2026-${mm}-25`, { refId: b1.id, account: '1102', amount: b1.net + b1.tax });
      // 最後兩個月保留部分未收款，讓應收帳款有餘額
      const total = s1.net + s1.tax;
      add('receipt', `2026-${mm}-28`, { refId: s1.id, account: '1102', amount: m >= 9 ? Math.round(total / 2) : total });
    }
    add('repay', '2026-06-30', { account: '1102', amount: 100000, interest: 3750, memo: '償還部分借款' });
    return data;
  };
})(typeof window !== 'undefined' ? window : globalThis);
