(function (root) {
  'use strict';

  // PauseChain: the page 3 toy. How a PAUSE travels back along one cable and then to each sender.
  //
  //   Four senders, each on its own port of Switch 1 (so each has its own INPUT buffer there).
  //   Switch 1 has ONE output buffer for the one cable to port P1 of Switch 2.
  //   Switch 2 has an input buffer for P1 and an output buffer toward the receiver R, which is slow.
  //   (Switch 2 has other ports too, P2 and P3, but no cable from Switch 1 reaches them.)
  //
  // Every buffer has 10 spots. An input buffer that reaches PAUSE_AT sends a PAUSE to the output buffer
  // that feeds it, on that one port, and sends RESUME at RESUME_AT.
  //   R is slow -> Switch 2's output buffer fills -> P1's input buffer fills -> PAUSE to Switch 1's output buffer
  //   -> that fills -> Switch 1's input buffers fill, each at the speed of its own sender -> each one that is
  //   full sends a PAUSE to its own sender only.
  //
  // PauseChain.create() / step(state) are pure, DOM-free and JSON-serialisable (tests use them). mount() draws them.

  var CELLS = 10, PAUSE_AT = 8, RESUME_AT = 4;
  var SEND_EVERY = [2, 3, 3, 4];   // sender i sends 1 packet every SEND_EVERY[i] ticks: they fill their buffers at different speeds
  var R_EVERY = 3;                 // R takes 1 packet every 3 ticks: that is the jam
  var SW_RATE = 2;                 // a switch moves up to 2 packets per tick from an input buffer to an output buffer
  var LINK_RATE = 2;               // the cable moves up to 2 packets per tick
  var N = 4;
  var INS = ['in0', 'in1', 'in2', 'in3'];

  function create() {
    var q = { out: [], p1: [], s2o: [] };
    INS.forEach(function (k) { q[k] = []; });
    return { tick: 0, run: false, q: q, rr: 0, pause: { link: false, s: [false, false, false, false] },
      pauseCount: 0, senderPauses: [0, 0, 0, 0], order: [], delivered: 0, moves: [], note: 'idle' };
  }
  function copy(s) { return JSON.parse(JSON.stringify(s)); }
  function setRun(s, on) { var n = copy(s); n.run = !!on; return n; }

  function step(prev) {
    var s = copy(prev), q = s.q, mv = [], i, k;
    s.tick += 1;

    // 1. R takes one packet now and then
    if (s.tick % R_EVERY === 0 && q.s2o.length) { var g = q.s2o.shift(); s.delivered += 1; mv.push({ f: g, from: 's2o', to: 'R' }); }

    // 2. Switch 2: the head of the P1 input buffer goes to the output buffer, if it has room (first in, first out)
    for (k = 0; k < SW_RATE; k++) {
      if (q.p1.length && q.s2o.length < CELLS) { var a = q.p1.shift(); q.s2o.push(a); mv.push({ f: a, from: 'p1', to: 's2o' }); }
    }

    // 3. the cable: Switch 1's output buffer to the P1 input buffer. A PAUSE stops it.
    if (!s.pause.link) {
      for (k = 0; k < LINK_RATE; k++) {
        if (q.out.length && q.p1.length < CELLS) { var b = q.out.shift(); q.p1.push(b); mv.push({ f: b, from: 'out', to: 'p1' }); }
      }
    }

    // 4. Switch 1: heads of the four input buffers go to the one output buffer, taking turns
    for (k = 0; k < SW_RATE; k++) {
      if (q.out.length >= CELLS) break;
      for (var t = 0; t < N; t++) {
        var j = (s.rr + t) % N;
        if (q['in' + j].length) {
          var c = q['in' + j].shift(); q.out.push(c);
          mv.push({ f: c, from: 'in' + j, to: 'out' });
          s.rr = (j + 1) % N;
          break;
        }
      }
    }

    // 5. senders (a sender that has been told to PAUSE simply waits)
    for (i = 0; i < N; i++) {
      if (s.run && !s.pause.s[i] && (s.tick + i) % SEND_EVERY[i] === 0 && q['in' + i].length < CELLS) {
        q['in' + i].push(i); mv.push({ f: i, from: 'S' + i, to: 'in' + i });
      }
    }

    // 6. each input buffer decides PAUSE / RESUME for the output (or sender) that feeds it, with a gap so it does not flicker
    function decide(len, on, label, set) {
      if (!on && len >= PAUSE_AT) { set(true); s.pauseCount += 1; s.order.push(label + '@' + s.tick); return true; }
      if (on && len <= RESUME_AT) set(false);
      return false;
    }
    decide(q.p1.length, s.pause.link, 'P1', function (v) { s.pause.link = v; });
    for (i = 0; i < N; i++) {
      (function (ix) {
        if (decide(q['in' + ix].length, s.pause.s[ix], 'S' + (ix + 1), function (v) { s.pause.s[ix] = v; })) s.senderPauses[ix] += 1;
      })(i);
    }

    s.moves = mv;
    var anySender = s.pause.s.some(function (x) { return x; });
    s.note = !s.run ? 'idle' : anySender ? 'senders' : (s.pause.link && q.out.length >= PAUSE_AT) ? 'inputs' : s.pause.link ? 'link' : 'flow';
    return s;
  }

  // ---------------- view ----------------
  var C = {
    paper: '#ffffff', ink: '#0b1f4b', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2', line: '#c9d3e3',
    signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8',
  };
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var SPEEDS = [{ key: 'slow', label: 'Slow', sec: 1.0 }, { key: 'normal', label: 'Normal', sec: 0.5 }, { key: 'fast', label: 'Fast', sec: 0.2 }];
  var W = 900, H = 410;
  var CW = 9, GAP = 1, BW = CELLS * (CW + GAP) + 10, RH = 40;     // cell width, gap, row width, row height
  var SEND = { x: 6, w: 80, h: 44 };
  var S1 = { x: 128, y: 44, w: 290, h: 336 }, S2 = { x: 520, y: 44, w: 290, h: 336 };
  var RCV = { x: 828, w: 66, h: 56 };
  var ROWC = [86, 164, 242, 320];     // y of the four sender rows (the input buffers of Switch 1)
  var MID = 203;                       // y of the one output buffer and of Switch 2's buffers
  // geometry of every buffer row: x of its left edge, y of its centre
  var ROWS = { in0: [S1.x + 8, ROWC[0]], in1: [S1.x + 8, ROWC[1]], in2: [S1.x + 8, ROWC[2]], in3: [S1.x + 8, ROWC[3]],
    out: [S1.x + S1.w - BW - 8, MID], p1: [S2.x + 8, MID], s2o: [S2.x + S2.w - BW - 8, MID] };
  var LABEL = { in0: 'in 1 (from sender 1)', in1: 'in 2 (from sender 2)', in2: 'in 3 (from sender 3)', in3: 'in 4 (from sender 4)',
    out: 'out (to Switch 2)', p1: 'in (port P1)', s2o: 'out (to R)' };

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
  function arrow(ctx, x1, y1, x2, y2, color, width) {
    var a = Math.atan2(y2 - y1, x2 - x1), hd = 6 + width;
    ctx.save();
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - Math.cos(a) * hd * 0.6, y2 - Math.sin(a) * hd * 0.6); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hd * Math.cos(a - 0.45), y2 - hd * Math.sin(a - 0.45));
    ctx.lineTo(x2 - hd * Math.cos(a + 0.45), y2 - hd * Math.sin(a + 0.45));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function cellXY(key, i) {      // centre of spot i of a buffer (0 = the head, at the right-hand end)
    var r = ROWS[key];
    return [r[0] + BW - 5 - (i + 0.5) * (CW + GAP) + GAP / 2, r[1] + 7];
  }
  function sendRect(i) { return { x: SEND.x, y: ROWC[i] - SEND.h / 2, w: SEND.w, h: SEND.h }; }

  var STORY = {
    idle: 'Four senders, each on its own port of Switch 1. Press Congest to start them. The receiver R is slow.',
    flow: 'R is slow, so packets pile up in Switch 2’s output buffer, and then in the input buffer of port P1.',
    link: 'P1’s input buffer is nearly full: Switch 2 sends a PAUSE to Switch 1’s output buffer on that cable. It stops, and Switch 1’s output buffer starts to fill.',
    inputs: 'Switch 1’s output buffer is full, so the packets wait in Switch 1’s four input buffers. The sender that sends fastest fills its buffer first.',
    senders: 'An input buffer of Switch 1 is nearly full, so Switch 1 sends a PAUSE to that sender only, on its own port. The others keep sending until their own buffers fill.',
  };

  function mount(container, opts) {
    var o = opts || {};
    var U = ui();
    var motion = !!o.motion;
    var state = create();
    var dead = false, acc = 0;
    var speedIdx = Math.max(0, SPEEDS.map(function (x) { return x.key; }).indexOf(o.speed || 'slow'));

    var box = U.el('div', 'toy pc-toy');
    var cvs = U.canvas(W, H, 'Four senders into four input buffers of Switch 1, one output buffer on the single cable to port P1 of Switch 2, then a slow receiver.');
    cvs.canvas.className += ' pc-canvas';
    box.appendChild(U.el('div', 'pc-stage')).appendChild(cvs.canvas);

    var stats = U.el('div', 'hol-stats');
    var pauseStat = U.el('p', 'hol-stat hol-stat-pause');
    pauseStat.appendChild(U.el('span', 'hol-stat-label', 'PAUSE count'));
    var pauseNum = U.el('span', 'hol-stat-num', '0');
    pauseStat.appendChild(pauseNum);
    var stopStat = U.el('p', 'hol-stat');
    stopStat.appendChild(U.el('span', 'hol-stat-label', 'Senders paused'));
    var stopNum = U.el('span', 'hol-stat-num pc-stop-num', '0 of 4');
    stopStat.appendChild(stopNum);
    stats.appendChild(pauseStat); stats.appendChild(stopStat);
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
    [['hol-key-h', 'Navy packets. Every buffer has 10 spots; the packet at the right-hand end leaves first. The small line marks the spot where a full input buffer sends its PAUSE.'],
      ['hol-key-p', 'An orange arrow is a PAUSE. It goes from a full input buffer to the output buffer (or the sender) on the other end of that one port, and that side stops.'],
      ['hol-key-b', 'The senders do not all send at the same speed, so their input buffers in Switch 1 do not fill at the same time. Each sender is paused on its own port. Switch 2’s grey ports P2 and P3 have no cable from Switch 1: a PAUSE on P1 does not touch them.']].forEach(function (x) {
      var p = U.el('p', 'legend-line');
      p.appendChild(U.el('span', 'legend-swatch ' + x[0], ''));
      p.appendChild(U.el('span', 'legend-text', x[1]));
      legend.appendChild(p);
    });
    box.appendChild(legend);
    if (!motion) box.appendChild(U.caption('Animation is off: use Step to move one tick.'));
    container.appendChild(box);

    // ----- drawing -----
    function drawBox(ctx, b, title, hot) {
      rr(ctx, b.x, b.y, b.w, b.h, 14);
      ctx.fillStyle = C.mist; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = hot ? C.signal : C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 17px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(title, b.x + b.w / 2, b.y + 20);
    }
    function pill(ctx, text, x, y) {
      ctx.font = '700 12px ' + SANS;
      var w = (ctx.measureText ? ctx.measureText(text).width : 40) + 12;
      rr(ctx, x - w / 2, y - 10, w, 20, 10);
      ctx.fillStyle = C.paper; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = C.signal; ctx.stroke();
      ctx.fillStyle = C.signalDeep; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y);
    }
    function drawRow(ctx, key, q, arrivals, hot, isIn) {
      var r = ROWS[key];
      rr(ctx, r[0], r[1] - RH / 2, BW, RH, 7);
      ctx.fillStyle = hot ? C.signalSoft : C.paper; ctx.fill();
      ctx.lineWidth = hot ? 2.5 : 1.2; ctx.strokeStyle = hot ? C.signal : C.line; ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = '700 11px ' + SANS; ctx.fillStyle = hot ? C.signalDeep : C.muted;
      ctx.fillText(LABEL[key] + (hot && !isIn ? ' · PAUSED' : ''), r[0] + 6, r[1] - 10);
      var shown = q.length - (arrivals || 0);
      for (var i = 0; i < CELLS; i++) {
        var c = cellXY(key, i);
        rr(ctx, c[0] - CW / 2, c[1] - CW / 2 - 1, CW, CW + 2, 2);
        ctx.fillStyle = (i < q.length && i < shown) ? C.ink : C.mist2; ctx.fill();
      }
      if (isIn) {                         // the spot at which this input buffer sends its PAUSE
        var pl = cellXY(key, PAUSE_AT - 1);
        ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(pl[0] - (CW + GAP) / 2, r[1] + 1); ctx.lineTo(pl[0] - (CW + GAP) / 2, r[1] + 16); ctx.stroke();
      }
    }
    function line(ctx, x1, y1, x2, y2, paused, w) {
      ctx.strokeStyle = paused ? C.signal : C.line; ctx.lineWidth = w || 2.5;
      if (ctx.setLineDash) ctx.setLineDash(paused ? [4, 5] : []);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
    }

    function draw(frac) {
      if (dead || !cvs.ctx) return;
      var ctx = cvs.ctx, s = state, i, f = motion ? Math.max(0, Math.min(1, frac || 0)) : 1;
      ctx.clearRect(0, 0, W, H);
      var anyS = s.pause.s.some(function (x) { return x; });

      // links
      for (i = 0; i < N; i++) {
        var sr = sendRect(i);
        line(ctx, sr.x + sr.w, ROWC[i], S1.x, ROWC[i], s.pause.s[i]);
        line(ctx, ROWS['in' + i][0] + BW, ROWC[i], ROWS.out[0], MID, false, 1.5);      // inside Switch 1: input buffer -> output buffer
      }
      line(ctx, S1.x + S1.w, MID, S2.x, MID, s.pause.link, 5);                            // the one cable
      line(ctx, ROWS.p1[0] + BW, MID, ROWS.s2o[0], MID, false, 1.5);                      // inside Switch 2
      line(ctx, S2.x + S2.w, MID, RCV.x, MID, false);

      // switches, ports and buffers
      drawBox(ctx, S1, 'Switch 1', false);
      drawBox(ctx, S2, 'Switch 2', false);
      var portY = [[MID - 100, 'P2'], [MID + 100, 'P3']];
      portY.forEach(function (p) {                                                       // the other ports: no cable from Switch 1
        line(ctx, S2.x - 34, p[0], S2.x, p[0], false, 2.5);
        rr(ctx, S2.x - 15, p[0] - 11, 30, 22, 5);
        ctx.fillStyle = C.mist2; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.line; ctx.stroke();
        ctx.fillStyle = C.muted; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(p[1], S2.x, p[0]);
      });
      ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'right';
      ctx.fillText('other ports,', S2.x - 40, MID - 106); ctx.fillText('no cable', S2.x - 40, MID - 93);
      rr(ctx, S2.x - 15, MID - 11, 30, 22, 5);                                         // P1: the cable
      ctx.fillStyle = s.pause.link ? C.signal : C.ink; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('P1', S2.x, MID);

      var arr = {};
      s.moves.forEach(function (m) { if (s.q[m.to] && f < 1) arr[m.to] = (arr[m.to] || 0) + 1; });
      for (i = 0; i < N; i++) drawRow(ctx, 'in' + i, s.q['in' + i], arr['in' + i], s.pause.s[i], true);
      drawRow(ctx, 'out', s.q.out, arr.out, s.pause.link, false);
      drawRow(ctx, 'p1', s.q.p1, arr.p1, s.pause.link, true);
      drawRow(ctx, 's2o', s.q.s2o, arr.s2o, false, false);

      // senders and receiver
      for (i = 0; i < N; i++) {
        var b = sendRect(i), stopped = s.pause.s[i];
        rr(ctx, b.x, b.y, b.w, b.h, 9);
        ctx.fillStyle = stopped ? C.signalSoft : C.mist; ctx.fill();
        ctx.lineWidth = stopped ? 2.5 : 1.5; ctx.strokeStyle = stopped ? C.signal : C.line; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.font = '700 13px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('Sender ' + (i + 1), b.x + b.w / 2, b.y + 14);
        ctx.font = '600 11px ' + SANS; ctx.fillStyle = stopped ? C.signalDeep : C.muted;
        ctx.fillText(stopped ? 'PAUSED' : (s.run ? 'sending' : 'ready'), b.x + b.w / 2, b.y + 31);
      }
      rr(ctx, RCV.x, MID - RCV.h / 2, RCV.w, RCV.h, 10);
      ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.line; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 13px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('R', RCV.x + RCV.w / 2, MID - 8);
      ctx.font = '600 11px ' + SANS; ctx.fillStyle = C.muted; ctx.fillText('slow', RCV.x + RCV.w / 2, MID + 10);

      // PAUSE arrows: from the full input buffer back to the output buffer (or sender) at the other end of its port
      if (s.pause.link) {
        arrow(ctx, S2.x - 4, MID + 20, S1.x + S1.w + 4, MID + 20, C.signal, 3);
        pill(ctx, 'PAUSE', (S2.x + S1.x + S1.w) / 2, MID + 38);
      }
      for (i = 0; i < N; i++) {
        if (!s.pause.s[i]) continue;
        var sb = sendRect(i);
        arrow(ctx, S1.x - 4, ROWC[i] + 14, sb.x + sb.w + 4, ROWC[i] + 14, C.signal, 2.5);
        pill(ctx, 'PAUSE', (S1.x + sb.x + sb.w) / 2, ROWC[i] - 16);
      }

      // moving packets
      var seen = {};
      s.moves.forEach(function (m) {
        var from, to, atEnd = m.to === 'R';
        if (m.from.charAt(0) === 'S' && m.from.length === 2) { var sx = sendRect(+m.from.charAt(1)); from = [sx.x + sx.w, ROWC[+m.from.charAt(1)]]; }
        else from = cellXY(m.from, 0);
        if (atEnd) to = [RCV.x + 8, MID];
        else {
          var qlen = s.q[m.to].length;
          var n = s.moves.filter(function (x) { return x.to === m.to; }).length;
          seen[m.to] = seen[m.to] || 0;
          to = cellXY(m.to, Math.max(0, qlen - n + seen[m.to]));
          seen[m.to] += 1;
        }
        if (f >= 1 && !atEnd) return;   // already drawn as a filled spot
        var px = from[0] + (to[0] - from[0]) * f, py = from[1] + (to[1] - from[1]) * f;
        ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.fillStyle = C.ink; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      });
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    // ----- UI sync -----
    var lastNote = '';
    function sync() {
      var stopped = state.pause.s.filter(function (x) { return x; }).length;
      pauseNum.textContent = String(state.pauseCount);
      stopNum.textContent = stopped + ' of 4';
      pauseStat.className = 'hol-stat hol-stat-pause' + (state.pause.link || stopped ? ' is-live' : '');
      stopStat.className = 'hol-stat' + (stopped ? ' is-low' : '');
      var msg = STORY[state.note] || STORY.idle;
      if (msg !== lastNote) { lastNote = msg; status.textContent = msg; }
      congest.textContent = state.run ? 'Stop the senders' : 'Congest';
      congest.setAttribute('aria-pressed', state.run ? 'true' : 'false');
      if (playBtn) playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
      speedBtn.textContent = 'Speed: ' + SPEEDS[speedIdx].label;
      var q = state.q;
      cvs.canvas.setAttribute('aria-label', 'Switch 1 input buffers ' + INS.map(function (k) { return q[k].length; }).join(', ') + ' of 10, output buffer ' + q.out.length +
        ', Switch 2 port P1 input buffer ' + q.p1.length + ', output buffer ' + q.s2o.length + '. PAUSE count ' + state.pauseCount + '. Senders paused: ' + stopped + ' of 4.');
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
    resetBtn.addEventListener('click', function () { state = create(); acc = 0; lastNote = ''; sync(); draw(1); });

    sync(); draw(1);

    return {
      getState: function () { return state; },
      destroy: function () { if (dead) return; dead = true; loop.pause(); if (box.parentNode) box.parentNode.removeChild(box); },
    };
  }

  var PauseChain = { create: create, step: step, setRun: setRun, mount: mount, CELLS: CELLS, PAUSE_AT: PAUSE_AT, RESUME_AT: RESUME_AT, SEND_EVERY: SEND_EVERY };
  root.PauseChain = PauseChain;
  if (typeof module !== 'undefined' && module.exports) module.exports = PauseChain;
})(typeof window !== 'undefined' ? window : globalThis);
