// Adaptive render resolution: when the GPU cannot keep up, draw fewer pixels.
//
// perf-lite is decided ONCE, from hardwareConcurrency, before a frame is drawn.
// So a laptop with eight cores and a weak integrated GPU gets full quality at
// pixelRatio 1.5 and no way back down, and that is a lot of what players call
// "lag" in a 3D game. This watches real frame times and steps the pixel ratio
// down a ladder until frames come in on time, then probes back up.
//
// It never touches the simulation. The sim runs on its own clock (see main.js),
// so this only changes how many pixels each drawn frame costs.
//
// Three rules keep it from making things worse:
//
//   * DID IT HELP? Resolution only helps a GPU-bound frame. If the frame is
//     slow because of JS or the CPU, a smaller canvas changes nothing but the
//     sharpness. So a descent that reaches the bottom rung without cutting
//     the median by 10% is undone, and where it started becomes the floor.
//     It is judged over the WHOLE descent, not per rung: vsync quantizes
//     frame times to whole refresh intervals, so one rung down from 33.3 ms
//     usually still reads 33.3 ms even though the GPU got faster. Only the
//     tests caught this; a per-rung check undid every step it took.
//   * PROBE AND BAN. A 60 Hz display caps frames at 16.7 ms however much
//     headroom the GPU has, so "fast enough to step up" cannot be measured,
//     only tried. A step up that has to come straight back down bans that
//     level, so it cannot oscillate.
//   * GAPS ARE NOT LOAD. A frame longer than 250 ms is a hidden tab, a
//     breakpoint or a one-off hitch, not a steady cost, so it clears the window
//     instead of counting toward it. The first 3 s (shader compiles, asset
//     uploads) are ignored too.
//
// `?q=low|high|auto` overrides it (auto is the default). `?fps=1` shows a
// readout with fps, frame ms and the current ratio, so a player can report
// numbers rather than "it lags".

export const LADDER = [1.5, 1.25, 1.0, 0.85, 0.7];

const DEFAULTS = {
  slowMs: 22,          // median above this (< ~45 fps) is too slow
  okMs: 17.5,          // median at or below this counts as keeping up with 60 Hz
  windowMs: 2000,      // one decision per window
  minSamples: 20,      // never decide on fewer frames than this
  warmupMs: 3000,      // shader compiles and uploads
  gapMs: 250,          // a frame this long is a gap, not load
  upAfter: 4,          // consecutive good windows before probing up (8 s)
  helpRatio: 0.9,      // a step down must cut the median by 10%
};

const median = (a) => {
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The pure decision logic: no DOM, no renderer, no clock of its own. Feed it
 * frame times with sample(); it returns the ladder index to draw at.
 *
 *   top    highest ratio allowed (devicePixelRatio, capped by the game)
 *   mode   'auto' | 'low' | 'high'
 */
export function createGovernor({ top = 1.5, mode = 'auto', ...opts } = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  // The ladder for THIS display: the top it may use, then every rung below it.
  // A 1x display never gets offered 1.25 or 1.5, which it cannot show anyway.
  const ladder = [top, ...LADDER.filter((r) => r < top - 1e-6)];
  const last = ladder.length - 1;

  let level = mode === 'low' ? last : 0;
  let floor = last;            // lowest level a step down may reach
  const banned = new Set();    // levels a probe up failed at
  let win = [];
  let winStart = null;
  let elapsed = 0;
  let good = 0;
  let probe = null;            // { from } while a step up is on trial
  let descent = null;          // { from, before } while stepping down
  let changes = 0;

  function decide(med) {
    if (probe) {
      const from = probe.from;
      probe = null;
      if (med > cfg.slowMs) {
        // The step up could not hold: ban it and go back.
        banned.add(level);
        level = from;
        changes++;
        good = 0;
        return;
      }
    }
    if (med > cfg.slowMs) {
      good = 0;
      if (!descent) descent = { from: level, before: med };
      if (level < floor) {
        level++;
        changes++;
      } else if (med > descent.before * cfg.helpRatio && level !== descent.from) {
        // All the way down and no faster: not GPU bound. Give the picture back.
        level = descent.from;
        floor = descent.from;
        descent = null;
        changes++;
      }
      return;
    }
    descent = null;
    if (med <= cfg.okMs) {
      good++;
      if (good >= cfg.upAfter && level > 0 && !banned.has(level - 1)) {
        probe = { from: level };
        level--;
        changes++;
        good = 0;
      }
    } else {
      good = 0;
    }
  }

  return {
    /** One drawn frame that took `dtMs`. Returns the ratio to draw at. */
    sample(dtMs) {
      if (mode !== 'auto') return ladder[level];
      elapsed += dtMs;
      if (elapsed < cfg.warmupMs) return ladder[level];
      if (!(dtMs > 0) || dtMs > cfg.gapMs) { win = []; winStart = null; return ladder[level]; }
      if (winStart === null) winStart = elapsed - dtMs;
      win.push(dtMs);
      if (elapsed - winStart >= cfg.windowMs && win.length >= cfg.minSamples) {
        const med = median(win);
        win = [];
        winStart = null;
        decide(med);
        this.lastMedian = med;
      }
      return ladder[level];
    },
    get ratio() { return ladder[level]; },
    get level() { return level; },
    get ladder() { return ladder.slice(); },
    get changes() { return changes; },
    get floor() { return floor; },
    get banned() { return [...banned]; },
    lastMedian: null,
    mode,
  };
}

/**
 * The browser half. Call tick(now) once per drawn frame, with the rAF clock.
 *   cap   the game's own ceiling (1.5 normally, 1.0 under perf-lite)
 */
export function createAdaptiveRes(renderer, { cap = 1.5 } = {}) {
  const params = new URLSearchParams(location.search);
  const q = params.get('q');
  const mode = q === 'low' || q === 'high' ? q : 'auto';
  const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const gov = createGovernor({ top: Math.min(dpr, cap), mode });
  let applied = renderer.getPixelRatio();
  let last = null;

  const apply = (r) => {
    if (Math.abs(r - applied) < 1e-6) return;
    // three.js re-runs setSize at the stored CSS size, so the canvas buffer
    // follows and nothing else has to know.
    renderer.setPixelRatio(r);
    applied = r;
  };
  apply(gov.ratio);

  let readout = null;
  if (params.get('fps') === '1') {
    readout = document.createElement('div');
    readout.id = 'fps-readout';
    readout.setAttribute('aria-hidden', 'true');
    readout.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:9999;pointer-events:none;'
      + 'font:12px/1.3 ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.6);padding:3px 6px;border-radius:4px';
    document.body.appendChild(readout);
  }
  let shown = 0, frames = 0, acc = 0;

  const api = {
    tick(now) {
      if (last !== null) {
        const dt = now - last;
        apply(gov.sample(dt));
        if (readout) {
          frames++; acc += dt;
          if (now - shown > 500) {
            const ms = acc / frames;
            readout.textContent = `${(1000 / ms).toFixed(0)} fps  ${ms.toFixed(1)} ms  x${applied.toFixed(2)}${mode === 'auto' ? '' : ' ' + mode}`;
            shown = now; frames = 0; acc = 0;
          }
        }
      }
      last = now;
    },
    get ratio() { return applied; },
    governor: gov,
  };
  return api;
}
