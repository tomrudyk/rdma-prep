'use strict';
/*
 * Part 1 packet game engine: senders -> switch queue -> receiver.
 *
 * Teaching model, not packet-accurate; not a reproduction of the paper's results.
 * Pure, deterministic, DOM-free. Game.step(state) returns a new plain-JSON state.
 *
 * Two-sentence version: when the switch gets too full, PFC pauses every sender.
 * With the slow-down signal on, the switch marks packets early, the receiver
 * tells the sender (CNP), and the sender halves its rate.
 *
 * Rules, exactly as implemented (one tick per Game.step):
 *  1. Links. Sender i reaches the switch over a link with a fixed delay in
 *     ticks: 1 for sender 0, 2 for every other sender (sender 0 is closer).
 *     A packet's `pos` advances 0..1 over the delay. The receiver link takes
 *     2 ticks (visual only: the packet is already delivered when it leaves).
 *  2. Senders. Each sender offers `rate` packets per tick (0..1, starts at 1)
 *     with an accumulator (acc += rate; send one packet when acc >= 1).
 *  3. Switch queue. Arriving packets join the queue (one counter per sender).
 *     If the queue is full the packet waits on the link (never dropped) and
 *     `overflow` is incremented; with the default pausePct this stays 0.
 *  4. Receiver. Drains exactly 1 packet per tick; it takes the nearest sender
 *     with a waiting packet first (lowest id).
 *  5. PFC. Backlog = packets in the queue + packets still on the sender links
 *     (the switch must keep room for what is already on the wire). When
 *     backlog >= pausePct % of capacity, ALL senders stop at once and
 *     pauseCount += 1. They may restart when backlog falls below
 *     (pausePct - 20) % (hysteresis). The RESUME message needs time to
 *     travel: sender 0 restarts at once, every other sender 4 ticks later.
 *     This 4 tick RESUME skew stands in for unequal path lengths (a longer
 *     link learns about RESUME later); it is a teaching device, not a literal
 *     property of PFC.
 *  6. Slow-down signal (only when `signal` is on). An arriving packet is marked
 *     if the backlog is above the warn level: low 20 %, mid 40 %, high 70 % of
 *     capacity. A marked packet makes the receiver send a CNP (at most one per
 *     sender per 5 ticks; the whole trip is lumped into one 2 tick delay). When
 *     the CNP arrives the sender halves its rate (floor 0.05). After 10 ticks
 *     without a CNP (ticks while paused do not count) the rate recovers by
 *     +0.02 per tick, up to 1. With the signal off nothing slows a sender
 *     except PAUSE.
 *  7. Fairness = min share / max share of delivered packets over the last 600
 *     ticks (1 when equal; 600 smooths the slow CNP/recovery cycle).
 *     Verdict: pauseFree = no pause in the last 100 ticks; fair = fairness >= 0.6.
 *
 * Tuning notes (the brief's rules could not satisfy tests (a)-(c) as first
 * written, so these constants were tuned and the tests left untouched):
 *  - Plain arrival-order service gives every sender a share equal to the time
 *    it is allowed to send, and a global pause alone treats everyone alike, so
 *    the "nearest sender wins" effect needs two concrete, deterministic parts:
 *    nearest-first service (rule 4) and the slower RESUME for far senders
 *    (rule 5). Together, with the signal off, shares come out well below 0.7
 *    for 3 to 8 senders.
 *  - Expected outcome: with the signal ON and a low or mid warn level, pauses
 *    stop after the first ~600 ticks and the verdict stays calm and fair (8
 *    senders may still pause a couple of times early on). A high warn level
 *    keeps pausing; with the signal OFF pauses never stop.
 *  - Backlog counts the wire so PFC has headroom and the queue never overflows.
 *  - Recovery was lowered from 0.05 to 0.02 per tick and does not run while
 *    paused: otherwise rates bounce back during every pause and 8 senders
 *    pause as often with an early warning as with a late one.
 */
