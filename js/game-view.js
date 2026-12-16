(function (root) {
  'use strict';

  // GameView: canvas view and controls for the Part 1 packet game (js/game.js).
  // Teaching model, not a measurement.
  //
  //   var v = GameView.mount(container, {config, controls, goal, congest, victim, onEvent, motion})
  //   v.getState()  current Game state;  v.destroy()  stops the loop and removes everything
  //
  // controls: any of 'signal' (slow-down switch), 'warn' (early/middle/late), 'senders' (2/4/6/8).
  // congest:  one "Congest" button starts and stops the flows (flows are idle until pressed).
  // victim:   a fifth lane on its own path; its speed is derived from state.paused.
  // onEvent receives {type:'pause'|'verdict'|'tick'|'setting', state, settings?}.
  // Navy for the network, the warm signal colour only for PAUSE, marked packets and warnings.

  var C = {
    paper: '#ffffff', ink: '#0b1f4b', text: '#1b2745', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2',
    line: '#c9d3e3', signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8',
  };
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var TICK = 1 / 15;          // seconds per game tick at 1x
  var STEP_TICKS = 10;        // one press of Step
  var BAR_WINDOW = 600;       // ticks used for the speed bars (same window as the verdict's fairness)
  var GATE_TICKS = 150;   // about 40 s at Slow, which is the default speed
  var WARN_LABEL = { low: 'Early', mid: 'Middle', high: 'Late' };
  var SPEEDS = [{ key: 'slow', label: 'Slow', v: 0.25 }, { key: 'normal', label: 'Normal', v: 0.6 }, { key: 'fast', label: 'Fast', v: 1.5 }];
  var ROWS_FIXED = 250;       // width of a switch in rows mode apart from the 40 spots of an input buffer
  var FLASH = 1.6;            // seconds a slow-down warning stays on screen (long enough to follow it)

  function game() { return typeof root.Game !== 'undefined' ? root.Game : require('./game.js').Game; }
  function ui() { return typeof root.UI !== 'undefined' ? root.UI : require('./ui.js'); }
  function anim() { return typeof root.Anim !== 'undefined' ? root.Anim : require('./anim.js'); }

  // One value 0..1 per sender: delivered share over the last BAR_WINDOW ticks compared with a fair
  // share (1/n of the link). Equal sharing gives full bars; a starved sender gives a short one.
  function speedBars(s) {
    var n = s && s.senders ? s.senders.length : 0, out = [], i;
    for (i = 0; i < n; i++) out.push(0);
    if (!n || !s.hist || !(s.tick > 0)) return out;
    var len = s.hist.length, valid = Math.min(s.tick, BAR_WINDOW), t, h;
    for (t = s.tick - valid + 1; t <= s.tick; t++) {
      h = s.hist[((t % len) + len) % len];
      if (h >= 0 && h < n) out[h] += 1;
    }
    for (i = 0; i < n; i++) {
      var v = out[i] / valid * n;
      out[i] = isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
    }
    return out;
  }

  function gateReady(g) {
    return !!g && g.togglesOn >= 1 && g.ticks >= GATE_TICKS;
  }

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

  function arrowHead(ctx, x, y, dir, size, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - dir * size, y - size * 0.6);
    ctx.lineTo(x - dir * size, y + size * 0.6);
    ctx.closePath();
    ctx.fill();
  }

  function layout(W, maxLanes, lanes, victim, n, bufs, rows) {
    var narrow = W < 520;
    var sbw = narrow ? 62 : 100;
    var swx = sbw + (narrow ? (bufs ? 76 : 50) : (bufs ? 210 : 150)), sww = narrow ? 86 : 120;
    var rcw = narrow ? 62 : 104, rcx = W - rcw - 4;
    // rows (page 5): the switch shows one input buffer per sender (up to 40 spots each), a meter for all of them
    // together, and the output buffer toward the receiver. It needs a wide drawing.
    var rowsOn = !!rows && !narrow && W >= 780, pitch = 0;
    if (rowsOn) {
      swx = sbw + 100;
      var avail = rcx - swx - 90;
      pitch = Math.max(3, Math.min(9, Math.floor((avail - ROWS_FIXED) / 40)));
      sww = 40 * pitch + ROWS_FIXED;
    }
    var laneMax = narrow ? 34 : 38;
    var top = 40, bottom = 12;
    var H = top + bottom + maxLanes * laneMax;
    var avail = H - top - bottom;
    var laneH = Math.min(laneMax + 8, avail / lanes);
    var y0 = top + (avail - lanes * laneH) / 2;
    // bufs: the senders first meet Switch 1; its one output port feeds Switch 2 (the switch with the buffer)
    var span = swx - (sbw + 4), s1x = sbw + 4 + span * 0.1, s1w = narrow ? 26 : 74;
    return { W: W, H: H, narrow: narrow, sbw: sbw, swx: swx, sww: sww, rcw: rcw, rcx: rcx, laneH: laneH, y0: y0,
      boxH: Math.min(30, laneH - 5), lanes: lanes, n: n, victim: victim, bufs: !!bufs, s1x: s1x, s1w: s1w, rows: rowsOn, pitch: pitch };
  }

  function mount(container, opts) {
    var o = opts || {};
    var G = game(), U = ui();
    var motion = !!o.motion;
    var controls = Array.isArray(o.controls) ? o.controls : [];
    var cfg = o.config && typeof o.config === 'object' ? o.config : {};
    var victim = !!o.victim, congestMode = !!o.congest, bufs = !!o.buffers, rows = !bufs && !victim;   // bufs: label the input buffer and draw data / PAUSE arrows
    var onEvent = typeof o.onEvent === 'function' ? o.onEvent : null;
    var has = function (k) { return controls.indexOf(k) >= 0; };

    var state = G.create(cfg);
    var congesting = !congestMode;      // without a Congest button the flows run from the start
    var speedIdx = Math.max(0, SPEEDS.map(function (x) { return x.key; }).indexOf(o.speed || 'slow')), speed = SPEEDS[speedIdx].v, dead = false, acc = 0, vSpeed = 1, vPhase = 0, vPaused = false;
    var flash = [], lastVerdict = '', lastPauseCount = 0;
    var held = 0;   // page 3: how full Switch 1's output buffer looks (0..1): it holds what it may not send while its port is paused

    function emit(type, extra) {
      if (!onEvent) return;
      try {
        var e = { type: type, state: state };
        if (extra) e.settings = extra;
        onEvent(e);
      } catch (err) { if (root.console) root.console.error(err); }
    }
    function setRates(v) {
      state.senders.forEach(function (x) { x.rate = v; });
    }
    // A fresh run: every sender back at full speed, counters at zero. Used whenever a setting changes,
    // so the new setting is judged on its own and not on what the old one left in the queue.
    function restart() {
      state = G.create(state.config);
      flash = []; lastPauseCount = 0; lastVerdict = ''; vSpeed = 1; vPhase = 0; vPaused = false; held = 0;
      if (congestMode) setRates(congesting ? 1 : 0);
      shown.count = -1; shown.msg = ''; shown.desc = '';
    }
    function settings() {
      return { signal: !!state.config.signal, warn: state.config.warn, senders: state.config.senders };
    }
    if (congestMode) setRates(0);

    // ----- DOM -----
    var box = U.el('div', 'toy game-toy' + (rows ? ' wide-toy' : ''));
    if (o.goal) {
      var goal = U.el('p', 'game-goal');
      goal.appendChild(U.el('span', 'game-goal-tag', 'Goal'));
      goal.appendChild(root.document.createTextNode(' ' + o.goal));
      box.appendChild(goal);
    }
    var stage = U.el('div', 'game-stage');
    var cv = root.document.createElement('canvas');
    cv.className = 'toy-canvas game-canvas';
    cv.setAttribute('role', 'img');
    stage.appendChild(cv);
    box.appendChild(stage);
    var ctx = cv.getContext ? cv.getContext('2d') : null;

    var stats = U.el('div', 'game-stats');
    var pauseStat = U.el('p', 'game-pause');
    var pauseLabel = U.el('span', 'game-pause-label', 'PAUSE count');
    var pauseNum = U.el('span', 'game-pause-num', '0');
    pauseStat.appendChild(pauseLabel); pauseStat.appendChild(pauseNum);
    var verdictEl = U.el('p', 'game-verdict', '');
    verdictEl.setAttribute('role', 'status');
    stats.appendChild(pauseStat); stats.appendChild(verdictEl);
    box.appendChild(stats);

    function btn(text, cls) {
      var b = U.el('button', 'toy-btn' + (cls ? ' ' + cls : ''), text);
      b.type = 'button';
      return b;
    }
    function group(label, cls) {
      var g = U.el('div', 'ctl ' + (cls || ''));
      var id = 'ctl-' + Math.random().toString(36).slice(2, 8);
      var l = U.el('span', 'ctl-label', label);
      l.id = id;
      g.setAttribute('role', 'group');
      g.setAttribute('aria-labelledby', id);
      g.appendChild(l);
      var row = U.el('div', 'ctl-row');
      g.appendChild(row);
      return { g: g, row: row };
    }

    var settingsBox = U.el('div', 'game-settings');
    var congestBtn = null, signalBtn = null, signalStateEl = null, warnBtns = {}, sendBtns = {}, warnGroup = null, warnHint = null;

    if (congestMode) {
      congestBtn = btn('Congest', 'toy-btn-primary game-congest');
      congestBtn.setAttribute('aria-pressed', 'false');
      congestBtn.addEventListener('click', function () {
        congesting = !congesting;
        setRates(congesting ? 1 : 0);
        syncControls(); update();
      });
      settingsBox.appendChild(congestBtn);
    }
    if (has('signal')) {
      var gs = group('Slow-down signal', 'ctl-signal');
      signalBtn = btn('', 'game-signal');
      signalBtn.appendChild(U.el('span', 'game-signal-label', 'Slow-down signal'));
      signalStateEl = U.el('span', 'game-signal-state', 'OFF');
      signalStateEl.setAttribute('aria-hidden', 'true');
      signalBtn.appendChild(signalStateEl);
      signalBtn.addEventListener('click', function () {
        var on = !state.config.signal;
        state = G.setConfig(state, { signal: on });
        restart();
        changed();
      });
      gs.row.appendChild(signalBtn);
      settingsBox.appendChild(gs.g);
    }
    if (has('warn')) {
      var gw = group('Send the warning', 'ctl-warn');
      ['low', 'mid', 'high'].forEach(function (k) {
        var b = btn(WARN_LABEL[k], 'game-opt');
        b.addEventListener('click', function () {
          if (!state.config.signal) return;   // the warning level only exists while the signal is on
          state = G.setConfig(state, { warn: k });
          restart();
          changed();
        });
        warnBtns[k] = b; gw.row.appendChild(b);
      });
      warnGroup = gw.g;
      warnHint = U.el('span', 'ctl-hint', 'Turn the slow-down signal on first');
      gw.g.appendChild(warnHint);
      settingsBox.appendChild(gw.g);
    }
    if (has('senders')) {
      var gn = group('Senders', 'ctl-senders');
      [2, 4, 6, 8].forEach(function (k) {
        var b = btn(String(k), 'game-opt');
        b.addEventListener('click', function () {
          state = G.setConfig(state, { senders: k });
          restart();
          if (congestMode && !congesting) setRates(0);
          changed();
        });
        sendBtns[k] = b; gn.row.appendChild(b);
      });
      settingsBox.appendChild(gn.g);
    }
    if (settingsBox.children.length) box.appendChild(settingsBox);

    var runRow = U.el('div', 'toy-row game-run');
    var playBtn = btn('Pause');
    var stepBtn = btn('Step');
    var speedBtn = btn('Speed: Normal');
    runRow.appendChild(playBtn); runRow.appendChild(stepBtn); runRow.appendChild(speedBtn);
    box.appendChild(runRow);

    if (!motion) box.appendChild(U.caption('Animation is off: use Play or Step.'));
    var legend = U.el('div', 'game-legend');
    var barKey = U.el('p', 'legend-line');
    barKey.appendChild(U.el('span', 'legend-swatch legend-bar', ''));
    barKey.appendChild(U.el('span', 'legend-text', victim
      ? 'The bar in each sender box is its speed: full bar = running at full speed, short bar = held back.'
      : 'The bar in each sender box is its speed: full bar = it gets its fair share of the link, short bar = it is held back.'));
    legend.appendChild(barKey);
    if (bufs) {
      var portKey = U.el('p', 'legend-line');
      portKey.appendChild(U.el('span', 'legend-swatch legend-port', ''));
      portKey.appendChild(U.el('span', 'legend-text', 'All four senders send into Switch 1, which sends everything over one cable: out of its output buffer, into the input buffer of port P1 on Switch 2. Switch 2 has other ports too (P2, P3), but no cable from Switch 1 reaches them. When Switch 2\u2019s input buffer fills, it sends PAUSE back to Switch 1\u2019s output buffer on that cable, so all four flows stop together. (Then Switch 1\u2019s output buffer fills and Switch 1 has to pause the senders. Page 4 shows that part.)'));
      legend.appendChild(portKey);
    }
    if (rows) {
      var bufKey = U.el('p', 'legend-line');
      bufKey.appendChild(U.el('span', 'legend-swatch legend-port', ''));
      bufKey.appendChild(U.el('span', 'legend-text', 'Each sender has its own input buffer in the switch (a row of up to 40 spots). The bar next to them adds them up: PAUSE is sent when they together pass the PAUSE line, and then every sender stops. The output buffer is the port toward the receiver: it sends one packet per tick, and the packets that leave marked are orange.'));
      legend.appendChild(bufKey);
    }
    if (has('signal')) {
      var warnKey = U.el('p', 'legend-line');
      warnKey.appendChild(U.el('span', 'legend-swatch legend-warn', ''));
      warnKey.appendChild(U.el('span', 'legend-text', 'Slow-down signal on: the switch marks packets (orange dots) once its queue passes the warn line. The sender that sent them gets a \u201cSlow down!\u201d warning and halves its speed. The more a sender sends, the more of its packets are marked.'));
      legend.appendChild(warnKey);
    }
    box.appendChild(legend);
    container.appendChild(box);

    // ----- sizing -----
    var L = null;
    function lanesCount() { return state.senders.length + (victim ? 1 : 0); }
    function maxLanes() { return has('senders') ? 8 + (victim ? 1 : 0) : lanesCount(); }
    function size() {
      var w = 640;
      try {
        var r = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
        if (r && r.width > 0) w = r.width;
      } catch (e) { /* keep the default */ }
      w = Math.max(300, Math.min(rows ? 1100 : 720, Math.floor(w)));
      var next = layout(w, maxLanes(), lanesCount(), victim, state.senders.length, bufs, rows);
      var dpr = Math.max(1, Math.min(3, root.devicePixelRatio || 1));
      var same = L && L.W === next.W && L.H === next.H;
      L = next;
      if (!same) {
        cv.width = Math.round(L.W * dpr);
        cv.height = Math.round(L.H * dpr);
        cv.style.width = L.W + 'px';
        cv.style.height = L.H + 'px';
        cv.style.maxWidth = '100%';
        if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
    function onResize() { if (!dead) { size(); draw(0); } }
    if (root.addEventListener) root.addEventListener('resize', onResize);

    // ----- drawing -----
    function laneY(i) { return L.y0 + (i + 0.5) * L.laneH; }

    // ----- the switch in rows mode (page 5) -----
    // Honest mapping from the game state: game.js keeps one counter per sender in the switch (senders[i].q), so each
    // sender gets its own INPUT buffer row; the PAUSE level and the warn level apply to all of them together (the meter).
    // The game has no second queue: the receiver link takes one packet per tick. The OUTPUT buffer shows the packets that
    // have just left toward the receiver (at most two), orange if they carry the ECN mark.
    function drawRowsSwitch(s, n, yTop, yBot, cyMid) {
      var p = L.pitch, cell = p - 1, i, j, mw, mx, my, mh;
      var bx = L.swx, by = yTop - 6, bw = L.sww, bh = yBot - yTop + 12;
      var rowH = Math.max(10, Math.min(22, L.laneH - 8));
      var rowX = bx + 46, rowW = 40 * p + 4;
      rr(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = C.paper; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = s.paused ? C.signal : C.ink; ctx.stroke();
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillStyle = C.ink; ctx.font = '700 15px ' + SANS;
      ctx.fillText('Switch', bx + 4, by - 12);
      ctx.fillStyle = C.muted; ctx.font = '600 12px ' + SANS;
      ctx.fillText('input buffer of each sender', rowX + 48, by - 12);
      for (i = 0; i < n; i++) {
        var ly = laneY(i), sd = s.senders[i], q = Math.max(0, Math.min(40, sd.q || 0)), qm = Math.max(0, Math.min(q, sd.qm || 0));
        ctx.fillStyle = C.muted; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'left';
        ctx.fillText('in ' + (i + 1), bx + 10, ly);
        rr(ctx, rowX, ly - rowH / 2, rowW, rowH, 4);
        ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = C.line; ctx.stroke();
        for (j = 0; j < 40; j++) {
          var cx = rowX + rowW - 2 - (j + 1) * p + 1;        // spot 0 is the head, at the right-hand end
          ctx.fillStyle = j < q ? (j < qm ? C.signal : C.ink) : C.mist2;
          ctx.fillRect(cx, ly - rowH / 2 + 3, cell, rowH - 6);
        }
      }
      // all the input buffers together: the PAUSE level and the warn level are measured on this
      mw = 30; mx = rowX + rowW + 16; my = by + 26; mh = Math.max(40, bh - 40);
      ctx.fillStyle = C.muted; ctx.font = '600 12px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('all inputs', mx + mw / 2, by + 12);
      var fillFrac = s.capacity > 0 ? Math.max(0, Math.min(1, s.queue / s.capacity)) : 0;
      ctx.fillStyle = C.mist2; rr(ctx, mx, my, mw, mh, 5); ctx.fill();
      if (fillFrac > 0) {
        ctx.fillStyle = (s.paused || fillFrac * 100 >= s.config.pausePct - 10) ? C.signal : C.ink;
        rr(ctx, mx, my + mh * (1 - fillFrac), mw, mh * fillFrac, 5); ctx.fill();
      }
      var ly2 = my + mh * (1 - s.config.pausePct / 100);
      ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 2;
      if (ctx.setLineDash) ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(mx - 6, ly2); ctx.lineTo(mx + mw + 6, ly2); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      ctx.fillStyle = C.signalDeep; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'left';
      ctx.fillText('PAUSE', mx + mw + 9, ly2);
      if (s.config.signal) {
        var wy = my + mh * (1 - { low: 0.2, mid: 0.4, high: 0.7 }[s.config.warn]);
        ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
        if (ctx.setLineDash) ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(mx - 6, wy); ctx.lineTo(mx + mw + 6, wy); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        ctx.fillStyle = C.ink; ctx.font = '600 12px ' + SANS; ctx.fillText('warn', mx + mw + 9, wy);
      }
      // the output buffer toward the receiver
      var ox = mx + mw + 76, oy = cyMid - 15;
      ctx.fillStyle = C.muted; ctx.font = '700 12px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('out · to receiver', ox + 30, oy - 12);
      rr(ctx, ox, oy, 60, 30, 6);
      ctx.fillStyle = C.paper; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = C.line; ctx.stroke();
      var slot = [null, null, null];
      s.packets.forEach(function (pk) { if (pk.leg === 'out' && pk.age >= 0 && pk.age < 3) slot[pk.age] = pk; });
      for (j = 0; j < 3; j++) {
        rr(ctx, ox + 5 + j * 18, oy + 5, 14, 20, 3);
        ctx.fillStyle = slot[j] ? (slot[j].marked ? C.signal : C.ink) : C.mist2; ctx.fill();
      }
      ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('1 packet per tick', ox + 30, oy + 44);
      if (s.config.signal) { ctx.fillStyle = C.signalDeep; ctx.fillText('orange = ECN-marked', ox + 30, oy + 58); }
      ctx.textAlign = 'start';
    }

    function draw(frac) {
      if (dead || !ctx) return;
      if (!L) size();
      var s = state, n = s.senders.length, i, W = L.W;
      var bars = speedBars(s);
      var f = Math.max(0, Math.min(1, frac || 0));
      var narrow = L.narrow;
      var yTop = L.y0 + 2, yBot = L.y0 + n * L.laneH - 2;
      var cyMid = (yTop + yBot) / 2;
      ctx.clearRect(0, 0, W, L.H);
      ctx.textBaseline = 'middle';

      // links
      var sx1 = L.sbw + 4, sx2 = L.swx;
      for (i = 0; i < n; i++) {
        ctx.strokeStyle = s.paused ? C.signal : C.line;
        ctx.lineWidth = 2.5;
        if (ctx.setLineDash) ctx.setLineDash(s.paused ? [3, 6] : []);
        ctx.beginPath(); ctx.moveTo(sx1, laneY(i)); ctx.lineTo(bufs ? L.s1x : sx2, laneY(i)); ctx.stroke();
      }
      if (ctx.setLineDash) ctx.setLineDash([]);
      var ox1 = L.swx + L.sww, ox2 = L.rcx;
      ctx.strokeStyle = C.line; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(ox1, cyMid); ctx.lineTo(ox2, cyMid); ctx.stroke();
      if (bufs) {
        // Switch 1 collects the four flows and sends them out of ONE port to Switch 2.
        var mx1 = L.s1x + L.s1w, mx2 = L.swx;
        var s1h = yBot - yTop + 12;
        rr(ctx, L.s1x, yTop - 6, L.s1w, s1h, 10);
        ctx.fillStyle = s.paused ? C.signalSoft : C.paper; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = s.paused ? C.signal : C.ink; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.font = '700 ' + (narrow ? 11 : 13) + 'px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText(narrow ? 'S1' : 'Switch 1', L.s1x + L.s1w / 2, yTop - 17);
        // Switch 1's output buffer for the one port that feeds Switch 2: it holds what it may not send while paused
        var ow = narrow ? 8 : 16, ox = L.s1x + L.s1w - ow - (narrow ? 3 : 6), oy = yTop + 6, oh = yBot - yTop - 12;
        ctx.fillStyle = C.mist2; rr(ctx, ox, oy, ow, oh, 4); ctx.fill();
        if (held > 0.02) { ctx.fillStyle = s.paused ? C.signal : C.ink; rr(ctx, ox, oy + oh * (1 - held), ow, oh * held, 4); ctx.fill(); }
        ctx.strokeStyle = C.line; ctx.lineWidth = 1.5; rr(ctx, ox, oy, ow, oh, 4); ctx.stroke();
        ctx.fillStyle = C.muted; ctx.font = '600 ' + (narrow ? 9 : 11) + 'px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText('out', ox + ow / 2, yBot + (narrow ? 12 : 14));
        // the single link out of Switch 1: thick, because all four flows share it
        ctx.strokeStyle = s.paused ? C.signal : C.line; ctx.lineWidth = 5;
        if (ctx.setLineDash) ctx.setLineDash(s.paused ? [4, 6] : []);
        ctx.beginPath(); ctx.moveTo(mx1, cyMid); ctx.lineTo(mx2, cyMid); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        arrowHead(ctx, mx1 + (mx2 - mx1) * 0.62, cyMid, 1, 7, C.muted);
        if (s.paused) { ctx.strokeStyle = C.signal; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(mx2, cyMid - 11); ctx.lineTo(mx1 + 6, cyMid - 11); ctx.stroke(); arrowHead(ctx, mx1 + 2, cyMid - 11, -1, 8, C.signal); }
        if (!narrow) {
          ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS;
          ctx.fillText('one cable, one port', (mx1 + mx2) / 2, cyMid + 22);
          if (s.paused) { ctx.fillStyle = C.signalDeep; ctx.font = '700 11px ' + SANS; ctx.fillText('PAUSE', (mx1 + mx2) / 2, cyMid - 24); }
        }
        arrowHead(ctx, ox1 + (ox2 - ox1) * 0.6, cyMid, 1, 6, C.muted);
        if (!narrow) {
          ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'center';
          ctx.fillText('data', (ox1 + ox2) / 2, cyMid - 12);
        }
      }

      // slow-down warnings going back, one per warned sender: the arrow travels from the switch to that
      // sender along its own lane, so it is clear WHICH sender was told to slow down
      for (i = 0; i < n; i++) {
        var fl = flash[i] || 0;
        if (fl > 0) {
          var yy = laneY(i) + 5, prog = Math.min(1, Math.max(0, 1 - fl / FLASH));
          var hx = sx2 - 4 - (sx2 - 4 - (sx1 + 6)) * Math.min(1, prog / 0.7);   // arrives at 70% of its life
          ctx.globalAlpha = Math.min(1, fl / 0.35);
          ctx.strokeStyle = C.signal; ctx.lineWidth = 2;
          if (ctx.setLineDash) ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(sx2 - 4, yy); ctx.lineTo(hx, yy);
          if (prog < 0.25) { ctx.moveTo(L.rcx, cyMid + (narrow ? 14 : 18)); ctx.lineTo(ox1 + 4, cyMid + (narrow ? 14 : 18)); }
          ctx.stroke();
          if (ctx.setLineDash) ctx.setLineDash([]);
          arrowHead(ctx, hx - 2, yy, -1, 7, C.signal);
          if (prog >= 0.7) {
            ctx.fillStyle = C.signalDeep; ctx.font = '700 ' + (narrow ? 10 : 11) + 'px ' + SANS; ctx.textAlign = 'left';
            ctx.fillText(narrow ? 'Slow!' : 'Slow down!', sx1 + 10, yy + 9);
          }
          ctx.globalAlpha = 1;
        }
      }

      // senders
      for (i = 0; i < n; i++) {
        var by = laneY(i) - L.boxH / 2;
        var warned = (flash[i] || 0) > 0;
        var hot = s.paused || warned;
        rr(ctx, 4, by, L.sbw, L.boxH, 7);
        ctx.fillStyle = hot ? C.signalSoft : C.mist; ctx.fill();
        ctx.lineWidth = warned ? 2.5 : 1.5; ctx.strokeStyle = hot ? C.signal : C.line; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.font = '700 ' + (narrow ? 11 : 12) + 'px ' + SANS; ctx.textAlign = 'left';
        ctx.fillText(narrow ? 'S' + (i + 1) : 'Sender ' + (i + 1), 10, by + 9);
        if (!narrow) {
          ctx.fillStyle = hot ? C.signalDeep : C.muted; ctx.font = '700 11px ' + SANS; ctx.textAlign = 'right';
          ctx.fillText(Math.round(bars[i] * 100) + '%', L.sbw - 2, by + 9);
          ctx.textAlign = 'left';
        }
        var bw = L.sbw - 12, bx = 10, bby = by + L.boxH - 9;
        ctx.fillStyle = C.mist2; rr(ctx, bx, bby, bw, 5, 2.5); ctx.fill();
        if (bars[i] > 0.02) { ctx.fillStyle = hot ? C.signal : C.ink; rr(ctx, bx, bby, Math.max(5, bw * bars[i]), 5, 2.5); ctx.fill(); }
      }

      // switch with its buffers
      var mw, mx, my, mh;
      if (L.rows) drawRowsSwitch(s, n, yTop, yBot, cyMid);
      else {
        var swBot = victim ? laneY(n) + L.boxH / 2 + 4 : yBot + 6;
        rr(ctx, L.swx, yTop - 6, L.sww, swBot - yTop + 6, 12);
        ctx.fillStyle = C.paper; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = s.paused ? C.signal : C.ink; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.font = '700 ' + (narrow ? 12 : 14) + 'px ' + SANS; ctx.textAlign = 'center';
        var mBot = victim ? laneY(n) + L.boxH / 2 : yBot;   // with an innocent flow, the buffer column reaches its lane too
        var mh = Math.max(30, mBot - yTop - 52);
        var mw = narrow ? 24 : 34, mx = narrow ? L.swx + (L.sww - mw) / 2 : L.swx + 14, my = yTop + 22;
        ctx.fillText(bufs ? (narrow ? 'S2' : 'Switch 2') : 'Switch', L.swx + L.sww / 2, yTop + 8);
        var fillFrac = s.capacity > 0 ? Math.max(0, Math.min(1, s.queue / s.capacity)) : 0;
        ctx.fillStyle = C.mist2; rr(ctx, mx, my, mw, mh, 5); ctx.fill();
        if (fillFrac > 0) {
          ctx.fillStyle = (s.paused || fillFrac * 100 >= s.config.pausePct - 10) ? C.signal : C.ink;
          rr(ctx, mx, my + mh * (1 - fillFrac), mw, mh * fillFrac, 5); ctx.fill();
        }
        var ly = my + mh * (1 - s.config.pausePct / 100);
        ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 2;
        if (ctx.setLineDash) ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(mx - 6, ly); ctx.lineTo(mx + mw + 6, ly); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        if (!narrow) {
          ctx.fillStyle = C.signalDeep; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'left';
          ctx.fillText('PAUSE', mx + mw + 9, ly);
        }
        ctx.fillStyle = C.muted; ctx.font = '600 ' + (narrow ? 10 : 11) + 'px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText(bufs ? (narrow ? 'input' : 'input buffer') : (narrow ? 'input' : 'input buffers'), mx + mw / 2, my + mh + 10);
        if (s.config.signal) {
          var wy = my + mh * (1 - { low: 0.2, mid: 0.4, high: 0.7 }[s.config.warn]);
          ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
          if (ctx.setLineDash) ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(mx - 6, wy); ctx.lineTo(mx + mw + 6, wy); ctx.stroke();
          if (ctx.setLineDash) ctx.setLineDash([]);
          if (!narrow) { ctx.fillStyle = C.ink; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'left'; ctx.fillText('warn', mx + mw + 9, wy); }
        }
      }

      // Switch 2's ports, drawn on top of its edge: P1 is the one cable from Switch 1. The other ports
      // have no cable from Switch 1, so a PAUSE to P1 does not touch them.
      if (bufs) {
        var pw2 = narrow ? 20 : 26, mxp = L.swx;
        var portAt = function (y, label, used) {
          if (!used) {
            ctx.strokeStyle = C.line; ctx.lineWidth = 2.5;
            if (ctx.setLineDash) ctx.setLineDash([3, 4]);
            ctx.beginPath(); ctx.moveTo(mxp - pw2 / 2, y); ctx.lineTo(mxp - pw2 / 2 - (narrow ? 8 : 20), y); ctx.stroke();
            if (ctx.setLineDash) ctx.setLineDash([]);
          }
          rr(ctx, mxp - pw2 / 2, y - 10, pw2, 20, 5);
          ctx.fillStyle = used ? (s.paused ? C.signal : C.ink) : C.mist2; ctx.fill();
          ctx.lineWidth = 1.5; ctx.strokeStyle = used ? '#fff' : C.line; ctx.stroke();
          ctx.fillStyle = used ? '#fff' : C.muted; ctx.font = '700 ' + (narrow ? 10 : 12) + 'px ' + SANS; ctx.textAlign = 'center';
          ctx.fillText(label, mxp, y);
        };
        var gap = Math.max(34, (yBot - yTop) / 2 - 14);
        portAt(cyMid, 'P1', true);
        portAt(cyMid - gap, 'P2', false);
        portAt(cyMid + gap, 'P3', false);
        if (!narrow) {
          ctx.fillStyle = C.muted; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'right';
          ctx.fillText('other ports, no cable', mxp - pw2 / 2 - 24, cyMid - gap - 14);
        }
      }

      // receiver
      var rh = Math.min(64, Math.max(40, yBot - yTop));
      rr(ctx, L.rcx, cyMid - rh / 2, L.rcw, rh, 10);
      ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.line; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 ' + (narrow ? 11 : 13) + 'px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText(narrow ? 'Recv' : 'Receiver', L.rcx + L.rcw / 2, cyMid);

      // packets (interpolated between ticks while running)
      var span1 = sx2 - sx1 - 6, span2 = ox2 - ox1;
      for (i = 0; i < s.packets.length; i++) {
        var p = s.packets[i];
        if (p.from >= n) continue;
        var px, py, col = C.ink, rad = narrow ? 3.5 : 4.5;
        if (p.leg === 'in' && bufs) {
          // sender -> Switch 1 -> (one port) -> Switch 2: a path with three parts
          var db = p.from === 0 ? 1 : 2;
          var tb = Math.min(1, Math.max(0, p.pos + (motion ? f / db : 0)));
          var ly = laneY(p.from), my = cyMid + (p.from - (n - 1) / 2) * (narrow ? 2 : 2.5);
          var l1 = L.s1x - (sx1 + 3), l2 = L.s1w, l3 = L.swx - (L.s1x + L.s1w) - 6, tot = l1 + l2 + l3, dd = tb * tot;
          if (dd <= l1) { px = sx1 + 3 + dd; py = ly; }
          else if (dd <= l1 + l2) { var u = (dd - l1) / l2; px = L.s1x + l2 * u; py = ly + (my - ly) * u; }
          else { px = L.s1x + l2 + (dd - l1 - l2); py = my; }
        } else if (p.leg === 'in') {
          var d = p.from === 0 ? 1 : 2;
          var t = Math.min(1, Math.max(0, p.pos + (motion ? f / d : 0)));
          px = sx1 + 3 + span1 * t; py = laneY(p.from);
        } else {
          var t2 = Math.min(1, Math.max(0, p.pos + (motion ? f / 2 : 0)));
          px = ox1 + span2 * t2; py = cyMid + (p.from - (n - 1) / 2) * (narrow ? 2 : 2.5);
          if (p.marked) col = C.signal;
        }
        ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fillStyle = col; ctx.fill();
      }

      // the victim lane: its own path, no jam, but it still stops when the port pauses
      if (victim) {
        var vy = laneY(n), vbh = L.boxH;
        var stopped = vPaused;
        ctx.strokeStyle = stopped ? C.signal : C.line; ctx.lineWidth = 2.5;
        if (ctx.setLineDash) ctx.setLineDash(stopped ? [3, 6] : []);
        ctx.beginPath(); ctx.moveTo(sx1, vy); ctx.lineTo(sx2, vy);
        ctx.moveTo(ox1, vy); ctx.lineTo(L.rcx, vy); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        for (var k = 0; k < 4; k++) {
          var tt = ((vPhase + k * 0.25) % 1);
          if (vSpeed < 0.05) break;
          ctx.beginPath(); ctx.arc(sx1 + 4 + (L.rcx - sx1 - 8) * tt, vy, narrow ? 3.5 : 4.5, 0, Math.PI * 2);
          ctx.fillStyle = C.ink; ctx.fill();
        }
        rr(ctx, 4, vy - vbh / 2, L.sbw, vbh, 7);
        ctx.fillStyle = stopped ? C.signalSoft : C.mist; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = stopped ? C.signal : C.line; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.font = '700 ' + (narrow ? 11 : 12) + 'px ' + SANS; ctx.textAlign = 'left';
        ctx.fillText(narrow ? 'Victim' : 'Innocent flow', 10, vy - vbh / 2 + 9);
        var vbw = L.sbw - 12, vby = vy - vbh / 2 + vbh - 9;
        ctx.fillStyle = C.mist2; rr(ctx, 10, vby, vbw, 5, 2.5); ctx.fill();
        if (vSpeed > 0.02) { ctx.fillStyle = stopped ? C.signal : C.ink; rr(ctx, 10, vby, Math.max(5, vbw * vSpeed), 5, 2.5); ctx.fill(); }
        rr(ctx, L.rcx, vy - vbh / 2, L.rcw, vbh, 8);
        ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.line; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.font = '700 ' + (narrow ? 11 : 12) + 'px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText(narrow ? 'Recv 2' : 'Receiver 2', L.rcx + L.rcw / 2, vy);
        ctx.fillStyle = C.muted; ctx.font = '600 ' + (narrow ? 10 : 11) + 'px ' + SANS;
        ctx.fillText(narrow ? 'own path' : 'no jam here', (ox1 + L.rcx) / 2, vy - (narrow ? 10 : 12));
      }

      // the innocent flow's packets sit in the same buffer column as the other senders'
      if (victim && !narrow) {
        ctx.fillStyle = C.ink; ctx.font = '600 11px ' + SANS; ctx.textAlign = 'left';
        ctx.fillText('same buffer', mx + mw + 9, laneY(n));
      }

      // PAUSE sign
      if (s.paused) {
        var pw = narrow ? 70 : 84, pxx = L.rows ? (L.sbw + L.swx) / 2 - pw / 2 : L.swx + L.sww / 2 - pw / 2;
        if (L.rows) for (i = 0; i < n; i++) {          // PAUSE goes from the full input buffers back to every sender
          ctx.strokeStyle = C.signal; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(L.swx - 2, laneY(i) - 9); ctx.lineTo(L.sbw + 14, laneY(i) - 9); ctx.stroke();
          arrowHead(ctx, L.sbw + 8, laneY(i) - 9, -1, 8, C.signal);
        }
        rr(ctx, pxx, 4, pw, 26, 13);
        ctx.fillStyle = C.signal; ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '700 ' + (narrow ? 13 : 15) + 'px ' + SANS; ctx.textAlign = 'center';
        ctx.fillText('PAUSE', pxx + pw / 2, 18);
        if (victim && vPaused) {
          ctx.fillStyle = C.signalDeep; ctx.font = '700 ' + (narrow ? 11 : 12) + 'px ' + SANS;
          ctx.fillText('stopped too', (ox1 + L.rcx) / 2, laneY(n) + (narrow ? 12 : 14));
        }
      }
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    function describeState() {
      var s = state;
      return 'Packet game: ' + s.senders.length + ' senders send through one switch to a receiver. ' +
        (s.paused ? 'The switch is saying PAUSE. ' : 'The switch is not pausing. ') +
        'PAUSE count ' + s.pauseCount + '.' +
        (victim ? ' An innocent flow on its own path is ' + (vPaused ? 'stopped.' : 'running.') : '');
    }

    // ----- controls state -----
    function syncControls() {
      if (signalBtn) {
        var on = !!state.config.signal;
        signalStateEl.textContent = on ? 'ON' : 'OFF';
        signalBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      Object.keys(warnBtns).forEach(function (k) {
        warnBtns[k].setAttribute('aria-pressed', state.config.warn === k ? 'true' : 'false');
        warnBtns[k].disabled = !state.config.signal;
      });
      if (warnGroup) warnGroup.className = 'ctl ctl-warn' + (state.config.signal ? '' : ' is-off');
      if (warnHint) warnHint.hidden = !!state.config.signal;
      Object.keys(sendBtns).forEach(function (k) { sendBtns[k].setAttribute('aria-pressed', state.config.senders === Number(k) ? 'true' : 'false'); });
      if (congestBtn) {
        congestBtn.textContent = congesting ? 'Stop the flows' : 'Congest';
        congestBtn.setAttribute('aria-pressed', congesting ? 'true' : 'false');
      }
      playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
      speedBtn.textContent = 'Speed: ' + SPEEDS[speedIdx].label;
    }
    function changed() {
      flash = [];
      size(); syncControls(); update(); draw(0);
      emit('setting', settings());
      settingsAttr();
    }
    function settingsAttr() { box.setAttribute('data-settings', JSON.stringify(settings())); }

    var shown = { count: -1, msg: '', desc: '' };
    function update() {
      if (state.pauseCount !== shown.count) {
        shown.count = state.pauseCount;
        pauseNum.textContent = String(state.pauseCount);
      }
      pauseStat.className = 'game-pause' + (state.paused ? ' is-live' : '');
      var v = G.verdict(state);
      var msg = congestMode && !congesting && state.pauseCount === 0 && state.tick > -1 && allIdle()
        ? 'Press Congest to start the flows.' : v.message;
      if (msg !== shown.msg) { shown.msg = msg; verdictEl.textContent = msg; }
      var key = v.pauseFree + '|' + v.fair;
      if (key !== lastVerdict) { lastVerdict = key; emit('verdict', null); }
      var d = describeState();
      if (d !== shown.desc && (state.tick % 15 === 0 || shown.desc === '')) { shown.desc = d; cv.setAttribute('aria-label', d); }
    }
    function allIdle() { return state.senders.every(function (x) { return x.sent === 0; }); }

    // ----- simulation -----
    function advance(k) {
      for (var j = 0; j < k; j++) {
        state = G.step(state);
        // slow-down arrows: a CNP just created has age 0
        for (var c = 0; c < state.cnps.length; c++) if (state.cnps[c].age === 0) flash[state.cnps[c].to] = FLASH;
        // the victim's speed follows the port: stopped while paused
        vPaused = !!state.paused && congesting;
        held = Math.max(0, Math.min(1, held + (state.paused ? 0.12 : -0.2)));
        vSpeed += ((vPaused ? 0 : 1) - vSpeed) * 0.35;
        if (!vPaused) vPhase = (vPhase + 0.02) % 1;
        if (state.pauseCount > lastPauseCount) { lastPauseCount = state.pauseCount; emit('pause'); }
        emit('tick');
      }
    }
    function decay(dt) {
      for (var i = 0; i < flash.length; i++) if (flash[i] > 0) flash[i] = Math.max(0, flash[i] - dt);
    }

    var loop = anim().loop(function (dt) {
      if (dead) return;
      acc += dt * speed;
      var guard = 0;
      while (acc >= TICK && guard++ < 8) { acc -= TICK; advance(1); }
      if (guard >= 8) acc = 0;
      decay(dt);
      update();
      draw(acc / TICK);
    }, { fps: 30 });
    if (!motion) loop.pause();

    playBtn.addEventListener('click', function () {
      if (loop.isPlaying()) loop.pause(); else { acc = 0; loop.play(); }
      syncControls(); draw(0);
    });
    stepBtn.addEventListener('click', function () {
      loop.pause(); advance(STEP_TICKS); decay(0.5); update(); syncControls(); draw(0);
    });
    speedBtn.addEventListener('click', function () {
      speedIdx = (speedIdx + 1) % SPEEDS.length; speed = SPEEDS[speedIdx].v; syncControls();
    });

    size(); syncControls(); settingsAttr(); update(); draw(0);

    return {
      getState: function () { return state; },
      destroy: function () {
        if (dead) return;
        dead = true;
        loop.pause();
        if (root.removeEventListener) root.removeEventListener('resize', onResize);
        if (box.parentNode) box.parentNode.removeChild(box);
      },
    };
  }

  var GameView = { mount: mount, speedBars: speedBars, gateReady: gateReady, GATE_TICKS: GATE_TICKS };
  root.GameView = GameView;
  if (typeof module !== 'undefined' && module.exports) module.exports = GameView;
})(typeof window !== 'undefined' ? window : globalThis);
