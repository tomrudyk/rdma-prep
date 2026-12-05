(function (root) {
  'use strict';

  // BookEngine: pure, DOM-free state machine for the step-by-step book.
  // Only two moves exist: next() and back(). There is no jump.
  //
  //   var e = BookEngine.create([{id, part, minutes, gated?}], {start?})
  //   e.state()    -> {index, total, atStart, atEnd, minutes, minutesRemaining, part, gateOpen}
  //   e.next()     -> boolean (false at the end, or while the current step's gate is closed)
  //   e.back()     -> boolean (false at the start)
  //   e.openGate() -> opens the gate of the current step (remembered for this session)
  //   e.resume(raw)-> go to a stored index; anything corrupt or out of range lands on 0

  function toIndex(raw, total) {
    var n;
    if (typeof raw === 'number') n = raw;
    else if (typeof raw === 'string' && /^\d{1,3}$/.test(raw)) n = Number(raw);
    else return 0;
    if (!Number.isInteger(n) || n < 0 || n >= total) return 0;
    return n;
  }

  function create(stepsMeta, opts) {
    if (!Array.isArray(stepsMeta) || stepsMeta.length === 0) throw new Error('BookEngine: no steps');
    var meta = stepsMeta.map(function (s) {
      return { id: String(s.id), part: s.part, minutes: Number(s.minutes) || 0, gated: !!s.gated };
    });
    var total = meta.length;
    var opened = {}; // index -> true once that step's gate was opened
    var index = toIndex(opts && opts.start, total);

    function gateOpen() { return !meta[index].gated || opened[index] === true; }

    function state() {
      var left = 0;
      for (var i = index; i < total; i++) left += meta[i].minutes;
      return {
        index: index,
        total: total,
        atStart: index === 0,
        atEnd: index === total - 1,
        minutes: meta[index].minutes,
        minutesRemaining: left,
        part: meta[index].part,
        gateOpen: gateOpen(),
      };
    }

    function next() {
      if (index >= total - 1 || !gateOpen()) return false;
      index += 1;
      return true;
    }

    function back() {
      if (index <= 0) return false;
      index -= 1;
      return true;
    }

    function openGate() { if (meta[index].gated) opened[index] = true; }

    function resume(raw) { index = toIndex(raw, total); }

    return { state: state, next: next, back: back, openGate: openGate, resume: resume };
  }

  var BookEngine = { create: create, toIndex: toIndex };

  // Steps: the registry filled by js/steps/part1.js and js/steps/part2.js (in load order).
  //   Steps.register({id, part: 1|2, minutes, title, gated?, render(root, api) -> void | cleanup})
  //   api = {openGate(), setHint(text), motion}
  var list = [];
  function register(step) {
    if (!step || typeof step.id !== 'string' || !step.id) throw new Error('Steps.register: id required');
    if (step.part !== 1 && step.part !== 2) throw new Error('Steps.register: part must be 1 or 2 (' + step.id + ')');
    if (!(typeof step.minutes === 'number' && step.minutes > 0)) throw new Error('Steps.register: minutes (' + step.id + ')');
    if (typeof step.title !== 'string' || !step.title) throw new Error('Steps.register: title (' + step.id + ')');
    if (typeof step.render !== 'function') throw new Error('Steps.register: render (' + step.id + ')');
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === step.id) { list[i] = step; return; } // re-registering replaces in place
    }
    list.push(step);
  }
  function all() { return list.slice(); }
  var Steps = { register: register, all: all };

  root.BookEngine = BookEngine;
  root.Steps = Steps;
  if (typeof module !== 'undefined' && module.exports) module.exports = { BookEngine: BookEngine, Steps: Steps };
})(typeof window !== 'undefined' ? window : globalThis);
