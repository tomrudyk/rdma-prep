/*
 * DCQCN fluid model (Zhu et al., "Congestion Control for Large-Scale RDMA
 * Deployments", SIGCOMM 2015, Sec. 5.1, Eqs. (5)-(9) and (11), p. 529).
 * Pure and DOM-free: browser global `FluidModel`, CommonJS export for Node tests.
 *
 * ---------------------------------------------------------------------------
 * UNITS
 *   Public parameters (what the playground shows):
 *     N               number of greedy flows sharing one bottleneck (integer)
 *     C_gbps          bottleneck capacity, Gbit/s               (paper: 40)
 *     Kmin_KB/Kmax_KB RED-ECN thresholds, KB (1 KB = 1000 B)    (paper: 5 / 200)
 *     Pmax            marking probability at Kmax, 0..1         (paper: 0.01)
 *     g               alpha gain, Eq. (1), 0 < g <= 1           (paper: 1/256)
 *     timer_us        rate-increase timer T, microseconds       (paper: 55)
 *     byteCounter_MB  rate-increase byte counter B, MB (1e6 B)  (paper: 10)
 *     RAI_mbps        additive increase step, Mbit/s            (paper: 40)
 *     F               fast-recovery steps                       (paper: 5)
 *     tauStar_us      control-loop delay tau*, microseconds     (paper: 50)
 *     tPFC_KB         per-ingress PFC threshold, KB             (paper Sec. 4: <= 24.47)
 *     initialRatesGbps optional start rate per flow, Gbit/s. Default: flow 1 at
 *                     line rate, all other flows at 0 (paper Sec. 5.2).
 *   Internal units (what the equations are integrated in):
 *     The model counts packets: p(t) is a per-packet marking probability and the
 *     exponents "tau*Rc", "B", "T*Rc" in Eqs. (7)-(9) are packet counts. We use a
 *     fixed packet size PKT_BYTES = 1000 B (so 1 KB of queue = 1 packet).
 *     rates Rc, Rt, C, RAI : packets / second   (Gbit/s * 1e9 / 8 / PKT_BYTES)
 *     queue q              : packets            (KB * 1000 / PKT_BYTES)
 *     B                    : packets            (MB * 1e6 / PKT_BYTES)
 *     T, tau, tau', tau*   : seconds
 *   Output: queueKB (KB), rateGbps (Gbit/s, one array per flow), t (seconds).
 *
 * ---------------------------------------------------------------------------
 * EQUATIONS (transcribed from p. 529; p~ = p(t - tau*), Rc~ = Rc(t - tau*))
 *   (5)  p(t) = 0                                      if q <= Kmin
 *             = (q - Kmin)/(Kmax - Kmin) * Pmax        if Kmin < q <= Kmax
 *             = 1                                      if q > Kmax
 *   (6)  dq/dt = N Rc(t) - C ;  (11) with unequal flows: dq/dt = sum_i Rc_i(t) - C
 *   (7)  dα/dt = g/τ' * ( (1 - (1 - p~)^(τ' Rc~)) - α(t) )
 *   (8)  dRt/dt = -(Rt - Rc)/τ * (1 - (1 - p~)^(τ Rc~))
 *               + RAI * Rc~ * (1 - p~)^(F B)      * p~ / ((1 - p~)^(-B)      - 1)
 *               + RAI * Rc~ * (1 - p~)^(F T Rc~)  * p~ / ((1 - p~)^(-T Rc~)  - 1)
 *   (9)  dRc/dt = -Rc α/(2τ) * (1 - (1 - p~)^(τ Rc~))
 *               + (Rt - Rc)/2 * Rc~ p~ / ((1 - p~)^(-B)     - 1)
 *               + (Rt - Rc)/2 * Rc~ p~ / ((1 - p~)^(-T Rc~) - 1)
 *   Eqs. (7)-(9) are written once per flow; flows couple only through q (Eq. 11).
 *   τ' (alpha update interval, Eq. 2) = 55 us (Sec. 5.2). τ in (8)-(9) is not in
 *   Table 2; it is the CNP generation interval, fixed at 50 us by hardware (Sec. 5.2:
 *   "CNP generation interval is fixed at 50us"), so τ = 50 us here.
 *   Hyper-increase is ignored, as in the paper.
 *
 * NUMERICS
 *   Explicit Euler, default dt = 1 us (0.2 s = 200k steps), with ring buffers for
 *   the delayed values q(t - tau*) and Rc_i(t - tau*). The removable singularities
 *   p/((1-p)^(-n) - 1) -> 1/n as p -> 0 are evaluated in closed form with
 *   log1p/expm1, and the relaxation terms are capped at one full step so very
 *   aggressive settings cannot make Euler overshoot. Rates are kept in [0, C]
 *   (a NIC cannot send above line rate), q >= 0, α in [0, 1].
 *   PFC is ignored in the dynamics (as in the paper); pfcFraction reports the
 *   fraction of time the busiest ingress queue would exceed tPFC. Following Sec. 4
 *   (PFC is per ingress port, ECN on the egress queue) each flow is assumed to
 *   arrive on its own ingress port, holding a share of the egress queue
 *   proportional to its rate: ingress_i = q * Rc_i / sum(Rc).
 *
 * KNOWN LIMITATION: LARGE INCAST (read this before captioning a playground run)
 *   This is a faithful transcription of the equations on p. 529, but with the
 *   Fig. 14 parameters the printed model has a RED-region equilibrium (queue between
 *   Kmin and Kmax, p < Pmax) only for small and medium N. The steady queue grows
 *   with N: N=2 p=7.8e-4 q=20.2 KB, N=4 q=41.8 KB, N=8 q=93.8 KB, N=12 q=152.9 KB,
 *   N=14 q=184.4 KB. From N=15 up (FluidModel.LIMIT_CYCLE_N) the equilibrium would
 *   need q > Kmax = 200 KB, so there is none. The model then settles into a limit
 *   cycle: at N=16 the queue swings between 0 and about 250 KB with a period of
 *   about 40 ms, and total throughput dips to about 31 Gbps when the queue empties.
 *   This contradicts the paper's Sec. 5.2 / Fig. 12b (no buffer starvation at 16:1,
 *   low queue variation with g = 1/256). The paper does not give its solver or
 *   initial conditions. Do NOT present a 16:1 run of this model as "the paper's
 *   result". Caption it as a model limitation.
 *   An independent review estimated the onset at N of about 12-16. In this
 *   implementation the measured onset is N=15 (N=14 settles at 184 KB).
 *   Initial conditions: starting every flow at line rate is unrealistic here,
 *   because PFC is not modelled. The peak queue is about 467 KB for N=2 and about
 *   9.9 MB for N=16. The default start (flow 1 at C, others at 0) follows Sec. 5.2.
 */
