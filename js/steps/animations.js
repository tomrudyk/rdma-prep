(function (root) {
  'use strict';

  // Small helper visuals for steps 1 and 6. Teaching model, not a measurement.
  //   Animations.compareBars(container, rows)  two big comparison bars (plain DOM shapes)
  //   Animations.ecnFlow(container, {motion})  switch marks, receiver sends CNP, sender slows then recovers
  // ecnCreate / ecnStep are pure and DOM-free (used by tests).

  var QMAX = 20, MARK_AT = 12, PAUSE_AT = 18, HOP = 3, CNP_GAP = 4, TICK = 0.35;
  var C = {
    paper: '#ffffff', ink: '#0b1f4b', text: '#1b2745', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2',
    line: '#c9d3e3', signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8',
  };
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  function ui() { return typeof root.UI !== 'undefined' ? root.UI : require('../ui.js'); }
  function anim() { return typeof root.Anim !== 'undefined' ? root.Anim : require('../anim.js'); }

  // ---------- s1: comparison bars ----------
  // rows: [{title, unit, items: [{label, value, text, tone}]}]. Bar length = value / max of its row.
  function compareBars(container, rows) {
    var U = ui();
    var box = U.el('div', 'toy compare');
    rows.forEach(function (row) {
      var g = U.el('div', 'cmp-group');
      g.appendChild(U.el('p', 'cmp-title', row.title));
      // A fixed axis (row.max) keeps the bars honest: nothing is stretched to 100% just for being the biggest.
      var max = Number(row.max) > 0 ? Number(row.max) : 0;
      if (!max) row.items.forEach(function (it) { if (it.value > max) max = it.value; });
      row.items.forEach(function (it) {
        var line = U.el('div', 'cmp-row');
        line.appendChild(U.el('span', 'cmp-label', it.label));
        var track = U.el('div', 'cmp-track');
        var bar = U.el('div', 'cmp-bar cmp-' + (it.tone || 'ink'));
        var pct = max > 0 ? Math.max(2, Math.round(it.value / max * 100)) : 0;
        bar.style.width = pct + '%';
        track.appendChild(bar);
        line.appendChild(track);
        line.appendChild(U.el('span', 'cmp-value', it.text));
        g.appendChild(line);
      });
      if (row.axis) {
        var ax = U.el('div', 'cmp-axis');
        ax.appendChild(U.el('span', 'cmp-axis-gap', ''));
        var ruler = U.el('div', 'cmp-ruler');
        row.axis.forEach(function (t) {
          var tick = U.el('span', 'cmp-tick', t.label);
          tick.style.left = Math.round(t.at / max * 100) + '%';
          ruler.appendChild(tick);
        });
        ax.appendChild(ruler);
        ax.appendChild(U.el('span', 'cmp-axis-gap', ''));
        g.appendChild(ax);
      }
      box.appendChild(g);
    });
    box.appendChild(U.caption('Values from the paper (Sec. 2.1), drawn on the scale shown under each pair.'));
    container.appendChild(box);
    return { destroy: function () { if (box.parentNode) box.parentNode.removeChild(box); } };
  }

  // ---------- s1: how the data travels, TCP vs RDMA ----------
  // Plain DOM boxes and arrows: the TCP path goes through the operating system on both machines (CPU work),
  // the RDMA path goes from memory to the network card and straight into the other machine's memory.
  function pathsDiagram(container) {
    var U = ui();
    var box = U.el('div', 'toy paths');
    function row(name, tone, parts, note) {
      var r = U.el('div', 'path-row path-' + tone);
      r.appendChild(U.el('p', 'path-name', name));
      var line = U.el('div', 'path-line');
      parts.forEach(function (p, i) {
        if (i > 0) line.appendChild(U.el('span', 'path-arrow', '\u2192'));
        line.appendChild(U.el('span', 'path-box' + (p.cls ? ' ' + p.cls : ''), p.text));
      });
      r.appendChild(line);
      r.appendChild(U.el('p', 'path-note', note));
      return r;
    }
    box.appendChild(U.el('p', 'cmp-title', 'The same job: send one message from machine A to machine B, step by step'));
    // The same ten stages for both, so the rows can be compared box by box. RDMA skips three of them on each machine:
    // the system call, the copy through kernel memory, and the protocol work on the CPU (the NIC does the protocol).
    function pipe(rdma) {
      var skip = function (t) { return { text: t, cls: 'is-skipped' }; };
      var cpu = function (t) { return { text: t + ' (CPU)', cls: 'is-cpu' }; };
      var proto = rdma ? { text: 'Protocol work (in the NIC)', cls: 'is-nic' } : cpu('Protocol work');
      return [
        { text: 'Data in memory A' },
        rdma ? skip('System call') : cpu('System call into the OS'),
        rdma ? skip('Copy to kernel memory') : cpu('Copy to kernel memory'),
        proto, { text: 'NIC' },
        { text: 'Network', cls: 'is-net' },
        { text: 'NIC' }, proto,
        rdma ? skip('Copy to app memory') : cpu('Copy to app memory'),
        { text: 'Data in memory B' },
      ];
    }
    box.appendChild(row('TCP', 'tcp', pipe(false),
      'Both CPUs do every step: the system call that hands the data to the operating system, the copy into kernel memory, and the TCP/IP protocol work for every packet.'));
    box.appendChild(row('RoCEv2 (RDMA)', 'rdma', pipe(true),
      'The dashed grey steps are skipped. The application gives the network card the address of its memory, and the card does the protocol work and reads and writes that memory directly. No system call, no kernel copy, no CPU in the data path.'));
    container.appendChild(box);
    return { destroy: function () { if (box.parentNode) box.parentNode.removeChild(box); } };
  }

  // ---------- s6: ECN / CNP flow ----------
  function ecnCreate() {
    return { tick: 0, rate: 1, queue: 0, marks: [], cnps: [], lastCnp: -99, markedNow: false,
      markCount: 0, cnpCount: 0, slowCount: 0, note: 'idle', events: [] };
  }
  // Each tick: the queue gains (2 * rate - 1) * 0.7 (the link drains one unit per tick at rate 0.5).
  // A queue at or above MARK_AT marks the packet. The mark travels HOP ticks to the receiver, which
  // answers with a CNP (at most one per CNP_GAP ticks) that travels HOP ticks back. A CNP halves the
  // rate (floor 0.15); otherwise the rate recovers by 0.04 per tick up to 1.
  function ecnStep(s) {
    var n = JSON.parse(JSON.stringify(s)), i;
    n.tick += 1;
    n.events = [];
    n.queue = Math.max(0, Math.min(QMAX, n.queue + (2 * n.rate - 1) * 0.7));
    n.markedNow = n.queue >= MARK_AT;
    var nm = [];
    for (i = 0; i < n.marks.length; i++) {
      var m = { age: n.marks[i].age + 1 };
      if (m.age >= HOP) {
        if (n.tick - n.lastCnp >= CNP_GAP) { n.lastCnp = n.tick; n.cnps.push({ age: 0 }); n.cnpCount += 1; n.events.push('cnp'); }
      } else nm.push(m);
    }
    n.marks = nm;
    if (n.markedNow) { n.marks.push({ age: 0 }); n.markCount += 1; n.events.push('mark'); }
    var nc = [], slowed = false;
    for (i = 0; i < n.cnps.length; i++) {
      var c = { age: n.cnps[i].age + 1 };
      if (c.age >= HOP) { slowed = true; } else nc.push(c);
    }
    n.cnps = nc;
    if (slowed) { n.rate = Math.max(0.15, n.rate * 0.5); n.slowCount += 1; n.events.push('slow'); }
    else n.rate = Math.min(1, n.rate + 0.04);
    n.note = slowed ? 'slow' : (n.cnps.length ? 'cnp' : (n.marks.length ? 'mark' : (n.markedNow ? 'mark' : (n.rate < 0.98 ? 'recover' : 'idle'))));
    return n;
  }

  function message(s) {
    if (s.note === 'slow') return '3. The sender gets the CNP and slows down.';
    if (s.note === 'cnp') return '2. The receiver sends a small CNP message back to the sender.';
    if (s.note === 'mark') return '1. The output buffer passed the mark level, so the switch marks packets.';
    if (s.note === 'recover') return 'No more CNPs. The sender speeds up again, a little at a time.';
    if (s.tick === 0) return 'Press Play or Step. The sender starts fast and the output buffer starts to fill.';
    return 'The sender is at full speed and the output buffer is filling.';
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

  function ecnFlow(container, opts) {
    var U = ui();
    var motion = !!(opts && opts.motion);
    var box = U.el('div', 'toy ecn-toy wide-toy');
    var W = 900, H = 300;
    var cvs = U.canvas(W, H, 'A sender, a switch with an input buffer with a PAUSE level and an output buffer with a mark level, and a receiver, all on one path. The switch marks packets when its output buffer passes the mark level, the receiver sends a small CNP back along the same cable and through the same switch, and the sender slows down and then speeds up again.');
    box.appendChild(cvs.canvas);
    var row = U.el('div', 'toy-row');
    var playBtn = U.el('button', 'toy-btn toy-btn-primary', motion ? 'Pause' : 'Play');
    var stepBtn = U.el('button', 'toy-btn', 'Step');
    var resetBtn = U.el('button', 'toy-btn', 'Restart');
    [playBtn, stepBtn, resetBtn].forEach(function (b) { b.type = 'button'; row.appendChild(b); });
    box.appendChild(row);
    var status = U.el('p', 'toy-status', '');
    status.setAttribute('role', 'status');
    box.appendChild(status);
    if (!motion) box.appendChild(U.caption('Animation is off: use Play or Step.'));
    container.appendChild(box);

    var s = ecnCreate(), acc = 0, dead = false, lastMsg = '', lastMsgAt = 0, force = true;
    // one straight path: sender, cable, switch (input buffer, output buffer), cable, receiver. The CNP runs back on a lane of the SAME cables and under the buffers of the SAME switch.
    var YM = 128, CNPY = YM + 40, CELL = 11, GAPC = 1;
    var sx = 8, sw = 128, sy = 70, sh = 112, wx = 262, ww = 408, wy = 30, wh = 200, rx = 796, rw = 96;
    var INX = wx + 10, INCELLS = 10, OUTCELLS = QMAX, OUTX = wx + ww - 10 - (OUTCELLS * (CELL + GAPC) + 10), RH = 38;
    function cellXY(x, nCells, i) { return x + 10 + (nCells - 1 - i) * (CELL + GAPC) + CELL / 2; }   // spot 0 = the head, at the right-hand end

    function draw() {
      var ctx = cvs.ctx;
      if (!ctx || dead) return;
      var i, f = motion ? Math.min(1, acc / TICK) : 0;
      var cw = cvs.canvas.getBoundingClientRect ? cvs.canvas.getBoundingClientRect().width : W;
      var k = cw > 0 ? Math.max(1, Math.min(1.8, W / cw)) : 1; // keep text readable when the canvas is shrunk
      var fs = function (n) { return Math.round(n * k) + 'px '; };
      ctx.clearRect(0, 0, W, H);
      ctx.textBaseline = 'middle'; ctx.textAlign = 'center';

      // the two cables: one band each, holding a data lane (to the right) and a CNP lane (to the left): the same link, both directions
      function cable(x1, x2) {
        rr(ctx, x1, YM - 20, x2 - x1, CNPY - YM + 34, 8);
        ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = C.line; ctx.stroke();
        ctx.strokeStyle = C.line; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(x1, YM); ctx.lineTo(x2, YM); ctx.moveTo(x1, CNPY); ctx.lineTo(x2, CNPY); ctx.stroke();
      }
      cable(sx + sw, wx); cable(wx + ww, rx);

      // sender, coloured by how fast it goes
      rr(ctx, sx, sy, sw, sh, 10);
      ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 ' + fs(15) + SANS; ctx.fillText('Sender', sx + sw / 2, sy + 20);
      ctx.fillStyle = C.mist2; ctx.fillRect(sx + 14, sy + 42, sw - 28, 12);
      ctx.fillStyle = s.rate < 0.9 ? C.signal : C.ink; ctx.fillRect(sx + 14, sy + 42, (sw - 28) * s.rate, 12);
      ctx.fillStyle = C.muted; ctx.font = '600 ' + fs(12) + SANS; ctx.fillText('speed ' + Math.round(s.rate * 100) + '%', sx + sw / 2, sy + 70);
      ctx.fillStyle = C.signalDeep; ctx.fillText('(slows when a CNP arrives)', sx + sw / 2, sy + 92);

      // switch: input buffer, then output buffer
      rr(ctx, wx, wy, ww, wh, 14);
      ctx.fillStyle = C.paper; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 ' + fs(18) + SANS; ctx.fillText('Switch', wx + ww / 2, wy + 20);
      function bufRow(x, nCells, label, filled, orangeFrom) {
        var w = nCells * (CELL + GAPC) + 10;
        rr(ctx, x, YM - RH / 2, w, RH, 7);
        ctx.fillStyle = C.paper; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = C.line; ctx.stroke();
        ctx.textAlign = 'left'; ctx.font = '700 ' + fs(12) + SANS; ctx.fillStyle = C.muted;
        ctx.fillText(label, x + 6, YM - 10);
        for (var c = 0; c < nCells; c++) {
          var cx = cellXY(x, nCells, c);
          rr(ctx, cx - CELL / 2, YM - 1, CELL, CELL + 2, 2);
          ctx.fillStyle = c < filled ? (orangeFrom >= 0 && c >= orangeFrom ? C.signal : C.ink) : C.mist2; ctx.fill();
        }
        ctx.textAlign = 'center';
      }
      // the input buffer fills as the switch backs up (illustrative: the model has one queue); PAUSE is sent from here
      var inFilled = Math.min(INCELLS, Math.round(s.queue * INCELLS / QMAX));
      bufRow(INX, INCELLS, 'in · from sender', inFilled, Math.round(PAUSE_AT * INCELLS / QMAX));
      var filled = Math.round(s.queue);
      bufRow(OUTX, OUTCELLS, 'out · to receiver', filled, MARK_AT);
      // inside the switch: input buffer -> output buffer
      ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(INX + INCELLS * (CELL + GAPC) + 10, YM); ctx.lineTo(OUTX, YM); ctx.stroke();
      // the mark line on the output buffer, the PAUSE line on the input buffer
      function level(x, nCells, n, label) {
        var lx = cellXY(x, nCells, n - 1) - (CELL + GAPC) / 2;
        ctx.strokeStyle = C.signalDeep; ctx.lineWidth = 2;
        if (ctx.setLineDash) ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(lx, YM - RH / 2 - 14); ctx.lineTo(lx, YM + RH / 2 + 4); ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        ctx.fillStyle = C.signalDeep; ctx.font = '700 ' + fs(12) + SANS; ctx.fillText(label, lx, YM - RH / 2 - 24);
      }
      level(OUTX, OUTCELLS, MARK_AT, 'mark level');
      level(INX, INCELLS, Math.round(PAUSE_AT * INCELLS / QMAX), 'PAUSE level');
      ctx.fillStyle = C.muted; ctx.font = '600 ' + fs(12) + SANS;
      ctx.fillText('Packets that join above the mark level are marked (orange).', wx + ww / 2, wy + wh - 18);

      // receiver
      rr(ctx, rx, sy, rw, sh, 10);
      ctx.fillStyle = C.mist; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.fillStyle = C.ink; ctx.font = '700 ' + fs(15) + SANS; ctx.fillText('Receiver', rx + rw / 2, sy + 20);
      ctx.fillStyle = C.muted; ctx.font = '600 ' + fs(12) + SANS; ctx.fillText('sends the CNP', rx + rw / 2, sy + sh - 18);

      // data packets: one every tick, density follows speed (sender -> switch), then on to the receiver
      var q;
      for (q = 0; q < 5; q++) {
        var t = ((q + (s.tick % 5) / 5 + f / 5) % 5) / 5;
        if ((q / 5) < s.rate) {
          ctx.beginPath(); ctx.arc(sx + sw + (wx - sx - sw) * t, YM, 5, 0, Math.PI * 2);
          ctx.fillStyle = C.ink; ctx.fill();
          ctx.beginPath(); ctx.arc(wx + ww + (rx - wx - ww) * t, YM, 5, 0, Math.PI * 2);
          ctx.fillStyle = C.ink; ctx.fill();
        }
      }
      // marked packets moving to the receiver (orange dots, on top)
      for (i = 0; i < s.marks.length; i++) {
        var tm = Math.min(1, (s.marks[i].age + f) / HOP);
        ctx.beginPath(); ctx.arc(wx + ww + (rx - wx - ww) * tm, YM, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = C.signal; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      }

      // the CNP lane: from the receiver, along the SAME cable, through the SAME switch (under its buffers), along the sender's cable to the sender
      ctx.strokeStyle = C.signal; ctx.lineWidth = 2;
      if (ctx.setLineDash) ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(rx, CNPY); ctx.lineTo(sx + sw, CNPY); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      var cx0 = rx, cx1 = sx + sw, span = cx0 - cx1;
      ctx.fillStyle = C.signalDeep; ctx.font = '700 ' + fs(12) + SANS; ctx.textAlign = 'center';
      ctx.fillText('CNP travels back on the same cable and through the same switch', wx + ww / 2, CNPY + 16);
      for (i = 0; i < s.cnps.length; i++) {
        var tc = Math.min(1, (s.cnps[i].age + f) / HOP);
        var px = cx0 - span * tc;
        rr(ctx, px - 19, CNPY - 11, 38, 22, 5);
        ctx.fillStyle = C.signal; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '700 ' + fs(12) + SANS; ctx.fillText('CNP', px, CNPY);
      }
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }

    function refresh() {
      var m = message(s), now = Date.now();
      // While playing, hold each message for 1.5 s and keep screen readers quiet; Step and pause announce at once.
      var playing = loop.isPlaying();
      status.setAttribute('aria-live', playing ? 'off' : 'polite');
      if (m !== lastMsg && (force || !playing || now - lastMsgAt >= 1500)) { status.textContent = m; lastMsg = m; lastMsgAt = now; force = false; }
      playBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
      draw();
    }

    var loop = anim().loop(function (dt) {
      acc += dt;
      var guard = 0;
      while (acc >= TICK && guard++ < 10) { acc -= TICK; s = ecnStep(s); }
      if (guard >= 10) acc = 0;
      refresh();
    }, { fps: 30 });
    if (!motion) loop.pause();

    playBtn.addEventListener('click', function () { if (loop.isPlaying()) loop.pause(); else { acc = 0; loop.play(); } force = true; refresh(); });
    stepBtn.addEventListener('click', function () {
      loop.pause();
      var from = message(s), q = 0;
      // advance to the next stage of the story, so Step shows 1, 2, 3 in order
      do { s = ecnStep(s); q++; } while (message(s) === from && q < 14);
      acc = 0; force = true; refresh();
    });
    resetBtn.addEventListener('click', function () { s = ecnCreate(); acc = 0; force = true; refresh(); });
    function onResize() { draw(); }
    if (root.addEventListener) root.addEventListener('resize', onResize);
    refresh();

    return {
      destroy: function () {
        if (dead) return;
        dead = true; loop.pause();
        if (root.removeEventListener) root.removeEventListener('resize', onResize);
        if (box.parentNode) box.parentNode.removeChild(box);
      },
      getState: function () { return s; },
    };
  }

  var Animations = { compareBars: compareBars, pathsDiagram: pathsDiagram, ecnFlow: ecnFlow, ecnCreate: ecnCreate, ecnStep: ecnStep,
    MARK_AT: MARK_AT, PAUSE_AT: PAUSE_AT, QMAX: QMAX };
  root.Animations = Animations;
  if (typeof module !== 'undefined' && module.exports) module.exports = Animations;
})(typeof window !== 'undefined' ? window : globalThis);
