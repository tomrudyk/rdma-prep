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
  var BLK = 204;                       // height of one run's block in the strip
  var WARN_AT = { low: 0.2, mid: 0.4, high: 0.7 };   // where each run's warning level sits, as a share of the buffers

  function mount(container, opts) {
    var o = opts || {};
    var U = ui();
    var motion = !!o.motion;
    var senders = typeof o.senders === 'number' ? o.senders : 4;
    var s = create({ senders: senders });
    var dead = false, acc = 0;
    var speedIdx = Math.max(0, SPEEDS.map(function (x) { return x.key; }).indexOf(o.speed || 'slow'));

    // wide screens: three runs side by side in a wide drawing; narrow screens: the three runs stacked
    var wide = !(typeof root.innerWidth === 'number' && root.innerWidth > 0 && root.innerWidth < 900);
    var W = wide ? 860 : 400, H2 = wide ? 270 : 250;
    var WS = wide ? 1100 : 400, H1 = wide ? BLK : BLK * 3;
    var box = U.el('div', 'toy warncompare wide-toy');
    box.appendChild(U.el('h3', 'warncompare-title', 'Compare the three warning levels'));
    box.appendChild(U.el('p', 'warncompare-lead', 'Same senders, slow-down signal on. Only the moment of the warning differs. Compare the bars: how many times was each run paused?'));
    var strip = U.canvas(WS, H1, 'Three runs, labelled Early, Middle and Late. Each shows the input buffer of every sender in its switch, all of them together with the PAUSE level and the warn level, the output buffer toward the receiver, and whether PAUSE is active.');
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
    var burstBtn = btn('Burst', 'toy-btn-burst');
    var stepBtn = btn('Step'), resetBtn = btn('Restart');
    var speedBtn = btn('Speed: ' + SPEEDS[speedIdx].label);
    row.appendChild(runBtn); row.appendChild(burstBtn); row.appendChild(stepBtn); row.appendChild(resetBtn); row.appendChild(speedBtn);
    box.appendChild(row);
    if (!motion) box.appendChild(U.caption('Animation is off: use Play or Step.'));
    container.appendChild(box);

    // One run's block: an input buffer per sender (a bar each, one counter per sender in the game), all of them
    // together with the PAUSE level and this run's warn level, and the output buffer toward the receiver
    // (the packets that have just left, orange when they carry the ECN mark).
    function drawBlock(r, i, x0, y0, bw) {
      var ctx = strip.ctx, g = r.game, n = g.senders.length, k, j;
      var outW = bw > 300 ? 84 : 62, labW = 26, barW = bw - labW - outW - 14;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillStyle = C.ink; ctx.font = '700 15px ' + SANS;
      ctx.fillText(r.label + ' warning', x0, y0 + 14);
      ctx.fillStyle = g.paused ? C.signalDeep : C.muted; ctx.font = '700 13px ' + SANS; ctx.textAlign = 'right';
      ctx.fillText(g.paused ? 'PAUSED' : 'sending', x0 + bw, y0 + 14);
      ctx.fillStyle = C.muted; ctx.font = '600 12px ' + SANS; ctx.textAlign = 'left';
      ctx.fillText('input buffer of each sender', x0, y0 + 36);
      var rp = Math.min(14, Math.floor(84 / n)), rh = Math.max(5, rp - 3), ry = y0 + 46;
      for (k = 0; k < n; k++) {
        var q = Math.max(0, Math.min(g.capacity, g.senders[k].q || 0)), yy = ry + k * rp;
        ctx.fillStyle = C.muted; ctx.font = '700 11px ' + SANS; ctx.textAlign = 'left';
        if (rp >= 10) ctx.fillText('in ' + (k + 1), x0, yy + rh / 2);
        ctx.fillStyle = C.mist; ctx.fillRect(x0 + labW, yy, barW, rh);
        ctx.fillStyle = g.paused ? C.signal : C.ink; ctx.fillRect(x0 + labW, yy, barW * q / g.capacity, rh);
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.strokeRect(x0 + labW + 0.5, yy + 0.5, barW - 1, rh - 1);
      }
      // all input buffers together, with the PAUSE level and this run's warn level
      var ty = y0 + 138, th = 16, bx = x0 + labW, fill = Math.max(0, Math.min(1, (g.queue || 0) / (g.capacity || 1)));
      ctx.fillStyle = C.mist; ctx.fillRect(bx, ty, barW, th);
      ctx.fillStyle = g.paused ? C.signal : C.ink; ctx.fillRect(bx, ty, barW * fill, th);
      ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, ty + 0.5, barW - 1, th - 1);
      var wx = bx + barW * WARN_AT[r.key], px = bx + barW * 0.8;
      ctx.strokeStyle = C.ink; ctx.lineWidth = 2;
      if (ctx.setLineDash) ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(wx, ty - 4); ctx.lineTo(wx, ty + th + 4); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px, ty - 4); ctx.lineTo(px, ty + th + 4); ctx.stroke();
      ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center';
      ctx.fillStyle = C.ink; ctx.fillText('warn', wx, ty - 11);
      ctx.fillStyle = C.signalDeep; ctx.fillText('PAUSE', px, ty + th + 13);
      ctx.fillStyle = C.muted; ctx.font = '600 12px ' + SANS; ctx.textAlign = 'left';
      ctx.fillText('all inputs together', x0 + labW, ty + th + 13);
      // the output buffer toward the receiver
      var ox = x0 + bw - outW, oy = y0 + 46 + 12;
      ctx.fillStyle = C.muted; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText(outW > 70 ? 'out · to receiver' : 'out', ox + outW / 2, oy - 16);
      var sp = 20, tw = 3 * sp + 6;
      ctx.fillStyle = '#ffffff'; ctx.fillRect(ox + (outW - tw) / 2, oy - 6, tw, 36);
      ctx.strokeStyle = C.line; ctx.lineWidth = 1.2; ctx.strokeRect(ox + (outW - tw) / 2 + 0.5, oy - 5.5, tw - 1, 35);
      var slot = [null, null, null];
      g.packets.forEach(function (pk) { if (pk.leg === 'out' && pk.age >= 0 && pk.age < 3) slot[pk.age] = pk; });
      for (j = 0; j < 3; j++) {
        ctx.fillStyle = slot[j] ? (slot[j].marked ? C.signal : C.ink) : C.mist2;
        ctx.fillRect(ox + (outW - tw) / 2 + 4 + j * sp, oy, sp - 6, 24);
      }
      ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('orange = marked', ox + outW / 2, oy + 42);
      // PAUSE goes back from the full input buffers to every sender
      if (g.paused) {
        ctx.fillStyle = C.signalDeep; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'left';
        ctx.fillText('PAUSE sent to every sender', x0, y0 + 190);
      }
      ctx.textAlign = 'start';
    }

    function drawStrip() {
      var ctx = strip.ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, WS, H1);
      ctx.textBaseline = 'middle';
      s.runs.forEach(function (r, i) {
        if (wide) {
          var colW = WS / 3;
          drawBlock(r, i, i * colW + 14, 0, colW - 28);
          if (i > 0) { ctx.strokeStyle = C.mist2; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(i * colW, 10); ctx.lineTo(i * colW, BLK - 10); ctx.stroke(); }
        } else {
          drawBlock(r, i, 10, i * BLK, WS - 20);
          if (i > 0) { ctx.strokeStyle = C.mist2; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(10, i * BLK); ctx.lineTo(WS - 10, i * BLK); ctx.stroke(); }
        }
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
      var hx = 40, hy = 28, hw = wide ? 300 : 150, hh = 170;
      ctx.fillStyle = C.ink; ctx.font = '700 14px ' + SANS; ctx.textAlign = 'left';
      ctx.fillText('PAUSE count so far', hx - 30, 10);
      ctx.font = '600 12px ' + SANS; ctx.fillStyle = C.muted; ctx.textAlign = 'right';
      [0, 0.5, 1].forEach(function (f) {
        var y = hy + hh - hh * f;
        ctx.strokeStyle = C.mist2; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, y); ctx.lineTo(hx + hw, y); ctx.stroke();
        ctx.fillText(String(Math.round(top * f)), hx - 6, y);
      });
      var bw = wide ? 60 : 34, gap = (hw - bw * 3) / 4;
      for (i = 0; i < 3; i++) {
        var bx = hx + gap + i * (bw + gap), bh = hh * cnt[i] / top;
        ctx.fillStyle = C.ink; ctx.fillRect(bx, hy + hh - bh, bw, bh);
        ctx.fillStyle = C.signalDeep; ctx.font = '700 15px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText(String(cnt[i]), bx + bw / 2, hy + hh - bh - 9);
        ctx.fillStyle = C.ink; ctx.font = '600 13px ' + SANS;
        ctx.fillText(s.runs[i].label, bx + bw / 2, hy + hh + 16);
      }
      // ---- running graph (right) ----
      var gx = wide ? 430 : 230, gy = hy, gw = wide ? 400 : 150, gh = hh, T = Math.max(60, s.tick);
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
      return s.tick === 0 ? 'Press Run all three. The runs start together with the same settings. Press Burst at any time to suddenly add a lot of packets.'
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
