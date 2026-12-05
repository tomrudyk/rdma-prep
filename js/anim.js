(function (root) {
  'use strict';

  var hasWindow = typeof window !== 'undefined';
  var reduced = (typeof Common !== 'undefined' && Common.reducedMotion) ||
    (hasWindow && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // Anim.loop(draw, {fps}) -> {play, pause, step, isPlaying}
  // draw(dt) receives seconds elapsed (capped at 0.25 s). step() draws one frame of 1/fps seconds.
  // Starts paused when the user prefers reduced motion.
  function loop(draw, opts) {
    var fps = (opts && opts.fps > 0) ? opts.fps : 60;
    var frame = 1 / fps;
    var playing = false, handle = null, last = 0, acc = 0;
    var raf = hasWindow && window.requestAnimationFrame ? window.requestAnimationFrame.bind(window)
      : function (f) { return setTimeout(function () { f(Date.now()); }, 1000 / fps); };
    var caf = hasWindow && window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : clearTimeout;

    function tick(now) {
      if (!playing) return;
      var dt = Math.min((now - last) / 1000, 0.25);
      last = now;
      acc += dt;
      if (acc >= frame) { var d = acc; acc = 0; draw(d); }
      handle = raf(tick);
    }
    function play() {
      if (playing) return;
      playing = true;
      last = hasWindow && window.performance ? window.performance.now() : Date.now();
      acc = 0;
      handle = raf(tick);
    }
    function pause() {
      playing = false;
      if (handle != null) { caf(handle); handle = null; }
    }
    function step() { pause(); draw(frame); }

    if (!reduced) play();
    return { play: play, pause: pause, step: step, isPlaying: function () { return playing; } };
  }

  var Anim = { loop: loop };
  root.Anim = Anim;
  if (typeof module !== 'undefined' && module.exports) module.exports = Anim;
})(typeof window !== 'undefined' ? window : globalThis);
