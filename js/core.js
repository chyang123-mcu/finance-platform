/* 核心會計引擎（純函式，不碰畫面）。
 * 唯一的資料來源是「單據」；傳票、庫存、應收應付、報表都由單據依日期重算。 */
(function (root) {
  'use strict';

  // [代號, 名稱, 類別]
  const ACCOUNT_LIST = [
    ['1101', '現金', 'asset'], ['1102', '銀行存款', 'asset'], ['1144', '應收帳款', 'asset'],
    ['1231', '商品存貨', 'asset'], ['1268', '進項稅額', 'asset'], ['1501', '辦公設備', 'asset'],
    ['2101', '短期借款', 'liability'], ['2144', '應付帳款', 'liability'], ['2204', '銷項稅額', 'liability'],
    ['3101', '股本', 'equity'],
    ['4101', '銷貨收入', 'revenue'], ['7101', '利息收入', 'revenue'],
    ['5101', '銷貨成本', 'cogs'],
    ['6101', '薪資支出', 'expense'], ['6102', '租金支出', 'expense'], ['6103', '水電瓦斯費', 'expense'],
    ['6104', '文具用品', 'expense'], ['6105', '交通旅費', 'expense'], ['6106', '郵電費', 'expense'],
    ['6199', '其他費用', 'expense'], ['7501', '利息費用', 'expense']
  ];
  const ACCOUNTS = {};
  ACCOUNT_LIST.forEach(([code, name, type]) => { ACCOUNTS[code] = { code, name, type }; });

  const CASH = ['1101', '1102'];
  const EXPENSE_CHOICES = ['6101', '6102', '6103', '6104', '6105', '6106', '6199', '1501'];
  const DOC_TYPES = {
    capital: '股東投資', borrow: '借款', repay: '還款', purchase: '進貨', sale: '銷貨',
    expense: '費用/設備', receipt: '收款', payment: '付款', transfer: '資金調撥'
  };
  const TAX_RATE = 0.05;

  const emptyData = () => ({ version: 1, settings: { company: '示範公司', taxId: '' }, products: [], docs: [] });

  const sortDocs = (docs) => docs.slice().sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);

  function isDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }

  /** 依日期重放所有單據。任何一張不合理（庫存不足、超收等）就丟出錯誤。 */
  function buildLedger(data) {
    const products = new Map(data.products.map((p) => [p.id, p]));
    const stock = new Map(data.products.map((p) => [p.id, { qty: 0, value: 0 }]));
    const open = new Map(); // docId -> 未收/未付
    const cash = { '1101': 0, '1102': 0, '2101': 0 };
    const entries = [];

    for (const d of sortDocs(data.docs)) {
      const where = `${d.date || '?'} ${DOC_TYPES[d.type] || d.type}（${d.no || d.id}）`;
      const fail = (msg) => { throw new Error(`${where}：${msg}`); };
      if (!isDate(d.date)) fail('日期格式錯誤');

      const money = (v, label, allowZero) => {
        if (!Number.isInteger(v) || v < 0 || (!allowZero && v === 0)) fail(`${label}必須是${allowZero ? '非負' : '正'}整數（元）`);
        return v;
      };
      const cashAcct = (c) => { if (!CASH.includes(c)) fail('請選擇現金或銀行帳戶'); return c; };
      const lines = [];
      const dr = (acct, amt) => { if (amt) lines.push({ account: acct, debit: amt, credit: 0 }); };
      const cr = (acct, amt) => { if (amt) lines.push({ account: acct, debit: 0, credit: amt }); };
      const item = () => {
        if (!products.has(d.productId)) fail('找不到商品');
        if (!(Number.isInteger(d.qty) && d.qty > 0)) fail('數量必須是正整數');
        return stock.get(d.productId);
      };

      switch (d.type) {
        case 'capital':
          dr(cashAcct(d.account), money(d.amount, '金額')); cr('3101', d.amount); break;
        case 'borrow':
          dr(cashAcct(d.account), money(d.amount, '金額')); cr('2101', d.amount); break;
        case 'repay': {
          money(d.amount, '本金', true); money(d.interest, '利息', true);
          if (d.amount + d.interest <= 0) fail('本金與利息不可皆為 0');
          if (d.amount > cash['2101']) fail(`還款本金超過借款餘額 ${cash['2101']}`);
          dr('2101', d.amount); dr('7501', d.interest); cr(cashAcct(d.account), d.amount + d.interest); break;
        }
        case 'transfer':
          if (cashAcct(d.from) === cashAcct(d.to)) fail('轉出與轉入帳戶相同');
          dr(d.to, money(d.amount, '金額')); cr(d.from, d.amount); break;
        case 'purchase': {
          const s = item(); money(d.net, '未稅金額'); money(d.tax, '稅額', true);
          const total = d.net + d.tax;
          dr('1231', d.net); dr('1268', d.tax);
          if (d.pay === 'credit') { cr('2144', total); open.set(d.id, { doc: d, kind: 'payable', total, balance: total }); }
          else cr(cashAcct(d.pay), total);
          s.qty += d.qty; s.value += d.net;
          break;
        }
        case 'sale': {
          const s = item(); money(d.net, '未稅金額'); money(d.tax, '稅額', true);
          if (d.qty > s.qty) fail(`庫存不足：${products.get(d.productId).name} 當日僅有 ${s.qty}`);
          // 移動加權平均；賣光時把餘額全部轉出，避免尾差殘留
          const cost = d.qty === s.qty ? s.value : Math.round((s.value * d.qty) / s.qty);
          s.qty -= d.qty; s.value -= cost;
          const total = d.net + d.tax;
          if (d.pay === 'credit') { dr('1144', total); open.set(d.id, { doc: d, kind: 'receivable', total, balance: total }); }
          else dr(cashAcct(d.pay), total);
          cr('4101', d.net); cr('2204', d.tax); dr('5101', cost); cr('1231', cost);
          break;
        }
        case 'expense': {
          if (!EXPENSE_CHOICES.includes(d.expenseAccount)) fail('請選擇費用科目');
          money(d.net, '未稅金額'); money(d.tax, '稅額', true);
          const total = d.net + d.tax;
          dr(d.expenseAccount, d.net); dr('1268', d.tax);
          if (d.pay === 'credit') { cr('2144', total); open.set(d.id, { doc: d, kind: 'payable', total, balance: total }); }
          else cr(cashAcct(d.pay), total);
          break;
        }
        case 'receipt':
        case 'payment': {
          const o = open.get(d.refId);
          const kind = d.type === 'receipt' ? 'receivable' : 'payable';
          if (!o || o.kind !== kind) fail('找不到對應的未結帳款（沖帳日期不可早於原單據）');
          money(d.amount, '金額');
          if (d.amount > o.balance) fail(`超過未結餘額 ${o.balance}`);
          o.balance -= d.amount;
          if (d.type === 'receipt') { dr(cashAcct(d.account), d.amount); cr('1144', d.amount); }
          else { dr('2144', d.amount); cr(cashAcct(d.account), d.amount); }
          break;
        }
        default: fail('未知的單據類型');
      }

      for (const l of lines) {
        if (l.account === '2101') cash['2101'] += l.credit - l.debit;
        else if (CASH.includes(l.account)) cash[l.account] += l.debit - l.credit;
      }
      entries.push({ docId: d.id, no: d.no, date: d.date, type: d.type, memo: d.memo || '', party: d.party || '', lines });
    }

    return {
      entries,
      stock,
      openItems: [...open.values()].filter((o) => o.balance > 0),
      cashBalances: { '1101': cash['1101'], '1102': cash['1102'] }
    };
  }

  /** 各科目借方減貸方淨額 */
  function balances(entries, from, to) {
    const b = {};
    for (const e of entries) {
      if ((from && e.date < from) || (to && e.date > to)) continue;
      for (const l of e.lines) b[l.account] = (b[l.account] || 0) + l.debit - l.credit;
    }
    return b;
  }

  const sumType = (b, type, sign) =>
    Object.keys(b).reduce((t, c) => (ACCOUNTS[c].type === type ? t + sign * b[c] : t), 0);

  function incomeStatement(entries, from, to) {
    const b = balances(entries, from, to);
    const revenue = b['4101'] ? -b['4101'] : 0;
    const otherIncome = sumType(b, 'revenue', -1) - revenue;
    const cogs = sumType(b, 'cogs', 1);
    const interest = b['7501'] || 0;
    const opex = sumType(b, 'expense', 1) - interest;
    const grossProfit = revenue - cogs;
    const operatingIncome = grossProfit - opex;
    return {
      balances: b, revenue, cogs, grossProfit, opex, operatingIncome, otherIncome, interest,
      netIncome: operatingIncome + otherIncome - interest
    };
  }

  function balanceSheet(entries, asOf) {
    const b = balances(entries, null, asOf);
    const rows = (type, sign) => Object.keys(ACCOUNTS).sort()
      .filter((c) => ACCOUNTS[c].type === type && b[c])
      .map((c) => ({ code: c, name: ACCOUNTS[c].name, amount: sign * b[c] }));
    const assets = rows('asset', 1);
    const liabilities = rows('liability', -1);
    const equity = rows('equity', -1);
    const earnings = incomeStatement(entries, null, asOf).netIncome;
    equity.push({ code: '', name: '累積損益', amount: earnings });
    const sum = (r) => r.reduce((t, x) => t + x.amount, 0);
    return { assets, liabilities, equity, totalAssets: sum(assets), totalLiabilities: sum(liabilities), totalEquity: sum(equity), b };
  }

  /** 直接法：把每張傳票的非現金分錄依性質歸類 */
  function cashFlow(entries, from, to) {
    const r = { operating: 0, investing: 0, financing: 0, opening: 0, closing: 0 };
    for (const e of entries) {
      if (to && e.date > to) continue;
      const delta = e.lines.reduce((t, l) => (CASH.includes(l.account) ? t + l.debit - l.credit : t), 0);
      if (from && e.date < from) { r.opening += delta; continue; }
      if (!delta) continue;
      for (const l of e.lines) {
        if (CASH.includes(l.account)) continue;
        const k = l.account === '1501' ? 'investing' : (l.account === '3101' || l.account === '2101') ? 'financing' : 'operating';
        r[k] += l.credit - l.debit;
      }
    }
    r.net = r.operating + r.investing + r.financing;
    r.closing = r.opening + r.net;
    return r;
  }

  const div = (a, b) => (b ? a / b : null);
  const dayBefore = (s) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

  function ratios(entries, from, to) {
    const is = incomeStatement(entries, from, to);
    const bs = balanceSheet(entries, to);
    const g = (c) => bs.b[c] || 0;
    const currentAssets = bs.totalAssets - g('1501');
    const quickAssets = g('1101') + g('1102') + g('1144');
    const openingInv = from ? (balances(entries, null, dayBefore(from))['1231'] || 0) : 0;
    return {
      grossMargin: div(is.grossProfit, is.revenue),
      netMargin: div(is.netIncome, is.revenue),
      currentRatio: div(currentAssets, bs.totalLiabilities),
      quickRatio: div(quickAssets, bs.totalLiabilities),
      debtRatio: div(bs.totalLiabilities, bs.totalAssets),
      inventoryTurnover: div(is.cogs, (openingInv + g('1231')) / 2)
    };
  }

  function monthsBetween(from, to) {
    const out = [];
    let [y, m] = from.slice(0, 7).split('-').map(Number);
    const end = to.slice(0, 7);
    for (let i = 0; i < 240; i++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (key > end) break;
      out.push(key);
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }

  function monthly(entries, from, to) {
    return monthsBetween(from, to).map((month) => {
      const start = month + '-01' < from ? from : month + '-01';
      const end = month + '-31' > to ? to : month + '-31';
      const is = incomeStatement(entries, start, end);
      return {
        month,
        income: is.revenue + is.otherIncome,
        cost: is.cogs + is.opex + is.interest,
        netIncome: is.netIncome,
        cash: cashFlow(entries, start, end).closing
      };
    });
  }

  /** 以含稅總額拆出未稅與稅額 */
  function splitTax(total) {
    const net = Math.round(total / (1 + TAX_RATE));
    return { net, tax: total - net };
  }

  root.Core = {
    ACCOUNTS, CASH, EXPENSE_CHOICES, DOC_TYPES, TAX_RATE, emptyData, sortDocs, isDate,
    buildLedger, balances, incomeStatement, balanceSheet, cashFlow, ratios, monthly, splitTax
  };
})(typeof window !== 'undefined' ? window : globalThis);
