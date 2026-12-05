(function (root) {
  'use strict';

  // ------------------------------------------------------------------
  // Pure logic (DOM-free, unit tested in tests/playground-logic.test.js)
  // ------------------------------------------------------------------
  var FAIR_WINDOW = 20;       // samples (1 ms each) averaged for "final" rates: last 20 ms
  var FAIR_GBPS = 2;
  var PFC_LIMIT = 0.01;

  // The student's start is the DCTCP-like strawman. Units are the FluidModel's public units.
  var STRAWMAN = Object.freeze({
    N: 2, Kmin_KB: 40, Kmax_KB: 40, Pmax: 0.01, g: 1 / 16,
    timer_us: 1500, byteCounter_MB: 0.15, tPFC_KB: 24.47
  });
  var PRESETS = { strawman: STRAWMAN, start: STRAWMAN };

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  // Mean of the last `win` samples of one series.
  function tailMean(arr, win) {
    if (!arr || !arr.length) return NaN;
    var n = Math.min(win, arr.length), s = 0;
    for (var i = arr.length - n; i < arr.length; i++) s += arr[i];
    return s / n;
  }

  // |max - min| over flows of the last-20-ms average rate (Gbps); NaN if unusable.
  function fairnessGbps(result) {
    if (!result || !Array.isArray(result.rateGbps) || !result.rateGbps.length) return NaN;
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < result.rateGbps.length; i++) {
      var m = tailMean(result.rateGbps[i], FAIR_WINDOW);
      if (!isNum(m)) return NaN;
      if (m < lo) lo = m;
      if (m > hi) hi = m;
    }
    return hi - lo;
  }

  function challengeStatus(result) {
    var pfcOk = !!result && isNum(result.pfcFraction) && result.pfcFraction < PFC_LIMIT;
    var f = fairnessGbps(result);
    // fairness between flows needs at least two flows (a lone flow is trivially "fair")
    var fairOk = isNum(f) && f <= FAIR_GBPS && result.rateGbps.length >= 2;
    return { pass: pfcOk && fairOk, pfcOk: pfcOk, fairOk: fairOk };
  }

  // Slider <-> value mapping (slider position 0..1000).
  function posToValue(pos, min, max, log) {
    var f = Math.max(0, Math.min(1, pos / 1000));
    return log ? min * Math.pow(max / min, f) : min + (max - min) * f;
  }
  function valueToPos(v, min, max, log) {
    var c = Math.max(min, Math.min(max, v));
    var f = log ? Math.log(c / min) / Math.log(max / min) : (c - min) / (max - min);
    return Math.round(f * 1000);
  }
  function clampTo(v, min, max, fallback) {
    if (!isNum(v)) return fallback;
    return Math.max(min, Math.min(max, v));
  }

  var Playground = {
    PRESETS: PRESETS, challengeStatus: challengeStatus, fairnessGbps: fairnessGbps,
    posToValue: posToValue, valueToPos: valueToPos, clampTo: clampTo,
    FAIR_WINDOW: FAIR_WINDOW
  };
  root.Playground = Playground;
  if (typeof module !== 'undefined' && module.exports) module.exports = Playground;

  if (typeof document === 'undefined') return;

  // ------------------------------------------------------------------
  // UI
  // ------------------------------------------------------------------
  var FM = root.FluidModel;
  var STORE_KEY = 'rdma.playground.params';
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  // Each spec: UI value (display units) <-> model param.
  var SPECS = [
    { key: 'N', label: 'Senders N', unit: 'flows', min: 1, max: 16, step: 1, dec: 0,
      help: 'Flows sharing the bottleneck. Flow 1 starts at line rate, the others at 0.' },
    { key: 'Kmin_KB', label: 'Kmin', unit: 'KB', min: 0, max: 400, step: 1, dec: 0,
      help: 'Below this queue length nothing is marked.' },
    { key: 'Kmax_KB', label: 'Kmax', unit: 'KB', min: 1, max: 400, step: 1, dec: 0,
      help: 'Above this queue length every packet is marked. If Kmin is not below Kmax, marking is an on/off cut-off at Kmax.' },
    { key: 'Pmax', label: 'Pmax', unit: '%', min: 0.1, max: 100, log: true, step: 0.1, dec: 1,
      toModel: function (v) { return v / 100; }, fromModel: function (m) { return m * 100; },
      help: 'Marking probability reached at Kmax (ramps up linearly from 0 at Kmin).' },
    { key: 'g', label: 'g (alpha gain)', unit: '1 / x', min: 16, max: 1024, log: true, step: 1, dec: 0, prefix: '1/',
      toModel: function (v) { return 1 / v; }, fromModel: function (m) { return 1 / m; },
      help: 'How fast the sender’s congestion estimate alpha reacts. Large x means slow and smooth.' },
    { key: 'timer_us', label: 'Rate-increase timer', unit: 'µs', min: 50, max: 5000, log: true, step: 1, dec: 0,
      help: 'Time between rate-increase steps. Cannot go below the 50 µs CNP interval.' },
    { key: 'byteCounter_MB', label: 'Byte counter', unit: 'MB', min: 0.1, max: 20, log: true, step: 0.05, dec: 2,
      help: 'Bytes sent between rate-increase steps.' },
    { key: 'tPFC_KB', label: 'tPFC (PFC threshold)', unit: 'KB', min: 5, max: 100, step: 0.5, dec: 1,
      help: 'Per-ingress queue length at which the switch would send PAUSE.' }
  ];

  var params = clone(STRAWMAN);
  var ui = {};          // key -> {range, num, note}
  var lastResult = null, lastParamsRun = null;
  var timerId = null, lastRunMs = 0;
  var charts = {};

  function clone(o) { var c = {}; Object.keys(o).forEach(function (k) { c[k] = o[k]; }); return c; }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function $(id) { return document.getElementById(id); }

  function toUi(spec, modelVal) { return spec.fromModel ? spec.fromModel(modelVal) : modelVal; }
  function toModel(spec, uiVal) { return spec.toModel ? spec.toModel(uiVal) : uiVal; }
  function fmt(spec, v) { return Number(v).toFixed(spec.dec); }

  function saveParams() {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(params)); } catch (e) { /* file:// or blocked */ }
  }

  function buildControls(host) {
    SPECS.forEach(function (spec) {
      var row = el('div', { 'class': 'pg-row' });
      var idN = 'pg-' + spec.key + '-num', idR = 'pg-' + spec.key + '-range', idH = 'pg-' + spec.key + '-help';
      row.appendChild(el('label', { 'for': idN }, spec.label));
      var range = el('input', { type: 'range', id: idR, min: 0, max: 1000, step: 1,
        'aria-label': spec.label + ' slider', 'aria-describedby': idH });
      var box = el('span', { 'class': 'pg-numbox' });
      if (spec.prefix) box.appendChild(el('span', { 'class': 'pg-prefix', 'aria-hidden': 'true' }, spec.prefix));
      var num = el('input', { type: 'number', id: idN, min: spec.min, max: spec.max,
        step: spec.step, inputmode: 'decimal', 'aria-describedby': idH });
      box.appendChild(num);
      box.appendChild(el('span', { 'class': 'pg-unit' }, spec.unit));
      row.appendChild(range);
      row.appendChild(box);
      var note = el('p', { 'class': 'pg-help muted', id: idH }, spec.help);
      row.appendChild(note);
      host.appendChild(row);
      ui[spec.key] = { range: range, num: num, note: note, base: spec.help };

      range.addEventListener('input', function () {
        var v = posToValue(Number(range.value), spec.min, spec.max, spec.log);
        v = spec.step >= 1 ? Math.round(v) : Math.round(v / spec.step) * spec.step;
        setFromUi(spec, v, false);
      });
      num.addEventListener('change', function () {
        var raw = Number(num.value);
        if (num.value === '' || !isNum(raw)) { syncControls(); flagNote(spec, 'Enter a number between ' + spec.min + ' and ' + spec.max + '.'); return; }
        setFromUi(spec, raw, true);
      });
    });
  }

  function flagNote(spec, msg) {
    var n = ui[spec.key].note;
    n.textContent = spec.help + (msg ? ' ' + msg : '');
    n.classList.toggle('pg-clamped', !!msg);
  }

  function setFromUi(spec, v, fromNumber) {
    var c = clampTo(v, spec.min, spec.max, toUi(spec, params[spec.key]));
    var msg = (fromNumber && c !== v) ? 'Value limited to ' + fmt(spec, c) + ' ' + spec.unit +
      ' (allowed range ' + spec.min + ' to ' + spec.max + ').' : '';
    params[spec.key] = spec.key === 'N' ? Math.round(c) : toModel(spec, c);
    flagNote(spec, msg);
    syncControls(spec.key);
    saveParams();
    schedule();
  }

  // Refresh controls from params (skip the slider the user is dragging).
  function syncControls(skipRange) {
    SPECS.forEach(function (spec) {
      var u = toUi(spec, params[spec.key]);
      ui[spec.key].num.value = fmt(spec, u);
      if (skipRange !== spec.key) ui[spec.key].range.value = valueToPos(u, spec.min, spec.max, spec.log);
      ui[spec.key].range.setAttribute('aria-valuetext', (spec.prefix || '') + fmt(spec, u) + ' ' + spec.unit);
    });
  }

  function applyParams(p) {
    params = clone(p);
    SPECS.forEach(function (s) { flagNote(s, ''); });
    syncControls();
    saveParams();
    schedule();
  }

  // ------------------------------------------------------------------
  // Simulation scheduling
  // ------------------------------------------------------------------
  function schedule() {
    $('pg-computing').hidden = false;
    $('pg-computing').textContent = lastRunMs > 300 ? 'computing… (the last run took ' + Math.round(lastRunMs) + ' ms)' : 'computing…';
    if (timerId) clearTimeout(timerId);
    timerId = setTimeout(function () {
      timerId = null;
      // let the browser paint the indicator before the synchronous run
      setTimeout(run, 20);
    }, 150);
  }

  function run() {
    if (timerId) return; // a newer change is pending
    var t0 = Date.now();
    var res;
    try {
      res = FM.simulate(params);
    } catch (e) {
      $('pg-computing').hidden = true;
      showMessages(['Simulation failed (' + (e && e.message) + '). Press Reset and try again.']);
      return;
    }
    lastRunMs = Date.now() - t0;
    lastResult = res;
    lastParamsRun = clone(params);
    $('pg-computing').hidden = true;
    render();
  }

  function showMessages(list) {
    var box = $('pg-warnings');
    box.textContent = '';
    list.forEach(function (w) { box.appendChild(el('li', null, w)); });
    box.hidden = !list.length;
  }

  function pct(x) {
    if (!isNum(x)) return 'n/a';
    var p = x * 100;
    return (p < 10 && p > 0 ? p.toFixed(1) : Math.round(p).toString()) + '%';
  }

  function render() {
    var res = lastResult;
    if (!res) return;
    showMessages(res.warnings || []);
    var st = challengeStatus(res);
    var fair = fairnessGbps(res);
    var lastQ = res.queueKB[res.queueKB.length - 1];
    $('pg-badge-pfc').textContent = 'PFC (per-ingress queue > tPFC) fired ' + pct(res.pfcFraction) + ' of the time';
    $('pg-badge-pfc').className = 'pg-badge ' + (st.pfcOk ? 'ok' : 'bad');
    $('pg-badge-fair').textContent = 'Fairness: max−min = ' + (isNum(fair) ? fair.toFixed(1) : 'n/a') + ' Gbps (last 20 ms average)';
    $('pg-badge-fair').className = 'pg-badge ' + (st.fairOk ? 'ok' : 'bad');
    $('pg-badge-queue').textContent = 'Queue at the end: ' + (isNum(lastQ) ? lastQ.toFixed(1) : 'n/a') + ' KB';
    var verdict = st.pass
      ? 'Challenge PASSED: PFC fired ' + pct(res.pfcFraction) + ' of the time and the flows are ' + fair.toFixed(1) + ' Gbps apart.'
      : 'Not yet. ' + (st.pfcOk ? 'PFC is quiet enough. ' : 'PFC fires too often (needs < 1%). ') +
        (res.rateGbps.length < 2 ? 'The challenge needs at least 2 flows.' :
          st.fairOk ? 'The flows are fair enough.' : 'The flows are too far apart (needs within 2 Gbps).');
    var cs = $('pg-challenge-status');
    cs.textContent = verdict;
    cs.className = 'pg-verdict ' + (st.pass ? 'ok' : 'bad');
    $('pg-limit-caption').hidden = !(lastParamsRun && lastParamsRun.N >= FM.LIMIT_CYCLE_N);
    drawCharts();
    var finals = res.rateGbps.map(function (r, i) { return 'flow ' + (i + 1) + ' ' + tailMean(r, FAIR_WINDOW).toFixed(1); });
    $('pg-summary').textContent = 'Final rates (Gbps, last 20 ms average): ' + finals.join(', ') +
      '. Queue at the end: ' + (isNum(lastQ) ? lastQ.toFixed(1) : 'n/a') + ' KB.';
  }

  // ------------------------------------------------------------------
  // Charts (hand-rolled canvas)
  // ------------------------------------------------------------------
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function isDark() { return !!(root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches); }
  function flowColor(i, n) {
    var hue = [215, 25, 150, 330, 270, 50, 190, 0];
    var h = hue[i % hue.length];
    var l = isDark() ? (i < hue.length ? 68 : 52) : (i < hue.length ? 42 : 58);
    return 'hsl(' + h + ',70%,' + l + '%)';
  }

  function setupCanvas(canvas, h) {
    var w = Math.max(280, Math.floor(canvas.parentNode.clientWidth));
    var dpr = Math.min(root.devicePixelRatio || 1, 3);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function niceMax(v) {
    if (!(v > 0)) return 1;
    var e = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var f = v / e;
    var m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return m * e;
  }

  // series: [{y:[], color, dash, width}], hlines: [{y, label, color}]
  function lineChart(canvas, opts) {
    var s = setupCanvas(canvas, opts.height || 250);
    var ctx = s.ctx, text = cssVar('--text'), muted = cssVar('--muted'), grid = cssVar('--border');
    var small = s.w < 480;
    var L = small ? 44 : 54, R = 12, T = 12, B = 38;
    var pw = s.w - L - R, ph = s.h - T - B;
    var tMax = opts.t[opts.t.length - 1] || 1;
    var yMax = opts.yMax;
    ctx.clearRect(0, 0, s.w, s.h);
    ctx.font = (small ? 11 : 12) + 'px ' + FONT;
    ctx.fillStyle = muted; ctx.strokeStyle = grid; ctx.lineWidth = 1;
    var i, ticks = 4;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (i = 0; i <= ticks; i++) {
      var yy = T + ph - ph * i / ticks;
      ctx.beginPath(); ctx.moveTo(L, yy + .5); ctx.lineTo(L + pw, yy + .5); ctx.stroke();
      var val = yMax * i / ticks;
      ctx.fillText(val >= 100 || val === Math.round(val) ? String(Math.round(val)) : val.toFixed(1), L - 6, yy);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (i = 0; i <= 4; i++) {
      var xx = L + pw * i / 4;
      ctx.fillText(String(Math.round(tMax * 1000 * i / 4)), xx, T + ph + 5);
    }
    ctx.fillStyle = text;
    ctx.fillText('time (ms)', L + pw / 2, T + ph + 20);
    ctx.save();
    ctx.translate(12, T + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.yLabel, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.beginPath(); ctx.rect(L, T - 2, pw, ph + 4); ctx.clip();
    opts.series.forEach(function (se) {
      ctx.strokeStyle = se.color; ctx.lineWidth = se.width || 2; ctx.setLineDash(se.dash || []);
      ctx.beginPath();
      for (var k = 0; k < se.y.length; k++) {
        var px = L + pw * opts.t[k] / tMax;
        var py = T + ph - ph * Math.min(se.y[k], yMax) / yMax;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    });
    ctx.restore();
    ctx.setLineDash([]);
    (opts.hlines || []).forEach(function (h) {
      if (h.y > yMax) return;
      var py = T + ph - ph * h.y / yMax;
      ctx.strokeStyle = h.color; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(L, py); ctx.lineTo(L + pw, py); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = h.color; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
      ctx.fillText(h.label, L + pw - 4, py - 2);
    });
    ctx.strokeStyle = muted; ctx.lineWidth = 1;
    ctx.strokeRect(L + .5, T + .5, pw, ph);
  }

  function legend(host, items) {
    host.textContent = '';
    items.forEach(function (it) {
      var li = el('li');
      var sw = el('span', { 'class': 'pg-swatch', 'aria-hidden': 'true' });
      sw.style.background = it.color;
      if (it.dash) { sw.style.background = 'transparent'; sw.style.borderTop = '2px dashed ' + it.color; sw.style.height = '0'; }
      li.appendChild(sw);
      li.appendChild(document.createTextNode(it.label));
      host.appendChild(li);
    });
  }

  function drawCharts() {
    var res = lastResult;
    if (!res) return;
    var n = res.rateGbps.length;
    var series = res.rateGbps.map(function (r, i) {
      return { y: r, color: flowColor(i, n), width: n > 8 ? 1.5 : 2 };
    });
    lineChart(charts.rate, { t: res.t, series: series, yMax: 40, yLabel: 'throughput (Gbps)', height: 250 });
    var items = [];
    for (var i = 0; i < Math.min(n, 8); i++) items.push({ label: 'Flow ' + (i + 1), color: flowColor(i, n) });
    if (n > 8) items.push({ label: 'Flows 9-' + n + ' (colours repeat, thinner lines)', color: flowColor(8, n) });
    legend($('pg-legend-rate'), items);

    var qMax = 0;
    for (var k = 0; k < res.queueKB.length; k++) if (res.queueKB[k] > qMax) qMax = res.queueKB[k];
    var tp = lastParamsRun.tPFC_KB;
    var yMax = niceMax(Math.max(qMax * 1.05, tp * 1.3));
    var qcol = isDark() ? '#7aa7ff' : '#1f5fd1';
    var pcol = isDark() ? '#fbbf24' : '#b45309';
    lineChart(charts.queue, { t: res.t, series: [{ y: res.queueKB, color: qcol, width: 2 }], yMax: yMax,
      yLabel: 'queue (KB)', height: 250, hlines: [{ y: tp, label: 'tPFC = ' + tp.toFixed(1) + ' KB', color: pcol }] });
    legend($('pg-legend-queue'), [{ label: 'Bottleneck queue', color: qcol },
      { label: 'tPFC (PFC threshold)', color: pcol, dash: true }]);
    var capNote = qMax > yMax ? ' The queue exceeds the top of the chart.' : '';
    charts.queue.setAttribute('aria-label', 'Bottleneck queue length in KB over 200 ms. Peak ' + qMax.toFixed(0) + ' KB, final ' +
      res.queueKB[res.queueKB.length - 1].toFixed(1) + ' KB, tPFC ' + tp.toFixed(1) + ' KB.' + capNote);
    charts.rate.setAttribute('aria-label', 'Per-flow throughput in Gbps over 200 ms for ' + n + ' flows. ' + $('pg-summary').textContent);
  }

  function start() {
    var host = $('pg-controls');
    if (!host || !FM) return;
    buildControls(host);
    charts.rate = $('pg-chart-rate');
    charts.queue = $('pg-chart-queue');
    $('pg-reset').addEventListener('click', function () { applyParams(PRESETS.start); });
    $('pg-preset-strawman').addEventListener('click', function () { applyParams(PRESETS.strawman); });
    var rt;
    root.addEventListener('resize', function () {
      clearTimeout(rt); rt = setTimeout(function () { if (lastResult) drawCharts(); }, 120);
    });
    if (root.matchMedia) {
      var mq = root.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', function () { if (lastResult) drawCharts(); });
    }
    $('pg-nojs').hidden = true;
    $('pg-app').hidden = false;
    applyParams(PRESETS.start);
  }

  Playground.start = start;
})(typeof window !== 'undefined' ? window : globalThis);
