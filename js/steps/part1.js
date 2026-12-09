(function (root) {
  'use strict';

  // Part 1 (DCQCN): steps s1..s7. Placeholder bodies; later tasks replace each render().
  var Reg = typeof root.Steps !== 'undefined' ? root.Steps : require('../engine.js').Steps;
  function ui() { return typeof root.UI !== 'undefined' ? root.UI : require('../ui.js'); }

  function text(rootEl, s) {
    var p = root.document.createElement('p');
    p.className = 'step-text';
    p.textContent = s;
    rootEl.appendChild(p);
  }

  function anims() { return typeof root.Animations !== 'undefined' ? root.Animations : require('./animations.js'); }

  Reg.register({
    id: 's1-why', part: 1, minutes: 4, title: 'Why RDMA?', gated: true,
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      text(el, 'Datacenters need 40 Gbps or more, delays under 10 microseconds per hop, and very little CPU time. TCP burns a lot of CPU and is slow. RDMA is a different way to send data, not a faster TCP: the network card moves data straight from the memory of one machine to the memory of another.');
      el.appendChild(U.chip('RDMA', 'Remote Direct Memory Access: the network card copies data straight into the memory of another machine, without the CPU.'));
      var paths = anims().pathsDiagram(el);
      var bars = anims().compareBars(el, [
        { title: 'CPU usage: TCP vs RDMA', max: 100,
          axis: [{ at: 0, label: '0%' }, { at: 50, label: '50%' }, { at: 100, label: '100% of the CPU' }], items: [
          { label: 'TCP', value: 20, text: 'over 20%', tone: 'navy' },
          { label: 'RDMA', value: 3, text: 'under 3%', tone: 'ink' }] },
        { title: 'Latency: TCP vs RDMA (2 KB message)', max: 50,
          axis: [{ at: 0, label: '0' }, { at: 25, label: '25 \u00b5s' }, { at: 50, label: '50 \u00b5s' }], items: [
          { label: 'TCP', value: 25.4, text: '25.4 \u00b5s', tone: 'navy' },
          { label: 'RDMA', value: 1.7, text: '1.7 \u00b5s', tone: 'ink' }] },
      ]);
      el.appendChild(U.quiz({
        id: 's1', question: 'What does RDMA mainly save compared with TCP?',
        options: [
          { text: 'It makes the cables carry more bits per second.', why: 'The link speed is the same in both cases. The difference is who moves the data.' },
          { text: 'CPU time and delay, because the network card moves the data directly.', correct: true, why: 'The card copies data memory to memory, so the OS stack and the CPU are not in the data path.' },
          { text: 'It is TCP with a faster retransmission timer.', why: 'RDMA is not TCP at all. It replaces the TCP/IP stack on the host with work done in the network card.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      el.appendChild(U.paper(['q01', 'q02']));
      return function () { bars.destroy(); paths.destroy(); };
    },
  });

  function gv() { return typeof root.GameView !== 'undefined' ? root.GameView : require('../game-view.js'); }
  function toys() { return typeof root.Toys !== 'undefined' ? root.Toys : require('../toys.js'); }

  // The student's settings from step 5, read by step 6.
  var SETTINGS_KEY = 'rdma.game.settings';
  function loadSettings() {
    var d = { signal: false, warn: 'mid', senders: 4 };
    try {
      var raw = root.sessionStorage && root.sessionStorage.getItem(SETTINGS_KEY);
      if (!raw) return { cfg: d, stored: false };
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        if (typeof o.signal === 'boolean') d.signal = o.signal;
        if (o.warn === 'low' || o.warn === 'mid' || o.warn === 'high') d.warn = o.warn;
        var n = Number(o.senders);
        if (n === 2 || n === 4 || n === 6 || n === 8) d.senders = n;
      }
      return { cfg: d, stored: true };
    } catch (e) { return { cfg: d, stored: false }; }
  }
  function saveSettings(s) {
    try {
      if (root.sessionStorage) root.sessionStorage.setItem(SETTINGS_KEY, JSON.stringify({ signal: !!s.signal, warn: s.warn, senders: s.senders }));
    } catch (e) { /* storage blocked: the next step falls back to defaults */ }
  }

  // Rows for the "Your settings vs the paper's" card. mine may be missing or corrupt: defaults are used.
  var WARN_LABEL = { low: 'Early', mid: 'Middle', high: 'Late' };
  var PAPER_SETTINGS = { signal: 'ON', warn: 'Well before the pause level', senders: 'e.g. incast degree 10' };
  function compareSettings(mine, paper) {
    var d = { signal: false, warn: 'mid', senders: 4 }, m = (mine && typeof mine === 'object') ? mine : {};
    if (typeof m.signal === 'boolean') d.signal = m.signal;
    if (m.warn === 'low' || m.warn === 'mid' || m.warn === 'high') d.warn = m.warn;
    var n = Number(m.senders);
    if (n === 2 || n === 4 || n === 6 || n === 8) d.senders = n;
    var p = (paper && typeof paper === 'object') ? paper : PAPER_SETTINGS;
    return [
      { label: 'Slow-down signal', mine: d.signal ? 'ON' : 'OFF', paper: String(p.signal) },
      { label: 'Warning (mark) level', mine: WARN_LABEL[d.warn], paper: String(p.warn) },
      { label: 'Senders', mine: String(d.senders), paper: String(p.senders) },
    ];
  }

  Reg.register({
    id: 's2-lossless', part: 1, minutes: 5, title: 'A network that never drops', gated: true,
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      text(el, 'RDMA network cards expect every packet to arrive, so the network is built to be lossless: it never throws a packet away. A switch has only a small buffer. When that buffer is nearly full, the switch sends a PAUSE message upstream, and when there is room again it sends RESUME.');
      el.appendChild(U.chip('Lossless', 'a network that does not drop packets, even when it is busy.'));
      el.appendChild(U.chip('PFC', 'Priority Flow Control: the switch can tell a sender to PAUSE and later to RESUME.'));
      var toy = toys().lossCompare(el, { motion: api.motion });
      el.appendChild(U.quiz({
        id: 's2', question: 'In a lossless network, what does a switch do when its buffer is nearly full?',
        options: [
          { text: 'It drops the newest packets and the sender sends them again.', why: 'That is what a lossy network does. A lossless network never drops a packet.' },
          { text: 'It tells the device upstream to PAUSE, then to RESUME when there is room.', correct: true, why: 'PAUSE and RESUME (PFC) move the waiting back toward the sender, hop by hop, so no packet is lost.' },
          { text: 'It makes its buffer bigger until the packets fit.', why: 'Switch buffers are small and fixed. That is why the switch has to ask the upstream device to stop sending.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      el.appendChild(U.paper('q09'));
      return function () { toy.destroy(); };
    },
  });

  Reg.register({
    id: 's3-pause', part: 1, minutes: 5, title: 'PAUSE hits the whole port', gated: true,
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      text(el, 'Four senders share one switch port, and their data waits in the switch\u2019s input buffer. Press Congest and watch the buffer. When it gets too full, the switch sends PAUSE back along every link into that port, so all senders stop, including flows that did nothing wrong. The bar in each sender box shows its speed.');
      var game = gv().mount(el, { config: { signal: false, senders: 4 }, controls: [], congest: true, buffers: true, motion: api.motion });
      el.appendChild(U.quiz({
        id: 's3', question: 'The input buffer fills up. Who gets the PAUSE?',
        options: [
          { text: 'Only the sender that sent the most.', why: 'PAUSE works per port, not per flow, so the switch cannot single out one sender.' },
          { text: 'Every sender that sends into that port, whether or not it caused the jam.', correct: true, why: 'PAUSE covers the whole port. That is why some senders end up with far more than others, and why innocent flows get stopped too.' },
          { text: 'Nobody: the switch just drops the extra packets.', why: 'A lossless network never drops. It uses PAUSE instead.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      el.appendChild(U.paper('q03'));
      return function () { game.destroy(); };
    },
  });

  Reg.register({
    id: 's4-victim', part: 1, minutes: 4, title: 'Head-of-line blocking: innocent flows suffer', gated: true,
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      text(el, 'The bottom flow goes to a different receiver, so it adds nothing to the jam. But its packets wait in the same input buffer as the others. Press Congest and watch its speed bar. When the buffer fills, PAUSE stops the whole port, including this flow.');
      el.appendChild(U.chip('Head-of-line blocking', 'a flow is held up by a jam it is not part of, because it shares the same port or queue.'));
      var game = gv().mount(el, { config: { signal: false, senders: 4 }, controls: [], congest: true, victim: true, buffers: true, motion: api.motion });
      el.appendChild(U.quiz({
        id: 's4', question: 'Why did the innocent flow slow down?',
        options: [
          { text: 'Its own path to Receiver 2 was congested.', why: 'The picture shows its path to Receiver 2 is empty. The jam is on the way to Receiver 1.' },
          { text: 'It shares the same input buffer and port, so PAUSE stops it too: head-of-line blocking.', correct: true, why: 'PAUSE cannot tell flows apart, so a flow that is not part of the jam is stopped with the rest.' },
          { text: 'Receiver 2 told it to slow down.', why: 'Receiver 2 is not involved. The only signal is PAUSE from the switch.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      el.appendChild(U.paper('q04'));
      return function () { game.destroy(); };
    },
  });

  Reg.register({
    id: 's5-game', part: 1, minutes: 12, title: 'Your turn: stop the pile-up', gated: true,
    render: function (el, api) {
      var U = ui(), G = gv();
      var HINT = 'Try the slow-down switch, then let it run';
      text(el, 'Now you are in charge. You can turn a slow-down signal on or off, choose when the warning is sent, and change the number of senders. Every change restarts the run. Watch the PAUSE counter, and watch which sender gets the warning.');
      var start = loadSettings();
      // A signal that is already on when the step opens counts as the switch-on.
      var togglesOn = start.cfg.signal ? 1 : 0, ticks = 0, gameDone = false, quizDone = false, prevSignal = start.cfg.signal, shownHint = null;
      function hintNow() {
        if (!gameDone) return togglesOn >= 1 ? 'Good. Now let it run a little longer' : HINT;
        return quizDone ? '' : 'Now answer the question below';
      }
      function refresh() {
        var h = hintNow();
        if (h !== shownHint) { shownHint = h; api.setHint(h); }
        if (gameDone && quizDone) api.openGate();
      }
      function check() {
        if (!gameDone && G.gateReady({ togglesOn: togglesOn, ticks: ticks })) gameDone = true;
        refresh();
      }
      refresh();
      if (!start.stored) saveSettings(start.cfg);
      var game = G.mount(el, {
        config: start.cfg,
        controls: ['signal', 'warn', 'senders'],
        goal: 'Make the PAUSE counter stop growing, and keep everyone fair.',
        speed: 'slow',
        motion: api.motion,
        onEvent: function (e) {
          if (e.type === 'tick') { if (togglesOn >= 1) ticks += 1; if (ticks % 10 === 0 || ticks === G.GATE_TICKS) check(); }
          else if (e.type === 'setting') {
            if (e.settings.signal && !prevSignal) togglesOn += 1;
            prevSignal = !!e.settings.signal;
            saveSettings(e.settings);
            check();
          }
        },
      });
      el.appendChild(U.quiz({
        id: 's5', question: 'What happens if the warning comes too late?',
        options: [
          { text: 'Nothing: senders slow down just as well.', why: 'A late warning arrives after the buffer is already close to the PAUSE level.' },
          { text: 'The buffer reaches the PAUSE level first, so PAUSE still fires and stops everyone.', correct: true, why: 'The warning has to take effect before the PAUSE level. Try the Late setting in the game to see PAUSE keep firing.' },
          { text: 'The switch starts dropping packets.', why: 'The network is lossless. It falls back on PAUSE, not on dropping.' },
        ],
        onSolved: function () { quizDone = true; refresh(); },
      }));
      el.appendChild(U.paper('q13'));
      return function () { game.destroy(); };
    },
  });

  Reg.register({
    id: 's6-paper', part: 1, minutes: 7, title: 'What the paper does', gated: true,
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      text(el, 'When a switch queue grows past a mark level, the switch marks packets as a warning. The receiver sees the marks and sends a small message back to the sender. The sender slows down, then speeds up again when the warnings stop.');
      el.appendChild(U.chip('ECN', 'Explicit Congestion Notification: a switch marks a packet to warn that its queue is getting long.'));
      el.appendChild(U.chip('CNP', 'Congestion Notification Packet: the small message a receiver sends back to tell the sender to slow down.'));
      var flow = anims().ecnFlow(el, { motion: api && api.motion });
      var rows = compareSettings(loadSettings().cfg);
      var card = U.el('div', 'compare-card');
      card.appendChild(U.el('h3', 'compare-title', 'Your settings vs the paper\u2019s'));
      var grid = U.el('div', 'compare-grid');
      grid.appendChild(U.el('span', 'compare-h', ''));
      grid.appendChild(U.el('span', 'compare-h', 'You (step 5)'));
      grid.appendChild(U.el('span', 'compare-h', 'The paper'));
      rows.forEach(function (r) {
        grid.appendChild(U.el('span', 'compare-k', r.label));
        grid.appendChild(U.el('span', 'compare-v', r.mine));
        grid.appendChild(U.el('span', 'compare-v compare-paper', r.paper));
      });
      card.appendChild(grid);
      card.appendChild(U.el('p', 'compare-bridge', 'Your Early, Middle or Late warning in step 5 plays the role of the paper\u2019s mark level.'));
      card.appendChild(U.el('p', 'compare-note', 'PFC pause level: at most 24.47 KB; ECN must act earlier, below 21.75 KB.'));
      el.appendChild(card);
      el.appendChild(U.quiz({
        id: 's6', question: 'Why must the warning (ECN) come before the PAUSE?',
        options: [
          { text: 'So senders slow down before the buffer reaches the PAUSE level, and PAUSE is not needed.', correct: true, why: 'The mark travels to the receiver, comes back as a CNP, and the sender slows down. All of that must finish before PAUSE would fire.' },
          { text: 'Because PAUSE only works after an ECN mark.', why: 'PAUSE works on its own. It fires when the buffer gets too full, whatever the marks say.' },
          { text: 'So the switch can drop the marked packets.', why: 'Marked packets are not dropped. The mark is only a warning.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      el.appendChild(U.paper(['q05', 'q07']));
      return function () { flow.destroy(); };
    },
  });

  Reg.register({
    id: 's7-limit', part: 1, minutes: 4, title: 'It helps a lot, but not 100%', gated: true,
    render: function (el, api) {
      var U = ui();
      var done = U.gateAll(api, ['quiz'], 'Answer the question to unlock Next');
      text(el, 'DCQCN calms the network a lot. But the warning takes time to reach the sender, so PFC can still fire sometimes.');
      var stats = U.el('div', 'stats');
      [
        ['Far fewer PAUSE messages', 'Over 6 million down to 3,000 at the two spine switches, without vs with DCQCN (single run, incast degree 10).'],
        ['More traffic gets through', 'Up to 16\u00d7 more user traffic in some scenarios.'],
        ['Innocent flows stay fast', 'Victim-flow throughput stays flat as senders are added (Fig. 9).'],
      ].forEach(function (x) {
        var c = U.el('div', 'stat');
        c.appendChild(U.el('p', 'stat-head', x[0]));
        c.appendChild(U.el('p', 'stat-cap', x[1]));
        stats.appendChild(c);
      });
      el.appendChild(stats);
      el.appendChild(U.quiz({
        id: 's7', question: 'DCQCN cut PAUSE messages from over 6 million to 3,000, not to zero. Why can PAUSE still fire?',
        options: [
          { text: 'The warning needs time to reach the sender, and the buffer keeps filling meanwhile.', correct: true, why: 'The mark goes to the receiver and the CNP comes back before the sender slows down. In that time the buffer can still reach the PAUSE level.' },
          { text: 'Switches ignore ECN marks when they are busy.', why: 'Marking is done by the switch itself, in hardware. It is not skipped when busy.' },
          { text: 'Senders never slow down, they only get warned.', why: 'A sender that gets the CNP does cut its rate. The delay is the problem, not the reaction.' },
        ],
        onSolved: function () { done('quiz'); },
      }));
      el.appendChild(U.paper('q08'));
    },
  });

  var Part1 = { compareSettings: compareSettings, loadSettings: loadSettings };
  root.Part1 = Part1;
  if (typeof module !== 'undefined' && module.exports) module.exports = Part1;
})(typeof window !== 'undefined' ? window : globalThis);
