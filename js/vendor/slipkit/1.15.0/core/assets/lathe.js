// Lathe: a profile revolved around the Y axis -- barrels, vases, bottles,
// columns, goblets, lamp shades, potions, mushrooms.
//
//   params: { profile: [[r, y], ...] bottom -> top, segments, bands: [{ from, to, color }] }
//
// The profile is a polyline in (radius, height). Where an end has r > 0 it is
// capped with a flat disc, so the result is always a closed solid. Normals are
// smooth around the axis and follow the profile's slope; a "sharp" profile
// point (a rim) splits them. The faceted solid's volume has a closed form -- a
// stack of polygonal frustums -- and tools/lathe.mjs holds it to that exactly.

import { meshBuilder, lin } from './mesh.js';

export const LATHE_DEFAULTS = {
  profile: [[0.42, 0], [0.5, 0.25], [0.52, 0.5], [0.5, 0.75], [0.42, 1]],   // a barrel, 1 m tall
  segments: 20,
  bands: [{ from: 0, to: 1, color: '#9a6a3c' }],
  color: '#9a6a3c',
};

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizeLathe(p = {}) {
  let profile = Array.isArray(p.profile) ? p.profile.filter((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite)) : [];
  if (profile.length < 2) profile = LATHE_DEFAULTS.profile.map((q) => q.slice());
  // Keep the points in the order given: a profile may climb and come back
  // down (a well's ring, a bowl's inner wall). Sorting by height -- the first
  // version did -- scrambles exactly those shapes into self-intersecting ones.
  profile = profile.map(([r, y]) => [Math.max(0, Math.min(50, r)), Math.max(-50, Math.min(100, y))]);
  const bands = Array.isArray(p.bands) ? p.bands.filter((b) => b && typeof b.color === 'string').slice(0, 16).map((b) => ({ from: num(b.from, 0, 0, 1), to: num(b.to, 1, 0, 1), color: b.color })) : [];
  return { profile, segments: Math.round(num(p.segments, 20, 3, 96)), bands, color: typeof p.color === 'string' ? p.color : LATHE_DEFAULTS.color };
}

/** Colour at height fraction f (0 bottom, 1 top): the last band covering it wins. */
function bandColour(p, f) {
  let c = p.color;
  for (const b of p.bands) if (f >= b.from - 1e-9 && f <= b.to + 1e-9) c = b.color;
  return lin(c);
}

/**
 * Split profile segments at every band edge, so a band colours exactly the
 * heights it names. Without this a band only reached segments whose MIDPOINT
 * fell inside it, and a barrel's thin iron hoops never appeared at all. The
 * inserted points are on the original segments, so the shape (and volume)
 * are unchanged.
 */
function refineForBands(p) {
  const ys = p.profile.map((q) => q[1]), y0 = Math.min(...ys), H = Math.max(1e-9, Math.max(...ys) - y0);
  const cuts = [...new Set(p.bands.flatMap((b) => [b.from, b.to]))].map((f) => y0 + f * H);
  const out = [p.profile[0]];
  for (let i = 0; i < p.profile.length - 1; i++) {
    const [r0, ya] = p.profile[i], [r1, yb] = p.profile[i + 1];
    const inside = cuts.filter((y) => (y - ya) * (y - yb) < -1e-12).sort((u, v) => (yb > ya ? u - v : v - u));
    for (const y of inside) { const t = (y - ya) / (yb - ya); out.push([r0 + (r1 - r0) * t, y]); }
    out.push(p.profile[i + 1]);
  }
  return out;
}

