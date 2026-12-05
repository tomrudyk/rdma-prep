(function (root) {
  'use strict';

  // Ring: a tiny ring of four switches for Part 2 of the book.
  //
  // Teaching model, not packet-accurate, not a reproduction of the paper's simulations.
  // It is DOM-free, pure (each call returns a new state) and JSON-serialisable.
  //
  //   Ring.create({capacity, pfcThreshold, injectPerTick}?) -> state
  //   Ring.step(state)                 -> next state (one tick)
  //   Ring.setRoutingBug(state, on)    -> state with D's table broken (on) or fixed (off)
  //   Ring.links(state)                -> [{from, to, paused}] for A->B, B->C, C->D, D->A
  //   Ring.isFrozen(state)             -> true once nothing has moved for FREEZE_TICKS ticks
  //                                       while some buffer still holds packets
  //
  // The picture: packets enter at A and travel A -> B -> C -> D. A healthy D sends them out of
  // the network. A broken D sends them back to A instead, so they go round the ring.
  // Each switch has one buffer. A switch whose buffer reaches pfcThreshold sends PAUSE to the
  // switches feeding it (for A: switch D and the hosts that send into A). It sends RESUME once the
  // buffer is back down to pfcThreshold - RELEASE_GAP (a small hysteresis so pills do not flicker).
  // Each link that is not paused moves at most one packet per tick, and all moves of a tick are
  // computed from the state at the start of the tick.
  // Each packet waiting at D remembers where D's table sent it when it arrived, so fixing or
  // breaking the table later only affects packets that arrive afterwards.
  //
  // The default numbers below were picked for display: they make the picture readable
  // (a clear stretch of circulation with rising buffers before anything else happens).

  var IDS = ['A', 'B', 'C', 'D'];
  var DEFAULTS = { capacity: 20, pfcThreshold: 14, injectPerTick: 0.5 };
  var RELEASE_GAP = 2;
  var FREEZE_TICKS = 20;
  var OUT = 'out';   // D's table entry when healthy: leave the network
  var LOOP = 'A';    // D's table entry when broken: back to switch A

  function num(v, lo, hi, dflt) {
    var n = typeof v === 'number' && isFinite(v) ? v : dflt;
    return Math.min(hi, Math.max(lo, n));
  }

  function create(opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var capacity = Math.round(num(o.capacity, 2, 200, DEFAULTS.capacity));
    var pfcThreshold = Math.round(num(o.pfcThreshold, 1, capacity, Math.min(DEFAULTS.pfcThreshold, capacity)));
    var injectPerTick = num(o.injectPerTick, 0, 4, DEFAULTS.injectPerTick);
    return {
      tick: 0,
      capacity: capacity,
      pfcThreshold: pfcThreshold,
      injectPerTick: injectPerTick,
      switches: IDS.map(function (id) { return { id: id, buffer: 0, paused: false }; }),
      routes: [],          // FIFO of D's queued packets: where each one goes (OUT or LOOP)
      injectCarry: 0,      // lets injectPerTick be a fraction (e.g. 0.5 = one packet each second tick)
      routingBug: false,
      delivered: 0,
      frozen: false,
      lastMoves: [],
      idleTicks: 0,
    };
  }

  function clone(s) { return JSON.parse(JSON.stringify(s)); }

  function setRoutingBug(s, on) {
    var n = clone(s);
    n.routingBug = !!on;
    return n;
  }

  // switches[i].paused: the link i -> i+1 is paused by switch i+1.
  function links(s) {
    return s.switches.map(function (sw, i) {
      return { from: sw.id, to: IDS[(i + 1) % 4], paused: !!sw.paused };
    });
  }

  function isFrozen(s) { return !!s && s.idleTicks >= FREEZE_TICKS && s.switches.some(function (x) { return x.buffer > 0; }); }

  function step(s) {
    var n = clone(s);
    var sw = n.switches;
    var cap = n.capacity;
    var buf = sw.map(function (x) { return x.buffer; });   // start-of-tick snapshot
    var incoming = [0, 0, 0, 0];
    var outgoing = [0, 0, 0, 0];
    var moves = [];
    var room = function (j) { return cap - buf[j] - incoming[j]; };

    // D: the packet at the head of its queue goes where its route says.
    var head = n.routes.length ? n.routes[0] : null;
    if (head === OUT) {
      outgoing[3] = 1;
      moves.push({ from: 'D', to: OUT, count: 1 });
    } else if (head === LOOP && !sw[3].paused && room(0) > 0) {
      outgoing[3] = 1;
      incoming[0] += 1;
      moves.push({ from: 'D', to: 'A', count: 1 });
    }

    // A -> B, B -> C, C -> D
    for (var i = 0; i < 3; i++) {
      if (buf[i] > 0 && !sw[i].paused && room(i + 1) > 0) {
        outgoing[i] = 1;
        incoming[i + 1] += 1;
        moves.push({ from: IDS[i], to: IDS[i + 1], count: 1 });
      }
    }

    // Hosts -> A. A pauses its hosts together with D (one buffer, one PAUSE state: sw[3].paused).
    var injected = 0;
    if (!sw[3].paused) {
      n.injectCarry = Math.min(n.injectCarry + n.injectPerTick, Math.max(1, n.injectPerTick));
      injected = Math.max(0, Math.min(Math.floor(n.injectCarry + 1e-9), room(0)));
      n.injectCarry -= injected;
      if (injected > 0) {
        incoming[0] += injected;
        moves.push({ from: 'in', to: 'A', count: injected });
      }
    }

    // Apply.
    if (outgoing[3]) {
      if (n.routes.shift() === OUT) n.delivered += 1;
    }
    var arrivalsAtD = incoming[3];
    for (var k = 0; k < arrivalsAtD; k++) n.routes.push(n.routingBug ? LOOP : OUT);
    for (var j = 0; j < 4; j++) sw[j].buffer = buf[j] - outgoing[j] + incoming[j];
    sw[3].buffer = n.routes.length;

    // PAUSE / RESUME from the new buffers (with hysteresis).
    var th = n.pfcThreshold;
    var release = Math.max(0, th - RELEASE_GAP);
    for (var u = 0; u < 4; u++) {
      var down = sw[(u + 1) % 4].buffer;
      if (down >= th) sw[u].paused = true;
      else if (down <= release) sw[u].paused = false;
    }

    n.lastMoves = moves;
    n.idleTicks = moves.length ? 0 : n.idleTicks + 1;
    n.tick += 1;
    n.frozen = isFrozen(n);
    return n;
  }

  var Ring = { create: create, step: step, setRoutingBug: setRoutingBug, links: links, isFrozen: isFrozen,
    FREEZE_TICKS: FREEZE_TICKS };
  root.Ring = Ring;
  if (typeof module !== 'undefined' && module.exports) module.exports = Ring;
})(typeof window !== 'undefined' ? window : globalThis);
