/*
 * ring-sim.js - a tiny, deterministic ring of four switches (A, B, C, D) used
 * by the animation pages to show how PFC pauses spread.
 *
 * IMPORTANT: this is a PEDAGOGICAL model. It is not packet-accurate and does
 * not reproduce the paper's packet-level results. Buffers hold whole packets,
 * every link moves at most one packet per tick, and there is no randomness. It
 * shows "one way it goes wrong" so students can poke at it; it does not claim
 * that any particular outcome is guaranteed.
 *
 * Topology and story
 *   Ring order (clockwise, as drawn): A -> B -> D -> C -> A.
 *   Normal operation: a host injects packets at A; they travel A -> B -> D and
 *   leave at D (counted in `delivered`). C sees no traffic.
 *   Routing bug ("error in switch D: all its traffic goes to switch C
 *   instead"): D forwards to C instead of leaving, and C forwards to A, so
 *   packets loop A -> B -> D -> C -> A. All four switches then sit on one
 *   cycle of dependencies.
 *   Finite load: with the bug on, nothing is delivered, so traffic tops the
 *   ring up only until the total number of queued packets (sum of buffers)
 *   reaches config.loopLoad. Top-up goes to the least-loaded switch that is
 *   not paused (ties: A, B, C, D), at most injectPerTick packets a tick. With
 *   the bug off, the host injects at A at up to injectPerTick a tick.
 *
 * PFC rules
 *   A switch "asserts PFC" (switch.paused = true) toward its upstream
 *   neighbour when its buffer >= pfcThreshold, or while forcedPfc is set.
 *   Upstream of A is the host and C, of B is A, of D is B, of C is D.
 *   A link into a paused switch moves nothing.
 *   Hysteresis: once asserted, PFC is released only when the buffer has fallen
 *   to pfcThreshold - 5 (or lower) and forcedPfc is not set.
 *   forcePfc(s, id) sets forcedPfc for exactly the next 10 ticks, then it
 *   clears itself. Unknown ids are ignored.
 *
 * State (plain JSON object)
 *   tick: number                      steps taken so far
 *   switches: [{id, buffer, misrouted, paused, forcedPfc, forcedLeft}]
 *       (in order A,B,C,D)
 *       buffer     packets queued (always within [0, capacity])
 *       misrouted  how many of the queued packets have been routed to C by the
 *                  bug (only D uses it; always <= buffer). Routing is decided
 *                  when a packet is queued at D, so switching the bug off does
 *                  not change the route of packets already queued there.
 *       paused     true while this switch asserts PFC to its upstream
 *       forcedPfc  true while a forced PFC is active
 *       forcedLeft remaining ticks of the forced PFC (0 when none)
 *   routingBug, traffic: boolean
 *   delivered: number                 packets that have left at D (total)
 *   deliveredLastWindow: number       packets delivered during the most recent
 *                                     20 ticks (sum of `recent`)
 *   recent: number[]                  deliveries of the last 20 ticks
 *   idleTicks: number                 consecutive ticks in which no packet moved
 *   lastMoves: [{from, to, count}]    packets moved per link in the most recent
 *       step; from/to are 'host', 'A'..'D' or 'out' (leaving the ring).
 *       Only links that moved something are listed.
 *   config: {capacity (12), pfcThreshold (8), injectPerTick (2),
 *            loopLoad (default 28)}
 *   All constants (capacity, threshold, hysteresis, loopLoad, injection) are chosen so the picture is easy to read; they are not taken from the paper.
 *
 * Tick order (everything is computed from the start-of-tick state, so the
 * result does not depend on switch iteration order)
 *   1. Forced PFC countdown: a switch with forcedLeft > 0 is forced this tick,
 *      then forcedLeft decreases by one.
 *   1b. While the bug is on, every packet queued at D is marked misrouted.
 *   2. Each switch's `paused` flag is recomputed from its start-of-tick buffer
 *      (threshold, hysteresis, forced).
 *   3. Candidate moves, in this fixed priority order, one packet per link:
 *        injection (bug off: host -> A; bug on: the top-up described above),
 *        A -> B, B -> D, then D's output: to C if D has a misrouted packet
 *        (queue head first), otherwise out of the ring, then C -> A.
 *      A move happens only if the source had a packet at the start of the
 *      tick, the receiving switch is not paused, and the receiver had spare
 *      room at the start of the tick (room is shared, earlier links first).
 *      Leaving the ring is never blocked.
 *   3b. Moves are applied together, so a packet moves at most one hop a tick.
 *   4. Counters (delivered, recent, idleTicks, lastMoves, tick) are updated.
 *
 * isFrozen(s): no packet moved for 20 consecutive ticks while at least one
 *   buffer is non-empty.
 */