export function latheGeom(params) {
  const p = normalizeLathe(params);
  const profile = p.bands.length ? refineForBands(p) : p.profile;
  const n = p.segments;
  const b = meshBuilder();
  const ys = profile.map((q) => q[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), H = Math.max(1e-9, y1 - y0);
  const ring = (j) => { const a = (2 * Math.PI * (j % n)) / n; return [Math.sin(a), Math.cos(a)]; };
  // Side: one band of quads per profile segment, normals from the segment slope.
  for (let k = 0; k < profile.length - 1; k++) {
    const [r0, ya] = profile[k], [r1, yb] = profile[k + 1];
    if (r0 === 0 && r1 === 0) continue;
    const dy = yb - ya, dr = r1 - r0, L = Math.hypot(dy, dr) || 1;
    const ny = -dr / L, nr = dy / L;                   // outward normal in (r, y)
    b.color(bandColour(p, ((ya + yb) / 2 - y0) / H));
    for (let j = 0; j < n; j++) {
      const [s0, c0] = ring(j), [s1, c1] = ring(j + 1);
      const a0 = [r0 * s0, ya, r0 * c0], a1 = [r0 * s1, ya, r0 * c1], b0 = [r1 * s0, yb, r1 * c0], b1 = [r1 * s1, yb, r1 * c1];
      const n0 = [nr * s0, ny, nr * c0], n1 = [nr * s1, ny, nr * c1];
      if (r0 > 0) b.tri(a0, a1, b1, n0, n1, n1);         // skip the degenerate triangle at the axis
      if (r1 > 0) b.tri(a0, b1, b0, n0, n1, n0);
    }
  }
  // Caps where an end sits off the axis.
  // Each end cap faces AWAY from its neighbouring profile point: the usual
  // bottom-up profile gets a down-facing base and an up-facing top, and a
  // profile that ends heading downward gets its last cap facing down.
  const capAt = (pt, nb, f) => {
    const [r, y] = pt;
    if (r <= 0) return;
    const up = y >= nb[1];
    b.color(bandColour(p, f));
    for (let j = 0; j < n; j++) {
      const [s0, c0] = ring(j), [s1, c1] = ring(j + 1);
      if (up) b.tri([0, y, 0], [r * s0, y, r * c0], [r * s1, y, r * c1]);
      else b.tri([0, y, 0], [r * s1, y, r * c1], [r * s0, y, r * c0]);
    }
  };
  capAt(profile[0], profile[1], 0);
  capAt(profile[profile.length - 1], profile[profile.length - 2], 1);
  // The profile's centroid height works as the part centre for a convex-ish
  // lathe; for winding a POINT ON THE AXIS inside the solid is what matters.
  b.endPart([0, y0 + H / 2, 0]);
  return b.done({ solid: true });
}

/**
 * Exact volume of the FACETED solid (what the mesh encloses): a stack of
 * frustums whose cross-sections are regular n-gons of circumradius r, area
 * (n/2) r^2 sin(2 pi / n).
 */
export function latheVolume(params) {
  const p = normalizeLathe(params);
  const k = (p.segments / 2) * Math.sin((2 * Math.PI) / p.segments);
  let v = 0;
  for (let i = 0; i < p.profile.length - 1; i++) {
    const [r0, ya] = p.profile[i], [r1, yb] = p.profile[i + 1];
    v += (k * (yb - ya) * (r0 * r0 + r0 * r1 + r1 * r1)) / 3;
  }
  return v;
}

export const LATHE_PRESETS = {
  barrel: { profile: [[0.4, 0], [0.48, 0.2], [0.52, 0.5], [0.48, 0.8], [0.4, 1]], segments: 20, color: '#9a6a3c', bands: [{ from: 0.12, to: 0.2, color: '#4a4f55' }, { from: 0.8, to: 0.88, color: '#4a4f55' }] },
  vase: { profile: [[0.18, 0], [0.3, 0.15], [0.34, 0.35], [0.2, 0.62], [0.12, 0.75], [0.16, 0.85], [0.14, 0.86]], segments: 28, color: '#3f6fb0', bands: [{ from: 0.3, to: 0.45, color: '#e8d7b0' }] },
  bottle: { profile: [[0.12, 0], [0.13, 0.02], [0.13, 0.4], [0.05, 0.5], [0.035, 0.62], [0.042, 0.63], [0.042, 0.66]], segments: 20, color: '#4a8a5a', bands: [{ from: 0.2, to: 0.45, color: '#e8e0c8' }] },
  potion: { profile: [[0, 0], [0.16, 0.02], [0.2, 0.12], [0.16, 0.24], [0.05, 0.28], [0.04, 0.36], [0.05, 0.37], [0.05, 0.4], [0, 0.4]], segments: 24, color: '#c43ad8', bands: [{ from: 0.85, to: 1, color: '#8a5a2a' }] },
  column: { profile: [[0.5, 0], [0.5, 0.15], [0.36, 0.2], [0.3, 0.3], [0.28, 2.6], [0.36, 2.7], [0.5, 2.8], [0.5, 2.95]], segments: 24, color: '#d8d2c4' },
  goblet: { profile: [[0.2, 0], [0.2, 0.02], [0.04, 0.05], [0.03, 0.2], [0.06, 0.24], [0.16, 0.3], [0.19, 0.42], [0.17, 0.43]], segments: 24, color: '#e0b04a' },
  mushroom: { profile: [[0.1, 0], [0.12, 0.05], [0.09, 0.3], [0.1, 0.34], [0.42, 0.36], [0.38, 0.46], [0.24, 0.56], [0, 0.6]], segments: 20, color: '#efe6d6', bands: [{ from: 0.55, to: 1, color: '#c8342a' }] },
  lampshade: { profile: [[0.3, 0], [0.18, 0.3], [0.03, 0.32], [0, 0.33]], segments: 16, color: '#e8c070' },
  pot: { profile: [[0.22, 0], [0.3, 0.05], [0.34, 0.3], [0.3, 0.38], [0.32, 0.4], [0.32, 0.42]], segments: 18, color: '#b86a3c' },
};
