(function (root) {
  'use strict';

  // DOM glue for the book: renders one step at a time, the header and progress bar,
  // Back/Next, arrow keys, the gate hint, and resume via sessionStorage.
  // All state decisions live in BookEngine (js/engine.js).

  var KEY = 'rdma.book.step';
  var PART_LABEL = { 1: 'Part 1 · DCQCN', 2: 'Part 2 · Deadlock' };
  var DEFAULT_HINT = 'Try the activity above to unlock Next';
  var END_TEXT = 'End of the preparation. See you in class.';

  function store(op, value) {
    try {
      var s = root.sessionStorage;
      if (!s) return null;
      if (op === 'get') return s.getItem(KEY);
      if (op === 'clear') { s.removeItem(KEY); return null; }
      s.setItem(KEY, String(value));
    } catch (e) { /* storage blocked (private mode, file:// rules): keep going in memory */ }
    return null;
  }

  function prefersMotion() {
    try {
      return !(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return true; }
  }

  function start() {
    var doc = root.document;
    var steps = root.Steps.all();
    var engine = root.BookEngine.create(steps);
    engine.resume(store('get'));

    var $ = function (id) { return doc.getElementById(id); };
    var stage = $('stage'), back = $('btn-back'), next = $('btn-next'), hint = $('gate-hint');
    var partLabel = $('part-label'), metaStep = $('meta-step'), metaMin = $('meta-min'), metaLeft = $('meta-left');
    var progress = $('progress');
    var motion = prefersMotion();
    var intro = $('intro'), startBtn = $('btn-start');

    // Progress: one segment per step, width proportional to its minutes, a wider gap between parts.
    // Purely visual: no handlers, not focusable.
    var segs = steps.map(function (s, i) {
      var seg = doc.createElement('span');
      seg.className = 'seg' + (i > 0 && steps[i - 1].part !== s.part ? ' seg-part-start' : '');
      seg.style.flexGrow = String(s.minutes);
      seg.appendChild(doc.createElement('span')).className = 'seg-fill';
      progress.appendChild(seg);
      return seg;
    });
    progress.setAttribute('aria-valuemax', String(steps.length));

    var cleanup = null;   // cleanup returned by the current step's render
    var token = 0;        // increments per render; stale api calls are ignored
    var hintText = '';
    var busy = false;     // re-entrancy guard for key repeat / double clicks

    function leave() {
      if (typeof cleanup === 'function') {
        try { cleanup(); } catch (e) { if (root.console) root.console.error(e); }
      }
      cleanup = null;
    }

    function updateChrome() {
      var st = engine.state();
      var n = st.index + 1;
      partLabel.textContent = PART_LABEL[st.part] || '';
      metaStep.textContent = 'Step ' + n + ' of ' + st.total;
      metaMin.textContent = st.minutes + ' min';
      metaLeft.textContent = 'about ' + st.minutesRemaining + ' min left';
      progress.setAttribute('aria-valuenow', String(n));
      progress.setAttribute('aria-valuetext', 'Step ' + n + ' of ' + st.total);
      segs.forEach(function (seg, i) {
        seg.classList.toggle('is-done', i < st.index);
        seg.classList.toggle('is-current', i === st.index);
      });
      back.disabled = false;   // Back on step 1 returns to the intro page
      var locked = !st.gateOpen;
      // A locked Next stays focusable (aria-disabled) so pressing it points at the hint.
      next.disabled = st.atEnd;
      next.setAttribute('aria-disabled', locked || st.atEnd ? 'true' : 'false');
      next.textContent = st.atEnd ? 'The end' : 'Next';
      next.classList.toggle('is-locked', locked && !st.atEnd);
      hint.textContent = locked ? (hintText || DEFAULT_HINT) : (st.atEnd ? END_TEXT : '');
      hint.classList.toggle('is-shown', locked || st.atEnd);
      hint.classList.toggle('is-end', st.atEnd);
      doc.body.setAttribute('data-part', String(st.part));
    }

    function render(direction) {
      leave();
      token += 1;
      var mine = token;
      var st = engine.state();
      var step = steps[st.index];
      hintText = '';

      var art = doc.createElement('article');
      art.className = 'step' + (motion && direction ? ' enter-' + direction : '');
      art.setAttribute('data-step', step.id);

      var head = doc.createElement('div');
      head.className = 'step-head';
      var badge = doc.createElement('span');
      badge.className = 'step-num';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = String(st.index + 1);
      var h1 = doc.createElement('h1');
      h1.className = 'step-title';
      h1.id = 'step-title';
      h1.tabIndex = -1;
      h1.textContent = step.title;
      head.appendChild(badge);
      head.appendChild(h1);
      art.appendChild(head);

      var body = doc.createElement('div');
      body.className = 'step-body';
      art.appendChild(body);
      art.setAttribute('aria-labelledby', 'step-title');

      stage.replaceChildren(art);

      var api = {
        motion: motion,
        openGate: function () {
          if (mine !== token) return;
          var was = engine.state().gateOpen;
          engine.openGate();
          if (!was && engine.state().gateOpen) {
            updateChrome();
            next.classList.add('just-unlocked');
            root.setTimeout(function () { next.classList.remove('just-unlocked'); }, 900);
          }
        },
        setHint: function (text) {
          if (mine !== token) return;
          hintText = String(text == null ? '' : text);
          updateChrome();
        },
      };

      updateChrome();

      // Quote first: the page itself (summary, toy, question) is built only after the reader has read it.
      var content = doc.createElement('div');
      content.className = 'step-content';
      function build() {
        if (mine !== token) return;
        try {
          var r = step.render(content, api);
          if (typeof r === 'function') cleanup = r;
        } catch (e) {
          if (root.console) root.console.error(e);
          var p = doc.createElement('p');
          p.className = 'step-error';
          p.textContent = 'This part did not load. You can still use Back and Next.';
          content.appendChild(p);
          engine.openGate(); // never trap the reader behind a broken step
          updateChrome();
        }
      }
      var quotes = Array.isArray(step.quotes) ? step.quotes : [];
      if (quotes.length && root.UI && root.UI.readFirst) {
        var rf = root.UI.readFirst(step.id, quotes, function () {
          if (mine !== token) return;
          build();
          if (motion && content.scrollIntoView) content.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, step.figure);
        body.appendChild(rf.el);
        body.appendChild(content);
        if (rf.done) build();
        else api.setHint('Read the quote, then press \u201cI have read it\u201d');
      } else {
        body.appendChild(content);
        build();
      }
      store('set', engine.state().index);
    }

    function showIntro() {
      leave();
      token += 1;
      stage.replaceChildren();
      store('clear');
      engine.resume(0);
      doc.body.setAttribute('data-view', 'intro');
      intro.hidden = false;
      root.scrollTo(0, 0);
      var h = $('intro-title');
      if (h) h.focus({ preventScroll: true });
    }

    function enterBook(direction) {
      intro.hidden = true;
      doc.body.setAttribute('data-view', 'book');
      render(direction);
      root.scrollTo(0, 0);
      var h = doc.getElementById('step-title');
      if (h) h.focus({ preventScroll: true });
    }

    function onIntro() { return doc.body.getAttribute('data-view') === 'intro'; }

    function go(dir) {
      if (busy) return false;
      if (onIntro()) { if (dir === 'forward') enterBook('forward'); return dir === 'forward'; }
      if (dir === 'back' && engine.state().atStart) { showIntro(); return true; }
      busy = true;
      var moved = false;
      try {
        moved = dir === 'forward' ? engine.next() : engine.back();
        if (moved) {
          render(dir);
          root.scrollTo(0, 0);
          var h = doc.getElementById('step-title');
          if (h) h.focus({ preventScroll: true });
        } else if (dir === 'forward' && !engine.state().gateOpen) {
          hint.classList.remove('nudge');
          void hint.offsetWidth; // restart the nudge animation
          hint.classList.add('nudge');
        }
      } finally { busy = false; }
      return moved;
    }

    startBtn.addEventListener('click', function () { go('forward'); });
    next.addEventListener('click', function () { go('forward'); });
    back.addEventListener('click', function () { go('back'); });

    doc.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var t = e.target;
      if (t && t.closest && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-own-keys]')) return;
      e.preventDefault();
      go(e.key === 'ArrowRight' ? 'forward' : 'back');
    });

    // A reader who refreshes mid-book keeps their place; a first visit opens on the intro page.
    if (store('get') === null) showIntro();
    else enterBook(null);
  }

  if (root.document) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
