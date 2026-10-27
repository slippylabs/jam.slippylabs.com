// Easing curves, ported VERBATIM from easing-lab.slippylabs.com (sliced from
// "const NEWTON_ITERATIONS" to "const EASINGS"). tools/anim.mjs re-slices the
// live page and requires every curve to agree to the bit.

const NEWTON_ITERATIONS = 8;
const NEWTON_MIN_SLOPE = 1e-4;
const SUBDIVISION_EPSILON = 1e-12;
const SUBDIVISION_MAX = 80;

export function bezierComponent(a1, a2, s) {
  /* Bernstein form with P0 = 0 and P3 = 1, expanded to Horner so it is three
     multiplies instead of eight. */
  const c = 3 * a1;
  const b = 3 * (a2 - a1) - c;
  const a = 1 - c - b;
  return ((a * s + b) * s + c) * s;
}

export function bezierSlope(a1, a2, s) {
  const c = 3 * a1;
  const b = 3 * (a2 - a1) - c;
  const a = 1 - c - b;
  return (3 * a * s + 2 * b) * s + c;
}

/* Solve X(s) = x. Newton is fast but can wander off a flat spot, so it is only
   trusted while the slope is meaningful; otherwise fall back to bisection,
   which cannot fail here because X is monotone for x1,x2 in [0,1]. */
export function bezierSolveS(x1, x2, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let s = x;
  for (let i = 0; i < NEWTON_ITERATIONS; i++) {
    const slope = bezierSlope(x1, x2, s);
    if (Math.abs(slope) < NEWTON_MIN_SLOPE) break;
    const err = bezierComponent(x1, x2, s) - x;
    if (Math.abs(err) < SUBDIVISION_EPSILON) return s;
    const next = s - err / slope;
    if (!(next >= 0 && next <= 1)) break;
    s = next;
  }
  let lo = 0;
  let hi = 1;
  s = x;
  for (let i = 0; i < SUBDIVISION_MAX; i++) {
    const v = bezierComponent(x1, x2, s);
    if (Math.abs(v - x) < SUBDIVISION_EPSILON) break;
    if (v < x) lo = s; else hi = s;
    s = (lo + hi) / 2;
  }
  return s;
}

export function cubicBezier(x1, y1, x2, y2) {
  const cx1 = Math.min(1, Math.max(0, x1));
  const cx2 = Math.min(1, Math.max(0, x2));
  /* The identity curve is exactly linear; say so rather than running a solver
     that would return the same answer to 12 places. */
  if (cx1 === y1 && cx2 === y2) return (t) => t;
  return function ease(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return bezierComponent(y1, y2, bezierSolveS(cx1, cx2, t));
  };
}

/* ---- The classic set -------------------------------------------------------
   Robert Penner's equations, written as normalised in/out/inOut triples. The
   "out" of a family is its "in" mirrored through the point (0.5, 0.5), and the
   "inOut" is the two halves stitched -- so each family is written once and the
   other two are derived. That is not just brevity: a hand-written "out" is the
   classic place for a sign error nobody notices. */

const C1 = 1.70158;          /* back overshoot, from the original source */
const C2 = C1 * 1.525;       /* the inOut variant needs a larger kick */
const C3 = C1 + 1;
const C4 = (2 * Math.PI) / 3;   /* elastic period, in and out */
const C5 = (2 * Math.PI) / 4.5; /* elastic period, inOut */
const BOUNCE_N = 7.5625;
const BOUNCE_D = 2.75;

export function bounceOut(t) {
  if (t < 1 / BOUNCE_D) return BOUNCE_N * t * t;
  if (t < 2 / BOUNCE_D) { t -= 1.5 / BOUNCE_D; return BOUNCE_N * t * t + 0.75; }
  if (t < 2.5 / BOUNCE_D) { t -= 2.25 / BOUNCE_D; return BOUNCE_N * t * t + 0.9375; }
  t -= 2.625 / BOUNCE_D;
  return BOUNCE_N * t * t + 0.984375;
}

const FAMILIES = [
  { name: 'Quad', key: 'Quad', inFn: (t) => t * t, bez: [0.11, 0, 0.5, 0] },
  { name: 'Cubic', key: 'Cubic', inFn: (t) => t * t * t, bez: [0.32, 0, 0.67, 0] },
  { name: 'Quart', key: 'Quart', inFn: (t) => t * t * t * t, bez: [0.5, 0, 0.75, 0] },
  { name: 'Quint', key: 'Quint', inFn: (t) => t * t * t * t * t, bez: [0.64, 0, 0.78, 0] },
  { name: 'Sine', key: 'Sine', inFn: (t) => 1 - Math.cos((t * Math.PI) / 2), bez: [0.12, 0, 0.39, 0] },
  { name: 'Expo', key: 'Expo', inFn: (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)), bez: [0.7, 0, 0.84, 0] },
  { name: 'Circ', key: 'Circ', inFn: (t) => 1 - Math.sqrt(1 - t * t), bez: [0.55, 0, 1, 0.45] },
  { name: 'Back', key: 'Back', inFn: (t) => C3 * t * t * t - C1 * t * t, bez: [0.36, 0, 0.66, -0.56] },
  {
    name: 'Elastic',
    key: 'Elastic',
    inFn: (t) => (t === 0 ? 0 : t === 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * C4)),
    bez: null,
  },
  { name: 'Bounce', key: 'Bounce', inFn: (t) => 1 - bounceOut(1 - t), bez: null },
];

/* Mirror an "in" curve into its "out". */
export function mirror(fn) {
  return (t) => 1 - fn(1 - t);
}

/* Stitch two halves. Elastic and bounce have their own published inOut forms
   because the naive stitch changes their period; they are given explicitly. */
export function stitch(inFn) {
  const outFn = mirror(inFn);
  return (t) => (t < 0.5 ? inFn(t * 2) / 2 : 0.5 + outFn(t * 2 - 1) / 2);
}

export function buildEasings() {
  const out = new Map();
  out.set('linear', { label: 'linear', fn: (t) => t, family: 'Linear', bez: [0, 0, 1, 1] });
  for (const fam of FAMILIES) {
    const inFn = fam.inFn;
    out.set(`easeIn${fam.key}`, { label: `easeIn${fam.key}`, fn: inFn, family: fam.name, bez: fam.bez });
    out.set(`easeOut${fam.key}`, {
      label: `easeOut${fam.key}`,
      fn: mirror(inFn),
      family: fam.name,
      bez: fam.bez ? [1 - fam.bez[2], 1 - fam.bez[3], 1 - fam.bez[0], 1 - fam.bez[1]] : null,
    });
    out.set(`easeInOut${fam.key}`, { label: `easeInOut${fam.key}`, fn: stitch(inFn), family: fam.name, bez: null });
  }
  /* The two that do not stitch cleanly. */
  out.get('easeInOutBack').fn = (t) =>
    t < 0.5
      ? (Math.pow(2 * t, 2) * ((C2 + 1) * 2 * t - C2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((C2 + 1) * (t * 2 - 2) + C2) + 2) / 2;
  out.get('easeInOutElastic').fn = (t) =>
    t === 0 ? 0 : t === 1 ? 1
      : t < 0.5
        ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * C5)) / 2
        : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * C5)) / 2 + 1;
  return out;
}

export const EASINGS = buildEasings();

/** An easing by name, falling back to linear. */
export const ease = (name) => (EASINGS.get(name) || EASINGS.get('linear')).fn;
export const EASING_NAMES = [...EASINGS.keys()];
