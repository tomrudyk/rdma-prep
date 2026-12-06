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
    id: 's1-why', part: 1, minutes: 4, title: 'Why RDMA?',
    render: function (el) {
      var U = ui();
      text(el, 'Datacenters need 40 Gbps or more, delays under 10 microseconds per hop, and very little CPU time. TCP burns a lot of CPU and is slow. RDMA lets the network card move data directly.');
      el.appendChild(U.chip('RDMA', 'Remote Direct Memory Access: the network card copies data straight into the memory of another machine, without the CPU.'));
      var bars = anims().compareBars(el, [
        { title: 'CPU used to move data', max: 100,
          axis: [{ at: 0, label: '0%' }, { at: 50, label: '50%' }, { at: 100, label: '100% of the CPU' }], items: [
          { label: 'TCP', value: 20, text: 'over 20%', tone: 'navy' },
          { label: 'RDMA', value: 3, text: 'under 3%', tone: 'ink' }] },
        { title: 'Latency for a 2 KB message', max: 50,
          axis: [{ at: 0, label: '0' }, { at: 25, label: '25 \u00b5s' }, { at: 50, label: '50 \u00b5s' }], items: [
          { label: 'TCP', value: 25.4, text: '25.4 \u00b5s', tone: 'navy' },
          { label: 'RDMA', value: 1.7, text: '1.7 \u00b5s', tone: 'ink' }] },
      ]);
      el.appendChild(U.thinkQuestion('Why does CPU time matter to a cloud provider?'));
      el.appendChild(U.paper(['q01', 'q02']));
      return function () { bars.destroy(); };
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
    id: 's2-lossless', part: 1, minutes: 5, title: 'A network that never drops',
    render: function (el, api) {
      var U = ui();
      text(el, 'RDMA network cards expect every packet to arrive, so the network is built to be lossless: it never throws a packet away. A switch has only a small buffer. When that buffer is nearly full, the switch sends a PAUSE message, and when there is room again it sends RESUME.');
      el.appendChild(U.chip('Lossless', 'a network that does not drop packets, even when it is busy.'));
      el.appendChild(U.chip('PFC', 'Priority Flow Control: the switch can tell a sender to PAUSE and later to RESUME.'));
      var toy = toys().bufferPause(el, { motion: api.motion });
      el.appendChild(U.thinkQuestion('What happens to a sender while its switch says PAUSE?'));
      el.appendChild(U.paper('q09'));
      return function () { toy.destroy(); };
    },
  });

  Reg.register({
    id: 's3-pause', part: 1, minutes: 5, title: 'PAUSE hits the whole port',
    render: function (el, api) {
      var U = ui();
      text(el, 'Four senders share one switch port. Press Congest and watch the queue. When it gets too full, PAUSE stops everyone on the port, including flows that did nothing wrong. The bar in each sender box shows its speed.');
      var game = gv().mount(el, { config: { signal: false, senders: 4 }, controls: [], congest: true, motion: api.motion });
      el.appendChild(U.thinkQuestion('Is this fair?'));
      el.appendChild(U.paper('q03'));
      return function () { game.destroy(); };
    },
  });

  Reg.register({
    id: 's4-victim', part: 1, minutes: 4, title: 'Innocent flows suffer',
    render: function (el, api) {
      var U = ui();
      text(el, 'The bottom flow takes its own path and never touches the jammed queue, but it enters the same switch port. Press Congest and watch the speed bar of the bottom flow.');
      var game = gv().mount(el, { config: { signal: false, senders: 4 }, controls: [], congest: true, victim: true, motion: api.motion });
      el.appendChild(U.thinkQuestion('Why did an innocent flow slow down?'));
      el.appendChild(U.paper('q04'));
      return function () { game.destroy(); };
    },
  });

  Reg.register({
    id: 's5-game', part: 1, minutes: 12, title: 'Your turn: stop the pile-up', gated: true,
    render: function (el, api) {
      var U = ui(), G = gv();
      var HINT = 'Try the slow-down switch, then let it run';
      text(el, 'Now you are in charge. You can turn a slow-down signal on or off, choose when the warning is sent, and change the number of senders. Watch the PAUSE counter. The slow-down signal makes a sender that sends too much slow itself down.');
      api.setHint(HINT);
      var start = loadSettings();
      // A signal that is already on when the step opens counts as the switch-on.
      var togglesOn = start.cfg.signal ? 1 : 0, ticks = 0, opened = false, prevSignal = start.cfg.signal, shownHint = HINT;
      function check() {
        if (opened) return;
        if (G.gateReady({ togglesOn: togglesOn, ticks: ticks })) { opened = true; api.openGate(); return; }
        var h = togglesOn >= 1 ? 'Good. Now let it run a little longer' : HINT;
        if (h !== shownHint) { shownHint = h; api.setHint(h); }
      }
      if (!start.stored) saveSettings(start.cfg);
      var game = G.mount(el, {
        config: start.cfg,
        controls: ['signal', 'warn', 'senders'],
        goal: 'Make the PAUSE counter stop growing, and keep everyone fair.',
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
      el.appendChild(U.thinkQuestion('What happens if the warning comes too late?'));
      return function () { game.destroy(); };
    },
  });

  Reg.register({
    id: 's6-paper', part: 1, minutes: 7, title: 'What the paper does',
    render: function (el, api) {
      var U = ui();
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
      el.appendChild(U.thinkQuestion('Why must the warning come before the PAUSE?'));
      el.appendChild(U.paper(['q05', 'q07']));
      return function () { flow.destroy(); };
    },
  });

  Reg.register({
    id: 's7-limit', part: 1, minutes: 4, title: 'It helps a lot, but not 100%',
    render: function (el) {
      var U = ui();
      text(el, 'DCQCN calms the network a lot. But the warning takes time to reach the sender, so PFC can still fire sometimes.');
      var stats = U.el('div', 'stats');
      [
        ['Over 6 million \u2192 3,000', 'PAUSE messages at the two spine switches, without vs with DCQCN (single run, incast degree 10).'],
        ['Up to 16\u00d7', 'More user traffic in some scenarios.'],
        ['Flat', 'Victim-flow throughput no longer drops as senders are added (Fig. 9).'],
      ].forEach(function (x) {
        var c = U.el('div', 'stat');
        c.appendChild(U.el('p', 'stat-num', x[0]));
        c.appendChild(U.el('p', 'stat-cap', x[1]));
        stats.appendChild(c);
      });
      el.appendChild(stats);
      el.appendChild(U.thinkQuestion('What could still go wrong if PFC still fires sometimes?'));
      el.appendChild(U.paper('q08'));
    },
  });

  var Part1 = { compareSettings: compareSettings, loadSettings: loadSettings };
  root.Part1 = Part1;
  if (typeof module !== 'undefined' && module.exports) module.exports = Part1;
})(typeof window !== 'undefined' ? window : globalThis);
