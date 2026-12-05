/*
 * ring-page.js - controller for the Part 2 pages (05 story, 06 what if PFC
 * fires, 07 open question). Drives RingSim with Anim.loop and draws it with
 * RingView.
 *
 * Pure helpers (DOM-free, tested in tests/ring-page.test.js):
 *   healthyStart()          traffic on, routing correct, already flowing
 *   steadyRing(ticks)       routing bug on, traffic on, pre-stepped (60) so
 *                           packets already circulate A -> B -> D -> C -> A
 *   frozenRing(id)          steadyRing, then PFC forced at switch id, stepped
 *                           until RingSim.isFrozen
 *   describeOutcome(s, {fired}) -> 'frozen' | 'recovered' | 'flowing'
 *   resultMessage(prediction, outcome) -> neutral comparison text
 *   describeState(s)        one-paragraph text for the status line / aria-label
 *   makePrediction, parsePrediction, newlyPaused, pausedRingLinks
 *
 * Every page uses the sim's own API only (create, step, setTraffic,
 * setRoutingBug, forcePfc, isFrozen, links).
 */
(function (root) {
  'use strict';

  var Sim = root.RingSim || (typeof require === 'function' ? require('./ring-sim.js') : null);
  var STORAGE_KEY = 'rdma.prediction';
  var SIM_OPTS = { injectPerTick: 1 };
  var IDS = ['A', 'B', 'C', 'D'];
  var RING_ORDER = ['A', 'B', 'D', 'C'];
  var OUTCOME_LABELS = {
    flowing: 'Traffic keeps flowing',
    recovered: 'The network recovers after a moment',
    frozen: 'Everything gets stuck'
  };
  var HAPPENED = {
    frozen: 'all four links paused and the throughput counter is 0.',
    recovered: 'PFC paused some links for a while, then packets moved again.',
    flowing: 'packets kept moving.'
  };

  function run(s, n) { for (var i = 0; i < n; i++) s = Sim.step(s); return s; }

  function healthyStart() { return run(Sim.setTraffic(Sim.create(SIM_OPTS), true), 30); }

  function steadyRing(ticks) {
    var n = ticks == null ? 60 : ticks;
    return run(Sim.setRoutingBug(Sim.setTraffic(Sim.create(SIM_OPTS), true), true), n);
  }

  function frozenRing(id) {
    var s = Sim.forcePfc(steadyRing(), IDS.indexOf(id) >= 0 ? id : 'A');
    for (var i = 0; i < 400 && !Sim.isFrozen(s); i++) s = Sim.step(s);
    return s;
  }

  function pausedRingLinks(s) {
    return Sim.links(s).filter(function (l) {
      return l.paused && l.from !== 'host' && l.to !== 'out';
    }).length;
  }

  function newlyPaused(prev, next) {
    var out = [];
    next.switches.forEach(function (sw, i) {
      if (sw.paused && !prev.switches[i].paused) out.push(sw.id);
    });
    return out;
  }

  function describeOutcome(s, opts) {
    if (Sim.isFrozen(s)) return 'frozen';
    var fired = !!(opts && opts.fired);
    if (!fired) return 'flowing';
    var anyPaused = s.switches.some(function (x) { return x.paused || x.forcedPfc; });
    return anyPaused ? 'flowing' : 'recovered';
  }

  function makePrediction(sw, outcome, now) {
    if (IDS.indexOf(sw) < 0 || !Object.prototype.hasOwnProperty.call(OUTCOME_LABELS, outcome)) return null;
    var d = now instanceof Date ? now : new Date();
    return { switch: sw, outcome: outcome, lockedAt: d.toISOString() };
  }

  function parsePrediction(text) {
    if (!text) return null;
    var o;
    try { o = JSON.parse(text); } catch (e) { return null; }
    if (!o || typeof o !== 'object') return null;
    var p = makePrediction(o.switch, o.outcome, new Date(0));
    if (!p) return null;
    p.lockedAt = typeof o.lockedAt === 'string' ? o.lockedAt : p.lockedAt;
    return p;
  }

  function resultMessage(prediction, outcome) {
    if (!prediction || IDS.indexOf(prediction.switch) < 0 || !OUTCOME_LABELS[prediction.outcome]) {
      return 'Lock in a prediction first.';
    }
    var happened = HAPPENED[outcome] || HAPPENED.flowing;
    return 'You picked switch ' + prediction.switch + ' and predicted: “' +
      OUTCOME_LABELS[prediction.outcome] + '”. What happened: ' + happened + ' ' +
      (prediction.outcome === outcome ? 'Your prediction matches what happened.'
        : 'Your prediction differs from what happened.');
  }

  function buffers(s) {
    var byId = {};
    s.switches.forEach(function (x) { byId[x.id] = x.buffer; });
    return 'Buffers: ' + RING_ORDER.map(function (id) { return id + ' ' + byId[id]; }).join(', ') +
      ' (capacity ' + s.config.capacity + ', PFC threshold ' + s.config.pfcThreshold + ').';
  }

  function describeState(s) {
    var paused = s.switches.filter(function (x) { return x.paused; }).map(function (x) { return x.id; });
    var pauseText = paused.length ? ' PFC: switch ' + paused.join(', ') + (paused.length > 1 ? ' are' : ' is') +
      ' pausing the link into it.' : '';
    if (Sim.isFrozen(s)) {
      var np = pausedRingLinks(s);
      return 'Frozen: no packet has moved for ' + Sim.WINDOW + ' ticks. ' +
        (np === 4 ? 'All four ring links are paused.' : np + ' of 4 ring links are paused.') +
        ' Delivered in the last ' + Sim.WINDOW + ' ticks: ' +
        s.deliveredLastWindow + '. ' + buffers(s) +
        (s.routingBug ? '' : " D's routing is correct again.");
    }
    var moving = s.lastMoves && s.lastMoves.length > 0;
    if (s.routingBug) {
      return "D's routing is broken: packets go round the ring A, B, D, C and back to A. Nothing leaves the network" +
        ' (delivered in the last ' + Sim.WINDOW + ' ticks: ' + s.deliveredLastWindow + '). ' +
        (s.traffic ? '' : 'Traffic is stopped; packets already in the ring keep moving. ') + buffers(s) + pauseText;
    }
    if (!s.traffic && !moving) {
      return 'No traffic is being sent. ' + buffers(s) + pauseText;
    }
    return 'Healthy: packets enter at A, go through B and D, and leave the network at D. Delivered in the last ' +
      Sim.WINDOW + ' ticks: ' + s.deliveredLastWindow + '. ' + (s.traffic ? '' : 'Traffic is stopped. ') +
      buffers(s) + pauseText;
  }

  var RingPage = {
    STORAGE_KEY: STORAGE_KEY, SIM_OPTS: SIM_OPTS, OUTCOME_LABELS: OUTCOME_LABELS,
    healthyStart: healthyStart, steadyRing: steadyRing, frozenRing: frozenRing,
    pausedRingLinks: pausedRingLinks, newlyPaused: newlyPaused, describeOutcome: describeOutcome,
    makePrediction: makePrediction, parsePrediction: parsePrediction, resultMessage: resultMessage,
    describeState: describeState
  };
  root.RingPage = RingPage;
  if (typeof module !== 'undefined' && module.exports) module.exports = RingPage;

  if (typeof document === 'undefined') return;

  // ------------------------------------------------------------------ UI
  function $(id) { return document.getElementById(id); }

  function store(p) {
    try { root.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(p)); return true; } catch (e) { return false; }
  }
  function load() {
    try { return parsePrediction(root.sessionStorage.getItem(STORAGE_KEY)); } catch (e) { return null; }
  }

  function say(el, text) { if (el) el.textContent = text; }

  // Shared sim loop: Anim.loop at 60 fps, the sim advances `rate` ticks per second.
  function runner(cfg) {
    var state = cfg.initial();
    var canvas = $(cfg.canvas || 'ring-canvas');
    var view = RingView.mount(canvas, function () { return state; });
    var status = $(cfg.status || 'ring-status');
    var pauseBtn = $('ring-pause'), stepBtn = $('ring-step'), restartBtn = $('ring-restart');
    var speed = $('ring-speed'), speedOut = $('ring-speed-out');
    var rate = speed ? Number(speed.value) || 8 : 8;
    var acc = 0, lastText = '';
    var canRun = cfg.canRun || function () { return true; };

    function label() {
      var t = describeState(state);
      if (t !== lastText) {
        lastText = t;
        say(status, t);
        canvas.setAttribute('aria-label', 'Ring of four switches A, B, D, C. ' + t);
      }
    }
    function advance() {
      var prev = state;
      state = Sim.step(state);
      if (cfg.onTick) cfg.onTick(prev, state, api);
      label();
    }
    function frame(dt) {
      acc += dt * rate;
      var n = 0;
      while (acc >= 1 && n < 6) { advance(); acc -= 1; n += 1; }
      if (acc >= 1) acc = 0;
      view.draw(acc);
    }
    var loop = Anim.loop(frame, { fps: 60 });
    function syncPause() {
      if (pauseBtn) pauseBtn.textContent = loop.isPlaying() ? 'Pause' : 'Play';
    }

    var api = {
      get: function () { return state; },
      set: function (fn) { state = fn(state); label(); view.draw(0.5); },
      play: function () { loop.play(); syncPause(); },
      pause: function () { loop.pause(); syncPause(); view.draw(0.5); },
      playing: function () { return loop.isPlaying(); },
      advance: function (n) { for (var i = 0; i < n; i++) advance(); view.draw(0.5); },
      restart: function () { state = cfg.initial(); acc = 0; lastText = ''; label(); view.draw(0.5); },
      draw: function () { view.draw(0.5); }
    };

    if (!cfg.autoplay) loop.pause();
    syncPause();
    if (pauseBtn) pauseBtn.addEventListener('click', function () {
      if (!loop.isPlaying() && !canRun('play')) return;
      if (loop.isPlaying()) loop.pause(); else loop.play();
      syncPause();
      view.draw(0.5);
    });
    if (stepBtn) stepBtn.addEventListener('click', function () {
      if (!canRun('step')) return;
      loop.pause(); syncPause(); advance(); view.draw(0.5);
    });
    if (restartBtn) restartBtn.addEventListener('click', function () {
      api.restart();
      if (cfg.onRestart) cfg.onRestart(api);
      syncPause();
    });
    if (speed) {
      var showSpeed = function () {
        rate = Math.max(1, Math.min(30, Number(speed.value) || 8));
        say(speedOut, rate + ' ticks/s');
      };
      speed.addEventListener('input', showSpeed);
      showSpeed();
    }
    root.addEventListener('resize', function () { view.draw(acc); });
    label();
    view.draw(0.5);
    return api;
  }

  // ---- page 05: the story
  function story() {
    var msg = $('ring-msg'), trafficBtn = $('btn-traffic'), breakBtn = $('btn-break');
    var r = runner({ initial: healthyStart, autoplay: !(root.Common && Common.reducedMotion) });
    function syncButtons() {
      var s = r.get();
      trafficBtn.textContent = s.traffic ? 'Stop traffic' : 'Start traffic';
      trafficBtn.setAttribute('aria-pressed', s.traffic ? 'true' : 'false');
      breakBtn.disabled = s.routingBug;
      breakBtn.textContent = s.routingBug ? "D's routing is broken" : "Break D's routing";
    }
    trafficBtn.addEventListener('click', function () {
      r.set(function (s) { return Sim.setTraffic(s, !s.traffic); });
      var s = r.get();
      say(msg, s.traffic ? 'Traffic started: the host sends packets into the network again.'
        : (s.routingBug ? 'Traffic stopped: no new packets are sent, but the packets already in the ring keep going round.'
          : 'Traffic stopped: the packets still in the network drain out at D.'));
      syncButtons();
    });
    breakBtn.addEventListener('click', function () {
      if (r.get().routingBug) { say(msg, "D's routing is already broken. Press Restart for the healthy network."); return; }
      r.set(function (s) { return Sim.setRoutingBug(s, true); });
      say(msg, r.get().traffic
        ? "You broke D's routing. Watch where the packets go now, and keep an eye on the buffers."
        : "You broke D's routing, but no traffic is being sent. Press Start traffic to see where the packets go.");
      syncButtons();
    });
    $('ring-restart').addEventListener('click', function () {
      say(msg, 'Restarted: back to the healthy network, before the routing update.');
      syncButtons();
    });
    syncButtons();
  }

  // ---- page 06: what if PFC fires?
  function whatif() {
    var msg = $('ring-msg'), lockBtn = $('btn-lock'), fireBtn = $('btn-fire');
    var result = $('result'), resultText = $('result-text'), spreadText = $('result-spread'), oneWay = $('result-oneway');
    var locked = null, fired = false, firedAt = 0, spread = [], shown = false;
    var reduced = !!(root.Common && Common.reducedMotion);

    function checked(name) {
      var el = document.querySelector('input[name="' + name + '"]:checked');
      return el ? el.value : null;
    }
    function setChecked(name, value) {
      document.querySelectorAll('input[name="' + name + '"]').forEach(function (el) { el.checked = el.value === value; });
    }
    function syncControls() {
      fireBtn.setAttribute('aria-disabled', locked && !fired ? 'false' : 'true');
      ['ring-pause', 'ring-step'].forEach(function (id) { $(id).setAttribute('aria-disabled', locked ? 'false' : 'true'); });
      lockBtn.textContent = locked ? 'Prediction locked in' : 'Lock in my prediction';
      lockBtn.setAttribute('aria-pressed', locked ? 'true' : 'false');
      document.querySelectorAll('.predict fieldset').forEach(function (f) { f.classList.toggle('is-locked', !!locked); });
    }
    var reflectBox = $('reflect');
    function showResult(s) {
      shown = true;
      var outcome = describeOutcome(s, { fired: true });
      say(resultText, resultMessage(locked, outcome));
      say(spreadText, spread.length
        ? 'Order in which switches started pausing the link into them: ' + spread.join(', then ') + '.'
        : '');
      oneWay.hidden = outcome !== 'frozen';
      result.hidden = false;
      if (reflectBox) reflectBox.hidden = false;
      say(msg, 'Result shown below the animation.');
    }

    var r = runner({
      initial: function () { return steadyRing(); },
      autoplay: false,
      canRun: function () {
        if (locked) return true;
        say(msg, 'Lock in a prediction first.');
        return false;
      },
      onTick: function (prev, next) {
        if (!fired) return;
        newlyPaused(prev, next).forEach(function (id) { if (spread.indexOf(id) < 0) spread.push(id); });
        if (!shown && (Sim.isFrozen(next) || next.tick - firedAt > 300)) showResult(next);
      },
      onRestart: function (api) {
        var wasLocked = !!locked;
        locked = null; fired = false; spread = []; shown = false;
        result.hidden = true;
        api.pause();
        say(msg, 'Restarted: the ring is circulating again' + (wasLocked ? ' and your prediction is unlocked' : '') +
          '. Choose a switch and an outcome, lock in your prediction, then fire PFC.');
        syncControls();
      }
    });

    lockBtn.addEventListener('click', function () {
      if (locked) {
        say(msg, 'Your prediction is already locked in. To change it, press Restart.');
        return;
      }
      var p = makePrediction(checked('pfc-switch'), checked('pfc-outcome'));
      if (!p) { say(msg, 'Choose a switch and an outcome first, then lock in your prediction.'); return; }
      locked = p;
      var saved = store(p);
      say(msg, 'Locked in: switch ' + p.switch + ', “' + OUTCOME_LABELS[p.outcome] + '”.' +
        (saved ? '' : ' (Your browser did not let the page remember it, which is fine.)') +
        ' Now press “Fire PFC”.');
      syncControls();
      if (!reduced) r.play();
    });

    function onRadio(name, key) {
      document.querySelectorAll('input[name="' + name + '"]').forEach(function (el) {
        el.addEventListener('change', function () {
          if (!locked) return;
          setChecked(name, locked[key]);
          say(msg, 'Your prediction is locked in (switch ' + locked.switch + ', “' + OUTCOME_LABELS[locked.outcome] +
            '”). To change it, press Restart: the ring goes back to circulating and you can predict again.');
        });
      });
    }
    onRadio('pfc-switch', 'switch');
    onRadio('pfc-outcome', 'outcome');

    fireBtn.addEventListener('click', function () {
      if (!locked) { say(msg, 'Lock in a prediction first.'); return; }
      if (fired) { say(msg, 'PFC has already fired at switch ' + locked.switch + '. Press Restart to try again.'); return; }
      if (!r.get().traffic) { say(msg, 'Start traffic first.'); return; }
      fired = true;
      firedAt = r.get().tick;
      r.set(function (s) { return Sim.forcePfc(s, locked.switch); });
      say(msg, 'PFC fired at switch ' + locked.switch + ': it pauses the link into it. Watch what happens next.' +
        (r.playing() ? '' : ' Press Play or Step to run the animation.'));
      syncControls();
      if (!reduced) r.play();
    });

    var prev = load();
    if (prev) { setChecked('pfc-switch', prev.switch); setChecked('pfc-outcome', prev.outcome); }
    syncControls();
    say(msg, 'The ring is circulating, as at the end of the story. Make your prediction first.');
  }

  // ---- page 07: open question
  function openQuestion() {
    var msg = $('ring-msg'), fixBtn = $('btn-fix'), caption = $('fix-caption'), quote = $('after-fix-quote');
    var p = load();
    var start = p ? p.switch : 'A';
    var fixedAt = -1;
    function checkCaption(s) {
      if (fixedAt >= 0 && !s.routingBug && s.tick - fixedAt >= 20) {
        if (Sim.isFrozen(s)) { caption.hidden = false; if (quote) quote.hidden = false; }
      }
    }
    var r = runner({
      initial: function () { return frozenRing(start); },
      autoplay: !(root.Common && Common.reducedMotion),
      onTick: function (prevS, next) { checkCaption(next); },
      onRestart: function () {
        fixedAt = -1; caption.hidden = true; if (quote) quote.hidden = true; fixBtn.disabled = false;
        say(msg, 'Restarted: the frozen ring, with D’s routing still broken.');
      }
    });
    fixBtn.addEventListener('click', function () {
      if (!r.get().routingBug) { say(msg, 'The routing bug is already fixed.'); return; }
      r.set(function (s) { return Sim.setRoutingBug(s, false); });
      fixedAt = r.get().tick;
      fixBtn.disabled = true;
      if (!r.playing()) {
        r.advance(20);
        say(msg, 'Routing fixed: D sends its traffic out of the network again. The animation is paused, so 20 ticks were run for you.');
      } else {
        say(msg, 'Routing fixed: D sends its traffic out of the network again. Keep watching the ring and the counters.');
      }
      checkCaption(r.get());
    });
    say(msg, 'This is where page 6 ended' + (p ? ' (PFC fired at switch ' + start + ')' : '') +
      ': the ring is frozen, and D’s routing is still broken.');
  }

  RingPage.story = story;
  RingPage.whatif = whatif;
  RingPage.openQuestion = openQuestion;
})(typeof window !== 'undefined' ? window : globalThis);
