(function (root) {
  'use strict';

  // RingView: draws a Ring state (js/ring.js) on a canvas.
  //
  //   var v = RingView.mount(container, {getState, motion})
  //   v.draw(progress?)  progress in [0, 1): packets of state.lastMoves are drawn on their way;
  //                      without it (or without motion) no moving dots are drawn
  //   v.destroy()        removes the canvas and listeners (safe to call twice)
  //
  // Layout: A top-left, B top-right, C bottom-right, D bottom-left, links clockwise.
  // Navy for the network, the warm signal colour only for PAUSE, hot buffers and the banner.

  var C = {
    paper: '#ffffff', ink: '#0b1f4b', text: '#1b2745', muted: '#56637f', mist: '#f1f4f9', mist2: '#e4e9f2',
    line: '#c9d3e3', signal: '#e8590c', signalDeep: '#b8440a', signalSoft: '#fff1e8',
  };
  var SERIF = 'Charter, "Bitstream Charter", "Iowan Old Style", Cambria, Georgia, serif';
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var NEXT = { A: 'B', B: 'C', C: 'D', D: 'A' };
  var PREV = { A: 'D', B: 'A', C: 'B', D: 'C' };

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
    var a = Math.atan2(y2 - y1, x2 - x1);
    var head = 6 + width * 1.6;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    if (ctx.setLineDash) ctx.setLineDash(dash || []);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(a) * head * 0.8, y2 - Math.sin(a) * head * 0.8);
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - Math.cos(a - 0.45) * head, y2 - Math.sin(a - 0.45) * head);
    ctx.lineTo(x2 - Math.cos(a + 0.45) * head, y2 - Math.sin(a + 0.45) * head);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function layout(W) {
    var narrow = W < 520;
    var H = narrow ? Math.round(W * 1.08) : Math.round(Math.min(W * 0.72, 470));
    var pad = narrow ? 4 : 12;
    var cardW = narrow ? Math.round((W - 2 * pad) * 0.37) : Math.min(196, Math.round(W * 0.31));
    var cardH = narrow ? 78 : 96;
    var edge = narrow ? 34 : 40;  // room above A for "in" and below D for "out"
    var xl = pad + cardW / 2, xr = W - pad - cardW / 2;
    var yt = edge + cardH / 2, yb = H - edge - cardH / 2;
    var cards = {
      A: { cx: xl, cy: yt }, B: { cx: xr, cy: yt }, C: { cx: xr, cy: yb }, D: { cx: xl, cy: yb },
    };
    Object.keys(cards).forEach(function (k) {
      var c = cards[k];
      c.x = c.cx - cardW / 2; c.y = c.cy - cardH / 2; c.w = cardW; c.h = cardH;
    });
    var gap = narrow ? 8 : 12;
    var paths = {
      AB: [cards.A.x + cardW + gap, yt, cards.B.x - gap, yt],
      BC: [xr, cards.B.y + cardH + gap, xr, cards.C.y - gap],
      CD: [cards.C.x - gap, yb, cards.D.x + cardW + gap, yb],
      DA: [xl, cards.D.y - gap, xl, cards.A.y + cardH + gap],
      inA: [xl, 4, xl, cards.A.y - 5],
      Dout: [xl, cards.D.y + cardH + 5, xl, H - 4],
    };
    return { W: W, H: H, narrow: narrow, cards: cards, cardW: cardW, cardH: cardH, paths: paths };
  }

  function pathFor(L, from, to) {
    if (from === 'in') return L.paths.inA;
    if (to === 'out') return L.paths.Dout;
    return L.paths[from + to] || null;
  }

  function valid(s) {
    return s && Array.isArray(s.switches) && s.switches.length === 4;
  }

  function describe(s) {
    if (!valid(s)) return 'A ring of four switches, A, B, C and D.';
    var parts = s.switches.map(function (x) { return x.id + ' holds ' + x.buffer; });
    var paused = s.switches.filter(function (x) { return x.paused; }).map(function (x) { return x.id + ' to ' + NEXT[x.id]; });
    var t = 'A ring of four switches: A to B to C to D' + (s.routingBug ? ', and D sends its packets back to A. ' : ', then out of the network. ') +
      'Buffers: ' + parts.join(', ') + '. Delivered: ' + s.delivered + '.';
    if (paused.length) t += ' Paused links: ' + paused.join(', ') + '.';
    if (s.frozen) t += ' Deadlock: no packet moves.';
    return t;
  }

  function mount(container, opts) {
    var o = opts || {};
    var getState = typeof o.getState === 'function' ? o.getState : function () { return null; };
    var motion = !!o.motion;
    var doc = root.document;
    var cv = doc.createElement('canvas');
    cv.className = 'toy-canvas ring-canvas';
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', describe(null));
    container.appendChild(cv);
    var ctx = cv.getContext ? cv.getContext('2d') : null;
    var L = null;
    var dead = false;
    var lastProgress;

    function size() {
      var w = 640;
      try {
        var r = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
        if (r && r.width > 0) w = r.width;
      } catch (e) { /* keep the default width */ }
      w = Math.max(280, Math.min(720, Math.floor(w)));
      if (L && L.W === w) return;
      L = layout(w);
      var dpr = Math.max(1, Math.min(3, root.devicePixelRatio || 1));
      cv.width = Math.round(L.W * dpr);
      cv.height = Math.round(L.H * dpr);
      cv.style.width = L.W + 'px';
      cv.style.height = L.H + 'px';
      cv.style.maxWidth = '100%';
      if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function onResize() { if (!dead) { L = null; size(); draw(lastProgress); } }
    if (root.addEventListener) root.addEventListener('resize', onResize);

    function drawCard(s, sw) {
      var c = L.cards[sw.id];
      var n = L.narrow;
      var prev = s.switches[['A', 'B', 'C', 'D'].indexOf(PREV[sw.id])];
      var hot = sw.buffer >= s.pfcThreshold || (prev && prev.paused);
      // card
      ctx.save();
      ctx.shadowColor = 'rgba(11, 31, 75, 0.14)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      rr(ctx, c.x, c.y, c.w, c.h, 14);
      ctx.fillStyle = C.paper;
      ctx.fill();
      ctx.restore();
      rr(ctx, c.x, c.y, c.w, c.h, 14);
      ctx.lineWidth = 2;
      ctx.strokeStyle = hot ? C.signal : C.ink;
      ctx.stroke();
      // name and count
      var ip = n ? 10 : 14;
      ctx.fillStyle = C.ink;
      ctx.font = '700 ' + (n ? 26 : 32) + 'px ' + SERIF;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(sw.id, c.x + ip, c.y + (n ? 32 : 40));
      ctx.font = '600 ' + (n ? 12 : 14) + 'px ' + SANS;
      ctx.fillStyle = hot ? C.signalDeep : C.muted;
      ctx.textAlign = 'right';
      ctx.fillText(sw.buffer + (n ? '' : (sw.buffer === 1 ? ' packet' : ' packets')), c.x + c.w - ip, c.y + (n ? 30 : 36));
      // buffer: one cell per packet slot
      var bx = c.x + ip, bw = c.w - 2 * ip, bh = n ? 12 : 16, by = c.y + c.h - ip - bh;
      var cap = Math.max(1, s.capacity || 1);
      var fill = hot ? C.signal : C.ink;
      if (cap <= 40) {
        var g = cap > 24 ? 1 : 2;
        var cw = (bw - g * (cap - 1)) / cap;
        for (var i = 0; i < cap; i++) {
          rr(ctx, bx + i * (cw + g), by, cw, bh, Math.min(2.5, cw / 2));
          ctx.fillStyle = i < sw.buffer ? fill : C.mist2;
          ctx.fill();
        }
      } else {
        rr(ctx, bx, by, bw, bh, 3); ctx.fillStyle = C.mist2; ctx.fill();
        rr(ctx, bx, by, bw * Math.min(1, sw.buffer / cap), bh, 3); ctx.fillStyle = fill; ctx.fill();
      }
      // pause level mark
      var mx = bx + bw * (s.pfcThreshold / cap) - (cap <= 40 ? 1 : 0);
      ctx.fillStyle = hot ? C.signalDeep : C.muted;
      ctx.fillRect(Math.round(mx) - 1, by - 5, 2, bh + 10);
    }

    function pill(x, y, label) {
      var n = L.narrow;
      ctx.font = '800 ' + (n ? 11 : 13) + 'px ' + SANS;
      var tw = ctx.measureText ? ctx.measureText(label).width : label.length * 8;
      var w = tw + (n ? 14 : 20), h = n ? 20 : 24;
      ctx.save();
      ctx.shadowColor = 'rgba(232, 89, 12, 0.35)';
      ctx.shadowBlur = 10;
      rr(ctx, x - w / 2, y - h / 2, w, h, h / 2);
      ctx.fillStyle = C.signal;
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 0.5);
      ctx.textBaseline = 'alphabetic';
    }

    function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

    function draw(progress) {
      if (dead || !ctx) return;
      lastProgress = progress;
      size();
      var s = getState();
      ctx.clearRect(0, 0, L.W, L.H);
      cv.setAttribute('aria-label', describe(s));
      if (!valid(s)) return;
      var n = L.narrow;
      var byId = {};
      s.switches.forEach(function (x) { byId[x.id] = x; });

      // in / out arrows
      var pin = L.paths.inA, pout = L.paths.Dout;
      var injecting = !byId.D.paused;
      arrow(ctx, pin[0], pin[1], pin[2], pin[3], injecting ? C.ink : C.line, 2);
      ctx.font = '600 ' + (n ? 12 : 14) + 'px ' + SANS;
      ctx.textAlign = 'left';
      ctx.fillStyle = C.muted;
      ctx.fillText('in', pin[0] + 10, pin[1] + (n ? 14 : 16));
      arrow(ctx, pout[0], pout[1], pout[2], pout[3], s.routingBug ? C.line : C.ink, 2, s.routingBug ? [3, 5] : null);
      ctx.fillStyle = C.muted;
      ctx.fillText('out', pout[0] + 10, pout[3] - (n ? 6 : 8));
      if (s.routingBug) {
        var mx = pout[0], my = (pout[1] + pout[3]) / 2;
        ctx.save();
        ctx.strokeStyle = C.signal;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mx - 6, my - 6); ctx.lineTo(mx + 6, my + 6);
        ctx.moveTo(mx + 6, my - 6); ctx.lineTo(mx - 6, my + 6);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = C.signalDeep;
        ctx.font = '600 ' + (n ? 12 : 14) + 'px ' + SANS;
        ctx.fillText(n ? 'route broken' : 'D’s route is broken', pout[0] + (n ? 40 : 46), pout[3] - (n ? 6 : 8));
      }

      // ring links
      var links = [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'A']];
      links.forEach(function (l) {
        var p = L.paths[l[0] + l[1]];
        var paused = byId[l[0]].paused;
        var bugLink = l[0] === 'D' && s.routingBug;
        var col = paused ? C.signal : (l[0] === 'D' && !s.routingBug ? C.line : C.ink);
        arrow(ctx, p[0], p[1], p[2], p[3], col, paused ? 2.5 : (bugLink ? 2.5 : 2), (l[0] === 'D' && !s.routingBug) ? [3, 5] : null);
      });

      // moving packets
      if (motion && typeof progress === 'number' && progress >= 0 && progress < 1 && Array.isArray(s.lastMoves)) {
        var t = ease(progress);
        s.lastMoves.forEach(function (m) {
          var p = pathFor(L, m.from, m.to);
          if (!p) return;
          for (var k = 0; k < Math.min(4, m.count || 1); k++) {
            var tk = Math.max(0, t - k * 0.12);
            var x = p[0] + (p[2] - p[0]) * tk, y = p[1] + (p[3] - p[1]) * tk;
            ctx.beginPath();
            ctx.arc(x, y, n ? 5 : 6, 0, Math.PI * 2);
            ctx.fillStyle = C.ink;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = C.paper;
            ctx.stroke();
          }
        });
      }

      // switch cards
      s.switches.forEach(function (sw) { drawCard(s, sw); });

      // PAUSE pills in the middle of paused links
      links.forEach(function (l) {
        if (!byId[l[0]].paused) return;
        var p = L.paths[l[0] + l[1]];
        pill((p[0] + p[2]) / 2, (p[1] + p[3]) / 2, 'PAUSE');
      });

      var cx = L.W / 2, cy = L.H / 2;
      if (!s.frozen) {
        // delivered counter in the middle of the ring
        ctx.textAlign = 'center';
        ctx.fillStyle = C.muted;
        ctx.font = '600 ' + (n ? 12 : 14) + 'px ' + SANS;
        ctx.fillText('Delivered', cx, cy - (n ? 22 : 30));
        ctx.fillStyle = C.ink;
        ctx.font = '700 ' + (n ? 30 : 40) + 'px ' + SERIF;
        ctx.fillText(String(s.delivered), cx, cy + (n ? 8 : 10));
        return;
      }

      // frozen: soften the network slightly, banner in the middle, counter just below it
      ctx.save();
      ctx.fillStyle = 'rgba(241, 244, 249, 0.3)';
      ctx.fillRect(0, 0, L.W, L.H);
      var bw = n ? Math.max(120, L.W * 0.42) : Math.min(L.W - 24, 300), bh = n ? 46 : 70;
      var by = cy - bh / 2 - (n ? 14 : 18);
      ctx.shadowColor = 'rgba(184, 68, 10, 0.35)';
      ctx.shadowBlur = 26;
      ctx.shadowOffsetY = 8;
      rr(ctx, cx - bw / 2, by, bw, bh, n ? 12 : 16);
      ctx.fillStyle = C.signal;
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 ' + (n ? 24 : 42) + 'px ' + SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Deadlock', cx, by + bh / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.font = '600 ' + (n ? 13 : 15) + 'px ' + SANS;
      ctx.fillStyle = C.ink;
      ctx.fillText('Delivered ' + s.delivered, cx, by + bh + (n ? 22 : 28));
    }

    function destroy() {
      if (dead) return;
      dead = true;
      if (root.removeEventListener) root.removeEventListener('resize', onResize);
      if (cv.parentNode) cv.parentNode.removeChild(cv);
    }

    size();
    return { draw: draw, destroy: destroy, canvas: cv };
  }

  var RingView = { mount: mount, describe: describe };
  root.RingView = RingView;
  if (typeof module !== 'undefined' && module.exports) module.exports = RingView;
})(typeof window !== 'undefined' ? window : globalThis);
