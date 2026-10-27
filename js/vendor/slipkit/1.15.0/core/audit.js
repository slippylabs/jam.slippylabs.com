// Scene audit: the problems that look fine on screen.
//
// Every check here is one this estate has shipped, or one a physics engine
// punishes at runtime without an error. Pure, so it runs in the studio's
// inspector (badges on objects), under node (tools/audit.mjs), and in a game's
// own test suite.
//
//   winding    triangles facing inward (DoubleSide hides it; lighting and
//              culling do not)
//   zfight     two coplanar faces facing the same way and overlapping -- the
//              dark X in the skate park's four-bank pyramid
//   overlap    a dynamic body that starts inside something; the solver
//              resolves it on frame one by launching it
//   floating   a static object with nothing under it (sometimes intended)
//   thin       a fast dynamic body thinner than it moves in a step (tunnels)
//   budget     triangle and draw-call totals over the scene's budget
//   fold       a road whose inside edge still folds at a bend (roadEdges
//              collapses tight corners, so this should never fire)
//   overlap    (road) a road running over another stretch of itself
//
// Returns [{ id, level: 'error'|'warn'|'info', code, msg }].

import { geometryFor, triangleCount, scatterParts } from './geom.js';
import { qrot, add, sub, cross, dot, norm, len } from './vec.js';

const EPS_PLANE = 0.002;     // 2 mm: coplanar for depth-buffer purposes at game ranges
const MIN_AREA = 1e-4;       // 1 cm^2 of shared face before it is worth a warning

function worldTris(prim, geom) {
  const P = geom.positions, out = [];
  for (let i = 0; i < P.length; i += 9) {
    const t = [0, 3, 6].map((k) => add(prim.p, qrot(prim.q, [P[i + k], P[i + k + 1], P[i + k + 2]])));
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const area2 = len(n);
    if (area2 < 1e-12) continue;
    out.push({ v: t, n: n.map((c) => c / area2), d: dot(n, t[0]) / area2, area: area2 / 2 });
  }
  return out;
}

/**
 * Is point q inside the closed mesh? Ray parity along a fixed, deliberately
 * irrational direction (so the ray essentially never grazes an edge).
 */
export function insideSolid(geom, q) {
  const P = geom.positions, d = [0.5773502691896258, 0.5345224838248488, 0.6172133998483676];
  let hits = 0;
  for (let i = 0; i < P.length; i += 9) {
    const e1 = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]], e2 = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]];
    const pv = cross(d, e2), det = dot(e1, pv);
    if (Math.abs(det) < 1e-14) continue;
    const s = [q[0] - P[i], q[1] - P[i + 1], q[2] - P[i + 2]];
    const u = dot(s, pv) / det;
    if (u < 0 || u > 1) continue;
    const qv = cross(s, e1), v = dot(d, qv) / det;
    if (v < 0 || u + v > 1) continue;
    if (dot(e2, qv) / det > 1e-9) hits++;
  }
  return hits % 2 === 1;
}

/**
 * Winding of one geometry.
 *  - A `solid` geom (one closed surface, any shape -- a vase, a star, a tube):
 *    step off each triangle a hair along its normal; that point must be
 *    OUTSIDE the solid (ray parity). Works for concave shapes, where the
 *    centroid test below gives false alarms.
 *  - Otherwise every part is taken to be convex-ish around its centroid, and
 *    each triangle must face away from it.
 * Large solids are sampled (up to `maxSamples` evenly spread triangles).
 */
export function windingProblems(geom, { maxSamples = 600 } = {}) {
  if (geom.solid) return solidWinding(geom, maxSamples);
  if (!geom.parts.some((p) => p.solid)) return centroidWinding(geom);
  // Mixed: parts flagged solid (a merged lathe or sweep) are checked by parity
  // against their own triangles; the rest by centroid.
  const sub = (part) => ({ positions: geom.positions.subarray(part.start * 9, (part.start + part.count) * 9), normals: geom.normals.subarray(part.start * 9, (part.start + part.count) * 9), parts: [{ ...part, start: 0 }] });
  const out = { inward: 0, normalMismatch: 0, total: triangleCount(geom) };
  const rest = geom.parts.filter((p) => !p.solid);
  for (const part of geom.parts.filter((p) => p.solid)) {
    const r = solidWinding(sub(part), Math.max(40, Math.round(maxSamples * part.count / out.total)));
    out.inward += r.inward; out.normalMismatch += r.normalMismatch;
  }
  if (rest.length) { const r = centroidWinding({ ...geom, parts: rest }); out.inward += r.inward; out.normalMismatch += r.normalMismatch; }
  return out;
}

