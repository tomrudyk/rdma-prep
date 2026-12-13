(function (root) {
  'use strict';

  // Small DOM helpers shared by the step files. They build elements only when called,
  // so this file also loads in Node (tests use a DOM stub).

  function doc() { return root.document; }

  function el(tag, cls, text) {
    var n = doc().createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }

  function excerpts() {
    if (typeof root.Excerpts !== 'undefined') return root.Excerpts;
    if (typeof require === 'function') return require('./excerpts.js');
    return null;
  }

  // "New word" chip shown at a word's first use: chip('RDMA', 'Remote Direct Memory Access: ...').
  function chip(word, text) {
    var box = el('div', 'chip');
    box.setAttribute('role', 'note');
    box.appendChild(el('span', 'chip-tag', 'New word'));
    var body = el('p', 'chip-body');
    body.appendChild(el('strong', 'chip-word', word));
    body.appendChild(doc().createTextNode(' ' + text));
    box.appendChild(body);
    return box;
  }

  // The one think-question of a step. Nothing is collected or stored.
  function thinkQuestion(text) {
    var box = el('aside', 'think');
    box.setAttribute('aria-label', 'Think about it');
    box.appendChild(el('p', 'think-label', 'Think about it'));
    box.appendChild(el('p', 'think-q', text));
    return box;
  }

  // The one multiple-choice question of a step. Next stays locked until the reader picks the right answer.
  //   quiz({id, question, options: [{text, correct?, why}], onSolved})
  // Every option has a `why`: a short reason it is right, or why it is wrong. A wrong pick explains itself and
  // stays disabled; the right pick locks the question. A solved question is remembered for this browser session.
  var QUIZ_KEY = 'rdma.quiz.';
  function quizStore(op, id) {
    try {
      var s = root.sessionStorage;
      if (!s) return false;
      if (op === 'get') return s.getItem(QUIZ_KEY + id) === '1';
      s.setItem(QUIZ_KEY + id, '1');
    } catch (e) { /* storage blocked: the question simply has to be answered again after a refresh */ }
    return false;
  }

  function quiz(cfg) {
    var opts = cfg.options || [];
    var box = el('aside', 'think quiz');
    box.setAttribute('aria-label', 'Check yourself');
    box.appendChild(el('p', 'think-label', 'Check yourself'));
    box.appendChild(el('p', 'think-q', cfg.question));
    var list = el('div', 'quiz-options');
    list.setAttribute('role', 'group');
    var fb = el('p', 'quiz-feedback', '');
    fb.setAttribute('role', 'status');
    fb.setAttribute('aria-live', 'polite');
    var solved = false;
    var buttons = [];

    function lock(correctIdx) {
      solved = true;
      box.classList.add('is-solved');
      buttons.forEach(function (b, i) {
        b.disabled = true;
        if (i === correctIdx) b.classList.add('is-correct');
      });
    }

    opts.forEach(function (o, i) {
      var b = el('button', 'quiz-opt');
      b.type = 'button';
      b.appendChild(el('span', 'quiz-letter', String.fromCharCode(65 + i)));
      b.appendChild(el('span', 'quiz-text', o.text));
      b.addEventListener('click', function () {
        if (solved) return;
        if (o.correct) {
          lock(i);
          fb.className = 'quiz-feedback is-ok';
          fb.textContent = 'Correct. ' + o.why;
          quizStore('set', cfg.id);
          if (typeof cfg.onSolved === 'function') cfg.onSolved();
        } else {
          b.classList.add('is-wrong');
          b.disabled = true;
          fb.className = 'quiz-feedback is-bad';
          fb.textContent = 'Not quite. ' + o.why + ' Try another answer.';
        }
      });
      buttons.push(b);
      list.appendChild(b);
    });
    box.appendChild(list);
    box.appendChild(fb);

    // Already answered earlier in this session (refresh, or Back then Next): show it solved.
    if (cfg.id && quizStore('get', cfg.id)) {
      var ci = -1;
      opts.forEach(function (o, i) { if (o.correct) ci = i; });
      if (ci >= 0) {
        lock(ci);
        fb.className = 'quiz-feedback is-ok';
        fb.textContent = 'Correct. ' + opts[ci].why;
        if (typeof cfg.onSolved === 'function') cfg.onSolved();
      }
    }
    return box;
  }

  // Opens a step's Next button once every named condition is done: var done = gateAll(api, ['quiz'], hint); done('quiz').
  function gateAll(api, keys, hint) {
    var left = {}, count = keys.length;
    keys.forEach(function (k) { left[k] = true; });
    if (hint) api.setHint(hint);
    return function (key) {
      if (!left[key]) return;
      delete left[key];
      count -= 1;
      if (count === 0) api.openGate();
    };
  }

  // Collapsed "Read the paper" block with one or more quotes (image + citation).
  function paper(ids, rootPath) {
    var list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    var d = el('details', 'paper');
    var s = el('summary', 'paper-summary');
    var label = el('span', 'paper-label');
    label.appendChild(el('span', 'paper-title', 'Read the paper'));
    label.appendChild(el('span', 'paper-count', list.length === 1 ? '1 short quote' : list.length + ' short quotes'));
    s.appendChild(label);
    d.appendChild(s);
    var body = el('div', 'paper-body');
    var Ex = excerpts();
    body.innerHTML = list.map(function (id) { return Ex ? Ex.html(id, rootPath == null ? '' : rootPath) : ''; }).join('');
    d.appendChild(body);
    return d;
  }

  // A figure from the paper in its own collapsible window (below the quote, full size).
  function figureWindow(fig) {
    var d = el('details', 'paper paper-figure');
    var sm = el('summary', 'paper-summary');
    var label = el('span', 'paper-label');
    label.appendChild(el('span', 'paper-title', 'Figure from the paper'));
    label.appendChild(el('span', 'paper-count', fig.title || '1 figure'));
    sm.appendChild(label);
    d.appendChild(sm);
    var body = el('div', 'paper-body');
    var f = el('figure', 'paper-fig');
    var img = el('img', 'paper-fig-img');
    img.src = fig.src;
    img.alt = fig.alt || '';
    if (fig.width) img.setAttribute('width', String(fig.width));
    if (fig.height) img.setAttribute('height', String(fig.height));
    f.appendChild(img);
    if (fig.caption) f.appendChild(el('figcaption', '', fig.caption));
    body.appendChild(f);
    d.appendChild(body);
    return d;
  }

  // The opening of every page: the paper's own words, open, with a button. The rest of the page (summary, toy,
  // question) is only built after the reader presses it. Remembered for this browser session.
  var READ_KEY = 'rdma.read.';
  function readStore(op, id) {
    try {
      var s = root.sessionStorage;
      if (!s) return false;
      if (op === 'get') return s.getItem(READ_KEY + id) === '1';
      s.setItem(READ_KEY + id, '1');
    } catch (e) { /* storage blocked: the quote is shown again after a refresh */ }
    return false;
  }
  function readFirst(id, ids, onContinue, figure) {
    var wrap = el('section', 'readfirst');
    wrap.setAttribute('aria-label', 'Read the paper first');
    var already = readStore('get', id);
    var lead = el('p', 'readfirst-lead', already ? 'The quote from the paper. Open it again any time.'
      : 'Start with the paper. Read the quote below in the authors\u2019 own words, then continue.');
    wrap.appendChild(lead);
    var det = paper(ids);
    var figWin = figure && figure.src ? figureWindow(figure) : null;
    if (!already) { det.setAttribute('open', ''); det.open = true; }
    wrap.appendChild(det);
    if (figWin) wrap.appendChild(figWin);
    var btn = null;
    function release() {
      if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
      btn = null;
      det.removeAttribute('open'); det.open = false;
      if (figWin) { figWin.removeAttribute('open'); figWin.open = false; }
      lead.textContent = 'The quote from the paper. Open it again any time.';
      readStore('set', id);
      if (typeof onContinue === 'function') onContinue();
    }
    if (figWin && !already) { figWin.setAttribute('open', ''); figWin.open = true; }
    if (already) { det.removeAttribute('open'); det.open = false; }
    else {
      btn = el('button', 'btn-next btn-continue', 'I have read it');
      btn.type = 'button';
      btn.addEventListener('click', release);
      wrap.appendChild(btn);
    }
    return { el: wrap, done: already, release: release };
  }

  function caption(text) { return el('p', 'caption', text); }

  // Device-pixel-ratio aware canvas. Draw in CSS pixels (w x h); the backing store is scaled.
  function canvas(w, h, label) {
    var c = el('canvas', 'toy-canvas');
    var dpr = Math.max(1, Math.min(3, (root.devicePixelRatio || 1)));
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = '100%';
    c.style.maxWidth = w + 'px';
    c.style.aspectRatio = w + ' / ' + h;
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', label || '');
    var ctx = c.getContext ? c.getContext('2d') : null;
    if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { canvas: c, ctx: ctx, w: w, h: h };
  }

  var UI = { el: el, chip: chip, thinkQuestion: thinkQuestion, quiz: quiz, gateAll: gateAll, readFirst: readFirst, paper: paper, caption: caption, canvas: canvas };
  root.UI = UI;
  if (typeof module !== 'undefined' && module.exports) module.exports = UI;
})(typeof window !== 'undefined' ? window : globalThis);
