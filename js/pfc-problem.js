(function (root) {
  'use strict';

  // ------------------------------------------------------------------
  // Pure helpers (DOM-free, unit tested in tests/pfc-problem.test.js)
  // Values are illustrative, anchored to the DCQCN paper's Fig. 3(b) and 4(b).
  // ------------------------------------------------------------------
  var LINK_GBPS = 40;
  var VICTIM = [10, 7.5, 4.5]; // 0, 1, 2 senders under T3 (0 and 2 from Fig. 4(b); 1 is interpolated)

  // mapping[i] (i = 0..2 for H1..H3) is the T4 ingress port H(i+1) is hashed to: 0 = P3, 1 = P4.
  // PFC pauses per port, so the congested T4 egress (40 Gbps) is split equally between the
  // ingress ports that carry traffic; flows on one port split that port's share between them.
  // Returns [H1, H2, H3, H4] throughput in Gbps. H4 always has port P2 to itself.
  function parkingShares(mapping) {
    var m = Array.isArray(mapping) ? mapping : [];
    var port = [];
    for (var i = 0; i < 3; i++) port.push(m[i] === 1 ? 1 : 0);
    var count = [0, 0];
    port.forEach(function (p) { count[p]++; });
    var used = 1 + (count[0] > 0 ? 1 : 0) + (count[1] > 0 ? 1 : 0);
    var perPort = LINK_GBPS / used;
    var out = port.map(function (p) { return perPort / count[p]; });
    out.push(perPort);
    return out;
  }

  // Victim flow VS -> VR median throughput (Gbps) when n of H31/H32 (under T3) also send to R.
  function victimThroughput(sendersUnderT3) {
    var n = (typeof sendersUnderT3 === 'number' && isFinite(sendersUnderT3)) ? Math.round(sendersUnderT3) : 0;
    return VICTIM[Math.max(0, Math.min(2, n))];
  }

  var PfcProblem = { parkingShares: parkingShares, victimThroughput: victimThroughput };
  root.PfcProblem = PfcProblem;
  if (typeof module !== 'undefined' && module.exports) module.exports = PfcProblem;

  if (typeof document === 'undefined') return;

  // ------------------------------------------------------------------
  // Canvas scaffolding (same patterns as js/concepts.js)
  // ------------------------------------------------------------------
  var W = 600, H = 300;
  var RM = !!(typeof Common !== 'undefined' && Common.reducedMotion);
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  function setupCanvas(canvas, w, h) {
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = '100%';
    canvas.style.maxWidth = w + 'px';
    canvas.style.minWidth = '560px';
    canvas.style.height = 'auto';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }
  function palette() {
    var cs = getComputedStyle(document.documentElement);
    function v(n) { return cs.getPropertyValue(n).trim(); }
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return {
      text: v('--text'), muted: v('--muted'), border: v('--border'), accent: v('--accent'),
      surface: v('--surface'), bg: v('--bg'),
      ok: dark ? '#4ade80' : '#15803d', warn: dark ? '#fbbf24' : '#b45309', bad: dark ? '#f87171' : '#b91c1c'
    };
  }
  function T(c, s, x, y, color, size, align, bold) {
    c.font = (bold ? '600 ' : '') + (size || 12) + 'px ' + FONT;
    c.fillStyle = color; c.textAlign = align || 'left'; c.textBaseline = 'middle';
    c.fillText(s, x, y);
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function node(c, p, x, y, w, h, label, color, sub) {
    rr(c, x, y, w, h, 6);
    c.fillStyle = p.surface; c.fill();
    c.globalAlpha = 0.14; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
    c.lineWidth = 1.5; c.strokeStyle = color; c.setLineDash([]); c.stroke();
    T(c, label, x + w / 2, y + h / 2 - (sub ? 6 : 0), p.text, 12, 'center', true);
    if (sub) T(c, sub, x + w / 2, y + h / 2 + 8, p.muted, 10, 'center');
  }
  // A link; paused links are drawn red, thick and dashed with marching dashes, plus an X badge.
  function link(c, p, a, b, paused, phase) {
    c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]);
    c.lineWidth = paused ? 3.5 : 2;
    c.strokeStyle = paused ? p.bad : p.muted;
    c.setLineDash(paused ? [7, 5] : []);
    c.lineDashOffset = paused ? -phase * 12 : 0;
    c.stroke(); c.setLineDash([]); c.lineDashOffset = 0;
    if (paused) {
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      rr(c, mx - 18, my - 8, 36, 16, 4); c.fillStyle = p.bad; c.fill();
      T(c, 'PAUSE', mx, my, '#fff', 8.5, 'center', true);
    }
  }
  function bar(c, p, x, y, w, h, v, max, color, label, valText) {
    T(c, label, x, y - 9, p.text, 11, 'left', true);
    c.strokeStyle = p.border; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, w, h);
    var bw = Math.max(0, Math.min(1, v / max)) * w;
    c.fillStyle = color; c.fillRect(x + 1, y + 1, Math.max(0, bw - 1), h - 1);
    T(c, valText, x + w + 6, y + h / 2, p.text, 11, 'left');
  }
  function btn(controls, text, onclick, pressed) {
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.className = 'secondary-btn';
    if (pressed != null) b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    b.addEventListener('click', onclick);
    controls.appendChild(b);
    return b;
  }

  // o: {render(c, p, phase), status(), controls(el, refresh)}. The only motion is the marching
  // dashes on paused links; Pause/Step control it and reduced-motion users start paused.
  function mount(canvas, controls, o) {
    var ctx = setupCanvas(canvas, W, H);
    var card = canvas.closest('.concept-card');
    var statusEl = card ? card.querySelector('.status') : null;
    var phase = 0, lastStatus = null, userPaused = false, pauseBtn, loop;
    if (RM && card) { var cap = card.querySelector('.static-caption'); if (cap) cap.hidden = false; }

    function render() {
      o.render(ctx, palette(), phase);
      var s = o.status();
      if (statusEl && s !== lastStatus) { statusEl.textContent = s; lastStatus = s; }
    }
    function label() { pauseBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play'; }
    function refresh() { render(); }

    loop = Anim.loop(function (dt) { phase = (phase + dt * 0.8) % 1000; render(); }, { fps: 20 });
    o.controls(controls, refresh);
    pauseBtn = btn(controls, 'Pause', function () {
      if (loop.isPlaying()) { loop.pause(); userPaused = true; } else { userPaused = false; loop.play(); }
      label();
    });
    btn(controls, 'Step', function () { loop.pause(); userPaused = true; phase += 0.25; render(); label(); });
    label();
    render();
    if (!RM && typeof IntersectionObserver !== 'undefined') {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (userPaused) return;
          if (en.isIntersecting) loop.play(); else loop.pause();
          label();
        });
      }).observe(canvas);
    }
    return { refresh: refresh };
  }

  // ------------------------------------------------------------------
  // Parking lot (paper Fig. 3): H1..H4 -> T4 -> R
  // ------------------------------------------------------------------
  function parkingLot(canvas, controls) {
    var mapping = [0, 0, 0];
    var hostY = [52, 100, 148, 236];
    var portY = { 0: 120, 1: 160, 2: 236 }; // P3, P4 on top, P2 (H4) below
    var shares = parkingShares(mapping);
    var names = ['H1', 'H2', 'H3', 'H4'];

    function status() {
      shares = parkingShares(mapping);
      var p3 = [], p4 = [];
      mapping.forEach(function (m, i) { (m === 1 ? p4 : p3).push(names[i]); });
      var s = 'ECMP maps ' + (p3.length ? p3.join(', ') + ' to port P3' : 'nothing to P3') + ' and ' +
        (p4.length ? p4.join(', ') + ' to port P4' : 'nothing to P4') + '. ';
      s += 'T4 pauses each busy port in turn, so H4 gets ' + shares[3].toFixed(1) + ' Gbps while ' +
        (shares[0] === shares[1] && shares[1] === shares[2]
          ? 'H1-H3 get ' + shares[0].toFixed(1) + ' Gbps each'
          : 'H1, H2, H3 get ' + shares.slice(0, 3).map(function (v) { return v.toFixed(1); }).join(', ') + ' Gbps') +
        '. (Illustrative values.)';
      return s;
    }

    function render(c, p, phase) {
      c.clearRect(0, 0, W, H);
      c.fillStyle = p.bg; c.fillRect(0, 0, W, H);
      shares = parkingShares(mapping);
      var tx = 200, ty = 70, tw = 66, th = 190;
      for (var i = 0; i < 4; i++) {
        var py = i < 3 ? portY[mapping[i]] : portY[2];
        var off = i < 3 ? (i - 1) * 5 : 0;
        link(c, p, [86, hostY[i]], [tx, py + off], true, phase);
      }
      link(c, p, [tx + tw, 216], [330, 216], false, phase);
      node(c, p, tx, ty, tw, th, 'T4', p.accent);
      T(c, 'congested', tx + tw / 2, ty + th + 12, p.muted, 10, 'center');
      T(c, 'P3', tx + 4, portY[0] - 10, p.muted, 9.5);
      T(c, 'P4', tx + 4, portY[1] + 17, p.muted, 9.5);
      T(c, 'P2', tx + 4, portY[2] - 11, p.muted, 9.5);
      node(c, p, 20, 0 + 36, 66, 32, 'H1', p.accent);
      node(c, p, 20, 84, 66, 32, 'H2', p.accent);
      node(c, p, 20, 132, 66, 32, 'H3', p.accent);
      node(c, p, 20, 220, 66, 32, 'H4', p.ok);
      node(c, p, 330, 196, 44, 40, 'R', p.accent);
      T(c, '40 Gbps bottleneck', 352, 256, p.muted, 10, 'center');
      T(c, 'Every busy ingress port is paused by T4', 20, 14, p.bad, 11, 'left', true);
      T(c, 'Gbps, per sender (illustrative)', 330, 14, p.muted, 11, 'left', true);
      var colors = [p.warn, p.warn, p.warn, p.ok];
      for (var k = 0; k < 4; k++) {
        bar(c, p, 330, 48 + k * 34, 190, 14, shares[k], 40, colors[k], names[k], shares[k].toFixed(1));
      }
      T(c, 'Dashed line: ideal fair share, 10 Gbps each', 330, 176, p.muted, 10.5);
      c.setLineDash([3, 3]); c.strokeStyle = p.muted; c.lineWidth = 1;
      var fx = 331 + (10 / 40) * 190;
      c.beginPath(); c.moveTo(fx, 38); c.lineTo(fx, 164); c.stroke(); c.setLineDash([]);
    }

    mount(canvas, controls, {
      render: render, status: status,
      controls: function (el, refresh) {
        var btns = [];
        function relabel() {
          btns.forEach(function (b, i) {
            b.textContent = names[i] + ' via ' + (mapping[i] === 1 ? 'P4' : 'P3');
            b.setAttribute('aria-pressed', mapping[i] === 1 ? 'true' : 'false');
          });
        }
        for (var i = 0; i < 3; i++) (function (i) {
          btns.push(btn(el, '', function () { mapping[i] = mapping[i] === 1 ? 0 : 1; relabel(); refresh(); }, false));
        })(i);
        btn(el, 'H1-H3 share one port', function () { mapping = [0, 0, 0]; relabel(); refresh(); });
        btn(el, 'Spread H1-H3', function () { mapping = [0, 1, 0]; relabel(); refresh(); });
        relabel();
      }
    });
  }

  // ------------------------------------------------------------------
  // Victim flow (paper Fig. 4): VS -> VR is innocent; H11-H14 (and optionally H31/H32) -> R
  // ------------------------------------------------------------------
  function victim(canvas, controls) {
    var n = 0;
    function status() {
      var v = victimThroughput(n);
      return n + ' sender' + (n === 1 ? '' : 's') + ' under T3 also sending to R: victim flow VS to VR gets ' +
        v.toFixed(1) + ' Gbps' + (n === 1 ? ' (illustrative midpoint)' : ' (paper Fig. 4(b))') +
        '. Without PFC side effects it could reach 20 Gbps; VR and its path are idle, yet VS is slowed.';
    }
    function render(c, p, phase) {
      c.clearRect(0, 0, W, H);
      c.fillStyle = p.bg; c.fillRect(0, 0, W, H);
      var v = victimThroughput(n);
      T(c, 'Cascading PAUSEs spread backwards from T4', 14, 14, p.bad, 11, 'left', true);
      // nodes
      var T1 = [6, 118, 64, 52], L12 = [112, 118, 56, 52], L34 = [208, 118, 56, 52];
      var T4 = [304, 36, 56, 40], T3 = [304, 118, 56, 40], T2 = [304, 220, 56, 40];
      // links (paused ones highlighted)
      link(c, p, [T1[0] + 64, 144], [L12[0], 144], true, phase);
      link(c, p, [L12[0] + 56, 144], [L34[0], 144], true, phase);
      link(c, p, [L34[0] + 56, 130], [T4[0], 56], true, phase);
      link(c, p, [L34[0] + 56, 144], [T3[0], 138], n > 0, phase);
      link(c, p, [L34[0] + 56, 158], [T2[0], 240], false, phase);
      link(c, p, [T4[0] + 56, 56], [418, 56], false, phase);
      link(c, p, [T2[0] + 56, 240], [418, 240], false, phase);
      node(c, p, T1[0], T1[1], T1[2], T1[3], 'T1', p.accent, 'VS, H11-14');
      node(c, p, L12[0], L12[1], L12[2], L12[3], 'L1, L2', p.accent);
      node(c, p, L34[0], L34[1], L34[2], L34[3], 'L3, L4', p.accent);
      node(c, p, T4[0], T4[1], T4[2], T4[3], 'T4', p.warn, 'congested');
      node(c, p, T3[0], T3[1], T3[2], T3[3], 'T3', p.accent, n + ' sender' + (n === 1 ? '' : 's'));
      node(c, p, T2[0], T2[1], T2[2], T2[3], 'T2', p.accent);
      node(c, p, 418, 42, 36, 28, 'R', p.warn);
      node(c, p, 418, 226, 36, 28, 'VR', p.ok);
      T(c, 'idle', 436, 268, p.muted, 10, 'center');
      T(c, 'H11-H14 incast to R', 366, 30, p.muted, 10, 'left');
      T(c, 'VS to VR (victim): no congestion on its own path', 90, 280, p.ok, 10.5, 'left', true);
      // bar
      T(c, 'VS to VR, Gbps', 478, 84, p.text, 11, 'left', true);
      var bx = 484, by = 108, bw = 22, bh = 130;
      c.strokeStyle = p.border; c.lineWidth = 1; c.strokeRect(bx + 0.5, by + 0.5, bw, bh);
      var fh = (v / 20) * bh;
      c.fillStyle = p.warn; c.fillRect(bx + 1, by + bh - fh, bw - 1, fh);
      T(c, v.toFixed(1), bx + bw + 6, by + bh - fh, p.text, 12, 'left', true);
      c.setLineDash([3, 3]); c.strokeStyle = p.muted;
      c.beginPath(); c.moveTo(bx - 4, by); c.lineTo(bx + bw + 4, by); c.stroke(); c.setLineDash([]);
      T(c, '20 expected', bx + bw + 6, by, p.muted, 9.5, 'left');
      T(c, '(illustrative)', 478, 252, p.muted, 10, 'left');
    }
    mount(canvas, controls, {
      render: render, status: status,
      controls: function (el, refresh) {
        var wrap = document.createElement('div'); wrap.className = 'slider-ctl';
        var l = document.createElement('label'); l.setAttribute('for', 'victim-n'); l.textContent = 'Senders under T3: ';
        var out = document.createElement('output'); out.setAttribute('for', 'victim-n'); out.textContent = '0';
        var inp = document.createElement('input');
        inp.type = 'range'; inp.id = 'victim-n'; inp.min = 0; inp.max = 2; inp.step = 1; inp.value = 0;
        inp.setAttribute('aria-valuetext', '0 senders');
        inp.addEventListener('input', function () {
          n = +inp.value; out.textContent = String(n);
          inp.setAttribute('aria-valuetext', n + (n === 1 ? ' sender' : ' senders'));
          refresh();
        });
        l.appendChild(out); wrap.appendChild(l); wrap.appendChild(inp); el.appendChild(wrap);
      }
    });
  }

  function start() {
    var pl = document.getElementById('sim-parking'), vc = document.getElementById('sim-victim');
    if (pl) parkingLot(pl.querySelector('canvas'), pl.querySelector('.controls'));
    if (vc) victim(vc.querySelector('canvas'), vc.querySelector('.controls'));
  }
  PfcProblem.parkingLot = parkingLot;
  PfcProblem.victim = victim;
  PfcProblem.start = start;
})(typeof window !== 'undefined' ? window : globalThis);