function solidWinding(geom, maxSamples) {
  const P = geom.positions, N = geom.normals, T = P.length / 9;
  const step = Math.max(1, Math.floor(T / maxSamples));
  let inward = 0, normalMismatch = 0, checked = 0;
  for (let t = 0; t < T; t += step) {
    const i = t * 9;
    const a = [P[i], P[i + 1], P[i + 2]], b = [P[i + 3], P[i + 4], P[i + 5]], c = [P[i + 6], P[i + 7], P[i + 8]];
    const n = cross(sub(b, a), sub(c, a)), l = len(n);
    if (l < 1e-12) continue;
    checked++;
    const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const eps = Math.max(1e-5, Math.sqrt(l) * 1e-3);
    if (insideSolid(geom, [m[0] + (n[0] / l) * eps, m[1] + (n[1] / l) * eps, m[2] + (n[2] / l) * eps])) inward++;
    const vn = [N[i] + N[i + 3] + N[i + 6], N[i + 1] + N[i + 4] + N[i + 7], N[i + 2] + N[i + 5] + N[i + 8]];
    if (dot(n, vn) <= 0) normalMismatch++;
  }
  return { inward, normalMismatch, total: triangleCount(geom), checked, method: 'parity' };
}

function centroidWinding(geom) {
  const P = geom.positions, N = geom.normals;
  let inward = 0, normalMismatch = 0;
  for (const part of geom.parts) {
    for (let t = part.start; t < part.start + part.count; t++) {
      const i = t * 9;
      const a = [P[i], P[i + 1], P[i + 2]], b = [P[i + 3], P[i + 4], P[i + 5]], c = [P[i + 6], P[i + 7], P[i + 8]];
      const n = cross(sub(b, a), sub(c, a));
      if (len(n) < 1e-12) continue;
      const mid = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      if (dot(n, sub(mid, part.centroid)) <= 0) inward++;
      const vn = [N[i] + N[i + 3] + N[i + 6], N[i + 1] + N[i + 4] + N[i + 7], N[i + 2] + N[i + 5] + N[i + 8]];
      if (dot(n, vn) <= 0) normalMismatch++;
    }
  }
  return { inward, normalMismatch, total: triangleCount(geom) };
}

// ---- 2D convex clipping, for the area two coplanar triangles share --------

function clipPoly(subject, clip) {
  // Sutherland-Hodgman; both polygons counter-clockwise.
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-12;
    const inter = (p, q) => {
      const x1 = p[0], y1 = p[1], x2 = q[0], y2 = q[1];
      const x3 = a[0], y3 = a[1], x4 = b[0], y4 = b[1];
      const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      if (Math.abs(den) < 1e-18) return p;
      const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
      return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
    };
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j], q = input[(j + 1) % input.length];
      const pi = inside(p), qi = inside(q);
      if (pi) { out.push(p); if (!qi) out.push(inter(p, q)); }
      else if (qi) out.push(inter(p, q));
    }
  }
  return out;
}

const area2d = (poly) => {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - a[1] * b[0];
  }
  return s / 2;
};

const onPlane = (a, b) => b.v.every((v) => Math.abs(dot(a.n, v) - a.d) <= EPS_PLANE);

