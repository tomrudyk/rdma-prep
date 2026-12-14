(function (root) {
  'use strict';

  // Hol: the page 4 toy. Head-of-line blocking across hops, as in the DCQCN paper's victim-flow example (Fig. 4).
  //
  //   H1..H4 (to receiver R) and one innocent flow VS (to receiver VR) all enter switch T1.
  //   T1 -> L1 is one shared link. From L1 the H packets go on to T4 -> R (R is slow: the jam),
  //   the VS packets go on to T2 -> VR (a free path).
  //
  // Every switch has a buffer of 10 spots (an input buffer; at T1, which cannot send on the paused link, it is shown as the output buffer). When a buffer reaches PAUSE_AT it tells the device
  // upstream to PAUSE (all traffic on that link), and it lets it RESUME at RESUME_AT.
  // The pause therefore walks back one hop at a time: T4 pauses L1's link to T4, L1 fills and pauses T1,
  // T1 fills and pauses the senders. The innocent flow gets stuck in T1 behind the H packets.
  //
  // Hol.create() / Hol.step(state) are pure and DOM-free (tests use them). Hol.mount draws them.
  // One tick = every sender offers at most one packet, every link moves a few packets, one hop each.

  var CELLS = 10, PAUSE_AT = 8, RESUME_AT = 4;
  var H_EVERY = 4;        // each of the 4 senders sends 1 packet every 4 ticks (4 senders: 1 packet per tick in total)
  var V_EVERY = 2;        // the innocent flow sends 1 packet every 2 ticks
  var R_EVERY = 3;        // the receiver R takes 1 packet every 3 ticks: that is the jam
  var UP_RATE = 2;        // the shared link T1 -> L1 can move 2 packets per tick, so alone it is not a bottleneck
  var V_WINDOW = 12;      // ticks used for the innocent flow's speed

  function create() {
    return { tick: 0, run: false, q: { t1: [], l1: [], t4: [], t2: [] },
      pause: { s: false, t1: false, l1: false, l1v: false }, pauseCount: 0, order: [],
      delivered: { H: 0, V: 0 }, vHist: [], moves: [], note: 'idle' };
  }

  function copy(s) { return JSON.parse(JSON.stringify(s)); }

  function setRun(s, on) { var n = copy(s); n.run = !!on; return n; }

  function vSpeed(s) {
    var h = s.vHist.slice(-V_WINDOW), sum = 0, i;
    for (i = 0; i < h.length; i++) sum += h[i];
    var want = Math.max(1, Math.min(V_WINDOW, h.length) / V_EVERY);
    return Math.max(0, Math.min(1, sum / want));
  }

  function step(prev) {
    var s = copy(prev), q = s.q, mv = [], i;
    s.tick += 1;

    // 1. receivers take packets
    if (s.tick % R_EVERY === 0 && q.t4.length) { q.t4.shift(); s.delivered.H += 1; mv.push({ f: 'H', from: 't4', to: 'R' }); }
    var gotV = 0;
    if (q.t2.length) { q.t2.shift(); s.delivered.V += 1; gotV = 1; mv.push({ f: 'V', from: 't2', to: 'VR' }); }
    s.vHist.push(gotV);
    if (s.vHist.length > 60) s.vHist.shift();

    // 2. L1 forwards: H packets toward T4, V packets toward T2 (one per output link per tick)
    if (!s.pause.l1 && q.t4.length < CELLS) {
      i = q.l1.indexOf('H');
      if (i >= 0) { q.l1.splice(i, 1); q.t4.push('H'); mv.push({ f: 'H', from: 'l1', to: 't4' }); }
    }
    if (!s.pause.l1v && q.t2.length < CELLS) {
      i = q.l1.indexOf('V');
      if (i >= 0) { q.l1.splice(i, 1); q.t2.push('V'); mv.push({ f: 'V', from: 'l1', to: 't2' }); }
    }

    // 3. T1 sends over the shared link to L1, first in first out. A PAUSE from L1 stops everything on it.
    if (!s.pause.t1) {
      for (i = 0; i < UP_RATE && q.t1.length && q.l1.length < CELLS; i++) {
        var f = q.t1.shift();
        q.l1.push(f);
        mv.push({ f: f, from: 't1', to: 'l1' });
      }
    }

    // 4. senders (a sender that is paused simply waits)
    if (!s.pause.s) {
      for (i = 0; i < 4; i++) {
        if (s.run && s.tick % H_EVERY === i && q.t1.length < CELLS) { q.t1.push('H'); mv.push({ f: 'H', from: 'sH' + (i + 1), to: 't1' }); }
      }
      if (s.tick % V_EVERY === 0 && q.t1.length < CELLS) { q.t1.push('V'); mv.push({ f: 'V', from: 'sV', to: 't1' }); }
    }

    // 5. each switch decides PAUSE / RESUME from its own input buffer (with a gap, so it does not flicker)
    function decide(key, len, label) {
      if (!s.pause[key] && len >= PAUSE_AT) { s.pause[key] = true; s.pauseCount += 1; s.order.push(label + '@' + s.tick); }
      else if (s.pause[key] && len <= RESUME_AT) { s.pause[key] = false; }
    }
    decide('l1', q.t4.length, 'T4');      // T4 pauses the link L1 -> T4 (H packets only)
    decide('t1', q.l1.length, 'L1');      // L1 pauses the link T1 -> L1 (everything on it)
    decide('s', q.t1.length, 'T1');       // T1 pauses the links from all senders
    if (!s.pause.l1v && q.t2.length >= PAUSE_AT) s.pause.l1v = true; else if (s.pause.l1v && q.t2.length <= RESUME_AT) s.pause.l1v = false;

    s.moves = mv;
    s.note = !s.run ? 'idle'
      : s.pause.s ? 'senders'
      : s.pause.t1 ? 'l1'
      : s.pause.l1 ? 't4'
      : 'flow';
    return s;
  }

  // ---------------- view ----------------
  var C = {
    paper: '#ffffff', ink: '#0b1f4b', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2', line: '#c9d3e3',
    signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8', ok: '#1f7a4d', okSoft: '#e7f5ee',
  };
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var SPEEDS = [{ key: 'slow', label: 'Slow', sec: 1.6 }, { key: 'normal', label: 'Normal', sec: 0.9 }, { key: 'fast', label: 'Fast', sec: 0.4 }];
  var W = 640, H = 340;
  var CW = 10, GAP = 1;                                   // buffer cell width and gap
  var BW = CELLS * (CW + GAP) + 10;                      // buffer box width
  // node boxes: x, y, w, h
  var N = {
    sH1: [6, 22, 66, 30], sH2: [6, 62, 66, 30], sH3: [6, 102, 66, 30], sH4: [6, 142, 66, 30], sV: [6, 262, 66, 30],
    t1: [104, 20, BW, 110 + 150], l1: [248, 80, BW, 150], t4: [392, 22, BW, 76], t2: [392, 232, BW, 76],
    R: [546, 36, 88, 48], VR: [546, 246, 88, 48],
  };
  // where the buffer row sits inside a switch (y of the row's top)
  var BUFY = { t1: 130, l1: 150, t4: 56, t2: 266 };

  function ui() { return typeof root.UI !== 'undefined' ? root.UI : require('./ui.js'); }
  function anim() { return typeof root.Anim !== 'undefined' ? root.Anim : require('./anim.js'); }

  function rr(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function arrow(ctx, x1, y1, x2, y2, color, width, dash) {
    var a = Math.atan2(y2 - y1, x2 - x1), hd = 6 + width;
    ctx.save();
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    if (dash && ctx.setLineDash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - Math.cos(a) * hd * 0.6, y2 - Math.sin(a) * hd * 0.6); ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hd * Math.cos(a - 0.45), y2 - hd * Math.sin(a - 0.45));
    ctx.lineTo(x2 - hd * Math.cos(a + 0.45), y2 - hd * Math.sin(a + 0.45));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // centre of buffer cell i (0 = the head, at the right-hand end) of a switch
  function cellXY(key, i) {
    var b = N[key];
    return [b[0] + b[2] - 5 - (i + 0.5) * (CW + GAP) + GAP / 2, BUFY[key] + CW / 2 + 1];
  }
  function anchor(key, side) {
    var b = N[key];
    return side === 'out' ? [b[0] + b[2], b[1] + b[3] / 2] : [b[0], b[1] + b[3] / 2];
  }

  var STORY = {
    idle: 'Only the green flow is sending. Its packets go T1, L1, T2, VR and nothing waits. Press Congest.',
    flow: 'The four senders push packets toward R. R is slow, so packets pile up in T4’s buffer.',
    t4: 'T4’s buffer is nearly full: T4 tells L1 to PAUSE the link to T4. L1’s buffer starts to fill with navy packets.',
    l1: 'L1’s buffer is nearly full: L1 tells T1 to PAUSE the shared link. T1 cannot send anything on it, not even the green packets.',
    senders: 'T1’s output buffer is nearly full too, because it cannot send on the paused link: T1 pauses the senders. The green flow is stuck behind navy packets, although its own path is free.',
  };

  function mount(container, opts) {
    var o = opts || {};
    var U = ui();
    var motion = !!o.motion;
    var state = create();
    var dead = false, acc = 0;
    var speedIdx = Math.max(0, SPEEDS.map(function (x) { return x.key; }).indexOf(o.speed || 'slow'));

    var box = U.el('div', 'toy hol-toy');
    var cvs = U.canvas(W, H, 'Head-of-line blocking over several switches.');
    cvs.canvas.className += ' hol-canvas';
    box.appendChild(U.el('div', 'hol-stage')).appendChild(cvs.canvas);

    var stats = U.el('div', 'hol-stats');
    var speedStat = U.el('p', 'hol-stat');
    speedStat.appendChild(U.el('span', 'hol-stat-label', 'Green flow speed'));
    var speedNum = U.el('span', 'hol-stat-num', '100%');
    speedStat.appendChild(speedNum);
    var pauseStat = U.el('p', 'hol-stat hol-stat-pause');
    pauseStat.appendChild(U.el('span', 'hol-stat-label', 'PAUSE count'));
    var pauseNum = U.el('span', 'hol-stat-num', '0');
    pauseStat.appendChild(pauseNum);
    stats.appendChild(speedStat); stats.appendChild(pauseStat);
    box.appendChild(stats);

    var status = U.el('p', 'toy-status hol-status', STORY.idle);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    box.appendChild(status);

    function btn(t, c) { var b = U.el('button', 'toy-btn' + (c ? ' ' + c : ''), t); b.type = 'button'; return b; }
    var row = U.el('div', 'toy-row');
    var congest = btn('Congest', 'toy-btn-primary game-congest');
    congest.setAttribute('aria-pressed', 'false');
    var playBtn = motion ? btn('Pause') : null;
    var stepBtn = btn('Step');
    var speedBtn = btn('Speed: ' + SPEEDS[speedIdx].label);
    var resetBtn = btn('Restart');
    row.appendChild(congest);
    if (playBtn) row.appendChild(playBtn);
    row.appendChild(stepBtn); row.appendChild(speedBtn); row.appendChild(resetBtn);
    box.appendChild(row);

    var legend = U.el('div', 'game-legend');
    [['hol-key-h', 'Navy packets go to R. R is slow, so this is the jam.'],
      ['hol-key-v', 'Green packets go to VR. Their own path is free.'],
      ['hol-key-p', 'Orange arrows are PAUSE messages, going back one switch at a time.']].forEach(function (x) {
      var p = U.el('p', 'legend-line');
      p.appendChild(U.el('span', 'legend-swatch ' + x[0], ''));
      p.appendChild(U.el('span', 'legend-text', x[1]));
      legend.appendChild(p);
    });
    box.appendChild(legend);
    if (!motion) box.appendChild(U.caption('Animation is off: use Step to move one tick.'));
    container.appendChild(box);

    // ----- drawing -----
    function drawBuffer(ctx, key, q, arrivals, pausedNow) {
      var b = N[key];
      // outer box
      rr(ctx, b[0], b[1], b[2], b[3], 12);
      ctx.fillStyle = pausedNow ? C.signalSoft : C.paper; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = pausedNow ? C.signal : C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 15px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(key.toUpperCase(), b[0] + b[2] / 2, b[1] + 16);
      ctx.fillStyle = C.muted; ctx.font = '600 10px ' + SANS;
      ctx.fillText((key === 't1' ? 'output buffer' : 'input buffer') + ' (10 spots)', b[0] + b[2] / 2, BUFY[key] - 9);
      // 10 cells; the head (next to leave) is on the right
      var shown = q.length - (arrivals || 0);
      for (var i = 0; i < CELLS; i++) {
        var c = cellXY(key, i);
        rr(ctx, c[0] - CW / 2, c[1] - CW / 2 - 1, CW, CW + 2, 2);
        var idx = i, f = idx < q.length ? q[idx] : null;
        if (f && idx < shown) { ctx.fillStyle = f === 'V' ? C.ok : C.ink; ctx.fill(); }
        else { ctx.fillStyle = C.mist2; ctx.fill(); }
      }
      // the PAUSE line: spot 8
      var pl = cellXY(key, PAUSE_AT - 1);
      ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(pl[0] - (CW + GAP) / 2, BUFY[key] - 3); ctx.lineTo(pl[0] - (CW + GAP) / 2, BUFY[key] + CW + 5); ctx.stroke();
    }

    function node(ctx, key, label, tone) {
      var b = N[key];
      rr(ctx, b[0], b[1], b[2], b[3], 9);
      ctx.fillStyle = tone === 'v' ? C.okSoft : C.mist; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = tone === 'v' ? C.ok : C.line; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, b[0] + b[2] / 2, b[1] + b[3] / 2);
    }

    function draw(frac) {
      if (dead || !cvs.ctx) return;
      var ctx = cvs.ctx, s = state, i;
      var f = motion ? Math.max(0, Math.min(1, frac || 0)) : 1;
      ctx.clearRect(0, 0, W, H);

      // links
      var lk = function (x1, y1, x2, y2, paused, w) {
        ctx.strokeStyle = paused ? C.signal : C.line; ctx.lineWidth = w || 2.5;
        if (ctx.setLineDash) ctx.setLineDash(paused ? [4, 5] : []);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
      };
      ['sH1', 'sH2', 'sH3', 'sH4', 'sV'].forEach(function (k) {
        var a = anchor(k, 'out');
        lk(a[0], a[1], N.t1[0], a[1], s.pause.s);
      });
      var t1o = anchor('t1', 'out'), l1i = anchor('l1', 'in'), l1o = anchor('l1', 'out');
      lk(t1o[0], 150, l1i[0], 150, s.pause.t1, 5);                 // the shared link: thick
      lk(l1o[0], 120, N.t4[0], 60, s.pause.l1);
      lk(l1o[0], 190, N.t2[0], 270, s.pause.l1v);
      lk(N.t4[0] + N.t4[2], 60, N.R[0], 60, false);
      lk(N.t2[0] + N.t2[2], 270, N.VR[0], 270, false);

      // senders and receivers
      ['sH1', 'sH2', 'sH3', 'sH4'].forEach(function (k, j) { node(ctx, k, 'H' + (j + 1), 'h'); });
      node(ctx, 'sV', 'VS', 'v');
      node(ctx, 'R', 'R (slow)', 'h');
      node(ctx, 'VR', 'VR', 'v');
      ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('innocent flow', 39, 246);

      // switches with buffers (packets that arrive this tick glide in; the rest are drawn in place)
      var arr = { t1: 0, l1: 0, t4: 0, t2: 0 };
      s.moves.forEach(function (m) { if (arr[m.to] !== undefined && f < 1) arr[m.to] += 1; });
      drawBuffer(ctx, 't1', s.q.t1, arr.t1, s.pause.t1 || s.pause.s);
      drawBuffer(ctx, 'l1', s.q.l1, arr.l1, s.pause.l1 || s.pause.l1v);
      drawBuffer(ctx, 't4', s.q.t4, arr.t4, false);
      drawBuffer(ctx, 't2', s.q.t2, arr.t2, false);
      // a switch that is full enough to send PAUSE gets a label
      var lbl = function (text, x, y) {
        ctx.fillStyle = C.signalDeep; ctx.font = '700 11px ' + SANS; ctx.textAlign = 'center'; ctx.fillText(text, x, y);
      };

      // PAUSE arrows, pointing back toward the device that must stop
      if (s.pause.l1) { arrow(ctx, N.t4[0] - 6, 80, l1o[0] + 8, 106, C.signal, 3); lbl('PAUSE', (l1o[0] + N.t4[0]) / 2, 74); }
      if (s.pause.t1) { arrow(ctx, l1i[0] - 4, 168, t1o[0] + 4, 168, C.signal, 3); lbl('PAUSE', (l1i[0] + t1o[0]) / 2, 184); }
      if (s.pause.s) {
        ['sH1', 'sH2', 'sH3', 'sH4', 'sV'].forEach(function (k) {
          var a = anchor(k, 'out');
          arrow(ctx, N.t1[0] - 4, a[1] - 7, a[0] + 6, a[1] - 7, C.signal, 2.5);
        });
        lbl('PAUSE', (N.t1[0] + N.sH1[0] + N.sH1[2]) / 2, 14);
      }

      // moving packets
      var seen = { t1: 0, l1: 0, t4: 0, t2: 0 };
      s.moves.forEach(function (m) {
        var from, to, dest = N[m.to] && m.to !== 'R' && m.to !== 'VR';
        if (/^s/.test(m.from) && m.from !== 'sH' && N[m.from]) from = [N[m.from][0] + N[m.from][2], N[m.from][1] + N[m.from][3] / 2];
        else from = cellXY(m.from, 0);
        if (m.to === 'R' || m.to === 'VR') to = [N[m.to][0] + 8, N[m.to][1] + N[m.to][3] / 2];
        else {
          // arriving packets take the spots at the tail of the buffer, one after the other
          var qlen = s.q[m.to].length;
          var arrivals = s.moves.filter(function (x) { return x.to === m.to; }).length;
          to = cellXY(m.to, Math.max(0, qlen - arrivals + seen[m.to]));
          seen[m.to] += 1;
        }
        if (!dest && !(m.to === 'R' || m.to === 'VR')) return;
        var px = from[0] + (to[0] - from[0]) * f, py = from[1] + (to[1] - from[1]) * f;
        if (f >= 1 && !(m.to === 'R' || m.to === 'VR')) return;   // already drawn as a filled spot
        ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.fillStyle = m.f === 'V' ? C.ok : C.ink; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      });
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    // ----- UI sync -----
    var lastNote = '';
    function sync() {
      speedNum.textContent = Math.round(vSpeed(state) * 100) + '%';
      pauseNum.textContent = String(state.pauseCount);
      pauseStat.className = 'hol-stat hol-stat-pause' + (state.pause.l1 || state.pause.t1 || state.pause.s ? ' is-live' : '');
      speedStat.className = 'hol-stat' + (state.run && vSpeed(state) < 0.5 ? ' is-low' : '');
      var msg = STORY[state.note] || STORY.idle;
      if (state.run && vSpeed(state) >= 0.5 && state.note === 'flow' && state.pauseCount > 0) msg = 'A PAUSE ended and packets move again. Watch whether the green flow keeps up.';
      if (msg !== lastNote) { lastNote = msg; status.textContent = msg; }
      congest.textContent = state.run ? 'Stop the senders' : 'Congest';
      congest.setAttribute('aria-pressed', state.run ? 'true' : 'false');
      if (playBtn) playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
      speedBtn.textContent = 'Speed: ' + SPEEDS[speedIdx].label;
      cvs.canvas.setAttribute('aria-label', 'Head-of-line blocking. Buffers: T1 ' + state.q.t1.length + ' of 10, L1 ' + state.q.l1.length +
        ' of 10, T4 ' + state.q.t4.length + ' of 10. PAUSE count ' + state.pauseCount + '. Green flow speed ' + Math.round(vSpeed(state) * 100) + ' percent.');
    }

    function advance() { state = step(state); }
    var loop = anim().loop(function (dt) {
      if (dead) return;
      acc += dt;
      var sec = SPEEDS[speedIdx].sec, g = 0;
      while (acc >= sec && g++ < 3) { acc -= sec; advance(); }
      if (g >= 3) acc = 0;
      sync();
      draw(acc / sec);
    }, { fps: 30 });
    if (!motion) loop.pause();

    congest.addEventListener('click', function () { state = setRun(state, !state.run); if (!state.run) state.note = 'idle'; sync(); draw(1); });
    if (playBtn) playBtn.addEventListener('click', function () { if (loop.isPlaying()) loop.pause(); else { acc = 0; loop.play(); } sync(); draw(1); });
    stepBtn.addEventListener('click', function () { loop.pause(); advance(); sync(); draw(1); });
    speedBtn.addEventListener('click', function () { speedIdx = (speedIdx + 1) % SPEEDS.length; sync(); });
    resetBtn.addEventListener('click', function () { var run = false; state = create(); state.run = run; acc = 0; lastNote = ''; sync(); draw(1); });

    sync(); draw(1);

    return {
      getState: function () { return state; },
      destroy: function () { if (dead) return; dead = true; loop.pause(); if (box.parentNode) box.parentNode.removeChild(box); },
    };
  }

  var Hol = { create: create, step: step, setRun: setRun, vSpeed: vSpeed, mount: mount, CELLS: CELLS, PAUSE_AT: PAUSE_AT, RESUME_AT: RESUME_AT };
  root.Hol = Hol;
  if (typeof module !== 'undefined' && module.exports) module.exports = Hol;
})(typeof window !== 'undefined' ? window : globalThis);
