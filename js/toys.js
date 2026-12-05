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

  var Toys = { bufferPause: bufferPause, bufferStep: bufferStep, bufferCreate: bufferCreate, sendBurst: sendBurst };
  root.Toys = Toys;
  if (typeof module !== 'undefined' && module.exports) module.exports = Toys;
})(typeof window !== 'undefined' ? window : globalThis);