(function (root) {
  'use strict';

  var PKT_BYTES = 1000;
  var TAU_CNP_S = 50e-6;   // τ in Eqs. (8)-(9): CNP generation interval
  var TAU_ALPHA_S = 55e-6; // τ' in Eq. (7): alpha update interval
  var MAX_N = 64;
  // N at/above which the Fig. 14 params have no RED-region equilibrium in this model
  // (limit cycle instead; measured: N=14 settles at 184 KB, N=15 oscillates).
  var LIMIT_CYCLE_N = 15;

  var defaults = Object.freeze({
    N: 2,
    C_gbps: 40,
    Kmin_KB: 5,
    Kmax_KB: 200,
    Pmax: 0.01,
    g: 1 / 256,
    timer_us: 55,
    byteCounter_MB: 10,
    RAI_mbps: 40,
    F: 5,
    tauStar_us: 50,
    tPFC_KB: 24.47
  });

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  // Read a number, fall back to `def` if missing/non-numeric, clamp to [lo, hi].
  function readNum(src, key, def, lo, hi, warnings, label, unit) {
    var v = src[key];
    if (v === undefined) return def;
    if (!isNum(v)) {
      warnings.push(label + ' is not a valid number: using the paper value ' + def + unit + '.');
      return def;
    }
    if (v < lo) {
      warnings.push(label + ' = ' + v + unit + ' is too small: using ' + lo + unit + '.');
      return lo;
    }
    if (v > hi) {
      warnings.push(label + ' = ' + v + unit + ' is too large: using ' + hi + unit + '.');
      return hi;
    }
    return v;
  }

  function sanitize(params, opts) {
    var p = params || {};
    var o = opts || {};
    var w = [];
    var out = {};

    var N = p.N === undefined ? defaults.N : p.N;
    if (!isNum(N) || N < 1) {
      w.push('N (number of flows) must be at least 1: using N = 1.');
      N = 1;
    } else if (N > MAX_N) {
      w.push('N = ' + N + ' is more flows than the playground supports: using N = ' + MAX_N + '.');
      N = MAX_N;
    } else if (Math.round(N) !== N) {
      w.push('N must be a whole number of flows: using N = ' + Math.round(N) + '.');
      N = Math.round(N);
    }
    out.N = N;

    out.C_gbps = readNum(p, 'C_gbps', defaults.C_gbps, 1, 400, w, 'Link capacity C', ' Gbps');

    var kmin = readNum(p, 'Kmin_KB', defaults.Kmin_KB, 0, 10000, w, 'Kmin', ' KB');
    var kmax = readNum(p, 'Kmax_KB', defaults.Kmax_KB, 0, 10000, w, 'Kmax', ' KB');
    out.cutoff = false;
    if (kmin >= kmax) {
      w.push('Kmin >= Kmax (' + kmin + ' KB >= ' + kmax + ' KB): using DCTCP-style cut-off marking at Kmax' +
        ' (every packet is marked once the queue exceeds ' + kmax + ' KB).');
      out.cutoff = true;
    }
    out.Kmin_KB = kmin;
    out.Kmax_KB = kmax;

    out.Pmax = readNum(p, 'Pmax', defaults.Pmax, 1e-4, 1, w, 'Pmax', '');

    var g = p.g === undefined ? defaults.g : p.g;
    if (!isNum(g)) {
      w.push('g is not a valid number: using the paper value g = 1/256.');
      g = defaults.g;
    } else if (g <= 0) {
      w.push('g must be greater than 0 (with g = 0 alpha would never change): using g = 1/1024.');
      g = 1 / 1024;
    } else if (g < 1 / 65536) {
      w.push('g is extremely small: using g = 1/65536.');
      g = 1 / 65536;
    } else if (g > 1) {
      w.push('g must be at most 1 (it is a weight in an average): using g = 1.');
      g = 1;
    }
    out.g = g;

    var timer = p.timer_us === undefined ? defaults.timer_us : p.timer_us;
    if (!isNum(timer)) {
      w.push('Timer is not a valid number: using the paper value 55 us.');
      timer = defaults.timer_us;
    } else if (timer < 50) {
      w.push('Timer = ' + timer + ' us is below the 50 us CNP generation interval' +
        ' (the paper says it cannot be smaller): using 50 us.');
      timer = 50;
    } else if (timer > 100000) {
      w.push('Timer = ' + timer + ' us is too large: using 100000 us (0.1 s).');
      timer = 100000;
    }
    out.timer_us = timer;

    out.byteCounter_MB = readNum(p, 'byteCounter_MB', defaults.byteCounter_MB, 0.01, 1000, w,
      'Byte counter', ' MB');
    out.RAI_mbps = readNum(p, 'RAI_mbps', defaults.RAI_mbps, 1, 10000, w, 'Rate increase step RAI', ' Mbps');
    var F = readNum(p, 'F', defaults.F, 0, 50, w, 'Fast recovery steps F', '');
    out.F = Math.round(F);
    out.tauStar_us = readNum(p, 'tauStar_us', defaults.tauStar_us, 1, 1000, w, 'Control loop delay tau*', ' us');
    out.tPFC_KB = readNum(p, 'tPFC_KB', defaults.tPFC_KB, 0.1, 10000, w, 'PFC threshold', ' KB');

    var init = [];
    var given = Array.isArray(p.initialRatesGbps) ? p.initialRatesGbps : null;
    var badInit = false;
    for (var i = 0; i < N; i++) {
      var r = i === 0 ? out.C_gbps : 0;
      if (given && i < given.length && given[i] !== undefined) {
        var gr = given[i];
        if (!isNum(gr)) { badInit = true; }
        else if (gr < 0) { badInit = true; r = 0; }
        else if (gr > out.C_gbps) { badInit = true; r = out.C_gbps; }
        else r = gr;
      }
      init.push(r);
    }
    if (badInit) w.push('Some initial rates were not between 0 and C: they were replaced or clamped.');
    out.initialRatesGbps = init;

    // simulation options
    // non-positive values fall back to the defaults (a tiny dt or sample interval
    // would make the playground slow, so those are never chosen silently)
    function opt(key, def) {
      var v = o[key];
      if (v === undefined) return def;
      if (!isNum(v) || v <= 0) {
        w.push('Simulation option ' + key + ' must be a positive number: using ' + def + ' s.');
        return def;
      }
      return v;
    }
    var dur = readNum({ v: opt('duration_s', 0.2) }, 'v', 0.2, 0.001, 2, w, 'Duration', ' s');
    var dt = readNum({ v: opt('dt_s', 1e-6) }, 'v', 1e-6, 1e-7, 1e-5, w, 'Time step dt', ' s');
    var se = readNum({ v: opt('sampleEvery_s', 1e-3) }, 'v', 1e-3, Math.max(dt, dur / 5000), dur, w,
      'Sample interval', ' s');
    out.duration_s = dur;
    out.dt_s = dt;
    out.sampleEvery_s = se;
    out.warnings = w;
    return out;
  }

  // Eq. (5), q in KB.
  function markProb(qKB, s) {
    if (s.cutoff) return qKB > s.Kmax_KB ? 1 : 0;
    if (qKB <= s.Kmin_KB) return 0;
    if (qKB <= s.Kmax_KB) return (qKB - s.Kmin_KB) / (s.Kmax_KB - s.Kmin_KB) * s.Pmax;
    return 1;
  }

  // 1 - (1-p)^n with L = -ln(1-p) (L may be Infinity when p = 1).
  function probAny(n, L) {
    if (n <= 0 || L === 0) return 0;
    if (L === Infinity) return 1;
    return -Math.expm1(-n * L);
  }

  // (1-p)^n
  function probNone(n, L) {
    if (n <= 0 || L === 0) return 1;
    if (L === Infinity) return 0;
    return Math.exp(-n * L);
  }

  // p / ((1-p)^(-n) - 1): rate factor of counter events; limit 1/n as p -> 0.
  function evFactor(p, n, L) {
    if (L === Infinity) return 0;
    var x = n * L;
    if (x < 1e-9) return L > 0 ? p / x : 1 / n;
    return p / Math.expm1(x);
  }

  // Rc~ * p / ((1-p)^(-T Rc~) - 1): timer event rate; limit 1/T as p -> 0 or Rc~ -> 0.
  function timerRate(rc, T, p, L) {
    if (L === Infinity) return 0;
    var x = T * rc * L;
    if (x < 1e-9) return L > 0 ? p / (T * L) : 1 / T;
    return rc * p / Math.expm1(x);
  }

  function simulate(params, opts) {
    var s = sanitize(params, opts);
    var N = s.N;
    var toPps = 1e9 / 8 / PKT_BYTES;       // Gbit/s -> packets/s
    var C = s.C_gbps * toPps;
    var RAI = s.RAI_mbps * 1e-3 * toPps;
    var B = s.byteCounter_MB * 1e6 / PKT_BYTES;
    var T = s.timer_us * 1e-6;
    var F = s.F;
    var tau = TAU_CNP_S;
    var tauA = TAU_ALPHA_S;
    var g = s.g;
    var dt = s.dt_s;
    var steps = Math.round(s.duration_s / dt);
    var sampleStride = Math.max(1, Math.round(s.sampleEvery_s / dt));
    var delay = Math.max(1, Math.round(s.tauStar_us * 1e-6 / dt));
    var qPerKB = 1000 / PKT_BYTES;

    var Rc = new Float64Array(N), Rt = new Float64Array(N), alpha = new Float64Array(N);
    for (var i = 0; i < N; i++) {
      Rc[i] = s.initialRatesGbps[i] * toPps;
      Rt[i] = Rc[i];
      alpha[i] = 1; // QCN/DCQCN initialise alpha to 1
    }
    var q = 0; // packets

    // ring buffers: history before t = 0 equals the initial state
    var qHist = new Float64Array(delay);
    var rHist = new Float64Array(delay * N);
    for (var k = 0; k < delay; k++) for (i = 0; i < N; i++) rHist[k * N + i] = Rc[i];
    var head = 0;

    var tOut = [], qOut = [], rOut = [];
    for (i = 0; i < N; i++) rOut.push([]);
    function record(step) {
      tOut.push(step * dt);
      qOut.push(q / qPerKB);
      for (var j = 0; j < N; j++) rOut[j].push(Rc[j] / toPps);
    }
    record(0);

    var pfcSteps = 0;
    var dRc = new Float64Array(N), dRt = new Float64Array(N);

    for (var n = 1; n <= steps; n++) {
      // delayed values (oldest slot in the ring = t - tau*)
      var qd = qHist[head];
      var pd = markProb(qd / qPerKB, s);
      var L = pd >= 1 ? Infinity : -Math.log1p(-pd);
      var bcF = evFactor(pd, B, L);
      var frB = probNone(F * B, L);
      var sumRc = 0;

      for (i = 0; i < N; i++) {
        var rcd = rHist[head * N + i];
        var cnp = probAny(tau * rcd, L);             // P(at least one mark in a CNP interval)
        var aProb = probAny(tauA * rcd, L);          // same, over the alpha interval
        var trF = timerRate(rcd, T, pd, L);         // timer event rate (1/s)
        var bcR = rcd * bcF;                         // byte-counter event rate (1/s)
        var frT = probNone(F * T * rcd, L);

        // Eq. (7)
        alpha[i] += dt * g / tauA * (aProb - alpha[i]);
        // Eq. (8): decrease of Rt towards Rc on CNP, additive increase on events
        var decT = Math.min(1, dt * cnp / tau);
        dRt[i] = -(Rt[i] - Rc[i]) * decT + dt * RAI * (bcR * frB + trF * frT);
        // Eq. (9): multiplicative decrease, then halfway-to-target on each event
        var incC = Math.min(1, dt * (bcR + trF) / 2);
        dRc[i] = -Rc[i] * Math.min(1, dt * alpha[i] * cnp / (2 * tau)) + (Rt[i] - Rc[i]) * incC;
      }
      for (i = 0; i < N; i++) {
        Rt[i] = Math.min(C, Math.max(0, Rt[i] + dRt[i]));
        Rc[i] = Math.min(C, Math.max(0, Rc[i] + dRc[i]));
        if (alpha[i] < 0) alpha[i] = 0; else if (alpha[i] > 1) alpha[i] = 1;
        sumRc += Rc[i];
      }
      // Eq. (11)
      q += dt * (sumRc - C);
      if (q < 0) q = 0;

      // PFC bookkeeping: busiest ingress port share of the egress queue
      var maxRc = 0;
      for (i = 0; i < N; i++) if (Rc[i] > maxRc) maxRc = Rc[i];
      var share = sumRc > 0 ? maxRc / sumRc : 1 / N;
      if (q * share / qPerKB > s.tPFC_KB) pfcSteps++;

      // push current state into ring
      qHist[head] = q;
      for (i = 0; i < N; i++) rHist[head * N + i] = Rc[i];
      head = (head + 1) % delay;

      if (n % sampleStride === 0) record(n);
    }

    return {
      t: tOut,
      queueKB: qOut,
      rateGbps: rOut,
      pfcFraction: steps > 0 ? pfcSteps / steps : 0,
      warnings: s.warnings
    };
  }

  var FluidModel = {
    defaults: defaults,
    simulate: simulate,
    PKT_BYTES: PKT_BYTES,
    TAU_CNP_US: TAU_CNP_S * 1e6,
    TAU_ALPHA_US: TAU_ALPHA_S * 1e6,
    LIMIT_CYCLE_N: LIMIT_CYCLE_N
  };
  root.FluidModel = FluidModel;
  if (typeof module !== 'undefined' && module.exports) module.exports = FluidModel;
})(typeof window !== 'undefined' ? window : globalThis);
