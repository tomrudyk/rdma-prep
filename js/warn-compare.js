(function (root) {
  'use strict';

  // WarnCompare: page 5, optional "compare" section. Three copies of the packet game run side by side with the
  // same settings (slow-down signal ON, same number of senders). Only the warning level differs: Early, Middle, Late.
  // A histogram (and a running graph) shows how many times PFC paused each run.
  //
  //   WarnCompare.create({senders}?) -> state   (pure, DOM-free, JSON-serialisable)
  //   WarnCompare.step(state)        -> next state (one tick of all three runs)
  //   WarnCompare.burst(state)       -> state where a lot of packets suddenly arrive in all three runs
  //   WarnCompare.counts(state)      -> [pauses of Early, Middle, Late]
  //   WarnCompare.mount(container, {motion, senders, speed}) -> {destroy, restart, setSenders, getState}
  //
  // The numbers are the game's own (Game.step's pauseCount); nothing is added to the game model.

  var RUNS = [{ key: 'low', label: 'Early' }, { key: 'mid', label: 'Middle' }, { key: 'high', label: 'Late' }];
  var SERIES_MAX = 4000;
  var BURST_TOTAL = 20;   // packets that suddenly arrive, shared out over the senders (the switch queue holds 40)
  function game() { return typeof root.Game !== 'undefined' ? root.Game : require('./game.js').Game; }
  function ui() { return typeof root.UI !== 'undefined' ? root.UI : require('./ui.js'); }
  function anim() { return typeof root.Anim !== 'undefined' ? root.Anim : require('./anim.js'); }

  function create(opts) {
    var n = opts && typeof opts.senders === 'number' ? opts.senders : 4;
    var G = game();
    return {
      tick: 0, senders: G.create({ senders: n }).senders.length, bursts: [], burstSize: 0,
      runs: RUNS.map(function (r) {
        return { key: r.key, label: r.label, game: G.create({ signal: true, warn: r.key, senders: n }), series: [0] };
      }),
    };
  }
  function step(prev) {
    var G = game(), s = JSON.parse(JSON.stringify(prev));
    s.tick += 1;
    s.runs.forEach(function (r) {
      r.game = G.step(r.game);
      if (r.series.length < SERIES_MAX) r.series.push(r.game.pauseCount);
    });
    return s;
  }
  // A burst: every sender suddenly puts extra packets on its link, in all three runs at once. They travel and arrive
  // like any other packets, so the switch marks them and PFC reacts to them exactly as it does to normal traffic.
  function burst(prev) {
    var s = JSON.parse(JSON.stringify(prev));
    var per = Math.max(1, Math.round(BURST_TOTAL / s.senders));
    s.runs.forEach(function (r) {
      r.game.senders.forEach(function (x, i) {
        for (var j = 0; j < per; j++) { x.sent += 1; r.game.packets.push({ from: i, pos: 0, leg: 'in', marked: false, age: 0 }); }
      });
    });
    s.burstSize = per * s.senders;
    s.bursts.push(s.tick);
    return s;
  }
  function counts(s) { return s.runs.map(function (r) { return r.game.pauseCount; }); }
  // A tidy upper end for a count axis: at least 6, then 6, 10, 20, 30, ... so bars grow without the axis jumping every tick.
  function axisMax(m) {
    if (m <= 6) return 6;
    if (m <= 10) return 10;
    return Math.ceil(m / 10) * 10;
  }

  // ---------------- view ----------------
  var C = { ink: '#0b1f4b', steel: '#4a6fa5', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2', line: '#c9d3e3',
    signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8' };
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var SPEEDS = [{ key: 'slow', label: 'Slow', sec: 0.25 }, { key: 'normal', label: 'Normal', sec: 0.08 }, { key: 'fast', label: 'Fast', sec: 0.025 }];
  var LINE_STYLE = [{ col: C.ink, dash: [] }, { col: C.steel, dash: [7, 4] }, { col: C.muted, dash: [2, 4] }];
  var W = 640, H1 = 118, H2 = 250;

  function mount(container, opts) {
    var o = opts || {};
    var U = ui();
    var motion = !!o.motion;
    var senders = typeof o.senders === 'number' ? o.senders : 4;
    var s = create({ senders: senders });
    var dead = false, acc = 0;
    var speedIdx = Math.max(0, SPEEDS.map(function (x) { return x.key; }).indexOf(o.speed || 'slow'));

    var box = U.el('div', 'toy warncompare');
    box.appendChild(U.el('h3', 'warncompare-title', 'Compare the three warning levels'));
    box.appendChild(U.el('p', 'warncompare-lead', 'Same senders, slow-down signal on. Only the moment of the warning differs. Compare the bars: how many times was each run paused?'));
    var strip = U.canvas(W, H1, 'Three runs side by side, labelled Early, Middle and Late. Each shows its switch buffer and whether PAUSE is active.');
    strip.canvas.className += ' warncompare-canvas';
    box.appendChild(strip.canvas);
    var chart = U.canvas(W, H2, 'Bar chart of the number of PAUSEs in each run, and a line graph of the same counts over time.');
    chart.canvas.className += ' warncompare-canvas';
    box.appendChild(chart.canvas);
    var status = U.el('p', 'toy-status warncompare-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'off');
    box.appendChild(status);

    function btn(t, c) { var b = U.el('button', 'toy-btn' + (c ? ' ' + c : ''), t); b.type = 'button'; return b; }
    var row = U.el('div', 'toy-row');
    var runBtn = btn('Run all three', 'toy-btn-primary');
    var burstBtn = btn('Suddenly add a lot of packets', 'toy-btn-burst');
    var stepBtn = btn('Step'), resetBtn = btn('Restart');
    var speedBtn = btn('Speed: ' + SPEEDS[speedIdx].label);
    row.appendChild(runBtn); row.appendChild(burstBtn); row.appendChild(stepBtn); row.appendChild(resetBtn); row.appendChild(speedBtn);
    box.appendChild(row);
    if (!motion) box.appendChild(U.caption('Animation is off: use Play or Step.'));
    container.appendChild(box);

    function drawStrip() {
      var ctx = strip.ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H1);
      ctx.textBaseline = 'middle';
      var colW = W / 3;
      s.runs.forEach(function (r, i) {
        var g = r.game, x0 = i * colW + 10, w = colW - 20;
        ctx.fillStyle = C.ink; ctx.font = '700 15px ' + SANS; ctx.textAlign = 'left';
        ctx.fillText(r.label + ' warning', x0, 14);
        // switch buffer meter with the PAUSE level marked
        var by = 30, bh = 20;
        ctx.fillStyle = C.mist; ctx.fillRect(x0, by, w, bh);
        var fill = Math.max(0, Math.min(1, (g.queue || 0) / (g.capacity || 1)));
        ctx.fillStyle = g.paused ? C.signal : C.ink;
        ctx.fillRect(x0, by, w * fill, bh);
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, by + 0.5, w - 1, bh - 1);
        var px = x0 + w * 0.8;
        ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(px, by - 4); ctx.lineTo(px, by + bh + 4); ctx.stroke();
        ctx.fillStyle = C.muted; ctx.font = '600 12px ' + SANS;
        ctx.fillText('switch buffer', x0, by + bh + 14);
        ctx.textAlign = 'right'; ctx.fillStyle = C.signalDeep;
        ctx.fillText('PAUSE level', x0 + w, by + bh + 14);
        // sender speeds
        var n = g.senders.length, sw = Math.max(6, Math.min(20, (w - (n - 1) * 4) / n)), sy = 92, sh = 16;
        ctx.textAlign = 'left';
        for (var k = 0; k < n; k++) {
          var sx = x0 + k * (sw + 4), rate = Math.max(0, Math.min(1, g.senders[k].rate));
          ctx.fillStyle = C.mist2; ctx.fillRect(sx, sy, sw, sh);
          ctx.fillStyle = g.paused ? C.line : C.steel; ctx.fillRect(sx, sy + sh * (1 - rate), sw, sh * rate);
        }
        ctx.fillStyle = g.paused ? C.signalDeep : C.muted; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'right';
        ctx.fillText(g.paused ? 'PAUSED' : 'sending', x0 + w, sy + sh / 2);
      });
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    function drawChart() {
      var ctx = chart.ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H2);
      ctx.textBaseline = 'middle';
      var cnt = counts(s), top = axisMax(Math.max.apply(null, cnt)), i;
      // ---- histogram (left) ----
      var hx = 40, hy = 28, hw = 230, hh = 170;
      ctx.fillStyle = C.ink; ctx.font = '700 14px ' + SANS; ctx.textAlign = 'left';
      ctx.fillText('PAUSE count so far', hx - 30, 10);
      ctx.font = '600 12px ' + SANS; ctx.fillStyle = C.muted; ctx.textAlign = 'right';
      [0, 0.5, 1].forEach(function (f) {
        var y = hy + hh - hh * f;
        ctx.strokeStyle = C.mist2; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, y); ctx.lineTo(hx + hw, y); ctx.stroke();
        ctx.fillText(String(Math.round(top * f)), hx - 6, y);
      });
      var bw = 52, gap = (hw - bw * 3) / 4;
      for (i = 0; i < 3; i++) {
        var bx = hx + gap + i * (bw + gap), bh = hh * cnt[i] / top;
        ctx.fillStyle = C.ink; ctx.fillRect(bx, hy + hh - bh, bw, bh);
        ctx.fillStyle = C.signalDeep; ctx.font = '700 15px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText(String(cnt[i]), bx + bw / 2, hy + hh - bh - 9);
        ctx.fillStyle = C.ink; ctx.font = '600 13px ' + SANS;
        ctx.fillText(s.runs[i].label, bx + bw / 2, hy + hh + 16);
      }
      // ---- running graph (right) ----
      var gx = 330, gy = hy, gw = 290, gh = hh, T = Math.max(60, s.tick);
      ctx.fillStyle = C.ink; ctx.font = '700 14px ' + SANS; ctx.textAlign = 'left';
      ctx.fillText('PAUSE count over time', gx, 10);
      ctx.font = '600 12px ' + SANS; ctx.fillStyle = C.muted; ctx.textAlign = 'right';
      [0, 0.5, 1].forEach(function (f) {
        var y = gy + gh - gh * f;
        ctx.strokeStyle = C.mist2; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx + gw, y); ctx.stroke();
        ctx.fillText(String(Math.round(top * f)), gx - 6, y);
      });
      ctx.textAlign = 'left';
      ctx.fillText('time →', gx, gy + gh + 16);
      s.bursts.forEach(function (bt) {
        var bx2 = gx + gw * bt / T;
        ctx.strokeStyle = C.signal; ctx.lineWidth = 1.5;
        if (ctx.setLineDash) ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(bx2, gy); ctx.lineTo(bx2, gy + gh); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        ctx.fillStyle = C.signalDeep; ctx.font = '700 11px ' + SANS; ctx.textAlign = bx2 > gx + gw - 60 ? 'right' : 'left';
        ctx.fillText('burst', bx2 + (bx2 > gx + gw - 60 ? -3 : 3), gy + 7);
        ctx.font = '600 12px ' + SANS; ctx.fillStyle = C.muted; ctx.textAlign = 'left';
      });
      s.runs.forEach(function (r, k) {
        var ser = r.series, st = LINE_STYLE[k], stepN = Math.max(1, Math.ceil(ser.length / 160)), j;
        ctx.strokeStyle = st.col; ctx.lineWidth = 2.5;
        if (ctx.setLineDash) ctx.setLineDash(st.dash);
        ctx.beginPath();
        for (j = 0; j < ser.length; j += stepN) {
          var px = gx + gw * j / T, py = gy + gh - gh * ser[j] / top;
          if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        var lx = gx + gw * (ser.length - 1) / T, ly = gy + gh - gh * ser[ser.length - 1] / top;
        ctx.lineTo(lx, ly); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
      });
      // direct labels at the line ends, nudged apart so equal counts stay readable
      var ends = s.runs.map(function (r, k) {
        var ly = gy + gh - gh * r.series[r.series.length - 1] / top;
        return { k: k, y: ly };
      }).sort(function (a, b) { return a.y - b.y; });
      for (i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
      ctx.font = '700 12px ' + SANS; ctx.textAlign = 'right';
      ends.forEach(function (e) { ctx.fillStyle = LINE_STYLE[e.k].col; ctx.fillText(s.runs[e.k].label, gx + gw, Math.min(gy + gh + 4, e.y - 8 > gy ? e.y - 8 : e.y + 8)); });
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    function summary() {
      var c = counts(s);
      var b = s.bursts.length ? ' A burst of ' + s.burstSize + ' packets arrived (' + s.bursts.length + (s.bursts.length === 1 ? ' time' : ' times') + ').' : '';
      return s.tick === 0 ? 'Press Run all three. The runs start together with the same settings. You can add a sudden burst of packets at any time.'
        : 'After ' + s.tick + ' ticks, PAUSEs so far: ' + s.runs.map(function (r, i) { return r.label + ' ' + c[i]; }).join(', ') + '.' + b;
    }
    function refresh() {
      if (dead) return;
      var t = summary();
      if (status.textContent !== t) status.textContent = t;
      runBtn.textContent = loop.isPlaying() ? 'Pause' : (s.tick === 0 ? 'Run all three' : 'Play');
      drawStrip(); drawChart();
    }
    function tick1() { s = step(s); }

    var loop = anim().loop(function (dt) {
      acc += dt;
      var sec = SPEEDS[speedIdx].sec, guard = 0;
      while (acc >= sec && guard++ < 8) { acc -= sec; tick1(); }
      if (guard >= 8) acc = 0;
      refresh();
    }, { fps: 30 });
    loop.pause();

    runBtn.addEventListener('click', function () { if (loop.isPlaying()) loop.pause(); else { acc = 0; loop.play(); } refresh(); });
    burstBtn.addEventListener('click', function () { s = burst(s); if (motion && !loop.isPlaying()) { acc = 0; loop.play(); } refresh(); });
    stepBtn.addEventListener('click', function () { loop.pause(); for (var k = 0; k < 10; k++) tick1(); refresh(); });
    resetBtn.addEventListener('click', function () { loop.pause(); acc = 0; s = create({ senders: senders }); refresh(); });
    speedBtn.addEventListener('click', function () { speedIdx = (speedIdx + 1) % SPEEDS.length; speedBtn.textContent = 'Speed: ' + SPEEDS[speedIdx].label; });
    refresh();

    return {
      destroy: function () { if (dead) return; dead = true; loop.pause(); if (box.parentNode) box.parentNode.removeChild(box); },
      restart: function () { loop.pause(); acc = 0; s = create({ senders: senders }); refresh(); },
      setSenders: function (n) { senders = n; this.restart(); },
      getState: function () { return s; },
    };
  }

  var WarnCompare = { create: create, step: step, burst: burst, counts: counts, axisMax: axisMax, mount: mount, RUNS: RUNS };
  root.WarnCompare = WarnCompare;
  if (typeof module !== 'undefined' && module.exports) module.exports = WarnCompare;
})(typeof window !== 'undefined' ? window : globalThis);
