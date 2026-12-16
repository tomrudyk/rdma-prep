(function (root) {
  'use strict';

  // Hol: the page 4 toy. Head-of-line blocking across hops, as in the DCQCN paper's victim-flow example (Fig. 4).
  //
  //   H1..H4 (to receiver R) and one innocent flow VS (to receiver VR) all enter switch T1, each on its own port,
  //   so T1 has FIVE input buffers (one per sender) and ONE output buffer toward L1 (the shared link).
  //   T1 -> L1 is one shared link. From L1 the H packets go on to T4 -> R (R is slow: the jam),
  //   the VS packets go on to T2 -> VR (a free path).
  //
  // Every link has an OUTPUT buffer at the device that sends on it and an INPUT buffer at the device that
  // receives from it, 10 spots each. Inside a switch the packet at the head of an input buffer moves to the
  // output buffer of its port, first in first out: if that output buffer is full, the head packet waits and
  // everything behind it waits too (head-of-line blocking). T1's five input buffers take turns.
  // When an INPUT buffer reaches PAUSE_AT it sends a PAUSE to the OUTPUT buffer of the device feeding it
  // (that one link, i.e. that port, and everything on it), and it lets it RESUME at RESUME_AT.
  // The pause therefore walks back one hop at a time: T4's input buffer pauses L1's output buffer to T4,
  // L1's input buffer fills and pauses T1's one output buffer (everything on the shared link, green too),
  // T1's input buffers then fill and each one that is full pauses ITS OWN sender only.
  // The innocent flow gets stuck in line behind the navy packets, and in the end its own sender is paused too.
  //
  // Hol.create() / Hol.step(state) are pure and DOM-free (tests use them). Hol.mount draws them.
  // One tick = every packet moves at most one hop (one buffer to the next).
  //
  // pause flags (each is set by the INPUT buffer named, and stops the OUTPUT buffer or sender named):
  //   s[0..4]: T1 input of H1..H4, VS -> that sender      t1 : L1 input -> T1 output (shared link)
  //   l1: T4 input -> L1 output to T4                      l1v: T2 input -> L1 output to T2

  var CELLS = 10, PAUSE_AT = 8, RESUME_AT = 4;
  var H_EVERY = [1, 2, 2, 3];   // sender Hk sends 1 packet every H_EVERY[k] ticks: they fill their buffers at different speeds
  var V_EVERY = 2;        // the innocent flow sends 1 packet every 2 ticks
  var R_EVERY = 3;        // the receiver R takes 1 packet every 3 ticks: that is the jam
  var LINK_RATE = 2;      // a link moves up to 2 packets per tick, so alone it is not a bottleneck
  var SW_RATE = 3;        // inside a switch, up to 3 packets per tick go from an input to an output buffer
  var V_WINDOW = 12;      // ticks used for the innocent flow's speed
  var PIPE = 7;           // a green packet needs 7 ticks to cross the network; speed is measured after that
  var T1IN = ['t1i0', 't1i1', 't1i2', 't1i3', 't1iv'];            // T1's input buffers: H1, H2, H3, H4, VS
  var SENDER_LABEL = ['H1', 'H2', 'H3', 'H4', 'VS'];
  var KEYS = T1IN.concat(['t1o', 'l1i', 'l1o4', 'l1o2', 't4i', 't4o', 't2i', 't2o']);

  function create() {
    var q = {};
    KEYS.forEach(function (k) { q[k] = []; });
    return { tick: 0, run: false, q: q, rr: 0,
      pause: { s: [false, false, false, false, false], t1: false, l1: false, l1v: false }, pauseCount: 0, order: [],
      delivered: { H: 0, V: 0 }, vHist: [], moves: [], note: 'idle' };
  }

  function copy(s) { return JSON.parse(JSON.stringify(s)); }

  function setRun(s, on) { var n = copy(s); n.run = !!on; return n; }

  function vSpeed(s) {
    if (!s.vHist.length) return 1;
    var h = s.vHist.slice(-V_WINDOW), sum = 0, i;
    for (i = 0; i < h.length; i++) sum += h[i];
    var want = Math.max(1, h.length / V_EVERY);
    return Math.max(0, Math.min(1, sum / want));
  }

  function step(prev) {
    var s = copy(prev), q = s.q, mv = [], i;
    s.tick += 1;

    // Move up to `max` packets from buffer `from` to buffer `to` (first in first out, only if `to` has room).
    function move(from, to, max, route) {
      for (var k = 0; k < max; k++) {
        if (!q[from].length) break;
        var f = q[from][0], dest = route ? route(f) : to;
        if (q[dest].length >= CELLS) break;       // the head packet waits: so does everything behind it
        q[from].shift(); q[dest].push(f);
        mv.push({ f: f, from: from, to: dest });
      }
    }

    // Work from the far end back, so each packet moves one hop per tick.
    // 1. receivers take packets from the last output buffers
    if (s.tick % R_EVERY === 0 && q.t4o.length) { q.t4o.shift(); s.delivered.H += 1; mv.push({ f: 'H', from: 't4o', to: 'R' }); }
    var gotV = 0;
    if (q.t2o.length) { q.t2o.shift(); s.delivered.V += 1; gotV = 1; mv.push({ f: 'V', from: 't2o', to: 'VR' }); }
    if (s.tick > PIPE) { s.vHist.push(gotV); if (s.vHist.length > 60) s.vHist.shift(); }

    // 2. T4 and T2: input buffer -> output buffer
    move('t4i', 't4o', SW_RATE);
    move('t2i', 't2o', SW_RATE);

    // 3. links L1 -> T4 and L1 -> T2: L1's output buffer to T4's / T2's input buffer, unless that output is paused
    if (!s.pause.l1) move('l1o4', 't4i', LINK_RATE);
    if (!s.pause.l1v) move('l1o2', 't2i', LINK_RATE);

    // 4. L1: input buffer -> the output buffer of the right port (H to T4, V to T2), head packet first
    move('l1i', null, SW_RATE, function (f) { return f === 'H' ? 'l1o4' : 'l1o2'; });

    // 5. the shared link T1 -> L1, unless T1's output is paused by L1's input buffer
    if (!s.pause.t1) move('t1o', 'l1i', SW_RATE);

    // 6. T1: the heads of the five input buffers go to the one output buffer, taking turns
    for (var k = 0; k < SW_RATE; k++) {
      if (q.t1o.length >= CELLS) break;
      for (var t = 0; t < T1IN.length; t++) {
        var j = (s.rr + t) % T1IN.length;
        if (q[T1IN[j]].length) {
          var f = q[T1IN[j]].shift(); q.t1o.push(f);
          mv.push({ f: f, from: T1IN[j], to: 't1o' });
          s.rr = (j + 1) % T1IN.length;
          break;
        }
      }
    }

    // 7. senders (a sender that has been told to PAUSE simply waits)
    for (i = 0; i < 4; i++) {
      if (s.run && !s.pause.s[i] && (s.tick + i) % H_EVERY[i] === 0 && q[T1IN[i]].length < CELLS) { q[T1IN[i]].push('H'); mv.push({ f: 'H', from: 'sH' + (i + 1), to: T1IN[i] }); }
    }
    if (!s.pause.s[4] && s.tick % V_EVERY === 0 && q.t1iv.length < CELLS) { q.t1iv.push('V'); mv.push({ f: 'V', from: 'sV', to: 't1iv' }); }

    // 8. each INPUT buffer decides PAUSE / RESUME for the output buffer (or the sender) that feeds it (with a gap, so it does not flicker)
    function decide(len, on, label, set) {
      if (!on && len >= PAUSE_AT) { set(true); s.pauseCount += 1; s.order.push(label + '@' + s.tick); }
      else if (on && len <= RESUME_AT) set(false);
    }
    decide(q.t4i.length, s.pause.l1, 'T4', function (v) { s.pause.l1 = v; });     // T4 pauses L1's output to T4 (H packets only)
    decide(q.l1i.length, s.pause.t1, 'L1', function (v) { s.pause.t1 = v; });     // L1 pauses T1's output on the shared link (everything on it)
    decide(q.t2i.length, s.pause.l1v, 'T2', function (v) { s.pause.l1v = v; });
    for (i = 0; i < 5; i++) {
      (function (ix) { decide(q[T1IN[ix]].length, s.pause.s[ix], SENDER_LABEL[ix], function (v) { s.pause.s[ix] = v; }); })(i);   // T1 pauses that one sender
    }

    s.moves = mv;
    s.note = !s.run ? 'idle'
      : s.pause.s.some(function (x) { return x; }) ? 'senders'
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
  var SPEEDS = [{ key: 'slow', label: 'Slow', sec: 1.2 }, { key: 'normal', label: 'Normal', sec: 0.6 }, { key: 'fast', label: 'Fast', sec: 0.25 }];
  var W = 960, H = 450;
  var CW = 10, GAP = 1;                                   // buffer cell width and gap
  var BW = CELLS * (CW + GAP) + 10;                      // buffer row width
  var RH = 40;                                           // buffer row height
  // switch boxes
  var SWITCH = {
    t1: { x: 98, y: 40, w: 290, h: 342, name: 'T1' },
    l1: { x: 452, y: 110, w: 142, h: 216, name: 'L1' },
    t4: { x: 676, y: 40, w: 142, h: 160, name: 'T4' },
    t2: { x: 676, y: 232, w: 142, h: 160, name: 'T2' },
  };
  var SY = [84, 142, 200, 258, 346];                     // y of the five T1 input rows (and of the five senders)
  var T1MID = 215;                                       // y of T1's one output buffer
  // buffer rows: [x of the left edge, y of the centre, switch, label, is an input buffer]
  var ROW = {
    t1i0: [SWITCH.t1.x + 8, SY[0], 't1', 'in · H1', true], t1i1: [SWITCH.t1.x + 8, SY[1], 't1', 'in · H2', true],
    t1i2: [SWITCH.t1.x + 8, SY[2], 't1', 'in · H3', true], t1i3: [SWITCH.t1.x + 8, SY[3], 't1', 'in · H4', true],
    t1iv: [SWITCH.t1.x + 8, SY[4], 't1', 'in · VS', true],
    t1o: [SWITCH.t1.x + SWITCH.t1.w - BW - 8, T1MID, 't1', 'out · to L1', false],
    l1i: [SWITCH.l1.x + 11, 160, 'l1', 'in · from T1', true],
    l1o4: [SWITCH.l1.x + 11, 224, 'l1', 'out · to T4', false],
    l1o2: [SWITCH.l1.x + 11, 288, 'l1', 'out · to T2', false],
    t4i: [SWITCH.t4.x + 11, 96, 't4', 'in · from L1', true], t4o: [SWITCH.t4.x + 11, 160, 't4', 'out · to R', false],
    t2i: [SWITCH.t2.x + 11, 288, 't2', 'in · from L1', true], t2o: [SWITCH.t2.x + 11, 352, 't2', 'out · to VR', false],
  };
  var NODE = {   // senders and receivers: x, y, w, h
    sH1: [6, SY[0] - 22, 68, 44], sH2: [6, SY[1] - 22, 68, 44], sH3: [6, SY[2] - 22, 68, 44], sH4: [6, SY[3] - 22, 68, 44], sV: [6, SY[4] - 22, 68, 44],
    R: [860, 160 - 28, 94, 56], VR: [860, 352 - 28, 94, 56],
  };
  var SENDER_NODE = ['sH1', 'sH2', 'sH3', 'sH4', 'sV'];
  // which pause flag an input buffer raises, and which one stops an output buffer
  var IN_PAUSE = { t1i0: ['s', 0], t1i1: ['s', 1], t1i2: ['s', 2], t1i3: ['s', 3], t1iv: ['s', 4], l1i: ['t1'], t4i: ['l1'], t2i: ['l1v'] };
  var OUT_PAUSE = { t1o: 't1', l1o4: 'l1', l1o2: 'l1v' };
  function flagOf(s, ref) { return ref.length > 1 ? s.pause[ref[0]][ref[1]] : s.pause[ref[0]]; }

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

  // centre of buffer cell i (0 = the head, at the right-hand end) of a buffer row
  function cellXY(key, i) {
    var r = ROW[key];
    return [r[0] + BW - 5 - (i + 0.5) * (CW + GAP) + GAP / 2, r[1] + 7];
  }
  function rowMid(key) { return ROW[key][1]; }
  function rowL(key) { return ROW[key][0]; }
  function rowR(key) { return ROW[key][0] + BW; }
  function nodeOut(k) { var b = NODE[k]; return [b[0] + b[2], b[1] + b[3] / 2]; }

  var STORY = {
    idle: 'Only the green flow is sending. Its packets go T1, L1, T2, VR and nothing waits. Press Congest.',
    flow: 'The four senders push packets toward R. R is slow, so packets pile up in T4’s output buffer, and then in its input buffer.',
    t4: 'T4’s input buffer is nearly full: it sends a PAUSE to L1’s output buffer on that port. L1’s output buffer to T4 stops and fills, and then L1’s input buffer fills with navy packets, with green ones in the same line.',
    l1: 'L1’s input buffer is nearly full: it sends a PAUSE to T1’s one output buffer, on the shared port. T1 cannot send anything on that port, not even the green packets, so T1’s input buffers start to fill.',
    senders: 'T1 has an input buffer for each sender. Each one that gets full pauses its own sender only. The green flow is stuck behind navy packets, although its own path is free.',
  };

  function mount(container, opts) {
    var o = opts || {};
    var U = ui();
    var motion = !!o.motion;
    var state = create();
    var dead = false, acc = 0;
    var speedIdx = Math.max(0, SPEEDS.map(function (x) { return x.key; }).indexOf(o.speed || 'slow'));

    var box = U.el('div', 'toy hol-toy wide-toy');
    var cvs = U.canvas(W, H, 'Head-of-line blocking over several switches, with an input buffer for each sender at T1 and an input and an output buffer on every link.');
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
      ['hol-key-b', 'Every port has an input buffer (“in”) and an output buffer (“out”) of 10 spots. T1 has an input buffer for each sender. A packet at the head of an input buffer waits if its output buffer is full, and the packets behind it wait too.'],
      ['hol-key-p', 'An orange arrow is a PAUSE. A full input buffer sends it to the output buffer (or the sender) at the other end of that one port, and that side stops. It moves back one hop at a time.']].forEach(function (x) {
      var p = U.el('p', 'legend-line');
      p.appendChild(U.el('span', 'legend-swatch ' + x[0], ''));
      p.appendChild(U.el('span', 'legend-text', x[1]));
      legend.appendChild(p);
    });
    box.appendChild(legend);
    if (!motion) box.appendChild(U.caption('Animation is off: use Step to move one tick.'));
    container.appendChild(box);

    // ----- drawing -----
    function drawSwitch(ctx, sw) {
      rr(ctx, sw.x, sw.y, sw.w, sw.h, 14);
      ctx.fillStyle = C.mist; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 19px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sw.name, sw.x + sw.w / 2, sw.y + 18);
    }

    // one buffer row: its label, 10 cells (the head, next to leave, is on the right), and the PAUSE spot on input buffers
    function drawRow(ctx, key, q, arrivals, s) {
      var r = ROW[key], inRow = r[4];
      var raising = inRow && flagOf(s, IN_PAUSE[key]);          // an input buffer that is sending a PAUSE
      var stopped = !inRow && s.pause[OUT_PAUSE[key]];          // an output buffer that has been told to stop
      var hot = raising || stopped;
      rr(ctx, r[0], r[1] - RH / 2, BW, RH, 7);
      ctx.fillStyle = hot ? C.signalSoft : C.paper; ctx.fill();
      ctx.lineWidth = hot ? 2.5 : 1.2; ctx.strokeStyle = hot ? C.signal : C.line; ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = '700 12px ' + SANS; ctx.fillStyle = hot ? C.signalDeep : C.muted;
      ctx.fillText(r[3] + (stopped ? ' · PAUSED' : ''), r[0] + 6, r[1] - 10);
      var shown = q.length - (arrivals || 0);
      for (var i = 0; i < CELLS; i++) {
        var c = cellXY(key, i);
        rr(ctx, c[0] - CW / 2, c[1] - CW / 2 - 1, CW, CW + 2, 2);
        var f = i < q.length ? q[i] : null;
        if (f && i < shown) { ctx.fillStyle = f === 'V' ? C.ok : C.ink; ctx.fill(); }
        else { ctx.fillStyle = C.mist2; ctx.fill(); }
      }
      if (inRow) {                                            // the PAUSE spot: spot 8
        var pl = cellXY(key, PAUSE_AT - 1);
        ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(pl[0] - (CW + GAP) / 2, r[1] + 1); ctx.lineTo(pl[0] - (CW + GAP) / 2, r[1] + 16); ctx.stroke();
      }
    }

    function node(ctx, key, label, sub, tone, hot) {
      var b = NODE[key];
      rr(ctx, b[0], b[1], b[2], b[3], 9);
      ctx.fillStyle = hot ? C.signalSoft : (tone === 'v' ? C.okSoft : C.mist); ctx.fill();
      ctx.lineWidth = hot ? 2.5 : 1.5; ctx.strokeStyle = hot ? C.signal : (tone === 'v' ? C.ok : C.line); ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 14px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, b[0] + b[2] / 2, b[1] + b[3] / 2 - (sub ? 8 : 0));
      if (sub) { ctx.font = '600 12px ' + SANS; ctx.fillStyle = hot ? C.signalDeep : C.muted; ctx.fillText(sub, b[0] + b[2] / 2, b[1] + b[3] / 2 + 10); }
    }

    function pill(ctx, text, x, y) {
      ctx.font = '700 12px ' + SANS;
      var w = (ctx.measureText ? ctx.measureText(text).width : 36) + 12;
      rr(ctx, x - w / 2, y - 10, w, 20, 10);
      ctx.fillStyle = C.paper; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = C.signal; ctx.stroke();
      ctx.fillStyle = C.signalDeep; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y);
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
      var sw = SWITCH;
      for (i = 0; i < 5; i++) {
        var a = nodeOut(SENDER_NODE[i]);
        lk(a[0], a[1], sw.t1.x, SY[i], s.pause.s[i]);                                  // a sender's own link into T1
        lk(rowR(T1IN[i]), SY[i], rowL('t1o'), T1MID, false, 1.5);                       // inside T1: input buffer -> the one output buffer
      }
      lk(sw.t1.x + sw.t1.w, T1MID, sw.l1.x, rowMid('l1i'), s.pause.t1, 5);             // the shared link: thick
      lk(sw.l1.x + sw.l1.w, rowMid('l1o4'), sw.t4.x, rowMid('t4i'), s.pause.l1);
      lk(sw.l1.x + sw.l1.w, rowMid('l1o2'), sw.t2.x, rowMid('t2i'), s.pause.l1v);
      lk(sw.t4.x + sw.t4.w, rowMid('t4o'), NODE.R[0], rowMid('t4o'), false);
      lk(sw.t2.x + sw.t2.w, rowMid('t2o'), NODE.VR[0], rowMid('t2o'), false);

      // senders and receivers
      for (i = 0; i < 4; i++) node(ctx, SENDER_NODE[i], 'H' + (i + 1), s.pause.s[i] ? 'PAUSED' : (s.run ? 'sending' : 'ready'), 'h', s.pause.s[i]);
      node(ctx, 'sV', 'VS', s.pause.s[4] ? 'PAUSED' : 'sending', 'v', s.pause.s[4]);
      node(ctx, 'R', 'R', 'slow', 'h', false);
      node(ctx, 'VR', 'VR', 'free path', 'v', false);
      ctx.fillStyle = C.ok; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('innocent flow', 40, SY[4] + 36);

      // switches with their buffers (packets that arrive this tick glide in; the rest are drawn in place)
      var arr = {};
      s.moves.forEach(function (m) { if (s.q[m.to] && f < 1) arr[m.to] = (arr[m.to] || 0) + 1; });
      ['t1', 'l1', 't4', 't2'].forEach(function (k) { drawSwitch(ctx, sw[k]); });
      Object.keys(ROW).forEach(function (k) { drawRow(ctx, k, s.q[k], arr[k], s); });

      // PAUSE arrows: from the full input buffer of B back to the output buffer (or the sender) of A, on the same link
      if (s.pause.l1) {
        arrow(ctx, sw.t4.x - 4, rowMid('t4i') + 14, sw.l1.x + sw.l1.w + 4, rowMid('l1o4') + 14, C.signal, 3);
        pill(ctx, 'PAUSE', (sw.t4.x + sw.l1.x + sw.l1.w) / 2, (rowMid('t4i') + rowMid('l1o4')) / 2 + 14);
      }
      if (s.pause.l1v) {
        arrow(ctx, sw.t2.x - 4, rowMid('t2i') - 14, sw.l1.x + sw.l1.w + 4, rowMid('l1o2') - 14, C.signal, 3);
        pill(ctx, 'PAUSE', (sw.t2.x + sw.l1.x + sw.l1.w) / 2, (rowMid('t2i') + rowMid('l1o2')) / 2 - 14);
      }
      if (s.pause.t1) {
        arrow(ctx, sw.l1.x - 4, rowMid('l1i') + 14, sw.t1.x + sw.t1.w + 4, T1MID + 14, C.signal, 3);
        pill(ctx, 'PAUSE', (sw.l1.x + sw.t1.x + sw.t1.w) / 2, (rowMid('l1i') + T1MID) / 2 + 30);
      }
      for (i = 0; i < 5; i++) {
        if (!s.pause.s[i]) continue;
        var nb = NODE[SENDER_NODE[i]];
        arrow(ctx, sw.t1.x - 4, SY[i] + 14, nb[0] + nb[2] + 4, SY[i] + 14, C.signal, 2.5);
        pill(ctx, 'PAUSE', (sw.t1.x + nb[0] + nb[2]) / 2, SY[i] - 16);
      }

      // moving packets
      var seen = {};
      s.moves.forEach(function (m) {
        var from, to, atEnd = (m.to === 'R' || m.to === 'VR');
        if (NODE[m.from]) from = nodeOut(m.from);
        else from = cellXY(m.from, 0);
        if (atEnd) to = [NODE[m.to][0] + 8, rowMid(m.from)];
        else {
          // arriving packets take the spots at the tail of the buffer, one after the other
          var qlen = s.q[m.to].length;
          var n = s.moves.filter(function (x) { return x.to === m.to; }).length;
          seen[m.to] = seen[m.to] || 0;
          to = cellXY(m.to, Math.max(0, qlen - n + seen[m.to]));
          seen[m.to] += 1;
        }
        if (f >= 1 && !atEnd) return;   // already drawn as a filled spot
        var px = from[0] + (to[0] - from[0]) * f, py = from[1] + (to[1] - from[1]) * f;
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
      var anyS = state.pause.s.some(function (x) { return x; });
      pauseStat.className = 'hol-stat hol-stat-pause' + (state.pause.l1 || state.pause.t1 || anyS || state.pause.l1v ? ' is-live' : '');
      speedStat.className = 'hol-stat' + (state.run && vSpeed(state) < 0.5 ? ' is-low' : '');
      var msg = STORY[state.note] || STORY.idle;
      if (state.run && vSpeed(state) >= 0.5 && state.note === 'flow' && state.pauseCount > 0) msg = 'A PAUSE ended and packets move again. Watch whether the green flow keeps up.';
      if (msg !== lastNote) { lastNote = msg; status.textContent = msg; }
      congest.textContent = state.run ? 'Stop the senders' : 'Congest';
      congest.setAttribute('aria-pressed', state.run ? 'true' : 'false');
      if (playBtn) playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
      speedBtn.textContent = 'Speed: ' + SPEEDS[speedIdx].label;
      var q = state.q;
      cvs.canvas.setAttribute('aria-label', 'Head-of-line blocking. Buffers of 10 spots. T1 input buffers: H1 ' + q.t1i0.length + ', H2 ' + q.t1i1.length + ', H3 ' + q.t1i2.length +
        ', H4 ' + q.t1i3.length + ', VS ' + q.t1iv.length + '; T1 out ' + q.t1o.length +
        '; L1 in ' + q.l1i.length + ', out to T4 ' + q.l1o4.length + ', out to T2 ' + q.l1o2.length +
        '; T4 in ' + q.t4i.length + ', out ' + q.t4o.length + '. PAUSE count ' + state.pauseCount + '. Green flow speed ' + Math.round(vSpeed(state) * 100) + ' percent.');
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

  var Hol = { create: create, step: step, setRun: setRun, vSpeed: vSpeed, mount: mount, CELLS: CELLS, PAUSE_AT: PAUSE_AT, RESUME_AT: RESUME_AT, KEYS: KEYS, T1IN: T1IN };
  root.Hol = Hol;
  if (typeof module !== 'undefined' && module.exports) module.exports = Hol;
})(typeof window !== 'undefined' ? window : globalThis);
