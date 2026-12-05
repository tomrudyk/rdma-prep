(function (root) {
  'use strict';

  // ------------------------------------------------------------------
  // Pure helpers (DOM-free, unit tested in tests/concepts.test.js)
  // ------------------------------------------------------------------

  function num(v, dflt) { return (typeof v === 'number' && isFinite(v)) ? v : dflt; }

  // TTL: one router visit. Each router decrements TTL and drops the packet when it reaches 0.
  function ttlHop(p) {
    if (p.dropped) return { ttl: 0, hops: p.hops, dropped: true };
    var ttl = Math.max(0, p.ttl - 1);
    return { ttl: ttl, hops: p.hops + 1, dropped: ttl === 0 };
  }

  // TTL value seen after each router visit for an initial TTL (clamped to 1..255).
  function ttlTrace(initial) {
    var n = Math.max(1, Math.min(255, Math.floor(num(initial, 1))));
    var p = { ttl: n, hops: 0, dropped: false }, out = [];
    while (!p.dropped) { p = ttlHop(p); out.push(p.ttl); }
    return out;
  }

  // Shared-buffer PFC state machine (unit: packets, time: seconds).
  // upstream sends at inRate while it has a backlog and is not paused; the buffer drains at `drain`.
  // With pfc on, crossing xoff asserts PAUSE; it reaches the upstream after pauseDelay seconds
  // (packets sent meanwhile need the headroom between xoff and capacity). Falling to xon asserts RESUME.
  function createBuffer(o) {
    o = o || {};
    var capacity = num(o.capacity, 20); if (capacity <= 0) capacity = 20;
    var xoff = Math.min(capacity, Math.max(1, num(o.xoff, 14)));
    var xon = Math.min(xoff * 0.9, Math.max(0, num(o.xon, 6)));
    return {
      capacity: capacity, xoff: xoff, xon: xon,
      drain: Math.max(0, num(o.drain, 4)), inRate: Math.max(0, num(o.inRate, 12)),
      pauseDelay: Math.max(0, num(o.pauseDelay, 0.3)), pfc: o.pfc !== false,
      level: 0, backlog: 0, dropped: 0, delivered: 0,
      paused: false, upstreamPaused: false, lag: 0, sending: false
    };
  }

  function bufferOffer(b, n) { b.backlog += Math.max(0, num(n, 0)); return b; }

  function bufferSetPfc(b, on) {
    b.pfc = !!on;
    if (!b.pfc) b.paused = false;
    return b;
  }

  // Advances b by dt seconds; returns the events that happened:
  // 'drop', 'pause-sent', 'pause-active', 'resume-sent', 'resume-active'
  function bufferStep(b, dt) {
    var ev = [];
    if (!(typeof dt === 'number' && isFinite(dt)) || dt <= 0) return ev;
    dt = Math.min(dt, 0.25);
    var send = 0;
    if (b.backlog > 0 && !b.upstreamPaused) send = Math.min(b.backlog, b.inRate * dt);
    b.sending = send > 0;
    b.backlog -= send;
    b.level += send;
    if (b.level > b.capacity) {
      b.dropped += b.level - b.capacity;
      b.level = b.capacity;
      ev.push('drop');
    }
    var out = Math.min(b.level, b.drain * dt);
    b.level -= out;
    b.delivered += out;
    if (b.pfc) {
      if (!b.paused && b.level >= b.xoff) { b.paused = true; ev.push('pause-sent'); }
      else if (b.paused && b.level <= b.xon) { b.paused = false; ev.push('resume-sent'); }
    }
    if (b.paused !== b.upstreamPaused) {
      b.lag += dt;
      if (b.lag >= b.pauseDelay) {
        b.upstreamPaused = b.paused; b.lag = 0;
        ev.push(b.paused ? 'pause-active' : 'resume-active');
      }
    } else { b.lag = 0; }
    return ev;
  }

  // DCQCN reaction point on a CNP (paper Eq. 1): RT = RC, RC = RC(1 - alpha/2), alpha = (1-g)alpha + g
  function rpOnCnp(s, g) {
    return { rt: s.rc, rc: s.rc * (1 - s.alpha / 2), alpha: (1 - g) * s.alpha + g };
  }
  // Simplified recovery tick (fast-recovery flavour): RC moves halfway to RT; alpha decays.
  function rpRecover(s) {
    var rc = Math.min(s.rt, (s.rc + s.rt) / 2);
    if (s.rt - rc < 0.01) rc = s.rt;
    return { rc: rc, rt: s.rt, alpha: s.alpha * (1 - 1 / 256) };
  }

  // Point at fraction p (0..1, clamped) along a polyline of [x, y] points.
  function pointAt(pts, p) {
    p = Math.max(0, Math.min(1, p));
    var segs = [], total = 0, i;
    for (i = 0; i < pts.length - 1; i++) {
      var l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      segs.push(l); total += l;
    }
    var d = p * total;
    for (i = 0; i < segs.length; i++) {
      if (d <= segs[i] || i === segs.length - 1) {
        var f = segs[i] === 0 ? 0 : Math.min(1, d / segs[i]);
        return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
      }
      d -= segs[i];
    }
    return pts[0].slice();
  }

  var helpers = {
    ttlHop: ttlHop, ttlTrace: ttlTrace, createBuffer: createBuffer, bufferOffer: bufferOffer,
    bufferSetPfc: bufferSetPfc, bufferStep: bufferStep, rpOnCnp: rpOnCnp, rpRecover: rpRecover,
    pointAt: pointAt
  };

  var Concepts = helpers;
  root.Concepts = Concepts;
  if (typeof module !== 'undefined' && module.exports) module.exports = Concepts;

  if (typeof document === 'undefined') return;

  // ------------------------------------------------------------------
  // Canvas / card scaffolding
  // ------------------------------------------------------------------
  var W = 600;
  var RM = !!(typeof Common !== 'undefined' && Common.reducedMotion);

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
      accentSoft: v('--accent-soft'), surface: v('--surface'), bg: v('--bg'), onAccent: v('--accent-contrast'),
      ok: dark ? '#4ade80' : '#15803d', warn: dark ? '#fbbf24' : '#b45309', bad: dark ? '#f87171' : '#b91c1c'
    };
  }

  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  function T(c, s, x, y, color, size, align, bold) {
    c.font = (bold ? '600 ' : '') + (size || 13) + 'px ' + FONT;
    c.fillStyle = color; c.textAlign = align || 'left'; c.textBaseline = 'middle';
    c.fillText(s, x, y);
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  // Box with a tinted fill of `color` and a solid outline.
  function box(c, x, y, w, h, color, fillAlpha, lw, bg) {
    rr(c, x, y, w, h, 7);
    c.fillStyle = bg || 'transparent'; if (bg) c.fill();
    c.globalAlpha = fillAlpha == null ? 0.14 : fillAlpha; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
    c.lineWidth = lw || 1.5; c.strokeStyle = color; c.setLineDash([]); c.stroke();
  }
  function line(c, pts, color, lw, dash) {
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.strokeStyle = color; c.lineWidth = lw || 2; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]);
  }
  function arrow(c, x1, y1, x2, y2, color, lw, dash) {
    var a = Math.atan2(y2 - y1, x2 - x1), hl = 9;
    line(c, [[x1, y1], [x2 - Math.cos(a) * 3, y2 - Math.sin(a) * 3]], color, lw || 2, dash);
    c.beginPath(); c.moveTo(x2, y2);
    c.lineTo(x2 - hl * Math.cos(a - 0.45), y2 - hl * Math.sin(a - 0.45));
    c.lineTo(x2 - hl * Math.cos(a + 0.45), y2 - hl * Math.sin(a + 0.45));
    c.closePath(); c.fillStyle = color; c.fill();
  }
  function pkt(c, x, y, color, label, textColor) {
    rr(c, x - 8, y - 6, 16, 12, 3); c.fillStyle = color; c.fill();
    if (label) T(c, label, x, y - 13, textColor || color, 10, 'center', true);
  }
  function btn(controls, text, onclick, secondary) {
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    if (secondary !== false) b.className = 'secondary-btn';
    b.addEventListener('click', onclick);
    controls.appendChild(b);
    return b;
  }
  function slider(controls, id, label, min, max, val, oninput, fmt) {
    var wrap = document.createElement('div'); wrap.className = 'slider-ctl';
    var l = document.createElement('label'); l.setAttribute('for', id); l.textContent = label + ' ';
    var out = document.createElement('output'); out.setAttribute('for', id);
    var inp = document.createElement('input');
    inp.type = 'range'; inp.id = id; inp.min = min; inp.max = max; inp.step = 1; inp.value = val;
    function upd() { out.textContent = fmt ? fmt(+inp.value) : inp.value; }
    inp.addEventListener('input', function () { upd(); oninput(+inp.value); });
    upd();
    l.appendChild(out); wrap.appendChild(l); wrap.appendChild(inp); controls.appendChild(wrap);
    return inp;
  }

  // o: {w, h, stepDt, advance(dt), render(c, p), status(), controls(el, refresh), onClick(x, y)}
  function mount(canvas, controls, o) {
    var ctx = setupCanvas(canvas, o.w, o.h);
    var card = canvas.closest('.concept-card');
    var statusEl = card ? card.querySelector('.status') : null;
    var lastStatus = null, userPaused = false, pauseBtn, loop;

    function render() {
      o.render(ctx, palette());
      if (o.status && statusEl) {
        var s = o.status();
        if (s !== lastStatus) { statusEl.textContent = s; lastStatus = s; }
      }
    }
    function advance(dt) {
      var n = Math.max(1, Math.ceil(dt / 0.05));
      for (var i = 0; i < n; i++) o.advance(dt / n);
    }
    function refresh() { if (!loop.isPlaying()) render(); }
    function label() { pauseBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play'; }

    loop = Anim.loop(function (dt) { advance(dt); render(); }, { fps: 30 });
    if (o.controls) o.controls(controls, refresh);
    pauseBtn = btn(controls, 'Pause', function () {
      if (loop.isPlaying()) { loop.pause(); userPaused = true; } else { userPaused = false; loop.play(); }
      label();
    });
    btn(controls, 'Step', function () {
      loop.pause(); userPaused = true; advance(o.stepDt || 0.4); render(); label();
    });
    label();
    render();

    if (o.onClick) {
      canvas.addEventListener('click', function (e) {
        var r = canvas.getBoundingClientRect();
        o.onClick((e.clientX - r.left) * o.w / r.width, (e.clientY - r.top) * o.h / r.height);
        refresh();
      });
    }
    if (!RM && typeof IntersectionObserver !== 'undefined') {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (userPaused) return;
          if (en.isIntersecting) { loop.play(); } else { loop.pause(); }
          label();
        });
      }).observe(canvas);
    }
    return { refresh: refresh, render: render };
  }

  // ------------------------------------------------------------------
  // 1. RDMA vs TCP
  // ------------------------------------------------------------------
  function initRdmaTcp(canvas, controls) {
    var PATH = {
      tcp: [[115, 65], [115, 130], [115, 195], [485, 195], [485, 130], [485, 65]],
      rdma: [[115, 65], [190, 65], [190, 195], [410, 195], [410, 65], [485, 65]]
    };
    var DUR = { tcp: 3.8, rdma: 1.3 };
    var st = { mode: 'tcp', t: 0, hold: 0 };
    if (RM) st.t = DUR.tcp;
    var card;

    function host(c, p, x, name, cpuX) {
      box(c, x, 12, 200, 216, p.border, 0.0, 1.5);
      T(c, name, x + 100, 28, p.muted, 12, 'center', true);
      box(c, x + 15, 45, 170, 40, p.accent, 0.12, 1.5, p.surface); T(c, 'Application memory', x + 100, 65, p.text, 12.5, 'center');
      var tcp = st.mode === 'tcp', col = tcp ? p.warn : p.muted;
      box(c, cpuX, 108, 140, 44, col, tcp ? 0.2 : 0.05, 1.5, p.surface);
      T(c, 'CPU + kernel stack', cpuX + 70, 124, p.text, 12, 'center', true);
      T(c, tcp ? 'busy: copies, TCP' : 'idle: bypassed', cpuX + 70, 141, col, 11, 'center');
      box(c, x + 15, 175, 170, 40, p.accent, 0.12, 1.5, p.surface); T(c, 'NIC', x + 100, 195, p.text, 12.5, 'center', true);
    }
    card = mount(canvas, controls, {
      w: W, h: 262, stepDt: 0.35,
      advance: function (dt) {
        var d = DUR[st.mode];
        if (st.t < d) st.t = Math.min(d, st.t + dt);
        else { st.hold += dt; if (st.hold > 1.0) { st.t = 0; st.hold = 0; } }
      },
      render: function (c, p) {
        c.clearRect(0, 0, W, 262);
        var path = PATH[st.mode], col = st.mode === 'tcp' ? p.warn : p.ok;
        line(c, path, col, 2, [5, 5]);
        host(c, p, 15, 'Sender host', 30);
        host(c, p, 385, 'Receiver host', 430);
        T(c, 'network', 300, 183, p.muted, 11, 'center');
        var f = st.t / DUR[st.mode], pt = pointAt(path, f);
        if (f < 1) pkt(c, pt[0], pt[1], col, null);
        if (f >= 1) T(c, 'delivered', 485, 100, col, 11, 'center', true);
        T(c, 'Illustrative speed. Paper (2 KB message): TCP 25.4 us, RDMA 1.7 us (Read/Write).', 300, 247, p.muted, 11.5, 'center');
      },
      status: function () {
        return st.mode === 'tcp'
          ? 'TCP: the data crosses the CPU and kernel on both hosts (copies and protocol processing).'
          : 'RDMA: the NICs read and write application memory directly; the CPUs are not on the data path.';
      },
      controls: function (el, refresh) {
        var bt, br;
        function set(m) {
          st.mode = m; st.t = RM ? DUR[m] : 0; st.hold = 0;
          bt.setAttribute('aria-pressed', m === 'tcp'); br.setAttribute('aria-pressed', m === 'rdma');
          refresh();
        }
        bt = btn(el, 'Show TCP path', function () { set('tcp'); }, false);
        br = btn(el, 'Show RDMA path', function () { set('rdma'); }, false);
        bt.setAttribute('aria-pressed', 'true'); br.setAttribute('aria-pressed', 'false');
      }
    });
  }

  // ------------------------------------------------------------------
  // 2. RoCEv2
  // ------------------------------------------------------------------
  function initRoce(canvas, controls) {
    var st = { target: RM ? 1 : 0, b: RM ? 1 : 0 }; // b: 0 = InfiniBand, 1 = RoCEv2
    var IB = ['IB network layer (GRH, routing by LID)', 'IB link layer (credit-based flow control)', 'IB physical layer'];
    var ETH = ['UDP (destination port 4791)', 'IP (routable)', 'Ethernet link layer (PFC lives here)', 'Ethernet physical layer'];
    mount(canvas, controls, {
      w: W, h: 292, stepDt: 0.5,
      advance: function (dt) {
        var d = st.target - st.b, s = 1.6 * dt;
        st.b = Math.abs(d) <= s ? st.target : st.b + Math.sign(d) * s;
      },
      render: function (c, p) {
        c.clearRect(0, 0, W, 292);
        function row(y, label, color, alpha) {
          c.globalAlpha = alpha; box(c, 100, y, 400, 34, color, 0.16);
          T(c, label, 300, y + 17, p.text, 13, 'center'); c.globalAlpha = 1;
        }
        row(12, 'Application (verbs API)', p.accent, 1);
        row(54, 'InfiniBand transport (queue pairs, ACK/NAK)', p.accent, 1);
        T(c, 'same in both', 506, 33, p.muted, 11.5, 'left');
        var b = st.b;
        if (b < 0.5) IB.forEach(function (s, i) { row(98 + i * 42 + b * 14, s, p.warn, 1 - 2 * b); });
        if (b > 0.5) ETH.forEach(function (s, i) { row(98 + i * 42 - (1 - b) * 14, s, p.ok, 2 * b - 1); });
        var msg = b >= 0.5 ? 'RoCEv2: the same transport rides in UDP/IP/Ethernet, so ordinary routed switches carry it.'
          : 'InfiniBand: its own network and link layers, so it needs a dedicated InfiniBand fabric.';
        T(c, msg, 300, 276, p.muted, 12, 'center');
      },
      status: function () {
        return st.target === 1 ? 'Showing RoCEv2: Ethernet, IP and UDP replace the InfiniBand lower layers.'
          : 'Showing InfiniBand: the native lower layers.';
      },
      controls: function (el, refresh) {
        var bi, br;
        function set(t) {
          st.target = t; bi.setAttribute('aria-pressed', t === 0); br.setAttribute('aria-pressed', t === 1);
          if (RM) st.b = t;
          refresh();
        }
        bi = btn(el, 'InfiniBand stack', function () { set(0); }, false);
        br = btn(el, 'RoCEv2 stack', function () { set(1); }, false);
        bi.setAttribute('aria-pressed', String(!RM)); br.setAttribute('aria-pressed', String(RM));
      }
    });
  }

  // ------------------------------------------------------------------
  // 3. Lossless network
  // ------------------------------------------------------------------
  function initLossless(canvas, controls) {
    var st = { b: createBuffer({ pfc: true }), time: 0, dropFlash: 0, msg: '', burst: false };
    if (RM) { // static end state: a burst already handled with PFC
      bufferOffer(st.b, 40);
      for (var i = 0; i < 400; i++) bufferStep(st.b, 0.05);
    }
    var pfcBtn;
    function msgFor(ev) {
      if (ev === 'drop') return 'Buffer full: arriving packets are dropped.';
      if (ev === 'pause-sent') return 'Buffer hit XOFF: the switch sends PAUSE upstream.';
      if (ev === 'pause-active') return 'Sender received PAUSE and holds its packets (nothing is lost).';
      if (ev === 'resume-sent') return 'Buffer drained to XON: the switch sends RESUME.';
      return 'Sender resumes sending.';
    }
    mount(canvas, controls, {
      w: W, h: 250, stepDt: 0.4,
      advance: function (dt) {
        st.time += dt;
        var ev = bufferStep(st.b, dt);
        if (st.dropFlash > 0) st.dropFlash -= dt;
        ev.forEach(function (e) { st.msg = msgFor(e); if (e === 'drop') st.dropFlash = 0.6; });
      },
      render: function (c, p) {
        var b = st.b;
        c.clearRect(0, 0, W, 250);
        // sender
        box(c, 15, 55, 120, 120, p.accent, 0.1);
        T(c, 'Sender', 75, 70, p.text, 13, 'center', true);
        var n = Math.ceil(b.backlog - 1e-9), i;
        for (i = 0; i < Math.min(n, 40); i++) {
          c.fillStyle = b.upstreamPaused ? p.muted : p.accent;
          c.fillRect(27 + (i % 8) * 13, 88 + Math.floor(i / 8) * 13, 10, 10);
        }
        T(c, n + ' queued', 75, 165, p.muted, 11.5, 'center');
        // link to switch
        arrow(c, 135, 115, 250, 115, p.muted, 2);
        if (b.sending) for (i = 0; i < 4; i++) pkt(c, 140 + ((st.time * 110 + i * 28) % 105), 115, p.accent, null);
        // pause frame back
        if (b.paused) {
          arrow(c, 250, 140, 135, 140, p.bad, 3, b.upstreamPaused ? [] : [6, 4]);
          T(c, 'PAUSE', 192, 154, p.bad, 12, 'center', true);
        }
        // switch + gauge
        box(c, 250, 22, 140, 205, p.border, 0, 1.5, p.surface);
        T(c, 'Switch buffer', 320, 38, p.text, 13, 'center', true);
        var gx = 285, gy = 55, gw = 50, gh = 150, f = Math.min(1, b.level / b.capacity);
        c.strokeStyle = p.muted; c.lineWidth = 1.5; c.strokeRect(gx, gy, gw, gh);
        var full = b.level >= b.capacity - 1e-6;
        c.fillStyle = full ? p.bad : (b.paused ? p.warn : p.ok);
        c.fillRect(gx, gy + gh * (1 - f), gw, gh * f);
        T(c, 'full', gx + gw + 5, gy + 2, p.muted, 10.5, 'left');
        if (b.pfc) {
          [[b.xoff, 'XOFF'], [b.xon, 'XON']].forEach(function (t) {
            var y = gy + gh * (1 - t[0] / b.capacity);
            line(c, [[gx - 6, y], [gx + gw + 4, y]], p.text, 1.5, [4, 3]);
            T(c, t[1], gx + gw + 5, y, p.text, 10.5, 'left', true);
          });
        }
        if (st.dropFlash > 0) {
          for (i = 0; i < 3; i++) {
            var fy = gy - 10 + (0.6 - st.dropFlash) * 60 + i * 6;
            pkt(c, gx + 10 + i * 15, Math.min(fy, gy + 30), p.bad, null);
          }
          T(c, 'dropped', gx + gw / 2, gy - 12, p.bad, 11.5, 'center', true);
        }
        // receiver
        arrow(c, 390, 115, 470, 115, p.muted, 2);
        box(c, 470, 55, 115, 120, p.ok, 0.1);
        T(c, 'Receiver', 527, 70, p.text, 13, 'center', true);
        T(c, 'got ' + Math.floor(b.delivered + 1e-9), 527, 115, p.ok, 15, 'center', true);
        T(c, 'lost ' + Math.floor(b.dropped + 1e-9), 320, 240, b.dropped >= 1 ? p.bad : p.muted, 13, 'center', true);
        T(c, b.pfc ? 'PFC on' : 'PFC off', 527, 150, b.pfc ? p.ok : p.bad, 12, 'center', true);
      },
      status: function () {
        var b = st.b;
        if (b.backlog < 1e-6 && b.level < 1e-6 && b.delivered < 1e-6 && !st.msg)
          return 'Idle. Press Send burst: packets arrive faster than the switch can drain them.';
        if (b.backlog < 1e-6 && b.level < 1e-6)
          return 'Burst finished: ' + Math.floor(b.delivered + 1e-9) + ' delivered, ' + Math.floor(b.dropped + 1e-9) + ' dropped.';
        return st.msg || 'Burst in progress.';
      },
      controls: function (el, refresh) {
        btn(el, 'Send burst', function () {
          if (st.b.backlog + st.b.level > 100) { st.msg = 'A burst is already in progress; wait for it to drain or press Reset.'; }
          else { bufferOffer(st.b, 40); st.msg = 'Burst of 40 packets sent.'; }
          refresh();
        }, false);
        pfcBtn = btn(el, 'PFC: on (click to turn off)', function () {
          var on = !st.b.pfc; bufferSetPfc(st.b, on);
          pfcBtn.textContent = on ? 'PFC: on (click to turn off)' : 'PFC: off (click to turn on)';
          st.msg = on ? 'PFC turned on.' : 'PFC turned off: the switch will no longer pause the sender.';
          refresh();
        });
        btn(el, 'Reset', function () {
          st.b = createBuffer({ pfc: st.b.pfc }); st.msg = ''; st.dropFlash = 0; refresh();
        });
      }
    });
  }

  // ------------------------------------------------------------------
  // 4. PFC (buffer, PAUSE, RESUME)
  // ------------------------------------------------------------------
  function initPfc(canvas, controls) {
    var st = { b: createBuffer({ pfc: true, drain: 4 }), time: 0, samp: 0, hist: [], msg: '', resumeFlash: 0 };
    function msgFor(e) {
      return { 'drop': 'Buffer overflowed.',
        'pause-sent': 'Level reached XOFF: PAUSE sent. Packets already in flight still arrive (headroom).',
        'pause-active': 'Upstream received PAUSE and stopped; the buffer drains.',
        'resume-sent': 'Level fell to XON: RESUME sent.',
        'resume-active': 'Upstream resumed sending; the buffer fills again.' }[e];
    }
    function record(dt) {
      st.samp += dt;
      while (st.samp >= 0.1) {
        st.samp -= 0.1;
        st.hist.push({ l: st.b.level, p: st.b.paused });
        if (st.hist.length > 120) st.hist.shift();
      }
    }
    function sim(dt) {
      st.time += dt;
      bufferStep(st.b, dt).forEach(function (e) {
        st.msg = msgFor(e) || st.msg; if (e === 'resume-sent') st.resumeFlash = 1.2;
      });
      if (st.resumeFlash > 0) st.resumeFlash -= dt;
      record(dt);
    }
    if (RM) { bufferOffer(st.b, 80); for (var i = 0; i < 300; i++) sim(0.05); }
    mount(canvas, controls, {
      w: W, h: 262, stepDt: 0.4,
      advance: sim,
      render: function (c, p) {
        var b = st.b, i;
        c.clearRect(0, 0, W, 262);
        box(c, 12, 85, 95, 80, p.accent, 0.1); T(c, 'Upstream', 59, 111, p.text, 12.5, 'center', true);
        T(c, b.upstreamPaused ? 'paused' : (b.backlog > 0 ? 'sending' : 'idle'), 59, 133, b.upstreamPaused ? p.bad : p.muted, 11.5, 'center');
        arrow(c, 107, 115, 195, 115, p.muted, 2);
        if (b.sending) for (i = 0; i < 3; i++) pkt(c, 112 + ((st.time * 90 + i * 28) % 78), 115, p.accent, null);
        if (b.paused) {
          arrow(c, 195, 150, 107, 150, p.bad, 3, b.upstreamPaused ? [] : [6, 4]);
          T(c, 'PAUSE', 151, 165, p.bad, 12, 'center', true);
        } else if (st.resumeFlash > 0) {
          arrow(c, 195, 150, 107, 150, p.ok, 3);
          T(c, 'RESUME', 151, 165, p.ok, 12, 'center', true);
        }
        box(c, 195, 18, 165, 205, p.border, 0, 1.5, p.surface);
        T(c, 'Downstream switch', 277, 34, p.text, 12.5, 'center', true);
        var gx = 215, gy = 48, gw = 42, gh = 160, f = Math.min(1, b.level / b.capacity);
        c.strokeStyle = p.muted; c.lineWidth = 1.5; c.strokeRect(gx, gy, gw, gh);
        c.fillStyle = b.paused ? p.warn : p.ok; c.fillRect(gx, gy + gh * (1 - f), gw, gh * f);
        var yoff = gy + gh * (1 - b.xoff / b.capacity), yon = gy + gh * (1 - b.xon / b.capacity);
        line(c, [[gx - 5, yoff], [gx + gw + 4, yoff]], p.text, 1.5, [4, 3]);
        line(c, [[gx - 5, yon], [gx + gw + 4, yon]], p.text, 1.5, [4, 3]);
        T(c, 'XOFF: send PAUSE', gx + gw + 7, yoff, p.text, 10.5, 'left', true);
        T(c, 'XON: send RESUME', gx + gw + 7, yon, p.text, 10.5, 'left', true);
        T(c, 'headroom', gx + gw + 7, (gy + yoff) / 2, p.muted, 10.5, 'left');
        T(c, 'buffer: ' + b.level.toFixed(0) + ' / ' + b.capacity + ' pkts', 277, 214, p.muted, 11, 'center');
        // chart
        var cx = 392, cy = 42, cw = 196, ch = 150;
        T(c, 'Buffer level, last 12 s', cx + cw / 2, 26, p.text, 12, 'center', true);
        c.strokeStyle = p.border; c.lineWidth = 1; c.strokeRect(cx, cy, cw, ch);
        function ly(v) { return cy + ch * (1 - v / b.capacity); }
        for (i = 0; i < st.hist.length; i++) {
          if (st.hist[i].p) { c.globalAlpha = 0.14; c.fillStyle = p.bad; c.fillRect(cx + i * cw / 120, cy, cw / 120 + 0.5, ch); c.globalAlpha = 1; }
        }
        line(c, [[cx, ly(b.xoff)], [cx + cw, ly(b.xoff)]], p.muted, 1, [4, 3]);
        line(c, [[cx, ly(b.xon)], [cx + cw, ly(b.xon)]], p.muted, 1, [4, 3]);
        if (st.hist.length > 1) {
          line(c, st.hist.map(function (h, k) { return [cx + k * cw / 120, ly(h.l)]; }), p.accent, 2);
        }
        T(c, 'shaded = PAUSE asserted', cx + cw / 2, cy + ch + 14, p.muted, 11, 'center');
        T(c, st.msg || 'Press Start traffic.', 12, 245, p.muted, 12, 'left');
      },
      status: function () { return st.msg || 'Idle. Press Start traffic to send 80 packets towards the downstream switch.'; },
      controls: function (el, refresh) {
        btn(el, 'Start traffic', function () {
          if (st.b.backlog > 300) { st.msg = 'Plenty of traffic is already queued.'; }
          else { bufferOffer(st.b, 80); st.msg = 'Traffic started: the sender is faster than the drain rate.'; }
          refresh();
        }, false);
        slider(el, 'pfc-drain', 'Egress drain rate', 1, 10, 4, function (v) { st.b.drain = v; refresh(); },
          function (v) { return v + ' pkt/s'; });
        btn(el, 'Reset', function () {
          st.b = createBuffer({ pfc: true, drain: +document.getElementById('pfc-drain').value });
          st.hist = []; st.msg = ''; st.resumeFlash = 0; refresh();
        });
      }
    });
  }

  // ------------------------------------------------------------------
  // 5. ECN + CNP + RP/NP/CP
  // ------------------------------------------------------------------
  function initEcn(canvas, controls) {
    var G = 1 / 256, X_RP = 125, X_CP = 300, X_NP = 475, V = 150, VC = 190;
    var st = { rp: { rc: 40, rt: 40, alpha: 1 }, pk: [], cnp: [], spawn: 0, mark: false, recov: 0, msg: '', cuts: 0 };
    if (RM) { st.rp = { rc: 40, rt: 40, alpha: 1 }; st.rp = rpOnCnp(st.rp, G); st.cuts = 1; st.msg = 'A CNP arrived: the rate was cut.'; }
    function sim(dt) {
      st.spawn += dt;
      var gap = Math.min(1.6, 0.45 * 40 / Math.max(st.rp.rc, 0.5));
      if (st.spawn >= gap) { st.spawn = 0; st.pk.push({ x: X_RP, marked: false, past: false }); }
      st.pk = st.pk.filter(function (q) {
        q.x += V * dt;
        if (!q.past && q.x >= X_CP) {
          q.past = true;
          if (st.mark) { q.marked = true; st.mark = false; st.msg = 'CP set the ECN mark (CE) on a packet instead of dropping it.'; }
        }
        if (q.x >= X_NP) {
          if (q.marked) { st.cnp.push({ x: X_NP }); st.msg = 'NP saw a marked packet and sends a CNP back to the sender.'; }
          return false;
        }
        return true;
      });
      st.cnp = st.cnp.filter(function (m) {
        m.x -= VC * dt;
        if (m.x <= X_RP) {
          st.rp = rpOnCnp(st.rp, G); st.cuts++; st.recov = 0;
          st.msg = 'RP received the CNP: RT = RC, RC = RC(1 - alpha/2). The rate dropped and packets thin out.';
          return false;
        }
        return true;
      });
      st.recov += dt;
      if (st.recov >= 0.6) { st.recov = 0; st.rp = rpRecover(st.rp); }
    }
    mount(canvas, controls, {
      w: W, h: 262, stepDt: 0.4, advance: sim,
      render: function (c, p) {
        var i;
        c.clearRect(0, 0, W, 262);
        arrow(c, 125, 95, 475, 95, p.muted, 2);
        arrow(c, 475, 175, 125, 175, p.muted, 2, [5, 4]);
        [[15, 'RP', 'sender NIC', 'reaction point', p.accent], [245, 'CP', 'switch', 'congestion point', p.warn],
         [475, 'NP', 'receiver NIC', 'notification point', p.ok]].forEach(function (b) {
          box(c, b[0], 55, 110, 80, b[4], 0.12, 1.5, p.surface);
          T(c, b[1], b[0] + 55, 80, p.text, 18, 'center', true);
          T(c, b[2], b[0] + 55, 102, p.text, 12, 'center');
          T(c, b[3], b[0] + 55, 44, b[4], 11.5, 'center', true);
        });
        T(c, 'marks if queue long', 300, 122, p.muted, 10, 'center');
        T(c, 'CNP (congestion notification) travels back', 300, 192, p.muted, 11.5, 'center');
        st.pk.forEach(function (q) { pkt(c, q.x, 95, q.marked ? p.warn : p.accent, q.marked ? 'CE' : null, p.warn); });
        st.cnp.forEach(function (m) { pkt(c, m.x, 175, p.bad, 'CNP', p.bad); });
        if (st.mark) T(c, 'next packet will be marked', 300, 68, p.warn, 11.5, 'center', true);
        // rate bar
        var rp = st.rp, bx = 15, bw = 300;
        T(c, 'Sending rate at RP', bx, 218, p.text, 12.5, 'left', true);
        c.strokeStyle = p.muted; c.lineWidth = 1.5; c.strokeRect(bx, 228, bw, 16);
        c.fillStyle = p.accent; c.fillRect(bx, 228, bw * rp.rc / 40, 16);
        line(c, [[bx + bw * rp.rt / 40, 224], [bx + bw * rp.rt / 40, 248]], p.warn, 2);
        T(c, 'RC ' + rp.rc.toFixed(1) + ' Gbps', bx + bw + 12, 232, p.text, 12.5, 'left', true);
        T(c, 'RT ' + rp.rt.toFixed(1) + '   alpha ' + rp.alpha.toFixed(2), bx + bw + 12, 250, p.muted, 11.5, 'left');
      },
      status: function () {
        return st.msg || 'One flow at 40 Gbps. Press Mark a packet to simulate the switch marking one.';
      },
      onClick: function (x, y) { if (y < 140 && x > 200 && x < 420) st.mark = true; },
      controls: function (el, refresh) {
        btn(el, 'Mark a packet (ECN)', function () {
          st.mark = true; st.msg = 'The next packet through the switch will be marked.'; refresh();
        }, false);
        btn(el, 'Reset', function () {
          st.rp = { rc: 40, rt: 40, alpha: 1 }; st.pk = []; st.cnp = []; st.mark = false; st.msg = ''; refresh();
        });
      }
    });
  }

  // ------------------------------------------------------------------
  // 6. Fairness / victim flow
  // ------------------------------------------------------------------
  function initVictim(canvas, controls) {
    var PATHS = {
      A: [[95, 65], [170, 125], [380, 125], [430, 125], [520, 65], [558, 65]],
      V: [[95, 215], [170, 155], [380, 155], [430, 155], [520, 215], [558, 215]]
    };
    function lens(pts) {
      var out = [0];
      for (var i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      return out;
    }
    var L = { A: lens(PATHS.A), V: lens(PATHS.V) }, SPEED = 130, GAP = 0.32;
    var st = { cong: false, phase: 0, paused: false, time: 0, flows: { A: [], V: [] }, spawn: { A: 0, V: 0 }, done: { A: [], V: [] } };
    function at(flow, s) {
      var l = L[flow], total = l[l.length - 1];
      return pointAt(PATHS[flow], s / total);
    }
    function sim(dt) {
      st.time += dt;
      if (st.cong) { st.phase += dt; st.paused = (st.phase % 1.6) >= 0.8; } else { st.paused = false; }
      ['A', 'V'].forEach(function (f) {
        var arr = st.flows[f], total = L[f][L[f].length - 1], block = L[f][2];
        st.spawn[f] += dt;
        if (!st.paused && st.spawn[f] >= GAP && (arr.length === 0 || arr[arr.length - 1].s > 16)) { st.spawn[f] = 0; arr.push({ s: 0 }); }
        for (var i = 0; i < arr.length; i++) {
          var lim = Infinity;
          if (st.paused && arr[i].s <= block) lim = block - 2;
          if (i > 0) lim = Math.min(lim, arr[i - 1].s - 14);
          arr[i].s = Math.max(arr[i].s, Math.min(arr[i].s + SPEED * dt, lim));
        }
        while (arr.length && arr[0].s >= total) { arr.shift(); st.done[f].push(st.time); }
        st.done[f] = st.done[f].filter(function (t) { return t > st.time - 3; });
      });
    }
    function gbps(f) { return Math.min(10, st.done[f].length / 3 * GAP * 10); }
    for (var k = 0; k < 160; k++) sim(0.05); // pre-roll to steady state
    if (RM) { st.cong = true; st.phase = 0.8; for (k = 0; k < 160; k++) sim(0.05); }
    var card;
    card = mount(canvas, controls, {
      w: W, h: 312, stepDt: 0.4, advance: sim,
      render: function (c, p) {
        var i;
        c.clearRect(0, 0, W, 312);
        // shared link band
        box(c, 170, 108, 210, 62, st.paused ? p.bad : p.border, st.paused ? 0.15 : 0.0, 1.5, p.surface);
        T(c, st.paused ? 'T1 to T2: PAUSE (whole port)' : 'T1 to T2: one shared link', 275, 100, st.paused ? p.bad : p.muted, 11.5, 'center', true);
        line(c, PATHS.A, p.border, 1.5, [4, 4]); line(c, PATHS.V, p.border, 1.5, [4, 4]);
        [['Sender A', 40, 65, p.accent], ['Victim VS', 190, 215, p.warn]].forEach(function (s) {
          box(c, 15, s[1], 80, 50, s[3], 0.14); T(c, s[0], 55, s[1] + 25, p.text, 11.5, 'center', true);
        });
        box(c, 380, 105, 50, 70, p.border, 0, 1.5, p.surface);
        T(c, 'T2', 405, 94, p.text, 12, 'center', true);
        c.strokeStyle = p.muted; c.lineWidth = 1; c.strokeRect(375, 182, 60, 10);
        c.fillStyle = st.cong ? p.bad : p.ok; c.fillRect(375, 182, st.cong ? 54 : 6, 10);
        T(c, 'queue for R', 405, 204, p.muted, 10.5, 'center');
        box(c, 558 - 28, 40, 66, 50, st.cong ? p.bad : p.accent, 0.14); T(c, 'R', 563, 65, p.text, 13, 'center', true);
        box(c, 558 - 28, 190, 66, 50, p.warn, 0.14); T(c, 'VR', 563, 215, p.text, 13, 'center', true);
        T(c, st.cong ? 'many senders' : 'idle', 563, 32, st.cong ? p.bad : p.muted, 10.5, 'center');
        T(c, 'path idle', 563, 252, p.muted, 10.5, 'center');
        ['A', 'V'].forEach(function (f) {
          st.flows[f].forEach(function (q) { var pt = at(f, q.s); pkt(c, pt[0], pt[1], f === 'A' ? p.accent : p.warn, null); });
        });
        [['A', 'Flow A to R', p.accent, 270], ['V', 'Victim flow to VR', p.warn, 292]].forEach(function (r) {
          T(c, r[1], 15, r[3], p.text, 12.5, 'left', true);
          c.strokeStyle = p.muted; c.lineWidth = 1.5; c.strokeRect(160, r[3] - 7, 250, 14);
          c.fillStyle = r[2]; c.fillRect(160, r[3] - 7, 250 * gbps(r[0]) / 10, 14);
          T(c, gbps(r[0]).toFixed(1) + ' Gbps', 420, r[3], p.text, 12.5, 'left', true);
        });
      },
      status: function () {
        if (!st.cong) return 'Both flows run at full speed (10 Gbps, illustrative). Press Congest receiver R.';
        return st.paused ? 'T2 pauses the whole T1 link: the victim flow stops too, although its path to VR is idle.'
          : 'Link resumed, but pauses keep repeating: the victim flow stays well below full speed.';
      },
      controls: function (el, refresh) {
        var b = btn(el, 'Congest receiver R', function () {
          st.cong = !st.cong; st.phase = 0.8;
          b.textContent = st.cong ? 'Clear congestion' : 'Congest receiver R';
          b.setAttribute('aria-pressed', st.cong);
          refresh();
        }, false);
        b.setAttribute('aria-pressed', 'false');
        if (RM) { b.textContent = 'Clear congestion'; b.setAttribute('aria-pressed', 'true'); }
      }
    });
  }

  // ------------------------------------------------------------------
  // 7. Routing loop + TTL
  // ------------------------------------------------------------------
  function initLoop(canvas, controls) {
    var NODES = [[300, 62, 'A'], [450, 190, 'B'], [150, 190, 'C']];
    var SRC = [110, 62], LEG = 0.75;
    var st = { init: 8, pkt: null, leg: 0, from: SRC, to: 0, trace: [], dead: 0, msg: '' };
    function send() {
      st.pkt = { ttl: st.init, hops: 0, dropped: false }; st.leg = 0; st.from = SRC; st.to = 0;
      st.trace = []; st.dead = 0; st.msg = 'Packet sent with TTL ' + st.init + '.';
    }
    function sim(dt) {
      if (!st.pkt) return;
      if (st.pkt.dropped) { st.dead += dt; if (st.dead > 2.4) send(); return; }
      st.leg += dt / LEG;
      if (st.leg >= 1) {
        st.pkt = ttlHop(st.pkt); st.trace.push(st.pkt.ttl);
        var name = NODES[st.to][2];
        if (st.pkt.dropped) { st.msg = 'Router ' + name + ' decremented TTL to 0 and dropped the packet after ' + st.pkt.hops + ' hops.'; }
        else { st.msg = 'Router ' + name + ' decremented TTL to ' + st.pkt.ttl + ' and forwarded it.'; st.from = [NODES[st.to][0], NODES[st.to][1]]; st.to = (st.to + 1) % 3; st.leg = 0; }
      }
    }
    send();
    if (RM) { for (var i = 0; i < 400 && !st.pkt.dropped; i++) sim(0.05); }
    mount(canvas, controls, {
      w: W, h: 262, stepDt: 0.5, advance: sim,
      render: function (c, p) {
        c.clearRect(0, 0, W, 262);
        box(c, 15, 40, 90, 44, p.accent, 0.12); T(c, 'Source', 60, 62, p.text, 12.5, 'center', true);
        box(c, 495, 40, 90, 44, p.muted, 0.06); T(c, 'Destination', 540, 62, p.muted, 12, 'center');
        arrow(c, 105, 62, 260, 62, p.muted, 2);
        // loop edges A->B->C->A
        [[0, 1], [1, 2], [2, 0]].forEach(function (e) {
          var a = NODES[e[0]], b = NODES[e[1]];
          var ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
          var k = Math.min(40 / Math.max(Math.abs(Math.cos(ang)), 1e-6), 28 / Math.max(Math.abs(Math.sin(ang)), 1e-6));
          arrow(c, a[0] + Math.cos(ang) * k, a[1] + Math.sin(ang) * k, b[0] - Math.cos(ang) * k, b[1] - Math.sin(ang) * k, p.muted, 2);
        });
        T(c, 'forwarding entries point around the loop', 300, 135, p.muted, 11.5, 'center');
        NODES.forEach(function (n, i) {
          var hot = st.pkt && st.pkt.dropped && ((st.pkt.hops - 1) % 3) === i;
          box(c, n[0] - 36, n[1] - 22, 72, 44, hot ? p.bad : p.warn, hot ? 0.3 : 0.14, 1.5, p.surface);
          T(c, 'Router ' + n[2], n[0], n[1], p.text, 12, 'center', true);
        });
        if (st.pkt) {
          var d = st.pkt.dropped;
          if (!d) {
            var tgt = NODES[st.to], f = Math.min(1, st.leg);
            var a0 = st.from, tx = tgt[0], ty = tgt[1];
            var x = a0[0] + (tx - a0[0]) * f, y = a0[1] + (ty - a0[1]) * f;
            pkt(c, x, y, p.accent, null);
            T(c, 'TTL ' + st.pkt.ttl, x, y - 16, p.accent, 13, 'center', true);
          } else {
            var nd = NODES[(st.pkt.hops - 1) % 3];
            T(c, 'TTL 0: dropped', nd[0], nd[1] + 38, p.bad, 12.5, 'center', true);
          }
        }
        T(c, 'TTL after each router:', 15, 244, p.muted, 12, 'left', true);
        var tx2 = 175;
        st.trace.slice(-16).forEach(function (v) {
          c.fillStyle = v === 0 ? p.bad : p.accent; rr(c, tx2, 235, 26, 18, 4); c.fill();
          T(c, String(v), tx2 + 13, 244, v === 0 ? '#fff' : p.onAccent, 12, 'center', true); tx2 += 28;
        });
      },
      status: function () { return st.msg; },
      controls: function (el, refresh) {
        btn(el, 'Send packet', function () { send(); refresh(); }, false);
        slider(el, 'ttl-init', 'Initial TTL', 2, 16, 8, function (v) { st.init = v; send(); refresh(); });
      }
    });
  }

  // ------------------------------------------------------------------
  // 8. Cyclic buffer dependency
  // ------------------------------------------------------------------
  function initCbd(canvas, controls) {
    var SW = [{ n: 'A', x: 150, y: 40 }, { n: 'B', x: 370, y: 40 }, { n: 'D', x: 370, y: 190 }, { n: 'C', x: 150, y: 190 }];
    var BW = 90, BH = 58;
    var st = SW.map(function () { return { full: false, lv: 0.15 }; });
    if (RM) st.forEach(function (s) { s.full = true; s.lv = 1; });
    var btns = [], card;
    function lit() { return st.filter(function (s) { return s.full; }).length; }
    function toggle(i) {
      st[i].full = !st[i].full;
      btns[i].setAttribute('aria-pressed', st[i].full);
      if (RM) st[i].lv = st[i].full ? 1 : 0.15;
      card.refresh();
    }
    function ctr(i) { return [SW[i].x + BW / 2, SW[i].y + BH / 2]; }
    card = mount(canvas, controls, {
      w: W, h: 292, stepDt: 0.4,
      advance: function (dt) { st.forEach(function (s) { var t = s.full ? 1 : 0.15; s.lv += Math.sign(t - s.lv) * Math.min(Math.abs(t - s.lv), 1.5 * dt); }); },
      render: function (c, p) {
        c.clearRect(0, 0, W, 292);
        var i, k = lit();
        for (i = 0; i < 4; i++) {
          var a = SW[i], b = SW[(i + 1) % 4], on = st[i].full && st[i].lv > 0.95;
          var a0 = ctr(i), b0 = ctr((i + 1) % 4), ang = Math.atan2(b0[1] - a0[1], b0[0] - a0[0]);
          var col = p.accent, hx = Math.abs(Math.cos(ang)) > 0.5;
          var x1 = a0[0] + Math.cos(ang) * (hx ? BW / 2 + 4 : 0), y1 = a0[1] + Math.sin(ang) * (hx ? 0 : BH / 2 + 4);
          var x2 = b0[0] - Math.cos(ang) * (hx ? BW / 2 + 4 : 0), y2 = b0[1] - Math.sin(ang) * (hx ? 0 : BH / 2 + 4);
          arrow(c, x1, y1, x2, y2, col, 3);
          var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
          T(c, a.n + ' needs space in ' + b.n, mx + (hx ? 0 : (a.x > 250 ? 14 : -14)), my + (hx ? (a.y < 100 ? -14 : 14) : 0),
            p.muted, 11.5, hx ? 'center' : (a.x > 250 ? 'left' : 'right'), false);
        }
        for (i = 0; i < 4; i++) {
          var s = SW[i];
          box(c, s.x, s.y, BW, BH, st[i].full ? p.bad : p.accent, 0.1, 2, p.surface);
          T(c, 'Switch ' + s.n, s.x + BW / 2, s.y + 14, p.text, 12.5, 'center', true);
          c.strokeStyle = p.muted; c.lineWidth = 1; c.strokeRect(s.x + 10, s.y + 28, BW - 20, 18);
          c.fillStyle = st[i].full ? p.bad : p.ok; c.fillRect(s.x + 10, s.y + 28, (BW - 20) * st[i].lv, 18);
        }
        var cx = 300, cy = 145;
        T(c, 'A, B, D, C, back to A', cx, cy - 8, p.text, 14, 'center', true);
        T(c, k + ' of 4 buffers full (click a switch to fill or empty it)', cx, cy + 12, p.muted, 12, 'center');
        T(c, 'Each arrow X to Y: X needs free space in Y. The four arrows form a cycle of buffers.', 300, 276, p.muted, 11.5, 'center');
      },
      status: function () {
        return lit() + ' of 4 switch buffers are full. The dependency arrows are the same either way: they come from the ring of switches.';
      },
      onClick: function (x, y) {
        for (var i = 0; i < 4; i++) {
          if (x >= SW[i].x && x <= SW[i].x + BW && y >= SW[i].y && y <= SW[i].y + BH) { toggle(i); return; }
        }
      },
      controls: function (el) {
        SW.forEach(function (s, i) {
          var b = btn(el, 'Fill ' + s.n, function () { toggle(i); }, false);
          b.setAttribute('aria-pressed', RM ? 'true' : 'false'); btns.push(b);
        });
        btn(el, 'Clear all', function () {
          st.forEach(function (s, i) { s.full = false; btns[i].setAttribute('aria-pressed', 'false'); if (RM) s.lv = 0.15; });
          card.refresh();
        });
      }
    });
  }

  // ------------------------------------------------------------------
  // Page wiring
  // ------------------------------------------------------------------
  var INITS = {
    'rdma-tcp': initRdmaTcp, 'rocev2': initRoce, 'lossless': initLossless, 'pfc': initPfc,
    'ecn': initEcn, 'victim': initVictim, 'loop-ttl': initLoop, 'cbd': initCbd
  };

  function start() {
    var cards = document.querySelectorAll('.concept-card[data-concept]');
    Array.prototype.forEach.call(cards, function (card) {
      var init = INITS[card.getAttribute('data-concept')];
      var canvas = card.querySelector('canvas'), controls = card.querySelector('.controls');
      if (RM) { var cap = card.querySelector('.static-caption'); if (cap) cap.hidden = false; }
      if (init && canvas && controls) init(canvas, controls);
    });
    if (typeof Excerpts !== 'undefined') {
      Array.prototype.forEach.call(document.querySelectorAll('[data-quote]'), function (slot) {
        slot.innerHTML = Excerpts.html(slot.getAttribute('data-quote'), '../');
      });
    }
  }
  root.Concepts.start = start;
  root.Concepts.inits = {
    initRdmaTcp: initRdmaTcp, initRoce: initRoce, initLossless: initLossless, initPfc: initPfc,
    initEcn: initEcn, initVictim: initVictim, initLoop: initLoop, initCbd: initCbd
  };
})(typeof window !== 'undefined' ? window : globalThis);
