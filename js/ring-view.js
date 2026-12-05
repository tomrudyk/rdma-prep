/*
 * ring-view.js - draws a RingSim state (js/ring-sim.js) on a canvas.
 *
 *   RingView.mount(canvas, getState) -> { draw(progress) }
 *     getState()  returns the current RingSim state.
 *     progress    0..1, how far the packets of the most recent tick have
 *                 travelled along their links (default 0.5).
 *
 * Picture: four switches in the ring order A -> B -> D -> C -> A, drawn
 * clockwise (A top-left, B top-right, D bottom-right, C bottom-left). Each
 * switch shows its buffer as a bar of cells with a dashed line at the PFC
 * threshold (the level at which the switch pauses its upstream neighbour);
 * the cells turn red at or above that line. Packets that moved in the last
 * tick are dots on their link. A link whose receiving switch asserts PFC is
 * drawn red with a PAUSE marker (hand icon). The bottom line shows the
 * delivered-packet counters and a FROZEN banner appears when RingSim.isFrozen.
 *
 * Layout and colours are DOM-free helpers (RingView.layout, linkSegment,
 * packetPos, palette) so they can be tested in Node; mount() handles the
 * canvas size, devicePixelRatio and theme (CSS variables).
 */
(function (root) {
  'use strict';

  var Sim = root.RingSim || (typeof require === 'function' ? require('./ring-sim.js') : null);
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  var RING = ['A', 'B', 'D', 'C'];
  var HOST_R = 15;

  // ---------------------------------------------------------------- pure helpers
  function layout(w, h) {
    var bw = Math.max(104, w * 0.19), bh = Math.max(56, h * 0.2);
    var L = {
      w: w, h: h, bw: bw, bh: bh,
      A: { x: w * 0.31, y: h * 0.25 },
      B: { x: w * 0.69, y: h * 0.25 },
      D: { x: w * 0.69, y: h * 0.70 },
      C: { x: w * 0.31, y: h * 0.70 }
    };
    // host inlets (where new packets come from) and the network exit
    L.inlet = {
      A: { x: w * 0.045, y: L.A.y },
      B: { x: w * 0.955, y: L.B.y },
      C: { x: w * 0.045, y: L.C.y },
      D: { x: L.D.x, y: Math.min(h * 0.93, L.D.y + bh / 2 + 34) }
    };
    L.out = { x: w * 0.95, y: L.D.y };
    L.center = { x: w / 2, y: (L.A.y + L.D.y) / 2 };
    return L;
  }

  function edge(L, id, side) {
    var c = L[id], hw = L.bw / 2, hh = L.bh / 2;
    if (side === 'left') return { x: c.x - hw, y: c.y };
    if (side === 'right') return { x: c.x + hw, y: c.y };
    if (side === 'top') return { x: c.x, y: c.y - hh };
    return { x: c.x, y: c.y + hh };
  }

  // Straight segment for a link; from/to are 'host', 'A'..'D' or 'out'.
  function linkSegment(L, from, to) {
    var a, b;
    if (from === 'host') {
      var inl = L.inlet[to] || L.inlet.A;
      var side = to === 'B' ? 'right' : to === 'D' ? 'bottom' : 'left';
      var tgt = edge(L, to in L.inlet ? to : 'A', side);
      var dx = tgt.x - inl.x, dy = tgt.y - inl.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      a = { x: inl.x + dx / d * HOST_R, y: inl.y + dy / d * HOST_R }; b = tgt;
    } else if (to === 'out') {
      a = edge(L, from, 'right'); b = L.out;
    } else if (from === 'A' && to === 'B') { a = edge(L, 'A', 'right'); b = edge(L, 'B', 'left'); }
    else if (from === 'B' && to === 'D') { a = edge(L, 'B', 'bottom'); b = edge(L, 'D', 'top'); }
    else if (from === 'D' && to === 'C') { a = edge(L, 'D', 'left'); b = edge(L, 'C', 'right'); }
    else if (from === 'C' && to === 'A') { a = edge(L, 'C', 'top'); b = edge(L, 'A', 'bottom'); }
    else { a = L[from] || L.center; b = L[to] || L.center; }
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }

  function packetPos(L, from, to, t) {
    var s = linkSegment(L, from, to);
    t = Math.max(0, Math.min(1, Number(t) || 0));
    return { x: s.x1 + (s.x2 - s.x1) * t, y: s.y1 + (s.y2 - s.y1) * t };
  }

  // Where the PAUSE marker of a link goes: its midpoint, moved outwards
  // (away from the ring centre) on the vertical links so the FROZEN banner in
  // the middle does not cover it.
  function markerPos(L, from, to) {
    var sg = linkSegment(L, from, to);
    var x = (sg.x1 + sg.x2) / 2, y = (sg.y1 + sg.y2) / 2;
    if (Math.abs(sg.x1 - sg.x2) < 1 && from !== 'host') x += x < L.center.x ? -40 : 40;
    return { x: x, y: y };
  }

  function palette(get, dark) {
    function v(name, dflt) { var x = get ? get(name) : ''; return x || dflt; }
    return {
      bg: v('--bg', '#fbfbfa'), surface: v('--surface', '#ffffff'), text: v('--text', '#1d2330'),
      muted: v('--muted', '#566074'), border: v('--border', '#d9dde5'), accent: v('--accent', '#1f5fd1'),
      red: dark ? '#ff7b7b' : '#c62828', redSoft: dark ? '#4a1d1d' : '#fde2e2',
      onRed: dark ? '#1a0505' : '#ffffff',
      packet: dark ? '#7ee0a4' : '#15803d'
    };
  }

  // ---------------------------------------------------------------- drawing
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  function arrow(ctx, s, color, width, dashed) {
    var dx = s.x2 - s.x1, dy = s.y2 - s.y1, len = Math.sqrt(dx * dx + dy * dy) || 1;
    var ux = dx / len, uy = dy / len, head = 9;
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    if (ctx.setLineDash) ctx.setLineDash(dashed ? [5, 5] : []);
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2 - ux * head, s.y2 - uy * head); ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(s.x2, s.y2);
    ctx.lineTo(s.x2 - ux * head - uy * head * 0.55, s.y2 - uy * head + ux * head * 0.55);
    ctx.lineTo(s.x2 - ux * head + uy * head * 0.55, s.y2 - uy * head - ux * head * 0.55);
    ctx.closePath(); ctx.fill();
  }

  function hand(ctx, x, y, color) {
    // a small raised palm: four fingers and a palm
    ctx.fillStyle = color;
    for (var i = 0; i < 4; i++) ctx.fillRect(x - 6 + i * 3.2, y - 8 + (i === 0 || i === 3 ? 2 : 0), 2.4, 7);
    ctx.fillRect(x - 6, y - 2, 12.2, 7);
    ctx.fillRect(x + 6, y - 1, 2.6, 4);
  }

  function pauseMarker(ctx, x, y, P) {
    var label = 'PAUSE';
    ctx.font = 'bold 11px ' + FONT;
    var tw = ctx.measureText(label).width || 36;
    var w = tw + 30, h = 20;
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 9);
    ctx.fillStyle = P.redSoft; ctx.fill();
    ctx.strokeStyle = P.red; ctx.lineWidth = 1.5; ctx.stroke();
    hand(ctx, x - w / 2 + 12, y + 1, P.red);
    ctx.fillStyle = P.red; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(label, x - w / 2 + 22, y + 1);
  }

  function drawSwitch(ctx, L, sw, cfg, P) {
    var c = L[sw.id], x = c.x - L.bw / 2, y = c.y - L.bh / 2;
    var hot = sw.buffer >= cfg.pfcThreshold;
    roundRect(ctx, x, y, L.bw, L.bh, 10);
    ctx.fillStyle = P.surface; ctx.fill();
    ctx.strokeStyle = sw.paused ? P.red : P.border; ctx.lineWidth = sw.paused ? 2.5 : 1.5; ctx.stroke();

    ctx.fillStyle = P.text; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.font = 'bold 15px ' + FONT;
    ctx.fillText('Switch ' + sw.id, x + 8, y + 6);
    ctx.font = '12px ' + FONT; ctx.fillStyle = hot ? P.red : P.muted; ctx.textAlign = 'left';
    ctx.fillText('buffer ' + sw.buffer + '/' + cfg.capacity, x + 8, y + 25);

    // buffer bar
    var bx = x + 8, bwid = L.bw - 16, by = y + L.bh - 24, bh = 14;
    var cell = bwid / cfg.capacity;
    ctx.fillStyle = P.bg; ctx.fillRect(bx, by, bwid, bh);
    for (var i = 0; i < sw.buffer; i++) {
      ctx.fillStyle = hot ? P.red : P.accent;
      ctx.fillRect(bx + i * cell + 0.75, by + 1, Math.max(1, cell - 1.5), bh - 2);
    }
    ctx.strokeStyle = P.border; ctx.lineWidth = 1; ctx.strokeRect(bx, by, bwid, bh);
    var tx = bx + cfg.pfcThreshold * cell;
    ctx.strokeStyle = P.red; ctx.lineWidth = 2;
    if (ctx.setLineDash) ctx.setLineDash([3, 2]);
    ctx.beginPath(); ctx.moveTo(tx, by - 4); ctx.lineTo(tx, by + bh + 4); ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);

    if (sw.forcedPfc) {
      ctx.font = 'bold 11px ' + FONT; ctx.fillStyle = P.red; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText('PFC fired here', c.x, y - 3);
    }
  }

  function drawHost(ctx, p, label, P) {
    ctx.beginPath(); ctx.arc(p.x, p.y, HOST_R, 0, Math.PI * 2);
    ctx.fillStyle = P.surface; ctx.fill(); ctx.strokeStyle = P.muted; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = P.muted; ctx.font = '9px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, p.x, p.y);
  }

  function render(ctx, L, s, progress, P) {
    var frozen = Sim && Sim.isFrozen ? Sim.isFrozen(s) : false;
    var cfg = s.config;
    ctx.clearRect(0, 0, L.w, L.h);
    ctx.fillStyle = P.bg; ctx.fillRect(0, 0, L.w, L.h);

    // base geometry: the exit and the (unused while healthy) D -> C link
    var links = Sim ? Sim.links(s) : [];
    var usesDC = links.some(function (l) { return l.from === 'D' && l.to === 'C'; });
    if (!usesDC) arrow(ctx, linkSegment(L, 'D', 'C'), P.border, 1.5, true);
    else arrow(ctx, linkSegment(L, 'D', 'out'), P.border, 1.5, true);

    // hosts
    drawHost(ctx, L.inlet.A, 'host', P);
    if (s.routingBug) ['B', 'C', 'D'].forEach(function (id) { drawHost(ctx, L.inlet[id], 'host', P); });
    if (s.routingBug) arrowsFromHosts(ctx, L, P);
    ctx.fillStyle = P.muted; ctx.font = '11px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText('leaves the', L.out.x, L.out.y + 8);
    ctx.fillText('network', L.out.x, L.out.y + 21);

    // active links
    links.forEach(function (l) {
      arrow(ctx, linkSegment(L, l.from, l.to), l.paused ? P.red : P.muted, l.paused ? 3 : 2, false);
    });

    s.switches.forEach(function (sw) { drawSwitch(ctx, L, sw, cfg, P); });

    // packets moved during the last tick
    var t = progress == null ? 0.5 : progress;
    (s.lastMoves || []).forEach(function (m) {
      for (var k = 0; k < m.count; k++) {
        var p = packetPos(L, m.from, m.to, Math.max(0, t - k * 0.25));
        ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = P.packet; ctx.fill();
        ctx.strokeStyle = P.surface; ctx.lineWidth = 1; ctx.stroke();
      }
    });

    // PAUSE markers on top
    links.forEach(function (l) {
      if (!l.paused) return;
      var m = markerPos(L, l.from, l.to);
      pauseMarker(ctx, m.x, m.y, P);
    });

    // counters
    ctx.fillStyle = P.text; ctx.font = '13px ' + FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('Delivered, last ' + (Sim ? Sim.WINDOW : 20) + ' ticks: ' + s.deliveredLastWindow +
      '    Total delivered: ' + s.delivered, 10, L.h - 8);
    ctx.textAlign = 'right'; ctx.fillStyle = P.muted;
    ctx.fillText('tick ' + s.tick, L.w - 10, L.h - 8);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = '12px ' + FONT;
    ctx.fillText(s.routingBug ? "D's routing: broken (sends to C)" : "D's routing: correct",
      10, 8);
    ctx.fillText('Traffic: ' + (s.traffic ? 'on' : 'off'), 10, 24);

    if (frozen) {
      var bw = Math.max(120, Math.min(L.w - 40, (L.B.x - L.A.x) - 30, 260)), bh = 46;
      roundRect(ctx, L.center.x - bw / 2, L.center.y - bh / 2, bw, bh, 10);
      ctx.fillStyle = P.red; ctx.fill();
      ctx.fillStyle = P.onRed; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 20px ' + FONT;
      ctx.fillText('FROZEN', L.center.x, L.center.y - 7);
      ctx.font = '11px ' + FONT;
      ctx.fillText('nothing moved for ' + (Sim ? Sim.WINDOW : 20) + ' ticks', L.center.x, L.center.y + 12);
    }
  }

  function arrowsFromHosts(ctx, L, P) {
    ['B', 'C', 'D'].forEach(function (id) { arrow(ctx, linkSegment(L, 'host', id), P.border, 1, false); });
  }

  // ---------------------------------------------------------------- mount
  function mount(canvas, getState) {
    var ctx = canvas.getContext('2d');
    var cssW = 0, cssH = 0, dpr = 1;

    // The picture is drawn at a logical width of 520-680 px. On narrower
    // screens CSS scales the canvas down (width 100%, height auto) so the
    // whole ring stays visible instead of being cramped.
    function size() {
      var parentW = Math.floor((canvas.parentNode && canvas.parentNode.clientWidth) || canvas.clientWidth || 640);
      var w = Math.max(520, Math.min(680, parentW));
      var h = Math.round(w * 0.66);
      var d = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      if (w !== cssW || h !== cssH || d !== dpr || canvas.width !== Math.round(w * d)) {
        cssW = w; cssH = h; dpr = d;
        canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
      }
      if (canvas.style) {
        var scaled = parentW < w;
        canvas.style.width = scaled ? '100%' : w + 'px';
        canvas.style.height = scaled ? 'auto' : h + 'px';
      }
    }

    function themed() {
      var get = null, dark = false;
      if (typeof getComputedStyle === 'function' && typeof document !== 'undefined') {
        var cs = getComputedStyle(document.documentElement);
        get = function (n) { return cs.getPropertyValue(n).trim(); };
      }
      if (typeof window !== 'undefined' && window.matchMedia) {
        dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      }
      return palette(get, dark);
    }

    function draw(progress) {
      var s = getState();
      if (!s || !ctx) return;
      size();
      if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      render(ctx, layout(cssW, cssH), s, progress, themed());
    }

    return { draw: draw };
  }

  var RingView = { mount: mount, layout: layout, linkSegment: linkSegment, packetPos: packetPos, markerPos: markerPos, palette: palette, RING: RING };
  root.RingView = RingView;
  if (typeof module !== 'undefined' && module.exports) module.exports = RingView;
})(typeof window !== 'undefined' ? window : globalThis);