/** Area shared by two coplanar, same-facing triangles (0 if they do not overlap). */
export function sharedArea(t1, t2) {
  const n = t1.n;
  const u = norm(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
  const w = cross(n, u);
  // (u, w, n) is right-handed, so a triangle counter-clockwise about n
  // projects counter-clockwise into (u, w).
  const to2 = (p) => [dot(p, u), dot(p, w)];
  const a = t1.v.map(to2), b = t2.v.map(to2);
  const clipped = clipPoly(a, b);
  return clipped.length >= 3 ? Math.abs(area2d(clipped)) : 0;
}

/** Coplanar, same-facing, overlapping triangle area inside one geometry (plane-bucketed). */
export function selfZFight(g, eps = 1e-4) {
  const P = g.positions, T = [], buckets = new Map();
  for (let i = 0; i < P.length; i += 9) {
    const v = [[P[i], P[i + 1], P[i + 2]], [P[i + 3], P[i + 4], P[i + 5]], [P[i + 6], P[i + 7], P[i + 8]]];
    const e1 = v[1].map((x, k) => x - v[0][k]), e2 = v[2].map((x, k) => x - v[0][k]);
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...c);
    if (l < 1e-12) continue;
    const n = c.map((x) => x / l), d = n[0] * v[0][0] + n[1] * v[0][1] + n[2] * v[0][2];
    const t = { v, n, d, i: T.length };
    T.push(t);
    const key = `${n.map((x) => Math.round(x * 50)).join(',')}|${Math.round(d / (eps * 4))}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(t);
  }
  let shared = 0;
  for (const [key, list] of buckets) {
    const [nk, dk] = key.split('|');
    const pool = [...list, ...(buckets.get(`${nk}|${+dk + 1}`) || [])];
    for (let a = 0; a < list.length; a++) for (let b = 0; b < pool.length; b++) {
      const A = list[a], B = pool[b];
      if (B.i <= A.i && b < list.length) continue;
      if (A.n[0] * B.n[0] + A.n[1] * B.n[1] + A.n[2] * B.n[2] < 0.9999 || Math.abs(A.d - B.d) > eps) continue;
      shared += sharedArea(A, B);
    }
  }
  return shared;
}

const aabbOverlap = (A, B, pad = 0) =>
  A.min[0] <= B.max[0] + pad && B.min[0] <= A.max[0] + pad &&
  A.min[1] <= B.max[1] + pad && B.min[1] <= A.max[1] + pad &&
  A.min[2] <= B.max[2] + pad && B.min[2] <= A.max[2] + pad;

function overlapVolume(A, B) {
  let v = 1;
  for (let i = 0; i < 3; i++) {
    const d = Math.min(A.max[i], B.max[i]) - Math.max(A.min[i], B.min[i]);
    if (d <= 0) return 0;
    v *= d;
  }
  return v;
}

const vol = (A) => (A.max[0] - A.min[0]) * (A.max[1] - A.min[1]) * (A.max[2] - A.min[2]);

export function auditScene(compiled, { geometryCache } = {}) {
  const out = [];
  const prims = compiled.prims.filter((p) => (p.visible || p.physics.role !== 'none') && p.type !== 'scatter');
  const geoms = new Map();
  let tris = 0, calls = 0;
  // Scatter draws instanced: one call per part, every instance's triangles.
  for (const p of compiled.prims) {
    if (p.type !== 'scatter' || !p.visible) continue;
    const parts = scatterParts(p.params.kind, p.params.seed, p.assetSpec);
    calls += parts.length;
    for (const pt of parts) tris += triangleCount(pt.geom) * (p.instances?.length || 0);
  }
  for (const p of prims) {
    let g = geometryCache?.get(p);
    if (!g) g = geometryFor(p);
    if (!g) continue;
    geoms.set(p.id, g);
    if (p.visible && p.render !== false) { tris += triangleCount(g); calls += 1; }
    const w = windingProblems(g);
    // A road is built outward by construction (tools/road.mjs), so a road
    // that parity finds "inside out" is one that runs over itself -- a
    // hairpin, a figure-eight, or clicks closer together than it is wide.
    // That is not a simple solid for parity to judge; it gets its own
    // warning instead (below).
    if (p.type === 'road' && w.inward) { g.overlaps = g.overlaps || 1; w.inward = 0; }
    if (w.inward) out.push({ id: p.id, level: 'error', code: 'winding', msg: `${w.inward} of ${w.total} triangles face inward` });
    if (w.normalMismatch) out.push({ id: p.id, level: 'error', code: 'normals', msg: `${w.normalMismatch} vertex normals disagree with their triangle` });
    if (g.folds) out.push({ id: p.id, level: 'warn', code: 'fold', msg: `the inside edge of a bend folds over itself at ${g.folds} place${g.folds > 1 ? 's' : ''} (widen the curve or narrow the road)` });
    if (g.overlaps) out.push({ id: p.id, level: 'warn', code: 'overlap', msg: 'the road runs over itself (a hairpin, a crossing, or points closer together than the road is wide) -- the surfaces there will flicker' });
  }

  // z-fighting: visible, same-facing, coplanar, overlapping faces of two prims.
  const visible = prims.filter((p) => p.visible && p.render !== false && geoms.has(p.id));
  const trisOf = new Map();
  const getTris = (p) => {
    if (!trisOf.has(p.id)) trisOf.set(p.id, worldTris(p, geoms.get(p.id)));
    return trisOf.get(p.id);
  };
  const sorted = new Map();
  const byOffset = (p) => {
    if (!sorted.has(p.id)) sorted.set(p.id, getTris(p).slice().sort((a, b) => a.d - b.d));
    return sorted.get(p.id);
  };
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const A = visible[i], B = visible[j];
      if (!aabbOverlap(A.aabb, B.aabb, EPS_PLANE)) continue;
      let shared = 0;
      // Only triangles whose plane offsets are within EPS_PLANE can be
      // coplanar, so B's are searched by offset rather than all walked: a road
      // over a terrain is 20k x 18k pairs, and nearly none share an offset.
      const tb = byOffset(B);
      for (const t1 of getTris(A)) {
        let lo = 0, hi = tb.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (tb[m].d < t1.d - EPS_PLANE) lo = m + 1; else hi = m; }
        for (let k = lo; k < tb.length && tb[k].d <= t1.d + EPS_PLANE; k++) {
          const t2 = tb[k];
          if (dot(t1.n, t2.n) < 0.9995) continue;
          // Equal offsets are not enough: d is measured from the ORIGIN, so
          // two faces 1.8 degrees apart and 6 cm apart, 40 m out, can agree
          // on d to a millimetre (a road over the ground graded under it did).
          // Coplanar means every corner of each lies on the other's plane.
          if (!onPlane(t1, t2) || !onPlane(t2, t1)) continue;
          shared += sharedArea(t1, t2);
        }
        if (shared > 1) break;              // plenty; no need for the exact figure
      }
      if (shared > MIN_AREA) {
        out.push({ id: A.id, level: 'warn', code: 'zfight', msg: `shares ${shared.toFixed(3)} m² of coplanar face with ${B.name} -- it will flicker` });
        out.push({ id: B.id, level: 'warn', code: 'zfight', msg: `shares ${shared.toFixed(3)} m² of coplanar face with ${A.name} -- it will flicker` });
      }
    }
  }

  // Dynamic bodies that start inside something.
  // Scatter instances are placed ON the ground by construction; judging each
  // tree trunk for "floating" or "overlap" would drown the real findings.
  const solid = prims.filter((p) => p.physics.role !== 'none' && p.instanceOf === undefined);
  for (const A of solid.filter((p) => p.physics.role === 'dynamic')) {
    for (const B of solid) {
      if (A === B) continue;
      const shrink = (X) => ({ min: X.min.map((v) => v + 0.01), max: X.max.map((v) => v - 0.01) });
      const v = overlapVolume(shrink(A.aabb), shrink(B.aabb));
      if (v > 0.05 * Math.min(vol(A.aabb), vol(B.aabb))) {
        out.push({ id: A.id, level: 'warn', code: 'overlap', msg: `starts inside ${B.name}; the solver will fling it apart on the first step` });
        break;
      }
    }
    const minDim = Math.min(...[0, 1, 2].map((k) => A.aabb.max[k] - A.aabb.min[k]));
    if (minDim < 0.05) out.push({ id: A.id, level: 'info', code: 'thin', msg: `only ${(minDim * 100).toFixed(1)} cm thick -- at speed it can tunnel; enable CCD` });
  }

  // Statics floating above the floor with nothing under them.
  const floor = Math.min(0, compiled.bounds.min[1]);
  for (const A of solid.filter((p) => p.physics.role === 'static' && p.type !== 'terrain' && p.type !== 'road')) {   // terrain IS the ground; a road is laid on it by construction
    const bottom = A.aabb.min[1];
    if (bottom - floor < 0.02) continue;
    const supported = solid.some((B) => B !== A &&
      B.aabb.max[1] >= bottom - 0.02 && B.aabb.min[1] < bottom + 0.001 &&
      B.aabb.min[0] < A.aabb.max[0] && A.aabb.min[0] < B.aabb.max[0] &&
      B.aabb.min[2] < A.aabb.max[2] && A.aabb.min[2] < B.aabb.max[2]);
    if (!supported) out.push({ id: A.id, level: 'info', code: 'floating', msg: `floats ${(bottom - floor).toFixed(2)} m above the floor with nothing under it` });
  }

  const b = compiled.budget || { triangles: 150000, drawCalls: 300 };
  if (tris > b.triangles) out.push({ id: null, level: 'warn', code: 'budget', msg: `${tris} triangles, budget ${b.triangles}` });
  if (calls > b.drawCalls) out.push({ id: null, level: 'warn', code: 'budget', msg: `${calls} draw calls, budget ${b.drawCalls}` });

  return { issues: out, stats: { triangles: tris, drawCalls: calls, objects: compiled.prims.length } };
}
