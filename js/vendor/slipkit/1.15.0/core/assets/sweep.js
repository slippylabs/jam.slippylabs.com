// Sweep: a profile carried along a smooth path -- pipes, cables, hoses,
// curved handrails, arches, tentacles, horns.
//
//   params: { path: [[x, y, z], ...], radius, radiusEnd, profile: 'circle'|'square', sides, samples, closed, color }
//
// The path is a Catmull-Rom spline through its points. Frames are carried by
// PARALLEL TRANSPORT (rotate the previous frame by the minimal rotation that
// takes the old tangent to the new one), not by a fixed up vector: an up
// vector flips the tube 180 degrees wherever the path passes vertical, and the
// twist shows as a pinched, inside-out band. tools/sweep.mjs checks no two
// consecutive frames differ by more than the path bends.

import { meshBuilder } from './mesh.js';
import { norm, cross, dot, sub, add, scale, len } from '../vec.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizeSweep(p = {}) {
  let path = Array.isArray(p.path) ? p.path.filter((q) => Array.isArray(q) && q.length === 3 && q.every(Number.isFinite)) : [];
  if (path.length < 2) path = [[0, 0, 0], [0, 1, 0], [0.6, 1.6, 0], [1.2, 1.6, 0]];
  const radius = num(p.radius, 0.08, 0.001, 20);
  return {
    path, radius, radiusEnd: num(p.radiusEnd, radius, 0.0005, 20),
    profile: p.profile === 'square' ? 'square' : 'circle',
    sides: Math.round(num(p.sides, 12, 3, 48)), samples: Math.round(num(p.samples, 12, 1, 64)),
    closed: p.closed === true, color: typeof p.color === 'string' ? p.color : '#8a9098',
  };
}

/** Catmull-Rom samples along the path (open: clamped ends; closed: wraps). */
export function samplePath(path, perSpan, closed) {
  const n = path.length, out = [];
  const P = (k) => (closed ? path[((k % n) + n) % n] : path[Math.max(0, Math.min(n - 1, k))]);
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    for (let s = 0; s < perSpan; s++) {
      const t = s / perSpan, p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      out.push([0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t * t * t)));
    }
  }
  if (!closed) out.push(path[n - 1].slice());
  return out;
}

/** Rotate v about a unit axis by angle (Rodrigues). */
function rotate(v, axis, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), d = dot(axis, v), x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * d * (1 - c), v[1] * c + x[1] * s + axis[1] * d * (1 - c), v[2] * c + x[2] * s + axis[2] * d * (1 - c)];
}

