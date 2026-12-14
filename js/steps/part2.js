(function (root) {
  'use strict';

  // Part 2 (Deadlock): steps s8 and s9, built on the ring model (js/ring.js) and its view (js/ring-view.js).
  var Reg = typeof root.Steps !== 'undefined' ? root.Steps : require('../engine.js').Steps;
  function ui() { return typeof root.UI !== 'undefined' ? root.UI : require('../ui.js'); }
  function ring() { return typeof root.Ring !== 'undefined' ? root.Ring : require('../ring.js'); }
  function view() { return typeof root.RingView !== 'undefined' ? root.RingView : require('../ring-view.js'); }
  function anim() { return typeof root.Anim !== 'undefined' ? root.Anim : require('../anim.js'); }

  var WARM_UP = 12;   // s8 opens on a ring that is already flowing
  var LIMIT = 600;    // safety cap on any rebuild loop

  function text(el, s, cls) {
    var p = ui().el('p', cls || 'step-text', s);
    el.appendChild(p);
    return p;
  }

  function button(label, primary) {
    var b = ui().el('button', 'toy-btn' + (primary ? ' toy-btn-primary' : ''), label);
    b.type = 'button';
    return b;
  }

  function anyPaused(s) { return ring().links(s).some(function (l) { return l.paused; }); }

  function warmState() {
    var R = ring();
    var s = R.create();
    for (var i = 0; i < WARM_UP; i++) s = R.step(s);
    return s;
  }

  // The state s9 starts from, like the end of s8: a flowing ring, then D's bug, stepped up to the
  // last tick before the first PAUSE. Deterministic, so s9 looks the same after a refresh.
  function circulatingState() {
    var R = ring();
    var s = R.setRoutingBug(warmState(), true);
    for (var i = 0; i < LIMIT; i++) {
      var n = R.step(s);
      if (anyPaused(n)) break;
      s = n;
    }
    return s;
  }

  function frozenState(from) {
    var R = ring();
    var s = from;
    for (var i = 0; i < LIMIT && !R.isFrozen(s); i++) s = R.step(s);
    return s;
  }

  // A ring view plus Play/Step controls, driven by Anim.loop.
  //   cfg.state       starting state
  //   cfg.tick        seconds per simulation tick
  //   cfg.advance(s)  -> next state, or null to stop here
  //   cfg.onStop()    called once the toy reaches its last state
  function ringToy(el, api, cfg) {
    var U = ui();
    var box = U.el('div', 'ring-toy');
    var stage = U.el('div', 'ring-stage');
    box.appendChild(stage);
    var row = U.el('div', 'toy-row');
    box.appendChild(row);
    el.appendChild(box);

    var state = cfg.state;
    var done = false;
    var acc = 0;
    var v = view().mount(stage, { getState: function () { return state; }, motion: api.motion });

    function stepOnce() {
      if (done) return false;
      var n = cfg.advance(state);
      if (!n) { done = true; if (cfg.onStop) cfg.onStop(state); return false; }
      state = n;
      return true;
    }

    var playBtn = button('Play');
    var stepBtn = button('Step');
    var loop = anim().loop(function (dt) {
      acc += dt;
      while (acc >= cfg.tick) {
        acc -= cfg.tick;
        if (!stepOnce()) { loop.pause(); acc = 0; v.draw(); syncPlay(); return; }
      }
      v.draw(acc / cfg.tick);
    }, { fps: 60 });

    function syncPlay() {
      var on = loop.isPlaying();
      playBtn.textContent = on ? 'Stop' : 'Play';
      playBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      playBtn.disabled = done;
      stepBtn.disabled = done;
    }

    playBtn.addEventListener('click', function () {
      if (loop.isPlaying()) { loop.pause(); v.draw(); } else if (!done) { acc = 0; loop.play(); }
      syncPlay();
    });
    stepBtn.addEventListener('click', function () {
      loop.pause();
      stepOnce();
      v.draw();
      syncPlay();
    });

    row.appendChild(playBtn);
    row.appendChild(stepBtn);
    if (!api.motion) loop.pause();
    v.draw();
    syncPlay();

    return {
      row: row,
      get state() { return state; },
      set: function (s) { state = s; done = false; acc = 0; v.draw(); syncPlay(); },
      finish: function () { done = true; loop.pause(); v.draw(); syncPlay(); },
      play: function () { if (!done) { acc = 0; loop.play(); syncPlay(); } },
      redraw: function () { v.draw(); },
      destroy: function () { loop.pause(); v.destroy(); },
    };
  }

  Reg.register({
    id: 's8-break', part: 2, minutes: 5, title: 'Then something breaks', gated: true, quotes: ['q10'],
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      var R = ring();
      text(el, 'You deployed DCQCN and tamed PFC. Then a routing update goes wrong.');
      el.appendChild(U.chip('CBD', 'Cyclic buffer dependency: a ring of switches where each one’s buffer depends on the next one. A waits on B, B on C, C on D, and D on A.'));
      text(el, 'Switch D should send packets out of the network, but its table now sends them back to switch A. The packets travel in a circle: A, B, C, D and round again.');

      var status;
      var start = warmState();

      var toy = ringToy(el, api, {
        state: start,
        tick: 0.55,
        advance: function (s) {
          var n = R.step(s);
          if (s.routingBug && anyPaused(n)) return null;
          return n;
        },
        onStop: function () {
          status.textContent = 'Watch what the buffers do next. Press Next.';
          status.classList.add('is-strong');
        },
      });

      var brk = button('Break D’s routing', true);
      brk.addEventListener('click', function () {
        if (toy.state.routingBug) return;
        toy.set(R.setRoutingBug(toy.state, true));
        brk.disabled = true;
        brk.textContent = 'D’s routing is broken';
        status.textContent = 'D now sends its packets back to A. Follow the dots round the ring.';
        if (api.motion) toy.play();
      });
      toy.row.insertBefore(brk, toy.row.firstChild);

      status = U.el('p', 'toy-status', 'Packets enter at A and leave the network at D. Press “Break D’s routing”.');
      status.setAttribute('aria-live', 'polite');
      el.lastChild.appendChild(status);
      if (!api.motion) el.lastChild.appendChild(U.caption('Animation is off: use Play or Step. With D broken, the packets go round A, B, C, D and back to A, and the buffers rise.'));

      el.appendChild(U.quiz({
        id: 's8', question: 'What error may occur in this scenario?',
        options: [
          { text: 'Packets are dropped at switch D, so the sender just retransmits.', why: 'The network is lossless: switches do not drop packets, they hold them in their buffers.' },
          { text: 'Packets keep going round A, B, C, D, so the buffers on the ring fill up.', correct: true, why: 'D sends packets back to A instead of out of the network. The packets circle, new ones keep arriving, and each switch\u2019s buffer fills.' },
          { text: 'Switch A is paused by the receiver.', why: 'The receiver is not on the ring. Any PAUSE comes from a neighbouring switch whose buffer is full.' },
          { text: 'Nothing: packets leave the ring after one more lap.', why: 'D\u2019s table still points back to A, so no packet reaches the exit.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      return function () { toy.destroy(); };
    },
  });

  Reg.register({
    id: 's9-freeze', part: 2, minutes: 4, title: 'Watch it fill', gated: true, quotes: ['q12'],
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to finish');
      var R = ring();
      text(el, 'Same ring, a moment later. D still sends its packets back to A. Keep your eyes on the buffers and the links between the switches.');

      var begin = circulatingState();
      var closing;
      var again;

      function showEnd(on) {
        closing.hidden = !on;
        again.hidden = !on;
      }

      var toy = ringToy(el, api, {
        state: api.motion ? begin : frozenState(begin),
        tick: 0.18,   // fast on purpose: the buffers are small, so the freeze comes within about 15 seconds
        advance: function (s) { return R.isFrozen(s) ? null : R.step(s); },
        onStop: function () { showEnd(true); },
      });

      again = button('Watch again');
      again.addEventListener('click', function () {
        showEnd(false);
        if (cap) cap.textContent = 'Animation is off: use Play or Step.';
        toy.set(begin);
        if (api.motion) toy.play();
      });
      toy.row.appendChild(again);

      var cap = api.motion ? null : U.caption('Animation is off, so you see the end state. Press “Watch again”, then Step or Play, to see how it got there.');
      if (cap) el.lastChild.appendChild(cap);

      closing = text(el, 'In class we will see how to avoid this.', 'step-text closing');
      closing.setAttribute('aria-live', 'polite');

      el.appendChild(U.quiz({
        id: 's9', question: 'When the ring has frozen, what is the state of the network?',
        options: [
          { text: 'Packets are being dropped faster than they arrive.', why: 'Nothing is dropped. The buffers are full and the switches hold on to every packet.' },
          { text: 'The ring is slow but still moving.', why: 'Throughput falls to zero. No packet in the loop moves.' },
          { text: 'Every buffer in the loop is full, and each link waits on the next one to resume, so nothing moves.', correct: true, why: 'Each switch is paused by the next one, and each is waiting for that one to free space. Nobody can go first.' },
          { text: 'The routing bug fixes itself and the packets drain away.', why: 'The bug is still there, and the frozen packets cannot move to reach the exit.' },
        ],
        onSolved: function () { done('quiz'); },
      }));

      if (api.motion) showEnd(false);
      else { toy.finish(); showEnd(true); }
      return function () { toy.destroy(); };
    },
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = { circulatingState: circulatingState, frozenState: frozenState };
})(typeof window !== 'undefined' ? window : globalThis);