(function (root) {
  var WINDOW = 600, LINE = 1, FAR_LAG = 4;
  var WARN = { low: 0.2, mid: 0.4, high: 0.7 };
  var CNP_GAP = 5, CNP_DELAY = 2, QUIET = 10, RECOVER = 0.02, MIN_RATE = 0.05, HYST = 20;
  var PAUSE_MEMORY = 100, FAIR_AT = 0.6;
  var DEFAULTS = { senders: 4, signal: false, warn: 'mid', pausePct: 80, capacity: 40 };

  function num(v, lo, hi, dflt) {
    if (typeof v !== 'number' && typeof v !== 'string') return dflt;
    if (typeof v === 'string' && v.trim() === '') return dflt;
    v = Number(v);
    if (!isFinite(v)) return v === Infinity ? hi : v === -Infinity ? lo : dflt;
    return Math.min(hi, Math.max(lo, v));
  }
  function clean(c, base) {
    c = c || {}; base = base || DEFAULTS;
    return {
      senders: Math.round(num(c.senders, 2, 8, base.senders)),
      signal: c.signal === undefined ? !!base.signal : c.signal === true || c.signal === 'true',
      warn: Object.prototype.hasOwnProperty.call(WARN, c.warn) ? c.warn : base.warn,
      pausePct: num(c.pausePct, 20, 100, base.pausePct),
      capacity: Math.round(num(c.capacity, 4, 200, base.capacity))
    };
  }
  function delayOf(id) { return id === 0 ? 1 : 2; }
  function mkSenders(n) {
    var a = [];
    for (var i = 0; i < n; i++) {
      a.push({ id: i, rate: LINE, sent: 0, delivered: 0, marked: 0,
        acc: (i * 0.37) % 1, wait: 0, q: 0, qm: 0, sinceCnp: 0, cool: 0 });
    }
    return a;
  }
  function create(opts) {
    var cfg = clean(opts, DEFAULTS);
    return {
      tick: 0, queue: 0, capacity: cfg.capacity, paused: false, pauseCount: 0, overflow: 0,
      lastPause: -1000, senders: mkSenders(cfg.senders), packets: [], cnps: [],
      hist: new Array(WINDOW).fill(-1), config: cfg
    };
  }
  function copy(s) { return JSON.parse(JSON.stringify(s)); }

  function setConfig(s, partial) {
    var n = copy(s);
    var cfg = clean(partial && typeof partial === 'object' ? partial : {}, n.config);
    var rebuilt = cfg.senders !== n.config.senders;
    n.config = cfg;
    n.capacity = cfg.capacity;
    if (rebuilt) {
      n.senders = mkSenders(cfg.senders); n.packets = []; n.cnps = [];
      n.queue = 0; n.paused = false; n.hist = new Array(WINDOW).fill(-1);
    }
    var over = n.senders.reduce(function (a, x) { return a + x.q; }, 0) - n.capacity;
    for (var i = n.senders.length - 1; i >= 0 && over > 0; i--) {
      var cut = Math.min(over, n.senders[i].q);
      n.senders[i].q -= cut; over -= cut;
      n.senders[i].qm = Math.min(n.senders[i].qm, n.senders[i].q);
    }
    n.queue = n.senders.reduce(function (a, x) { return a + x.q; }, 0);
    return n;
  }

  function step(prev) {
    var s = copy(prev), cfg = s.config, N = s.senders.length, i;
    s.tick += 1;
    var cap = s.capacity, hi = cap * cfg.pausePct / 100, lo = cap * Math.max(0, cfg.pausePct - HYST) / 100;
    var warnAt = cap * WARN[cfg.warn];

    // CNPs travel back to their sender
    var cn = [];
    for (i = 0; i < s.cnps.length; i++) {
      var c = s.cnps[i]; c.age += 1;
      if (c.age >= CNP_DELAY) {
        var sd = s.senders[c.to];
        if (sd) { sd.rate = Math.max(MIN_RATE, sd.rate / 2); sd.sinceCnp = 0; }
      } else cn.push(c);
    }
    s.cnps = cn;

    // PFC with hysteresis (decided on the queue at the start of the tick)
    var wire = 0;
    for (i = 0; i < s.packets.length; i++) if (s.packets[i].leg === 'in') wire += 1;
    var bl = s.queue + wire;
    if (!s.paused && bl >= hi) { s.paused = true; s.pauseCount += 1; }
    else if (s.paused && s.queue < lo) {
      s.paused = false;
      for (i = 0; i < N; i++) s.senders[i].wait = i === 0 ? 0 : FAR_LAG;
    }
    if (s.paused) s.lastPause = s.tick;

    // senders emit and adjust their rate
    for (i = 0; i < N; i++) {
      var x = s.senders[i];
      if (x.cool > 0) x.cool -= 1;
      if (!s.paused) x.sinceCnp += 1;
      if (cfg.signal && !s.paused && x.sinceCnp >= QUIET) x.rate = Math.min(LINE, x.rate + RECOVER);
      if (!s.paused && x.wait > 0) x.wait -= 1;
      else if (!s.paused) {
        x.acc += x.rate;
        if (x.acc >= 1) { x.acc -= 1; x.sent += 1; s.packets.push({ from: i, pos: 0, leg: 'in', marked: false, age: 0 }); }
      }
    }

    // move packets; arrivals join the queue in list (= emission) order
    var keep = [], q = s.queue;
    for (i = 0; i < s.packets.length; i++) {
      var p = s.packets[i];
      if (p.leg === 'out') {
        p.age += 1;
        if (p.age < 2) { p.pos = p.age / 2; keep.push(p); }
        continue;
      }
      var d = delayOf(p.from);
      p.age = Math.min(d, p.age + 1);
      if (p.age < d) { p.pos = p.age / d; keep.push(p); continue; }
      if (q >= cap) { s.overflow += 1; p.pos = 1; keep.push(p); continue; }
      var f = s.senders[p.from];
      if (cfg.signal && bl > warnAt) {
        f.marked += 1; f.qm += 1;
        if (f.cool === 0) { f.cool = CNP_GAP; s.cnps.push({ to: p.from, age: 0 }); }
      }
      f.q += 1; q += 1;
    }
    s.packets = keep;

    // receiver: 1 packet per tick, nearest sender first
    var served = -1;
    for (i = 0; i < N; i++) {
      var y = s.senders[i];
      if (y.q > 0) {
        y.q -= 1; y.delivered += 1; q -= 1; served = i;
        var mk = y.qm > 0; if (mk) y.qm -= 1;
        s.packets.push({ from: i, pos: 0, leg: 'out', marked: mk, age: 0 });
        break;
      }
    }
    s.queue = q;
    s.hist[s.tick % WINDOW] = served;
    return s;
  }

  function fairness(s) {
    var n = s.senders.length;
    if (n < 2) return 1;
    var cnt = s.senders.map(function () { return 0; }), k;
    for (k = 0; k < s.hist.length; k++) if (s.hist[k] >= 0 && s.hist[k] < n) cnt[s.hist[k]] += 1;
    var mx = Math.max.apply(null, cnt), mn = Math.min.apply(null, cnt);
    return mx === 0 ? 1 : mn / mx;
  }
  function verdict(s) {
    var pauseFree = !s.paused && s.tick - s.lastPause >= PAUSE_MEMORY;
    var fair = fairness(s) >= FAIR_AT;
    var message = pauseFree && fair ? 'Calm and fair: no pauses and everyone gets a similar share.'
      : !pauseFree && !fair ? 'Pauses keep firing and some senders get far more than others.'
      : !pauseFree ? 'Shares look fair, but the network is still being paused.'
      : 'No pauses, but some senders get far more than others.';
    return { pauseFree: pauseFree, fair: fair, message: message };
  }

  var Game = { create: create, step: step, setConfig: setConfig, fairness: fairness, verdict: verdict };
  root.Game = Game;
  if (typeof module !== 'undefined' && module.exports) module.exports = { Game: Game };
})(typeof window !== 'undefined' ? window : globalThis);