/** Tangents and parallel-transported normals for sampled points. */
export function transportFrames(pts, closed) {
  const n = pts.length;
  const T = pts.map((_, i) => {
    const a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return norm(sub(b, a));
  });
  const up = Math.abs(T[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const N = [norm(cross(cross(T[0], up), T[0]))];
  for (let i = 1; i < n; i++) {
    const axis = cross(T[i - 1], T[i]), l = len(axis);
    // The minimal rotation taking the old tangent to the new one; atan2 gets
    // the angle right past 90 degrees, where asin of |cross| would not.
    N.push(l < 1e-9 ? N[i - 1].slice() : norm(rotate(N[i - 1], scale(axis, 1 / l), Math.atan2(l, dot(T[i - 1], T[i])))));
  }
  return { T, N, B: T.map((t, i) => cross(t, N[i])) };
}

/**
 * Tightest bend along sampled path points: the smallest circumradius of three
 * consecutive samples. A tube whose radius exceeds this folds through itself
 * on the inside of the bend -- no winding can fix that, so the generator
 * reports it (g.folds) and the editor says so. tools/sweep.mjs checks the
 * report agrees with the ray-parity audit in both directions.
 */
export function bendRadius(pts, closed = false) {
  let min = Infinity;
  const m = pts.length;
  for (let j = closed ? 0 : 1; j < (closed ? m : m - 1); j++) {
    const a = pts[(j - 1 + m) % m], b = pts[j], c = pts[(j + 1) % m];
    const u = sub(b, a), w = sub(c, a), area = len(cross(u, w)) / 2;
    if (area < 1e-12) continue;
    min = Math.min(min, (len(u) * len(sub(c, b)) * len(w)) / (4 * area));
  }
  return min;
}

export function sweepGeom(params) {
  const p = normalizeSweep(params);
  const pts = samplePath(p.path, p.samples, p.closed);
  const { T, N, B } = transportFrames(pts, p.closed);
  const m = pts.length, sides = p.profile === 'square' ? 4 : p.sides;
  const b = meshBuilder().color(p.color);
  const ringAt = (i) => {
    const f = m > 1 ? i / (m - 1) : 0, r = p.radius + (p.radiusEnd - p.radius) * f;
    return Array.from({ length: sides }, (_, k) => {
      const a = (2 * Math.PI * k) / sides + (p.profile === 'square' ? Math.PI / 4 : 0);
      const dir = add(scale(N[i], Math.cos(a)), scale(B[i], Math.sin(a)));
      return { p: add(pts[i], scale(dir, p.profile === 'square' ? r * Math.SQRT2 : r)), n: dir };
    });
  };
  const rings = pts.map((_, i) => ringAt(i));
  const segs = p.closed ? m : m - 1;
  for (let i = 0; i < segs; i++) {
    const R0 = rings[i], R1 = rings[(i + 1) % m];
    for (let k = 0; k < sides; k++) {
      const a0 = R0[k], a1 = R0[(k + 1) % sides], b0 = R1[k], b1 = R1[(k + 1) % sides];
      // Ring order runs N -> B, i.e. counter-clockwise seen from AHEAD (+T), so
      // outward-facing quads go a0 -> a1 -> b1 -> b0. (The first version had
      // them the other way and every tube came out inside-out: volume < 0.)
      if (p.profile === 'square') b.quad(a0.p, a1.p, b1.p, b0.p);
      else { b.tri(a0.p, a1.p, b1.p, a0.n, a1.n, b1.n); b.tri(a0.p, b1.p, b0.p, a0.n, b1.n, b0.n); }
    }
  }
  if (!p.closed) {
    const cap = (R, c, flip) => { for (let k = 0; k < sides; k++) { const a = R[k].p, bb = R[(k + 1) % sides].p; if (flip) b.tri(c, bb, a); else b.tri(c, a, bb); } };
    cap(rings[0], pts[0], true);          // the start cap faces back along -T
    cap(rings[m - 1], pts[m - 1], false); // the end cap faces forward along +T
  }
  // A swept tube is not convex: one part PER SEGMENT, each with its own
  // centre on the path, so the winding check means something along a bend.
  const g = b.done();
  const perSeg = p.profile === 'square' ? 2 * sides : 2 * sides;
  const parts = [];
  for (let i = 0; i < segs; i++) {
    const c = scale(add(pts[i], pts[(i + 1) % m]), 0.5);
    parts.push({ start: i * perSeg, count: perSeg, centroid: c });
  }
  if (!p.closed) {
    parts.push({ start: segs * perSeg, count: sides, centroid: add(pts[0], scale(T[0], p.radius * 0.1)) });
    parts.push({ start: segs * perSeg + sides, count: sides, centroid: sub(pts[m - 1], scale(T[m - 1], p.radius * 0.1)) });
  }
  g.parts = parts;
  g.solid = true;           // one closed tube: the audit checks winding by ray parity
  g.minBend = bendRadius(pts, p.closed);
  g.folds = g.minBend < Math.max(p.radius, p.radiusEnd) * (p.profile === 'square' ? Math.SQRT2 : 1);
  return g;
}

export const SWEEP_PRESETS = {
  pipe: { path: [[0, 0, 0], [0, 0.8, 0], [0.3, 1.1, 0], [1.1, 1.1, 0]], radius: 0.08, color: '#6a8a9a', samples: 10 },
  arch: { path: [[-1, 0, 0], [-0.9, 1.1, 0], [0, 1.6, 0], [0.9, 1.1, 0], [1, 0, 0]], radius: 0.12, profile: 'square', color: '#b8b0a0', samples: 10 },
  cable: { path: [[0, 2, 0], [0.6, 1.2, 0.2], [1.4, 1.0, -0.1], [2.2, 1.3, 0.1], [3, 2, 0]], radius: 0.025, color: '#1a1a1a', samples: 12 },
  horn: { path: [[0, 0, 0], [0.1, 0.4, 0], [0.4, 0.7, 0.1], [0.8, 0.75, 0.2]], radius: 0.12, radiusEnd: 0.01, color: '#e8dcc0', samples: 14 },
  handrail: { path: [[0, 0.9, 0], [1, 1.1, 0.2], [2, 1.5, 0.8], [2.6, 1.9, 1.8]], radius: 0.035, color: '#8a6a4a', samples: 12 },
  torus: { path: Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * 0.5, 0.12, Math.sin((i * Math.PI) / 4) * 0.5]), radius: 0.1, closed: true, color: '#c8a040', samples: 8 },
};
