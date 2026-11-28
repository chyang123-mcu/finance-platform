/* 圖表（Chart.js）。色彩取自 CSS 變數，深淺色模式各自設定。 */
(function (root) {
  'use strict';
  let live = [];
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const money = (v) => Number(v).toLocaleString('zh-TW');

  function destroy() { live.forEach((c) => c.destroy()); live = []; }

  function base(horizontal, legend) {
    const value = { beginAtZero: true, grid: { color: css('--grid') }, border: { display: false },
      ticks: { color: css('--muted'), callback: (v) => money(v) } };
    const category = { grid: { display: false }, border: { color: css('--axis') }, ticks: { color: css('--muted') } };
    return {
      responsive: true, maintainAspectRatio: false, animation: false,
      indexAxis: horizontal ? 'y' : 'x',
      interaction: { mode: 'index', intersect: false, axis: horizontal ? 'y' : 'x' },
      plugins: {
        legend: { display: legend, position: 'top', align: 'start', labels: { color: css('--text2'), boxWidth: 12, boxHeight: 12 } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}：${money(horizontal ? c.parsed.x : c.parsed.y)} 元` } }
      },
      scales: horizontal ? { x: value, y: category } : { x: category, y: value }
    };
  }

  const barSet = (label, data, color) => ({
    label, data, backgroundColor: color, borderColor: css('--surface'), borderWidth: { left: 1, right: 1 },
    borderRadius: 4, maxBarThickness: 22
  });

  function draw(id, config) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!root.Chart) { el.parentElement.textContent = '圖表元件未載入（需要網路連線），請展開下方資料表。'; return; }
    live.push(new root.Chart(el, config));
  }

  function bars(id, labels, series) {
    draw(id, { type: 'bar', data: { labels, datasets: series.map((s, i) => barSet(s.label, s.data, css(`--s${i + 1}`))) },
      options: base(false, series.length > 1) });
  }
  function hbars(id, labels, label, data) {
    draw(id, { type: 'bar', data: { labels, datasets: [barSet(label, data, css('--s1'))] }, options: base(true, false) });
  }
  function line(id, labels, label, data) {
    draw(id, { type: 'line', data: { labels, datasets: [{ label, data, borderColor: css('--s1'), backgroundColor: css('--s1'),
      borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: css('--surface'), pointBorderWidth: 2 }] },
      options: base(false, false) });
  }

  root.Charts = { destroy, bars, hbars, line };
})(window);
