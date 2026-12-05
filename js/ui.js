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

  var UI = { el: el, chip: chip, thinkQuestion: thinkQuestion, paper: paper, caption: caption, canvas: canvas };
  root.UI = UI;
  if (typeof module !== 'undefined' && module.exports) module.exports = UI;
})(typeof window !== 'undefined' ? window : globalThis);