(function (root) {
  'use strict';

  var IDS = ['A', 'B', 'C', 'D'];
  var WINDOW = 20;
  var FORCE_TICKS = 10;
  var HYSTERESIS = 5;

  function posInt(v, dflt, min) {
    v = Number(v);
    if (!isFinite(v)) return dflt;
    v = Math.floor(v);
    return v < min ? min : v;
  }

  function clone(s) { return JSON.parse(JSON.stringify(s)); }

  function create(opts) {
    opts = opts || {};
    var capacity = posInt(opts.capacity, 12, 1);
    var thr = posInt(opts.pfcThreshold, 8, 1);
    if (thr > capacity) thr = capacity;
    var inject = posInt(opts.injectPerTick, 2, 0);
    var loopLoad = posInt(opts.loopLoad, 4 * (thr - 1), 0);
    if (loopLoad > 4 * capacity) loopLoad = 4 * capacity;
    var recent = [];
    for (var i = 0; i < WINDOW; i++) recent.push(0);
    return {
      tick: 0,
      switches: IDS.map(function (id) {
        return { id: id, buffer: 0, misrouted: 0, paused: false, forcedPfc: false, forcedLeft: 0 };
      }),
      routingBug: false,
      traffic: false,
      delivered: 0,
      deliveredLastWindow: 0,
      recent: recent,
      idleTicks: 0,
      lastMoves: [],
      config: { capacity: capacity, pfcThreshold: thr, injectPerTick: inject, loopLoad: loopLoad }
    };
  }

  function step(s) {
    var n = clone(s);
    var cap = n.config.capacity;
    var thr = n.config.pfcThreshold;
    var resume = Math.max(0, thr - HYSTERESIS);
    var sw = n.switches;
    var start = sw.map(function (x) { return x.buffer; });

    if (n.routingBug) sw[3].misrouted = sw[3].buffer;
    var startMis = sw[3].misrouted;

    // 1 + 2: forced countdown and pause flags
    sw.forEach(function (x, i) {
      var forced = x.forcedLeft > 0;
      if (forced) x.forcedLeft -= 1;
      x.forcedPfc = x.forcedLeft > 0;
      var wasPaused = x.paused;
      var over = start[i] >= thr;
      var holding = wasPaused && start[i] > resume;
      x.paused = forced || over || holding;
    });

    // 3: candidate moves from start-of-tick state
    var room = start.map(function (b) { return cap - b; });
    var out = [0, 0, 0, 0];   // packets leaving each switch
    var inn = [0, 0, 0, 0];   // packets entering each switch
    var moves = [];
    var deliveredNow = 0;

    function link(from, to, fi, ti) {
      // fi: source switch index (or -1 for host); ti: target index (or -1 for out)
      var want = 1;
      if (fi < 0) want = n.traffic ? n.config.injectPerTick : 0;
      var count = 0;
      for (var k = 0; k < want; k++) {
        if (fi >= 0 && start[fi] - out[fi] <= 0) break;
        if (ti >= 0) {
          if (sw[ti].paused || room[ti] <= 0) break;
          room[ti] -= 1;
          inn[ti] += 1;
        } else {
          deliveredNow += 1;
        }
        if (fi >= 0) out[fi] += 1;
        count += 1;
      }
      if (count > 0) moves.push({ from: from, to: to, count: count });
    }

    var pop = start.reduce(function (a, b) { return a + b; }, 0);
    if (!n.routingBug) {
      link('host', 'A', -1, 0);
    } else if (n.traffic) {
      // finite load: top the ring up to loopLoad, one packet per tick (up to
      // injectPerTick), each into the least-loaded switch that can take it.
      var injected = {};
      for (var q = 0; q < n.config.injectPerTick && pop < n.config.loopLoad; q++) {
        var best = -1;
        for (var i = 0; i < 4; i++) {
          if (sw[i].paused || room[i] <= 0) continue;
          if (best < 0 || start[i] + inn[i] < start[best] + inn[best]) best = i;
        }
        if (best < 0) break;
        room[best] -= 1; inn[best] += 1; pop += 1;
        injected[best] = (injected[best] || 0) + 1;
      }
      Object.keys(injected).forEach(function (k) {
        moves.push({ from: 'host', to: IDS[k], count: injected[k] });
      });
    }
    link('A', 'B', 0, 1);
    link('B', 'D', 1, 3);
    if (startMis > 0) link('D', 'C', 3, 2);
    else link('D', 'out', 3, -1);
    link('C', 'A', 2, 0);
    var movedToC = startMis > 0 && out[3] > 0;

    // 3b + 4: apply and update counters
    sw.forEach(function (x, i) { x.buffer = start[i] - out[i] + inn[i]; });
    sw[3].misrouted = startMis - (movedToC ? 1 : 0) + (n.routingBug ? inn[3] : 0);
    n.delivered += deliveredNow;
    n.recent.push(deliveredNow);
    while (n.recent.length > WINDOW) n.recent.shift();
    n.deliveredLastWindow = n.recent.reduce(function (a, b) { return a + b; }, 0);
    n.idleTicks = moves.length === 0 ? n.idleTicks + 1 : 0;
    n.lastMoves = moves;
    n.tick += 1;
    return n;
  }

  function setRoutingBug(s, on) { var n = clone(s); n.routingBug = !!on; return n; }
  function setTraffic(s, on) { var n = clone(s); n.traffic = !!on; return n; }

  function forcePfc(s, id) {
    var n = clone(s);
    var i = typeof id === 'string' ? IDS.indexOf(id) : -1;
    if (i < 0) return n;
    n.switches[i].forcedPfc = true;
    n.switches[i].forcedLeft = FORCE_TICKS;
    return n;
  }

  function isFrozen(s) {
    return s.idleTicks >= WINDOW && s.switches.some(function (x) { return x.buffer > 0; });
  }

  // Which links are currently paused (for drawing). A link is paused when the
  // switch receiving from it asserts PFC.
  function links(s) {
    var p = {};
    s.switches.forEach(function (x) { p[x.id] = x.paused; });
    var l = [
      { from: 'host', to: 'A', paused: p.A },
      { from: 'A', to: 'B', paused: p.B },
      { from: 'B', to: 'D', paused: p.D }
    ];
    if (s.routingBug || s.switches[3].misrouted > 0) l.push({ from: 'D', to: 'C', paused: p.C });
    else l.push({ from: 'D', to: 'out', paused: false });
    l.push({ from: 'C', to: 'A', paused: p.A });
    return l;
  }

  var RingSim = {
    create: create, step: step, setRoutingBug: setRoutingBug, setTraffic: setTraffic,
    forcePfc: forcePfc, isFrozen: isFrozen, links: links, IDS: IDS, WINDOW: WINDOW
  };
  root.RingSim = RingSim;
  if (typeof module !== 'undefined' && module.exports) module.exports = RingSim;
})(typeof window !== 'undefined' ? window : globalThis);
