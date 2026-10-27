// Fixed-step simulation clock.
//
// The sim advances in whole steps of `dt`, independent of the display rate, so
// a jump is the same height at 30, 60 and 144 Hz. `advance` is pure -- the
// accumulator in, the step count and leftover out -- which is what lets a node
// oracle prove that, rather than trusting it.

export function advance(acc, frameDt, dt, maxSteps = 8) {
  // A tab that was hidden for ten seconds must not try to simulate ten
  // seconds in one frame: clamp, and drop the backlog.
  let a = acc + Math.min(Math.max(frameDt, 0), dt * maxSteps);
  let steps = 0;
  while (a >= dt - 1e-12 && steps < maxSteps) {
    a -= dt;
    steps += 1;
  }
  return { steps, acc: Math.max(0, a), alpha: Math.max(0, a) / dt };
}

/**
 * A driver for the browser: calls step(dt) a whole number of times per frame
 * and render(alpha) once, alpha being how far between the last two steps the
 * display is (for interpolation).
 */
export function createLoop({ dt = 1 / 60, step, render, now = () => performance.now() }) {
  let acc = 0, last = 0, running = false, raf = 0;
  function frame(t) {
    if (!running) return;
    const ms = t ?? now();
    const frameDt = last ? (ms - last) / 1000 : 0;
    last = ms;
    const r = advance(acc, frameDt, dt);
    acc = r.acc;
    for (let i = 0; i < r.steps; i++) step(dt);
    render(r.alpha, frameDt);
    raf = requestAnimationFrame(frame);
  }
  return {
    start() { if (!running) { running = true; last = 0; raf = requestAnimationFrame(frame); } },
    stop() { running = false; cancelAnimationFrame(raf); },
    get running() { return running; },
  };
}
