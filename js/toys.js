(function (root) {
  'use strict';

  // Small toys. bufferPause (step 2): one sender, one switch buffer, one receiver.
  // Teaching model, not a measurement. bufferStep is pure and DOM-free (used by tests).

  var CAP = 20, PAUSE_AT = 14, RESUME_AT = 5, WIRE = 3, DRAIN_EVERY = 2, BURST = 36;
  var TICK = 0.1; // seconds per tick at normal speed
  var C = {
    paper: '#ffffff', ink: '#0b1f4b', text: '#1b2745', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2',
    line: '#c9d3e3', signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8',
  };
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  function bufferCreate() {
    return { tick: 0, queue: 0, capacity: CAP, pauseAt: PAUSE_AT, resumeAt: RESUME_AT, wire: [], burst: 0,
      sent: 0, delivered: 0, lost: 0, paused: false, pauseCount: 0, resumeCount: 0, resumeSign: 0, note: 'idle' };
  }
  function sendBurst(s, n) {
    var c = JSON.parse(JSON.stringify(s));
    var k = Number(n);
    c.burst += isFinite(k) && k > 0 ? Math.min(200, Math.round(k)) : BURST;
    return c;
  }
  // Rules: the sender emits 1 packet per tick while it has burst left and is not paused. Packets
  // take WIRE ticks to reach the switch. The receiver drains 1 packet every 2 ticks. When buffer plus
  // wire reaches pauseAt the switch says PAUSE; at resumeAt it says RESUME. The wire counts, so the
  // buffer always has room for what is in flight: nothing is ever dropped (lost stays 0).
  function bufferStep(s) {
    var n = JSON.parse(JSON.stringify(s)), i;
    n.tick += 1;
    if (n.resumeSign > 0) n.resumeSign -= 1; // the RESUME sign stays up for 12 ticks (about 1.2 s)
    n.note = n.paused ? 'paused' : (n.burst > 0 ? 'sending' : (n.queue > 0 ? 'draining' : 'idle'));
    if (!n.paused && n.queue + n.wire.length >= n.pauseAt) { n.paused = true; n.pauseCount += 1; n.resumeSign = 0; n.note = 'pause'; }
    else if (n.paused && n.queue <= n.resumeAt) { n.paused = false; n.resumeCount += 1; n.resumeSign = 12; n.note = 'resume'; }
    if (!n.paused && n.burst > 0) { n.burst -= 1; n.sent += 1; n.wire.push(0); }
    var keep = [];
    for (i = 0; i < n.wire.length; i++) {
      var age = n.wire[i] + 1;
      if (age >= WIRE && n.queue < n.capacity) n.queue += 1; // else it waits on the wire, never dropped
      else keep.push(Math.min(age, WIRE));
    }
    n.wire = keep;
    if (n.tick % DRAIN_EVERY === 0 && n.queue > 0) { n.queue -= 1; n.delivered += 1; }
    return n;
  }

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

  function message(s) {
    if (s.paused) return 'The buffer is nearly full and the switch shows PAUSE. Watch the sender. Nothing is lost.';
    if (s.resumeSign > 0) return 'There is room again: the switch shows RESUME.';
    if (s.burst > 0) return 'The sender is sending a burst. The buffer is filling up.';
    if (s.queue > 0) return 'The burst is over. The buffer drains to the receiver.';
    if (s.sent > 0) return 'All ' + s.delivered + ' packets arrived. Nothing was lost.';
    return 'Press "Send a burst" to push a lot of packets into the switch.';
  }

  function bufferPause(container, opts) {
    var U = ui();
    var motion = !!(opts && opts.motion);
    var box = U.el('div', 'toy buffer-toy');
    var W = 640, H = 200;
    var cvs = U.canvas(W, H, 'A sender, a switch with a buffer, and a receiver. The switch buffer fills during a burst, shows PAUSE, then drains.');
    cvs.canvas.className += ' buffer-canvas';
    box.appendChild(cvs.canvas);
    var row = U.el('div', 'toy-row');
    var burstBtn = U.el('button', 'toy-btn toy-btn-primary', 'Send a burst');
    burstBtn.type = 'button';
    var playBtn = U.el('button', 'toy-btn', 'Pause');
    playBtn.type = 'button';
    var stepBtn = U.el('button', 'toy-btn', 'Step');
    stepBtn.type = 'button';
    row.appendChild(burstBtn); row.appendChild(playBtn); row.appendChild(stepBtn);
    box.appendChild(row);
    var status = U.el('p', 'toy-status', '');
    status.setAttribute('role', 'status');
    box.appendChild(status);
    var cap = U.caption(motion ? 'Teaching model, not a measurement.'
      : 'Teaching model, not a measurement. Animation is off: use Play or Step.');
    box.appendChild(cap);
    container.appendChild(box);

    var s = bufferCreate(), acc = 0, dead = false, lastMsg = '';

    function draw() {
      var ctx = cvs.ctx;
      if (!ctx || dead) return;
      ctx.clearRect(0, 0, W, H);
      var sx = 20, sw = 110, sy = 70, sh = 60;
      var wx = 300, ww = 150, wy = 28, wh = 144;
      var rx = 520, rw = 100;
      ctx.textBaseline = 'middle';
      // sender
      rr(ctx, sx, sy, sw, sh, 10);
      ctx.fillStyle = s.paused ? C.signalSoft : C.mist; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = s.paused ? C.signal : C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 16px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('Sender', sx + sw / 2, sy + sh / 2);
      // wires
      var y = sy + sh / 2;
      ctx.strokeStyle = s.paused ? C.signal : C.line; ctx.lineWidth = 3;
      if (ctx.setLineDash) ctx.setLineDash(s.paused ? [4, 6] : []);
      ctx.beginPath(); ctx.moveTo(sx + sw, y); ctx.lineTo(wx, y); ctx.stroke();
      ctx.strokeStyle = C.line; if (ctx.setLineDash) ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(wx + ww, y); ctx.lineTo(rx, y); ctx.stroke();
      // packets on the wire
      var i, f = motion ? Math.min(1, acc / TICK) : 0;
      for (i = 0; i < s.wire.length; i++) {
        var t = Math.min(1, (s.wire[i] + (s.paused ? 0 : f)) / WIRE);
        ctx.beginPath(); ctx.arc(sx + sw + (wx - sx - sw) * t, y, 6, 0, Math.PI * 2);
        ctx.fillStyle = C.ink; ctx.fill();
      }
      // switch with buffer
      rr(ctx, wx, wy, ww, wh, 12);
      ctx.fillStyle = C.paper; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 15px ' + SANS;
      ctx.fillText('Switch buffer', wx + ww / 2, wy + 18);
      var bx = wx + 20, bw = ww - 40, by = wy + 36, bh = wh - 56, cellH = bh / s.capacity;
      for (i = 0; i < s.capacity; i++) {
        var cy = by + bh - (i + 1) * cellH;
        var filled = i < s.queue;
        ctx.fillStyle = filled ? (s.paused || i >= s.pauseAt - WIRE - 2 ? C.signal : C.ink) : C.mist2;
        ctx.fillRect(bx, cy + 1, bw, Math.max(1, cellH - 2));
      }
      var ly = by + bh - (s.pauseAt - WIRE) * cellH; // packets still on the wire count toward the PAUSE point
      ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 2;
      if (ctx.setLineDash) ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(bx - 10, ly); ctx.lineTo(bx + bw + 10, ly); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      // receiver
      rr(ctx, rx, sy, rw, sh, 10);
      ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 16px ' + SANS;
      ctx.fillText('Receiver', rx + rw / 2, sy + sh / 2 - 8);
      ctx.fillStyle = C.muted; ctx.font = '600 13px ' + SANS;
      ctx.fillText(s.delivered + ' received', rx + rw / 2, sy + sh / 2 + 12);
      // RESUME sign (stays up about 1.2 s)
      if (!s.paused && s.resumeSign > 0) {
        var qx = wx + ww / 2 - 52, qy = 2;
        rr(ctx, qx, qy, 104, 26, 13);
        ctx.fillStyle = C.ink; ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '700 15px ' + SANS;
        ctx.fillText('RESUME', qx + 52, qy + 14);
      }
      // PAUSE sign
      if (s.paused) {
        var px = wx + ww / 2 - 46, py = 2;
        rr(ctx, px, py, 92, 26, 13);
        ctx.fillStyle = C.signal; ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '700 15px ' + SANS;
        ctx.fillText('PAUSE', px + 46, py + 14);
      }
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    function refresh() {
      var m = message(s);
      if (m !== lastMsg) { status.textContent = m; lastMsg = m; }
      playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
      draw();
    }

    var loop = anim().loop(function (dt) {
      acc += dt;
      var guard = 0;
      while (acc >= TICK && guard++ < 10) { acc -= TICK; s = bufferStep(s); }
      if (guard >= 10) acc = 0;
      refresh();
    }, { fps: 30 });
    if (!motion) loop.pause();

    burstBtn.addEventListener('click', function () { s = sendBurst(s, BURST); refresh(); });
    playBtn.addEventListener('click', function () { if (loop.isPlaying()) loop.pause(); else { acc = 0; loop.play(); } refresh(); });
    stepBtn.addEventListener('click', function () { loop.pause(); for (var k = 0; k < 4; k++) s = bufferStep(s); refresh(); });
    refresh();

    return {
      destroy: function () {
        if (dead) return;
        dead = true; loop.pause();
        if (box.parentNode) box.parentNode.removeChild(box);
      },
      getState: function () { return s; },
    };
  }

  // ---- lossCompare: lossy vs lossless over two hops (Sender -> Switch 1 -> Switch 2 -> Receiver) ----
  var LC_CELLS = 6, LC_PAUSE_AT = 4, LC_RESUME_AT = 2, LC_SLOW = 2;
  var LC_WINDOW = 16; // go-back-N window: packets the sender may have sent but not yet had accepted
  var LC_RTO = 24;   // ticks the sender waits before it decides a packet was lost (lossy network)
  var LC_TICK = 0.5; // seconds per tick at normal speed

  function lcCreate(mode) {
    return { mode: mode === 'lossless' ? 'lossless' : 'lossy', tick: 0, q1: 0, q2: 0, sent: 0, delivered: 0, dropped: 0,
      pause1: false, pause2: false, pauseCount: 0, senderPauses: 0,
      // go-back-N: every packet has a number. a1/a2 are the numbers waiting in each buffer (q1/q2 are their lengths).
      a1: [], a2: [], next: 0, high: 0, expected: 0, timer: 0, resent: 0, discarded: 0, gobacks: 0,
      ev: { sent: false, fwd: false, deliver: false, drop: '', pause1On: false, pause2On: false, resumed: false, resend: false, discard: false, goback: false },
      note: 'Packets flow normally.' };
  }
  // One tick. Order: receiver drains (1 per LC_SLOW ticks), Switch 1 forwards 1 packet, the sender sends 1 packet,
  // then each switch decides PAUSE/RESUME from its buffer (lossless only). Pure: returns a new state.
  function lcStep(state) {
    var n = JSON.parse(JSON.stringify(state)), lossless = n.mode === 'lossless';
    var ev = { sent: false, fwd: false, deliver: false, drop: '', pause1On: false, pause2On: false, resumed: false, resend: false, discard: false, goback: false };
    n.tick += 1;
    // The receiver takes the packet at the head of Switch 2's buffer. It only accepts the packet it is waiting for.
    if (n.tick % LC_SLOW === 0 && n.a2.length > 0) {
      var got = n.a2.shift();
      if (got === n.expected) { n.expected += 1; n.delivered += 1; ev.deliver = true; }
      else { n.discarded += 1; ev.discard = true; }
    }
    if (n.a1.length > 0 && !(lossless && n.pause2)) {
      if (n.a2.length < LC_CELLS) { n.a2.push(n.a1.shift()); ev.fwd = true; }
      else if (!lossless) { n.a1.shift(); n.dropped += 1; ev.drop = 's2'; ev.fwd = true; if (!n.timer) n.timer = LC_RTO; }
    }
    // The sender: if a loss was noticed (timeout), go back to the first packet the receiver is missing.
    if (n.timer > 0) {
      n.timer -= 1;
      if (n.timer === 0) { n.next = n.expected; n.gobacks += 1; ev.goback = true; }
    }
    if (!(lossless && n.pause1) && (lossless || n.next - n.expected < LC_WINDOW)) {
      var seq = n.next;
      n.next += 1; n.sent += 1; ev.sent = true;
      if (seq < n.high) { n.resent += 1; ev.resend = true; } else n.high = seq + 1;
      if (n.a1.length < LC_CELLS) n.a1.push(seq);
      else { n.dropped += 1; ev.drop = ev.drop || 's1'; if (!n.timer) n.timer = LC_RTO; }
    }
    n.q1 = n.a1.length; n.q2 = n.a2.length;
    if (lossless) {
      if (!n.pause2 && n.q2 >= LC_PAUSE_AT) { n.pause2 = true; n.pauseCount += 1; ev.pause2On = true; }
      else if (n.pause2 && n.q2 <= LC_RESUME_AT) { n.pause2 = false; ev.resumed = true; }
      if (!n.pause1 && n.q1 >= LC_PAUSE_AT) { n.pause1 = true; n.pauseCount += 1; n.senderPauses += 1; ev.pause1On = true; }
      else if (n.pause1 && n.q1 <= LC_RESUME_AT) { n.pause1 = false; ev.resumed = true; }
    }
    n.ev = ev;
    if (!lossless) {
      n.note = ev.goback ? 'Timeout. The sender goes back to packet ' + n.expected + ', the first one the receiver is missing, and sends everything again from there (go-back-N).'
        : ev.drop ? 'Buffer full: the packet is thrown away. The sender does not know yet, so it keeps sending.'
        : ev.discard ? 'The receiver was waiting for packet ' + n.expected + ', so it throws away this later packet.'
        : (n.timer > 0 && !ev.sent) ? 'The sender has too many packets not yet accepted, so it waits. Packet ' + n.expected + ' is missing.'
        : ev.resend ? 'The sender is sending packet ' + (n.next - 1) + ' again.'
        : (n.q2 >= LC_PAUSE_AT ? 'Switch 2 is filling up. The next packets may be thrown away.' : 'Packets flow normally.');
    } else if (n.pause1 && n.pause2) {
      n.note = 'The pressure travels back: Switch 2\u2019s input buffer paused the output of Switch 1, so Switch 1 fills up and pauses the output of the sender. Nothing is lost.';
    } else if (n.pause2) n.note = 'Switch 2\u2019s input buffer is nearly full: it tells the output of Switch 1 to PAUSE. Nothing is lost.';
    else if (n.pause1) n.note = 'Switch 1\u2019s input buffer is nearly full: it tells the output of the sender to PAUSE. Nothing is lost.';
    else if (ev.resumed) n.note = 'There is room again: RESUME. Sending continues. Nothing is lost.';
    else n.note = 'Packets flow normally.';
    return n;
  }

  function lossCompare(container, opts) {
    var U = ui();
    var motion = !!(opts && opts.motion);
    var box = U.el('div', 'toy losscompare');
    var W = 640, H = 200;
    var specs = [
      { mode: 'lossy', title: 'Lossy network (packets can be dropped)', last: 'Dropped' },
      { mode: 'lossless', title: 'Lossless network (RDMA with PFC)', last: 'PAUSE messages' },
    ];
    var panels = [];
    var panelsBox = U.el('div', 'losscompare-panels');
    box.appendChild(panelsBox);
    specs.forEach(function (sp) {
      var p = { spec: sp, s: lcCreate(sp.mode) };
      p.el = U.el('section', 'losscompare-panel losscompare-' + sp.mode);
      p.el.appendChild(U.el('h3', 'losscompare-title', sp.title));
      var cv = U.canvas(W, H, sp.title + '. Sender, Switch 1, Switch 2 and Receiver in a row, each switch with a six-cell input buffer. ' +
        'The link from Switch 2 to the Receiver is slower, so a queue builds. ' +
        (sp.mode === 'lossy' ? 'When a buffer is full, arriving packets are dropped and marked with an X. The sender notices after a timeout and sends again from the first missing packet (go-back-N); resent packets are orange.'
          : 'When an input buffer is nearly full it sends PAUSE back to the output of the node before it, so nothing is dropped.'));
      cv.canvas.className += ' losscompare-canvas';
      p.cv = cv;
      p.el.appendChild(cv.canvas);
      var cnt = U.el('p', 'losscompare-counters');
      function mk(label) {
        var span = U.el('span', 'losscompare-counter');
        span.appendChild(document.createTextNode(label + ': '));
        var b = U.el('b', 'losscompare-num', '0');
        span.appendChild(b); cnt.appendChild(span);
        return b;
      }
      p.nSent = mk('Sent'); p.nDel = mk('Delivered'); p.nLast = mk(sp.last);
      if (sp.mode === 'lossy') p.nRe = mk('Sent again');
      p.el.appendChild(cnt);
      if (sp.mode === 'lossy') {
        p.seqLine = U.el('p', 'losscompare-seq', '');
        p.el.appendChild(p.seqLine);
      }
      p.status = U.el('p', 'toy-status losscompare-status', '');
      p.status.setAttribute('role', 'status');
      p.status.setAttribute('aria-live', 'polite');
      p.el.appendChild(p.status);
      panelsBox.appendChild(p.el);
      panels.push(p);
    });
    var row = U.el('div', 'toy-row');
    var playBtn = null, stepBtn = U.el('button', 'toy-btn', 'Step'), resetBtn = U.el('button', 'toy-btn', 'Restart');
    stepBtn.type = 'button'; resetBtn.type = 'button';
    if (motion) { playBtn = U.el('button', 'toy-btn', 'Pause'); playBtn.type = 'button'; row.appendChild(playBtn); }
    row.appendChild(stepBtn); row.appendChild(resetBtn);
    box.appendChild(row);
    if (!motion) box.appendChild(U.caption('Animation is off: use Play or Step.'));
    container.appendChild(box);

    var acc = 0, dead = false;
    var NX = { sender: [10, 100], s1: [190, 110], s2: [370, 110], rcv: [540, 90] };
    var NY = 60, NH = 44, LY = NY + NH / 2;

    function node(ctx, key, name, warn) {
      var b = NX[key];
      rr(ctx, b[0], NY, b[1], NH, 10);
      ctx.fillStyle = warn ? C.signalSoft : C.mist; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = warn ? C.signal : C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 16px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText(name, b[0] + b[1] / 2, NY + NH / 2);
    }
    function arrow(ctx, x1, x2, y, color, lw) {
      var dir = x2 >= x1 ? 1 : -1;
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2 - dir * 7, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x2, y); ctx.lineTo(x2 - dir * 10, y - 6); ctx.lineTo(x2 - dir * 10, y + 6); ctx.closePath(); ctx.fill();
    }
    function buffer(ctx, key, q, warn) {
      var b = NX[key], i, x0 = b[0] + (b[1] - (LC_CELLS * 17 - 2)) / 2, by = 118;
      for (i = 0; i < LC_CELLS; i++) {
        ctx.fillStyle = i < q ? (warn ? C.signal : C.ink) : C.mist;
        ctx.fillRect(x0 + i * 17, by, 15, 24);
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.strokeRect(x0 + i * 17 + 0.5, by + 0.5, 14, 23);
      }
      ctx.fillStyle = C.muted; ctx.font = '600 13px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('input buffer ' + q + '/' + LC_CELLS, b[0] + b[1] / 2, by + 40);
    }
    function cross(ctx, x, y, a) {
      ctx.save(); ctx.globalAlpha = Math.max(0, a);
      ctx.strokeStyle = C.signal; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - 9, y - 9); ctx.lineTo(x + 9, y + 9); ctx.moveTo(x + 9, y - 9); ctx.lineTo(x - 9, y + 9); ctx.stroke();
      ctx.restore();
    }
    function pauseSign(ctx, xFrom, xTo) { // arrow pointing back, from the later node toward the earlier one
      var y = 38;
      arrow(ctx, xFrom, xTo, y, C.signal, 3);
      ctx.fillStyle = C.signalDeep; ctx.font = '700 13px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('PAUSE', (xFrom + xTo) / 2, y - 13);
      ctx.fillStyle = C.signalDeep; ctx.font = '600 11px ' + SANS;
      ctx.fillText('to its output', (xFrom + xTo) / 2, y + 12);   // the input buffer of the later node pauses the OUTPUT of the earlier node
    }
    function dot(ctx, x, y, col) { ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); }

    function drawPanel(p) {
      var ctx = p.cv.ctx, s = p.s, ev = s.ev, f = motion ? Math.min(1, acc / LC_TICK) : 1;
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      ctx.textBaseline = 'middle';
      var lossless = s.mode === 'lossless';
      var l1 = [NX.sender[0] + NX.sender[1], NX.s1[0]], l2 = [NX.s1[0] + NX.s1[1], NX.s2[0]], l3 = [NX.s2[0] + NX.s2[1], NX.rcv[0]];
      node(ctx, 'sender', 'Sender', lossless && s.pause1);
      node(ctx, 's1', 'Switch 1', lossless && s.pause2);
      node(ctx, 's2', 'Switch 2', false);
      node(ctx, 'rcv', 'Receiver', false);
      arrow(ctx, l1[0] + 4, l1[1] - 4, LY, C.line, 3);
      arrow(ctx, l2[0] + 4, l2[1] - 4, LY, C.line, 3);
      arrow(ctx, l3[0] + 4, l3[1] - 4, LY, C.line, 3);
      ctx.fillStyle = C.muted; ctx.font = '600 13px ' + SANS; ctx.textAlign = 'center';
      ctx.fillText('slower link', (l3[0] + l3[1]) / 2, LY + 20);
      buffer(ctx, 's1', s.q1, lossless && s.pause1);
      buffer(ctx, 's2', s.q2, lossless && s.pause2);
      // packets moving along the links during the tick just done
      if (ev.sent) dot(ctx, l1[0] + (l1[1] - l1[0]) * f, LY, ev.resend ? C.signal : C.ink);
      if (ev.fwd) dot(ctx, l2[0] + (l2[1] - l2[0]) * f, LY, C.ink);
      if (ev.deliver) dot(ctx, l3[0] + (l3[1] - l3[0]) * f, LY, C.ink);
      if (ev.discard) cross(ctx, NX.rcv[0] + NX.rcv[1] / 2, NY - 14, 1 - f * 0.8);
      if (ev.drop) {
        var dx = ev.drop === 's1' ? NX.s1[0] + NX.s1[1] / 2 : NX.s2[0] + NX.s2[1] / 2;
        cross(ctx, dx, NY - 14, 1 - f * 0.8);
      }
      if (lossless) {
        if (s.pause1) pauseSign(ctx, l1[1] - 4, l1[0] + 4);
        if (s.pause2) pauseSign(ctx, l2[1] - 4, l2[0] + 4);
      }
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    function refresh() {
      if (dead) return;
      panels.forEach(function (p) {
        var s = p.s;
        p.nSent.textContent = s.sent; p.nDel.textContent = s.delivered;
        p.nLast.textContent = p.spec.mode === 'lossy' ? s.dropped : s.pauseCount;
        if (p.nRe) p.nRe.textContent = s.resent;
        if (p.seqLine) { var sl = 'Receiver waits for packet ' + s.expected + ' \u00b7 sender is at packet ' + s.next + (s.timer > 0 ? ' \u00b7 loss timer running' : ''); if (p.seqLine.textContent !== sl) p.seqLine.textContent = sl; }
        if (p.status.textContent !== s.note) p.status.textContent = s.note;
        drawPanel(p);
      });
      if (playBtn) playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
    }
    function tickAll() { panels.forEach(function (p) { p.s = lcStep(p.s); }); }

    var loop = anim().loop(function (dt) {
      acc += dt;
      var guard = 0;
      while (acc >= LC_TICK && guard++ < 4) { acc -= LC_TICK; tickAll(); }
      if (guard >= 4) acc = 0;
      refresh();
    }, { fps: 30 });
    if (!motion) loop.pause();

    if (playBtn) playBtn.addEventListener('click', function () { if (loop.isPlaying()) loop.pause(); else { acc = 0; loop.play(); } refresh(); });
    stepBtn.addEventListener('click', function () { loop.pause(); acc = 0; tickAll(); refresh(); });
    resetBtn.addEventListener('click', function () {
      acc = 0; panels.forEach(function (p) { p.s = lcCreate(p.spec.mode); }); refresh();
    });
    refresh();

    return {
      destroy: function () {
        if (dead) return;
        dead = true; loop.pause();
        if (box.parentNode) box.parentNode.removeChild(box);
      },
      getState: function () { return panels.map(function (p) { return p.s; }); },
    };
  }

  var Toys = { bufferPause: bufferPause, bufferStep: bufferStep, bufferCreate: bufferCreate, sendBurst: sendBurst,
    lossCompare: lossCompare, lossSim: { create: lcCreate, step: lcStep } };
  root.Toys = Toys;
  if (typeof module !== 'undefined' && module.exports) module.exports = Toys;
})(typeof window !== 'undefined' ? window : globalThis);
