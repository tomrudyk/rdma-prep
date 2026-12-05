(function (root) {
  'use strict';

  var STAGES = [
    { id: 'home', label: 'Home', href: 'index.html', part: 0 },
    { id: '00-concepts', label: 'Concepts', href: 'pages/00-concepts.html', part: 0 },
    { id: '01-motivation', label: '1 Motivation', href: 'pages/01-motivation.html', part: 1 },
    { id: '02-problem', label: '2 The problem', href: 'pages/02-problem.html', part: 1 },
    { id: '03-playground', label: '3 Playground', href: 'pages/03-playground.html', part: 1 },
    { id: '04-solution', label: "4 The paper's solution", href: 'pages/04-solution.html', part: 1 },
    { id: '05-story', label: '5 The story', href: 'pages/05-story.html', part: 2 },
    { id: '06-whatif', label: '6 What if PFC fires?', href: 'pages/06-whatif.html', part: 2 },
    { id: '07-open-question', label: '7 Open question', href: 'pages/07-open-question.html', part: 2 }
  ];

  var reducedMotion = !!(typeof window !== 'undefined' && window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }

  // Mounts the nav into <nav id="site-nav" data-root="../"> (data-root is the path to the site root).
  function mountNav(currentId) {
    var mount = document.getElementById('site-nav');
    if (!mount) return;
    var prefix = mount.getAttribute('data-root') || '';
    mount.setAttribute('aria-label', 'Site navigation');
    mount.textContent = '';
    var inner = el('div', { 'class': 'nav-inner' });
    var groups = [
      { part: 0, title: null },
      { part: 1, title: 'Part 1: DCQCN' },
      { part: 2, title: 'Part 2: Deadlocks' }
    ];
    groups.forEach(function (g) {
      var wrap = el('div', { 'class': 'nav-group nav-part-' + g.part });
      if (g.title) wrap.appendChild(el('span', { 'class': 'nav-title' }, g.title));
      var ul = el('ul');
      STAGES.filter(function (s) { return s.part === g.part; }).forEach(function (s) {
        var li = el('li');
        var a = el('a', { href: prefix + s.href }, s.label);
        if (s.id === currentId) { a.className = 'current'; a.setAttribute('aria-current', 'page'); }
        li.appendChild(a);
        ul.appendChild(li);
      });
      wrap.appendChild(ul);
      inner.appendChild(wrap);
    });
    mount.appendChild(inner);
  }

  // Renders questions, one textarea each, and a "Print my answers" button. Nothing is stored or sent.
  function reflection(containerId, questions) {
    var box = document.getElementById(containerId);
    if (!box) return;
    box.textContent = '';
    box.classList.add('reflection');
    box.appendChild(el('h2', null, 'My answers'));
    box.appendChild(el('p', { 'class': 'muted no-print' },
      'Your answers stay in this browser tab. Nothing is saved or sent anywhere.'));
    var ol = el('ol');
    questions.forEach(function (q, i) {
      var li = el('li');
      var id = containerId + '-q' + (i + 1);
      li.appendChild(el('label', { 'for': id }, q));
      li.appendChild(el('textarea', { id: id, rows: '4' }));
      ol.appendChild(li);
    });
    box.appendChild(ol);
    var btn = el('button', { type: 'button', 'class': 'btn no-print' }, 'Print my answers');
    btn.addEventListener('click', function () { window.print(); });
    box.appendChild(btn);
  }

  var Common = { STAGES: STAGES, mountNav: mountNav, reflection: reflection, reducedMotion: reducedMotion };
  root.Common = Common;
  if (typeof module !== 'undefined' && module.exports) module.exports = Common;
})(typeof window !== 'undefined' ? window : globalThis);
