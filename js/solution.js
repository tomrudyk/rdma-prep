(function (root) {
  'use strict';

  // ------------------------------------------------------------------
  // Pure logic (DOM-free, unit tested in tests/solution-logic.test.js)
  // ------------------------------------------------------------------
  // Same values as Playground's strawman (DCTCP-like start), FluidModel public units.
  var STRAWMAN = Object.freeze({
    N: 2, Kmin_KB: 40, Kmax_KB: 40, Pmax: 0.01, g: 1 / 16,
    timer_us: 1500, byteCounter_MB: 0.15, tPFC_KB: 24.47
  });
  var KEYS = ['N', 'Kmin_KB', 'Kmax_KB', 'Pmax', 'g', 'timer_us', 'byteCounter_MB', 'tPFC_KB'];
  var STORE_KEY = 'rdma.playground.params';

  // label/unit and display transform per key; why = one factual line from paper Secs. 4, 5.2, 6.
  var INFO = {
    N: { label: 'Senders N', unit: 'flows', fmt: function (v) { return String(v); },
      why: 'Not a DCQCN setting: it is the number of senders in the experiment. The comparison below runs both settings with the same N.' },
    Kmin_KB: { label: 'Kmin', unit: 'KB', fmt: num,
      why: 'RED-like marking: with a ramp from Kmin = 5 KB to Kmax = 200 KB the larger flow is more likely to receive CNPs, so it slows down more (Sec. 5.2).' },
    Kmax_KB: { label: 'Kmax', unit: 'KB', fmt: num,
      why: 'Same ramp as Kmin: marking probability grows with queue length up to Pmax at Kmax = 200 KB, instead of switching on at a single cut-off (Sec. 5.2).' },
    Pmax: { label: 'Pmax', unit: '%', fmt: function (v) { return num(v * 100); },
      why: 'Pmax = 1% keeps marking gentle: with the ramp, the larger flow still sees more marks than the smaller one (Sec. 5.2).' },
    g: { label: 'g (alpha gain)', unit: '', fmt: function (v) { return '1/' + Math.round(1 / v); },
      why: 'g = 1/256 lowers queue length and queue variation, at the price of slightly slower convergence (Sec. 5.2).' },
    timer_us: { label: 'Rate-increase timer', unit: 'us', fmt: num,
      why: 'Timer = 55 us: it cannot be below the 50 us CNP interval, and a fast timer rescues fairness (Sec. 5.2).' },
    byteCounter_MB: { label: 'Byte counter', unit: 'MB', fmt: num,
      why: 'A large byte counter (10 MB) keeps the hyper-increase phase from being triggered too fast (Sec. 5.2).' },
    tPFC_KB: { label: 'tPFC (PFC threshold)', unit: 'KB', fmt: num,
      why: '24.47 KB is the Sec. 4 upper bound for B = 12 MB, n = 32 ports, 8 priorities and t_flight = 22.4 KB.' }
  };

  function num(v) {
    if (!isFinite(v)) return String(v);
    var a = Math.abs(v);
    var s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
    return s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  }

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function same(x, y) {
    if (x === y) return true;
    var scale = Math.max(Math.abs(x), Math.abs(y));
    return Math.abs(x - y) <= 1e-9 * scale;
  }

  // Keys (numeric tunables only) whose values differ between a and b.
  function diffParams(a, b) {
    var out = [];
    KEYS.forEach(function (k) {
      var x = a && a[k], y = b && b[k];
      if (!isNum(x) || !isNum(y)) return;
      if (!same(x, y)) out.push({ key: k, a: x, b: y });
    });
    return out;
  }

  // Parse the playground's sessionStorage JSON. null if absent/corrupt; missing or
  // non-numeric keys fall back to the strawman value.
  function parseStored(text) {
    if (!text) return null;
    var o;
    try { o = JSON.parse(text); } catch (e) { return null; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    var p = {};
    KEYS.forEach(function (k) { p[k] = isNum(o[k]) ? o[k] : STRAWMAN[k]; });
    return p;
  }

  // RED-like marking probability (paper Eq. 5), thresholds in KB. Kmin >= Kmax = cut-off at Kmax.
  function redProb(qKB, Kmin, Kmax, Pmax) {
    if (!(qKB > Kmin) && !(Kmin >= Kmax && qKB > Kmax)) return 0;
    if (qKB > Kmax) return 1;
    if (Kmax <= Kmin) return 0;
    return (qKB - Kmin) / (Kmax - Kmin) * Pmax;
  }

  // Eq. (1): on a CNP, Rt = Rc, Rc = Rc (1 - alpha/2), alpha = (1-g) alpha + g.
  function applyCnp(s, g) {
    s.Rt = s.Rc;
    s.Rc = s.Rc * (1 - s.alpha / 2);
    s.alpha = (1 - g) * s.alpha + g;
    s.stage = 0;
    return s;
  }
  // One rate-increase timer tick without a CNP: alpha decays; first F ticks are fast
  // recovery (Rt unchanged), later ticks additive increase (Rt += RAI); Rc moves halfway to Rt.
  function recoverStep(s, g, F, RAI, lineRate) {
    s.alpha = (1 - g) * s.alpha;
    s.stage += 1;
    var phase = s.stage <= F ? 'fast recovery' : 'additive increase';
    if (s.stage > F) s.Rt = Math.min(lineRate, s.Rt + RAI);
    s.Rc = Math.min(lineRate, (s.Rt + s.Rc) / 2);
    return phase;
  }

  // Summary of a FluidModel result: mean rate per flow over the last 20 samples (1 ms each),
  // spread between best and worst flow, and PFC fraction.
  function summarize(res) {
    var win = 20;
    var rates = res.rateGbps.map(function (r) {
      var n = Math.min(win, r.length), s = 0;
      for (var i = r.length - n; i < r.length; i++) s += r[i];
      return n ? s / n : 0;
    });
    var gap = rates.length ? Math.max.apply(null, rates) - Math.min.apply(null, rates) : 0;
    return { rates: rates, gapGbps: gap, pfcFraction: res.pfcFraction };
  }

  var Solution = {
    STRAWMAN: STRAWMAN, KEYS: KEYS, INFO: INFO, STORE_KEY: STORE_KEY,
    diffParams: diffParams, parseStored: parseStored, redProb: redProb,
    applyCnp: applyCnp, recoverStep: recoverStep, summarize: summarize
  };
  root.Solution = Solution;
  if (typeof module !== 'undefined' && module.exports) module.exports = Solution;

  if (typeof document === 'undefined') return;

  // ------------------------------------------------------------------
  // UI
  // ------------------------------------------------------------------
  var FM = root.FluidModel;
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function isDark() { return !!(root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches); }
  function flowColor(i) {
    var hue = [215, 25, 150, 330, 270, 50, 190, 0];
    return 'hsl(' + hue[i % hue.length] + ',70%,' + (isDark() ? 68 : 42) + '%)';
  }
  function setupCanvas(canvas, h) {
    var w = Math.max(280, Math.floor(canvas.parentNode.clientWidth));
    var dpr = Math.min(root.devicePixelRatio || 1, 3);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  // ---------------- Section: animated CP -> NP -> RP loop ----------------
  // Schematic toy, not to scale: time is compressed (one "50 us" is 0.9 s here), Pmax is
  // exaggerated so marks are visible, and the queue is a rough integrator.
  var LINE = 40, CNP_GAP = 0.9, TIMER = 0.9, F_STEPS = 5, DEMO_G = 1 / 8, DEMO_RAI = 2, DEMO_PMAX = 0.5;
  var DEMO = { Kmin: 5, Kmax: 200 };
  var LANES = ['Sender A (big flow)', 'Sender B', 'Sender C'];

  function makeLoopState() {
    function s(rc) { return { Rc: rc, Rt: rc, alpha: 1, stage: 0, lastCnp: -99, lastTick: 0, nextPkt: 0, phase: 'steady' }; }
    return { t: 0, q: 0, seed: 7, pk: [], cnps: [], flows: [s(38), s(4), s(4)], suppressed: 0, cnpCount: [0, 0, 0],
      marks: [0, 0, 0], msg: 'Press Pause to stop, or Step to advance. Sender A sends the most, so the switch queue builds.' };
  }
  function rnd(st) { st.seed = (st.seed * 1664525 + 1013904223) % 4294967296; return st.seed / 4294967296; }

  function advanceLoop(st, dt) {
    var i;
    st.t += dt;
    var sum = 0;
    st.flows.forEach(function (f) { sum += f.Rc; });
    st.q = Math.max(0, Math.min(260, st.q + (sum - LINE) * 7 * dt));
    st.flows.forEach(function (f, k) {
      // packets: ~ Rc/40 * 7 per second
      if (st.t >= f.nextPkt) { st.pk.push({ s: k, u: 0, marked: false, judged: false }); f.nextPkt = st.t + 1 / Math.max(0.3, f.Rc / LINE * 7); }
      // rate-increase timer (only when no CNP just arrived)
      if (st.t - f.lastTick >= TIMER) {
        f.lastTick = st.t;
        if (f.Rc < LINE - 1e-6 || f.alpha > 1e-3) {
          if (st.t - f.lastCnp >= TIMER) {
            f.phase = Solution.recoverStep(f, DEMO_G, F_STEPS, DEMO_RAI, LINE);
            if (k === 0) st.msg = 'RP at sender A: no CNP for a while, so it recovers (' + f.phase + '). Rc = ' + f.Rc.toFixed(1) + ' Gbps.';
          }
        }
      }
    });
    for (i = st.pk.length - 1; i >= 0; i--) {
      var p = st.pk[i];
      p.u += dt / 2.2;
      if (!p.judged && p.u >= 0.5) {
        p.judged = true;
        var pr = Solution.redProb(st.q, DEMO.Kmin, DEMO.Kmax, DEMO_PMAX);
        if (rnd(st) < pr) {
          p.marked = true; st.marks[p.s]++;
          st.msg = 'CP at the switch: queue is ' + st.q.toFixed(0) + ' KB (above Kmin), so this packet from ' + LANES[p.s] + ' is marked (ECN).';
        }
      }
      if (p.u >= 1) {
        st.pk.splice(i, 1);
        if (p.marked) {
          var f = st.flows[p.s];
          if (st.t - f.lastCnp >= CNP_GAP) {
            f.lastCnp = st.t;
            st.cnps.push({ s: p.s, u: 0 });
            st.msg = 'NP at the receiver NIC: a marked packet from ' + LANES[p.s] + ' arrived and no CNP was sent in the last 50 us, so it sends one now, to that sender only.';
          } else {
            st.suppressed++;
            st.msg = 'NP at the receiver NIC: another marked packet from ' + LANES[p.s] + ' within 50 us. At most one CNP per 50 us per flow, so none is sent.';
          }
        }
      }
    }
    for (i = st.cnps.length - 1; i >= 0; i--) {
      var c = st.cnps[i];
      c.u += dt / 1.2;
      if (c.u >= 1) {
        st.cnps.splice(i, 1);
        var fl = st.flows[c.s], before = fl.Rc;
        Solution.applyCnp(fl, DEMO_G);
        fl.lastCnp = st.t; fl.phase = 'rate cut';
        st.cnpCount[c.s]++;
        st.msg = 'RP at ' + LANES[c.s] + ': CNP received. Rc <- Rc (1 - alpha/2): ' + before.toFixed(1) + ' -> ' + fl.Rc.toFixed(1) +
          ' Gbps; alpha <- (1 - g) alpha + g = ' + fl.alpha.toFixed(2) + '.';
      }
    }
  }

  function drawLoop(canvas, st) {
    var S = setupCanvas(canvas, 300), ctx = S.ctx, w = S.w;
    var text = cssVar('--text'), muted = cssVar('--muted'), border = cssVar('--border'), accent = cssVar('--accent'), surface = cssVar('--surface');
    var warn = isDark() ? '#fbbf24' : '#b45309';
    ctx.clearRect(0, 0, w, S.h);
    var small = w < 520;
    ctx.font = (small ? 11 : 13) + 'px ' + FONT;
    var xs = small ? 62 : 90, xsw = w * 0.5, xr = w - (small ? 44 : 50);
    var ys = [70, 140, 210], ym = 140;
    // nodes
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ys.forEach(function (y, k) {
      ctx.strokeStyle = flowColor(k); ctx.fillStyle = surface; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.rect(xs - 28, y - 20, 56, 40); ctx.fill(); ctx.stroke();
      ctx.fillStyle = text; ctx.fillText(String.fromCharCode(65 + k), xs, y - 6);
      ctx.fillStyle = muted; ctx.fillText(st.flows[k].Rc.toFixed(1) + 'G', xs, y + 9);
      ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(xs + 28, y); ctx.lineTo(xsw - 30, y); ctx.lineTo(xsw - 30, ym); ctx.stroke(); ctx.setLineDash([]);
    });
    ctx.strokeStyle = border; ctx.beginPath(); ctx.moveTo(xsw + 30, ym); ctx.lineTo(xr - 34, ym); ctx.stroke();
    // switch with queue gauge
    ctx.fillStyle = surface; ctx.strokeStyle = text; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(xsw - 30, 40, 60, 200); ctx.fill(); ctx.stroke();
    var frac = Math.min(1, st.q / 260);
    ctx.fillStyle = st.q > DEMO.Kmin ? warn : accent;
    ctx.fillRect(xsw - 26, 236 - 192 * frac, 52, 192 * frac);
    ctx.strokeStyle = muted; ctx.lineWidth = 1;
    var yk = 236 - 192 * DEMO.Kmin / 260;
    ctx.beginPath(); ctx.moveTo(xsw - 30, yk); ctx.lineTo(xsw + 30, yk); ctx.stroke();
    ctx.fillStyle = text; ctx.textBaseline = 'bottom'; ctx.fillText('Switch (CP)', xsw, 36);
    ctx.textBaseline = 'top'; ctx.fillStyle = muted; ctx.fillText('queue ' + st.q.toFixed(0) + ' KB', xsw, 244);
    ctx.textAlign = 'left'; ctx.fillText('Kmin', xsw + 33, yk - 6);
    // receiver
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = surface; ctx.strokeStyle = text; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(xr - 34, ym - 24, 68, 48); ctx.fill(); ctx.stroke();
    ctx.fillStyle = text; ctx.fillText('Receiver', xr, ym - 7); ctx.fillText('NIC (NP)', xr, ym + 9);
    // packets
    st.pk.forEach(function (p) {
      var x, y;
      if (p.u < 0.5) { var a = p.u / 0.5; x = xs + 28 + (xsw - 30 - xs - 28) * a; y = ys[p.s]; if (a > 0.85) y = ys[p.s] + (ym - ys[p.s]) * ((a - 0.85) / 0.15); }
      else { var b = (p.u - 0.5) / 0.5; x = xsw + 30 + (xr - 28 - xsw - 30) * b; y = ym; }
      ctx.fillStyle = p.marked ? warn : flowColor(p.s);
      ctx.beginPath(); ctx.arc(x, y, p.marked ? 6 : 4.5, 0, 6.2832); ctx.fill();
      if (p.marked) { ctx.strokeStyle = text; ctx.lineWidth = 1.5; ctx.stroke(); }
    });
    // CNPs: straight back to the sender of that flow
    st.cnps.forEach(function (c) {
      var x = xr + (xs - xr) * c.u, y = ym + (ys[c.s] - ym) * c.u + (c.u < 1 ? -16 : 0) * Math.sin(c.u * Math.PI);
      ctx.fillStyle = flowColor(c.s); ctx.strokeStyle = text; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath(); ctx.fill(); ctx.stroke();
    });
    ctx.fillStyle = muted; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('circle = data packet (orange = ECN-marked)   diamond = CNP', 8, S.h - 8);
  }

  function initLoop() {
    var canvas = $('sl-loop-canvas');
    if (!canvas || !root.Anim) return;
    var st = makeLoopState(), loop, pauseBtn;
    function counts() {
      var t = 'CNPs so far: ';
      t += LANES.map(function (n, i) { return n.split(' (')[0] + ' ' + st.cnpCount[i]; }).join(', ');
      return t + '. Extra marked packets inside the 50 us window (no CNP sent): ' + st.suppressed + '.';
    }
    function render() {
      drawLoop(canvas, st);
      $('sl-loop-status').textContent = st.msg;
      $('sl-loop-counts').textContent = counts();
      canvas.setAttribute('aria-label', 'Animation. Three senders A, B, C send through a switch to a receiver. Sender A sends most, so ' +
        'the switch marks its packets, the receiver NIC returns a CNP to A only, and A cuts its rate. Current queue ' + st.q.toFixed(0) +
        ' KB; rates A ' + st.flows[0].Rc.toFixed(1) + ', B ' + st.flows[1].Rc.toFixed(1) + ', C ' + st.flows[2].Rc.toFixed(1) + ' Gbps.');
    }
    function label() { pauseBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play'; }
    loop = Anim.loop(function (dt) { advanceLoop(st, dt); render(); }, { fps: 30 });
    pauseBtn = $('sl-loop-pause');
    pauseBtn.addEventListener('click', function () { if (loop.isPlaying()) loop.pause(); else loop.play(); label(); });
    $('sl-loop-step').addEventListener('click', function () { loop.pause(); advanceLoop(st, 0.4); render(); label(); });
    $('sl-loop-reset').addEventListener('click', function () {
      var was = loop.isPlaying(); st = makeLoopState(); render(); label(); if (was) loop.play();
    });
    root.addEventListener('resize', render);
    label(); render();
  }

  // ---------------- Section: settings table ----------------
  var current = { params: STRAWMAN, fromStorage: false };
  function loadCurrent() {
    var p = null;
    try { p = Solution.parseStored(sessionStorage.getItem(STORE_KEY)); } catch (e) { p = null; }
    current = p ? { params: p, fromStorage: true } : { params: STRAWMAN, fromStorage: false };
  }
  function paperParams() {
    var d = FM.defaults, o = {};
    KEYS.forEach(function (k) { o[k] = d[k]; });
    return o;
  }
  function cell(tag, text, attrs) { return el(tag, attrs, text); }
  function shown(k, v) { var i = INFO[k]; return i.fmt(v) + (i.unit ? ' ' + i.unit : ''); }

  function renderTable() {
    var note = $('sl-table-note'), host = $('sl-table-host');
    note.textContent = current.fromStorage
      ? 'These are the settings you last used on the playground.'
      : 'You haven’t visited the playground yet, so this is the textbook DCTCP-like starting point.';
    host.textContent = '';
    // N is the experiment size, not a DCQCN setting: the comparison runs both with the student's N.
    var diff = Solution.diffParams(current.params, paperParams()).filter(function (d) { return d.key !== 'N'; });
    if (!diff.length) {
      host.appendChild(el('p', { 'class': 'sl-same' }, 'Your settings match the paper’s settings on every parameter in this table.'));
      return;
    }
    var table = el('table', { 'class': 'sl-table' });
    table.appendChild(el('caption', null, 'Only the settings where yours and the paper’s differ'));
    var thead = el('thead'), tr = el('tr');
    ['Setting', 'Yours', 'Paper', 'Why the paper chose this'].forEach(function (h) { tr.appendChild(cell('th', h, { scope: 'col' })); });
    thead.appendChild(tr); table.appendChild(thead);
    var tb = el('tbody');
    diff.forEach(function (d) {
      var r = el('tr');
      r.appendChild(cell('th', INFO[d.key].label, { scope: 'row' }));
      r.appendChild(cell('td', shown(d.key, d.a)));
      r.appendChild(cell('td', shown(d.key, d.b)));
      r.appendChild(cell('td', INFO[d.key].why));
      tb.appendChild(r);
    });
    table.appendChild(tb);
    var wrap = el('div', { 'class': 'sl-table-wrap' }); wrap.appendChild(table);
    host.appendChild(wrap);
  }

  // ---------------- Section: run both ----------------
  function niceLegend(host, items) {
    host.textContent = '';
    items.forEach(function (it) {
      var li = el('li'), sw = el('span', { 'class': 'pg-swatch', 'aria-hidden': 'true' });
      sw.style.background = it.color;
      li.appendChild(sw); li.appendChild(document.createTextNode(it.label)); host.appendChild(li);
    });
  }

  function rateChart(canvas, res) {
    var S = setupCanvas(canvas, 240), ctx = S.ctx;
    var muted = cssVar('--muted'), grid = cssVar('--border'), text = cssVar('--text');
    var L = S.w < 480 ? 40 : 48, R = 10, T = 10, B = 36, pw = S.w - L - R, ph = S.h - T - B, i;
    var tMax = res.t[res.t.length - 1] || 1, yMax = 40;
    ctx.clearRect(0, 0, S.w, S.h);
    ctx.font = '12px ' + FONT; ctx.fillStyle = muted; ctx.strokeStyle = grid; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (i = 0; i <= 4; i++) {
      var yy = T + ph - ph * i / 4;
      ctx.beginPath(); ctx.moveTo(L, yy + .5); ctx.lineTo(L + pw, yy + .5); ctx.stroke();
      ctx.fillText(String(yMax * i / 4), L - 6, yy);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (i = 0; i <= 4; i++) ctx.fillText(String(Math.round(tMax * 1000 * i / 4)), L + pw * i / 4, T + ph + 5);
    ctx.fillStyle = text; ctx.fillText('time (ms)', L + pw / 2, T + ph + 20);
    ctx.save(); ctx.translate(12, T + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'middle';
    ctx.fillText('throughput (Gbps)', 0, 0); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(L, T - 2, pw, ph + 4); ctx.clip();
    res.rateGbps.forEach(function (r, f) {
      ctx.strokeStyle = flowColor(f); ctx.lineWidth = res.rateGbps.length > 8 ? 1.5 : 2; ctx.beginPath();
      for (var k = 0; k < r.length; k++) {
        var px = L + pw * res.t[k] / tMax, py = T + ph - ph * Math.min(r[k], yMax) / yMax;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    });
    ctx.restore();
    ctx.strokeStyle = muted; ctx.strokeRect(L + .5, T + .5, pw, ph);
  }

  var lastBoth = null;
  function summaryText(sm) {
    return 'PFC would be active ' + (sm.pfcFraction * 100).toFixed(1) + '% of the time; final rates ' +
      sm.rates.map(function (r) { return r.toFixed(1); }).join(' / ') + ' Gbps (gap ' + sm.gapGbps.toFixed(1) + ' Gbps).';
  }
  function drawBoth() {
    if (!lastBoth) return;
    [['you', lastBoth.you, 'Your settings'], ['paper', lastBoth.paper, 'Paper’s settings']].forEach(function (e) {
      var res = e[1], sm = Solution.summarize(res), canvas = $('sl-chart-' + e[0]);
      rateChart(canvas, res);
      $('sl-sum-' + e[0]).textContent = summaryText(sm);
      canvas.setAttribute('aria-label', e[2] + ': per-flow throughput over 200 ms for ' + res.rateGbps.length + ' flows. ' + summaryText(sm));
      var items = [];
      for (var i = 0; i < Math.min(res.rateGbps.length, 8); i++) items.push({ label: 'Flow ' + (i + 1), color: flowColor(i) });
      niceLegend($('sl-legend-' + e[0]), items);
    });
  }
  function runBoth() {
    var btn = $('sl-run'), status = $('sl-run-status');
    btn.disabled = true; status.textContent = 'computing…';
    setTimeout(function () {
      try {
        var N = current.params.N;
        var base = clone(current.params), paper = clone(FM.defaults);
        paper.N = N; base.N = N;
        lastBoth = { you: FM.simulate(base), paper: FM.simulate(paper), N: N };
        $('sl-limit').hidden = !(N >= FM.LIMIT_CYCLE_N);
        $('sl-results').hidden = false;
        $('sl-run-n').textContent = 'Both runs use N = ' + N + ' senders (flow 1 starts at line rate, the others at 0), 200 ms.';
        drawBoth();
        status.textContent = 'Done.';
      } catch (e) {
        status.textContent = 'Simulation failed (' + (e && e.message) + '). Go back to the playground and reset.';
      }
      btn.disabled = false;
    }, 30);
  }
  function clone(o) { var c = {}; Object.keys(o).forEach(function (k) { c[k] = o[k]; }); return c; }

  function start() {
    loadCurrent();
    renderTable();
    initLoop();
    var run = $('sl-run');
    if (run && FM) {
      run.addEventListener('click', runBoth);
      var rt;
      root.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(drawBoth, 120); });
    }
    Solution.reload = function () { loadCurrent(); renderTable(); };
  }
  Solution.start = start;
})(typeof window !== 'undefined' ? window : globalThis);
