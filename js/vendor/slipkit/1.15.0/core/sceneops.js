// Scene operations: build and edit a scene document by intent ("put a barrel
// at 3,4", "find me a flat 6 x 6 m spot") instead of by hand-written JSON.
//
// This is the engine behind tools/scene.mjs, the AI's (or a script's) way to
// make a scene. Pure: no three, no DOM, no files. Every op takes a scene
// document and returns a NEW one plus a result; the input is never mutated.
//
//   applyOp(scene, { op: 'add', type: 'box', at: [3, 4], params: { size: [1, 2, 1] } })
//   applyOps(scene, [op, op, ...])        all or nothing
//   query(scene, { q: 'free', size: [6, 6], near: [0, 0] })
//
// Why it exists: hand-placed objects are where scenes go wrong. A y guessed
// from the params floats or sinks the moment the object is rotated or sits on
// a slope, ids invented by hand collide, and an overlap is only found later by
// the audit. Here a dropped object is rested on what is actually below it,
// measured from its own compiled triangles (so rotation and the ground's shape
// are both accounted for), ids are deterministic, and every add or move says
// what it landed on and what it overlaps.
//
// Asset specs are passed IN (op.spec): kit/core cannot import js/data, because
// a game vendors kit/core on its own (tools/kitcopy.sh --core-only).

import { normalizeScene, normalizeObject, TYPES, ROLES } from './schema.js';
import { compileScene } from './compile.js';
import { geometryFor } from './geom.js';
import { dropY, raycast } from './raycast.js';
import { insideSolid } from './audit.js';
import { bakeNav, findPath, nearestWalkable, linked, cellCentre } from './nav.js';
import { capsuleInZone } from './zones.js';
import { PRESETS } from './materials.js';
import { normalizeAsset } from './assets/index.js';
import { qrot, qconj, add, eulerDegFromQ, worldToLocal } from './vec.js';
import { npcVariants, randomAnimal, ROLES as NPC_ROLES } from './npcgen.js';
import { planStreet, DISTRICTS } from './buildgen.js';
import { normalizeAnimal } from './assets/animal.js';
import { mulberry32 } from './rng.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const r3 = (v) => Math.round(v * 1e3) / 1e3;

/** Types that are laid onto the world rather than rested on it. */
const NO_DROP = new Set(['terrain', 'road', 'scatter']);
/** Prims that are ground to stand on, never "in the way". */
const SURFACE = new Set(['terrain', 'road', 'scatter']);

export class OpError extends Error {}

/* ------------------------------------------------------------------ ids */

/** `<base>_<n>` with the lowest n >= 1 not in use. Deterministic, unlike schema.newId. */
export function allocId(doc, base = 'obj') {
  const b = String(base).replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'obj';
  const ids = new Set(doc.objects.map((o) => o.id));
  let n = 1;
  while (ids.has(`${b}_${n}`)) n++;
  return `${b}_${n}`;
}

function editDistance(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

/** Closest few of `pool` to `word`, for "did you mean". */
export function suggest(word, pool, k = 3) {
  const w = String(word).toLowerCase();
  return pool.map((p) => {
    const s = String(p).toLowerCase();
    return { p, d: s.includes(w) || w.includes(s) ? 0 : editDistance(w, s) };
  }).sort((a, b) => a.d - b.d).slice(0, k).filter((x) => x.d <= Math.max(3, w.length / 2)).map((x) => x.p);
}

function findObj(doc, id) {
  const o = doc.objects.find((x) => x.id === id);
  if (o) return o;
  const byName = doc.objects.filter((x) => x.name === id);
  if (byName.length === 1) return byName[0];
  const near = suggest(id, doc.objects.map((x) => x.id));
  throw new OpError(`no object "${id}"${near.length ? ` -- did you mean ${near.join(', ')}?` : ''} (list them with: ls)`);
}

/** The object and everything parented under it, ids. */
export function subtreeIds(doc, id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const o of doc.objects) if (o.parent && out.has(o.parent) && !out.has(o.id)) { out.add(o.id); grew = true; }
  }
  return out;
}

/** A compiled prim belongs to a subtree if its id, its prefab namespace or its scatter owner is in it. */
function inSubtree(prim, ids) {
  if (ids.has(prim.id)) return true;
  if (prim.instanceOf && ids.has(prim.instanceOf)) return true;
  if (prim.owner && ids.has(prim.owner)) return true;
  const slash = prim.id.indexOf('/');
  return slash > 0 && ids.has(prim.id.slice(0, slash));
}

/* ------------------------------------------------------------- geometry */

// World-space vertices of a prim, from the very triangles the renderer draws.
// A box's AABB is not enough to rest an object: a sphere turned 45 degrees has
// an AABB 41% deeper than the sphere.
const vertsCache = new WeakMap();
function worldVerts(prim) {
  let v = vertsCache.get(prim);
  if (v) return v;
  v = [];
  const g = geometryFor(prim);
  if (g) {
    const P = g.positions, seen = new Set();
    for (let i = 0; i < P.length; i += 3) {
      const k = `${P[i]},${P[i + 1]},${P[i + 2]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      v.push(add(prim.p, qrot(prim.q, [P[i], P[i + 1], P[i + 2]])));
    }
  }
  // The collider can reach lower than the drawn mesh: a true ball or cylinder
  // circumscribes its tessellation, so a sphere rested by its triangles alone
  // would start 2 mm into the floor in the physics world. On a SLOPE it does
  // not touch at its lowest point either, so the true surface is sampled.
  const sh = prim.shape;
  if (sh?.kind === 'ball') {
    v.push(add(prim.p, [0, -sh.r, 0]));
    for (let i = 1; i <= 12; i++) for (let j = 0; j < 36; j++) {
      const el = (i / 12) * (Math.PI / 2), az = (j / 36) * 2 * Math.PI;
      v.push(add(prim.p, [sh.r * Math.sin(el) * Math.cos(az), -sh.r * Math.cos(el), sh.r * Math.sin(el) * Math.sin(az)]));
    }
  }
  if (sh?.kind === 'cylinder') {
    const a = qrot(prim.q, [0, 1, 0]);
    // Down, with the axis component removed: the direction to a rim's lowest point.
    const dn = [a[0] * a[1], -1 + a[1] * a[1], a[2] * a[1]], L = Math.hypot(...dn);
    const u = qrot(prim.q, [1, 0, 0]), w = qrot(prim.q, [0, 0, 1]);
    for (const s of [-1, 1]) {
      const c = add(prim.p, a.map((x) => x * s * sh.halfH));
      v.push(L > 1e-9 ? add(c, dn.map((x) => (x / L) * sh.r)) : c);
      for (let j = 0; j < 72; j++) {
        const th = (j / 72) * 2 * Math.PI;
        v.push([0, 1, 2].map((k) => c[k] + sh.r * (Math.cos(th) * u[k] + Math.sin(th) * w[k])));
      }
    }
  }
  vertsCache.set(prim, v);
  return v;
}

/** Convex hull of 2D points (monotone chain), counter-clockwise. */
function hull2(pts) {
  const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.reverse()) { while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
/** Inside (or within `eps` of) a counter-clockwise convex polygon. */
function inHull(h, x, z, eps) {
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez) || 1;
    if ((ex * (z - a[1]) - ez * (x - a[0])) / L < -eps) return false;
  }
  return true;
}

/** The exact world box of a prim's triangles (an AABB of rotated shape corners can be much bigger). */
function tightAabb(prim) {
  const v = worldVerts(prim);
  if (!v.length) return prim.aabb;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of v) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
  return { min: lo, max: hi };
}

function unionAabb(prims) {
  if (!prims.length) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p.aabb.min[i]); hi[i] = Math.max(hi[i], p.aabb.max[i]); }
  return { min: lo, max: hi };
}

// `below`: only prims that reach down past that height can be under it. It is
// the object's MID-height: a box sitting on a roof slope pokes below the
// house's top, but not below its middle, and must not be taken for the
// house's ground -- while the slab a half-sunk box is stuck in still counts.
//
// A terrain is always ground from the sky, wherever the look starts: a
// heightfield has no overhangs, so anything under its surface is BURIED in it
// (and a ray starting underground does not see the heightfield at all). Roads
// are not treated so -- a bridge deck really does pass over things.
/** A big low slab (the template's ground box): something to stand on whatever its size ratio. */
const isBaseLike = (p) => (p.aabb.max[0] - p.aabb.min[0]) > 20 && (p.aabb.max[2] - p.aabb.min[2]) > 20 && (p.aabb.max[1] - p.aabb.min[1]) < 2;

function ground(compiled, x, z, fromY = null, below = null) {
  const h = dropY(compiled, x, z, { fromY, filter: below === null ? null : (p) => p.aabb.min[1] <= below });
  if (fromY === null) return h;
  const t = dropY(compiled, x, z, { filter: (p) => p.type === 'terrain' });
  return t && (!h || t.y > h.y) ? t : h;
}

/**
 * How far to raise (or lower) a set of prims so they REST on `base`, the
 * scene compiled without them: the smallest dy that keeps every bottom vertex
 * on or above the ground under it, plus a grid across any flat bottom so a
 * bump under the middle of a box is not missed between its corners.
 * Returns { dy, on, unevenness } or null when there is nothing below.
 */
// `fromSky`: a fresh drop looks down from above everything. Re-resting in
// place looks down from the object's own top instead -- from the sky, a box
// stacked ON it (or a canopy over it) would be taken for the ground.
function restOffset(prims, base, { fromSky = false } = {}) {
  const verts = prims.flatMap(worldVerts);
  if (!verts.length) return null;
  let minY = Infinity, maxY = -Infinity;
  for (const v of verts) { minY = Math.min(minY, v[1]); maxY = Math.max(maxY, v[1]); }
  const from = fromSky ? null : maxY + 0.01;
  // Contact can only come from low vertices; a tall mesh's roof cannot touch
  // the ground below it unless it is tilted more than this allows for.
  const cut = minY + Math.max(0.02, 0.35 * (maxY - minY));
  let low = verts.filter((v) => v[1] <= cut);
  if (low.length > 600) { const s = low.length / 600; low = Array.from({ length: 600 }, (_, i) => low[Math.floor(i * s)]); }
  let dy = -Infinity, on = null, gmin = Infinity, gmax = -Infinity;
  const test = (x, z, y) => {
    const h = ground(base, x, z, from, fromSky ? null : (minY + maxY) / 2);
    if (!h) return;
    gmin = Math.min(gmin, h.y); gmax = Math.max(gmax, h.y);
    if (h.y - y > dy) { dy = h.y - y; on = h.id; }
  };
  for (const v of low) test(v[0], v[2], v[1]);
  // The flat bottom: vertices within 1 cm of the lowest, and its outline (a
  // turned box's bottom is a turned square -- its bounding rectangle's corners
  // are in the air beside it).
  const flat = verts.filter((v) => v[1] <= minY + 0.01);
  const hull = hull2(flat.map((v) => [v[0], v[2]]));
  const fx = [Math.min(...flat.map((v) => v[0])), Math.max(...flat.map((v) => v[0]))];
  const fz = [Math.min(...flat.map((v) => v[2])), Math.max(...flat.map((v) => v[2]))];
  const nx = Math.min(24, Math.max(2, Math.ceil((fx[1] - fx[0]) / 0.5))), nz = Math.min(24, Math.max(2, Math.ceil((fz[1] - fz[0]) / 0.5)));
  if (hull.length >= 3 && (fx[1] - fx[0] > 0.05 || fz[1] - fz[0] > 0.05)) {
    // An irrational nudge so no sample lands exactly on a terrain grid vertex
    // or a mesh edge (see the studio's raycast traps).
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      const x = fx[0] + (fx[1] - fx[0]) * Math.min(1, Math.max(0, i / nx + (i === 0 ? 1e-3 : i === nx ? -1e-3 : 0.0137)));
      const z = fz[0] + (fz[1] - fz[0]) * Math.min(1, Math.max(0, j / nz + (j === 0 ? 1e-3 : j === nz ? -1e-3 : 0.0119)));
      if (inHull(hull, x, z, 1e-3)) test(x, z, minY);
    }
    // A terrain is flat between its grid vertices, so under a flat bottom its
    // highest point is at a vertex or on the outline: test every vertex inside
    // (a summit between two 50 cm samples poked 5 mm into a box).
    for (const t of base.prims) {
      if (t.type !== 'terrain' || t.aabb.max[0] < fx[0] || t.aabb.min[0] > fx[1] || t.aabb.max[2] < fz[0] || t.aabb.min[2] > fz[1]) continue;
      const g = geometryFor(t), P = g.positions;
      for (let i = 0; i < P.length; i += 3) {
        const q = add(t.p, qrot(t.q, [P[i], P[i + 1], P[i + 2]]));
        if (q[0] < fx[0] || q[0] > fx[1] || q[2] < fz[0] || q[2] > fz[1] || !inHull(hull, q[0], q[2], 0)) continue;
        // Tested through the ray, so a road graded over the terrain still wins.
        test(q[0] + 1e-5, q[2] + 1.3e-5, minY);
      }
    }
  }
  if (dy === -Infinity) return null;
  return { dy, on, unevenness: gmax - gmin };
}

/**
 * A base: nothing at all below any of it (the template's ground slab). It is
 * what everything else rests on, so it is never re-rested or reported.
 */
function isBase(compiled, prims, ids) {
  const notMine = (p) => !inSubtree(p, ids);
  for (const p of prims) {
    const A = tightAabb(p);
    for (const fx of [0.01, 0.5, 0.99]) for (const fz of [0.01, 0.5, 0.99]) {
      const x = A.min[0] + (A.max[0] - A.min[0]) * fx, z = A.min[2] + (A.max[2] - A.min[2]) * fz;
      if (dropY(compiled, x, z, { fromY: A.min[1] - 1e-3, filter: notMine })) return false;
    }
  }
  return true;
}

const CONCAVE = new Set(['mesh', 'stairs', 'ramp']);
// A turned or tilted solid does not fill its box either: a boardwalk deck
// tilted 8 degrees "overlapped" every post standing under it.
const turned = (p) => Math.abs(p.q[0]) > 1e-6 || Math.abs(p.q[1]) > 1e-6 || Math.abs(p.q[2]) > 1e-6;

/**
 * Does any part of `a` lie inside `b`'s solid? Samples a's vertices and
 * triangle centres, each pulled 1 cm toward a's middle so a face merely
 * TOUCHING b (resting on it) is not counted, and tests them by ray parity.
 */
function pokesInto(a, b) {
  const ga = geometryFor(a), gb = geometryFor(b);
  if (!ga || !gb) return true;
  const A = tightAabb(a), mid = A.min.map((v, i) => (v + A.max[i]) / 2);
  const P = ga.positions, pts = [];
  const step = Math.max(1, Math.floor(P.length / 9 / 300));
  for (let i = 0; i < P.length; i += 9 * step) {
    for (const k of [0, 3, 6]) pts.push([P[i + k], P[i + k + 1], P[i + k + 2]]);
    pts.push([0, 1, 2].map((c) => (P[i + c] + P[i + 3 + c] + P[i + 6 + c]) / 3));
  }
  const iq = qconj(b.q), Bb = b.aabb;
  for (const l of pts) {
    let w = add(a.p, qrot(a.q, l));
    const d = mid.map((m, i) => m - w[i]), L = Math.hypot(...d);
    if (L > 0.01) w = w.map((v, i) => v + (d[i] / L) * 0.01);
    if (w.some((v, i) => v < Bb.min[i] || v > Bb.max[i])) continue;
    if (insideSolid(gb, qrot(iq, [w[0] - b.p[0], w[1] - b.p[1], w[2] - b.p[2]]))) return true;
  }
  // No point of a inside b is not enough: a post driven straight through a
  // thin deck has its top above and its face centres below, and the deck's
  // corners are metres away. Any EDGE of a crossing a face of b is a
  // crossing too. Edges are pulled 1 cm toward a's middle at both ends, so
  // an edge lying ON b's surface (a crate resting on it) does not count.
  const loc = (wp) => qrot(iq, [wp[0] - b.p[0], wp[1] - b.p[1], wp[2] - b.p[2]]);
  const pull = (wp) => { const d = mid.map((m, i) => m - wp[i]), L = Math.hypot(...d); return L > 0.01 ? wp.map((v, i) => v + (d[i] / L) * 0.01) : wp; };
  const Q = gb.positions;
  for (let i = 0; i < P.length; i += 9 * step) {
    for (const [u, v] of [[0, 3], [3, 6], [6, 0]]) {
      const e0 = pull(add(a.p, qrot(a.q, [P[i + u], P[i + u + 1], P[i + u + 2]])));
      const e1 = pull(add(a.p, qrot(a.q, [P[i + v], P[i + v + 1], P[i + v + 2]])));
      if ([0, 1, 2].some((k) => Math.max(e0[k], e1[k]) < Bb.min[k] || Math.min(e0[k], e1[k]) > Bb.max[k])) continue;
      const o = loc(e0), e = loc(e1), d = [e[0] - o[0], e[1] - o[1], e[2] - o[2]];
      for (let j = 0; j < Q.length; j += 9) if (segTri(o, d, Q, j)) return true;
    }
  }
  return false;
}

/** Does the segment o + t d, t in [0, 1], cross triangle j of positions Q? (Moller-Trumbore) */
function segTri(o, d, Q, j) {
  const e1 = [Q[j + 3] - Q[j], Q[j + 4] - Q[j + 1], Q[j + 5] - Q[j + 2]], e2 = [Q[j + 6] - Q[j], Q[j + 7] - Q[j + 1], Q[j + 8] - Q[j + 2]];
  const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-12) return false;
  const s = [o[0] - Q[j], o[1] - Q[j + 1], o[2] - Q[j + 2]];
  const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
  if (u < 0 || u > 1) return false;
  const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
  if (v < 0 || u + v > 1) return false;
  const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
  return t > 0 && t < 1;
}

/** Prims (not surfaces, not the subtree) whose box overlaps the subtree's by more than a centimetre. */
function overlapsOf(compiled, ids) {
  const mine = compiled.prims.filter((p) => inSubtree(p, ids) && !SURFACE.has(p.type));
  const out = new Set();
  const sh = (A) => ({ min: A.min.map((v) => v + 0.01), max: A.max.map((v) => v - 0.01) });
  for (const a of mine) {
    const A = sh(tightAabb(a));
    for (const b of compiled.prims) {
      if (inSubtree(b, ids) || SURFACE.has(b.type) || b.physics?.role === 'none' && !b.visible) continue;
      const B = sh(b.aabb);
      if (![0, 1, 2].every((i) => A.min[i] < B.max[i] && B.min[i] < A.max[i])) continue;
      // Boxes, balls and cylinders fill their boxes; a house does not (a crate
      // on its roof slope is inside its box and outside the house).
      if (CONCAVE.has(a.type) || CONCAVE.has(b.type) || turned(a) || turned(b)) { if (!pokesInto(a, b) && !pokesInto(b, a)) continue; }
      out.add(b.instanceOf || b.owner || b.id);
    }
  }
  return [...out];
}

/** World -> the parent's local frame, for an offset. */
function toLocalDelta(compiled, doc, o, dWorld) {
  if (!o.parent) return dWorld;
  const w = compiled.worlds.get(o.parent);
  return w ? qrot(qconj(w.q), dWorld) : dWorld;
}

/**
 * Put object `id` at world (x, z) -- keeping or setting its height -- and/or
 * rest it on whatever is below. Returns { doc, on, unevenness, overlaps }.
 */
function place(doc, id, { at = null, drop = true, fresh = false }) {
  let o = doc.objects.find((x) => x.id === id);
  if (at) {
    const c = compileScene(doc);
    const w = c.worlds.get(id);
    const d = toLocalDelta(c, doc, o, [at[0] - w.p[0], 0, at[1] - w.p[2]]);
    o.position = o.position.map((v, i) => r4(v + d[i]));
  }
  let info = { on: null, unevenness: 0 };
  if (drop && !NO_DROP.has(o.type)) {
    const ids = subtreeIds(doc, id);
    const base = compileScene({ ...doc, objects: doc.objects.filter((x) => !ids.has(x.id)) });
    const c = compileScene(doc);
    const prims = c.prims.filter((p) => inSubtree(p, ids) && p.type !== 'instance' && !SURFACE.has(p.type));
    let rest;
    if (prims.length) rest = restOffset(prims, base, { fromSky: fresh || !!at });
    else {
      // No geometry (a spawn, a zone, an empty group): its origin, or a
      // zone's floor, goes on the ground under its origin -- ground meaning
      // terrain, roads, or something you could STAND in the zone on. A heal
      // zone around a well was rested on the well's roof, 3 m up, where no
      // player could ever enter it; a platform under a lookout zone counts.
      const w = c.worlds.get(id);
      // A spawn needs room to step off (2 m), not just room to stand.
      const zw = o.type === 'zone' ? o.params.size[0] : 2, zd = o.type === 'zone' ? o.params.size[2] : 2;
      const standable = (p) => SURFACE.has(p.type) || isBaseLike(p) || ((p.aabb.max[0] - p.aabb.min[0]) >= 0.75 * zw && (p.aabb.max[2] - p.aabb.min[2]) >= 0.75 * zd);
      const from = fresh || at ? null : w.p[1] + 0.01;
      let h = dropY(base, w.p[0], w.p[2], { fromY: from, filter: standable });
      const t = dropY(base, w.p[0], w.p[2], { filter: (p) => p.type === 'terrain' });
      if (t && (!h || t.y > h.y)) h = t;
      const half = o.type === 'zone' ? o.params.size[1] / 2 : 0;
      rest = h ? { dy: h.y + half - w.p[1], on: h.id, unevenness: 0 } : null;
    }
    if (rest) {
      const d = toLocalDelta(c, doc, o, [0, rest.dy, 0]);
      o.position = o.position.map((v, i) => r4(v + d[i]));
      info = { on: rest.on, unevenness: r3(rest.unevenness) };
    } else info = { on: null, unevenness: 0, nothingBelow: true };
  } else if (!NO_DROP.has(o.type)) {
    // Placed exactly where asked: still say if that is in the air or in the ground.
    const ids = subtreeIds(doc, id);
    const prims = compileScene(doc).prims.filter((p) => inSubtree(p, ids) && p.type !== 'instance' && !SURFACE.has(p.type));
    const rest = prims.length ? restOffset(prims, compileScene({ ...doc, objects: doc.objects.filter((x) => !ids.has(x.id)) })) : null;
    if (rest && Math.abs(rest.dy) > 0.002) info = { on: null, unevenness: 0, gap: r3(-rest.dy), over: rest.on };
  }
  const overlaps = NO_DROP.has(o.type) ? [] : overlapsOf(compileScene(doc), subtreeIds(doc, id));
  return { ...info, overlaps };
}

/* ------------------------------------------------------------ the ops */

const vec2 = (v, what) => {
  if (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)) return v;
  throw new OpError(`${what} must be [x, z] in metres, got ${JSON.stringify(v)}`);
};
const vec3 = (v, what) => {
  if (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) return v;
  throw new OpError(`${what} must be [x, y, z], got ${JSON.stringify(v)}`);
};
const rot3 = (r) => (r == null ? [0, 0, 0] : Number.isFinite(r) ? [0, r, 0] : vec3(r, 'rot'));

function setPath(obj, path, value) {
  const keys = path.split('.');
  let t = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = Array.isArray(t) ? Number(keys[i]) : keys[i];
    if (t[k] == null || typeof t[k] !== 'object') t[k] = {};
    t = t[k];
  }
  const last = keys[keys.length - 1];
  t[Array.isArray(t) ? Number(last) : last] = value;
}

const SETTABLE = /^(name|parent|visible|castShadow|receiveShadow|tags|position|rotation|params|material|physics)(\.|$)/;

/** Same spec already stored under some key? Reuse it rather than store it twice. */
function storeAsset(doc, spec, wantId) {
  const a = normalizeAsset(spec);
  const key = JSON.stringify(a);
  for (const [k, v] of Object.entries(doc.assets || {})) if (JSON.stringify(v) === key) return k;
  const base = String(wantId || a.name || a.gen).replace(/[^\w-]+/g, '_').slice(0, 50) || 'asset';
  let k = base, n = 2;
  while (doc.assets?.[k]) k = `${base}_${n++}`;
  doc.assets = { ...(doc.assets || {}), [k]: a };
  return k;
}

const OPS = {
  add(doc, op) {
    let type = op.type, extra = {};
    if (op.asset || op.spec) {
      // An asset: a stored id, or a spec to store (the CLI resolves starters).
      let key = op.asset && doc.assets?.[op.asset] && !op.spec ? op.asset : null;
      if (!key) {
        if (!op.spec) throw new OpError(`no asset "${op.asset}" in this scene -- pass a spec, or a starter name (node tools/asset.mjs --list)`);
        key = storeAsset(doc, op.spec, op.asset);
      }
      type = 'mesh';
      extra = { params: { asset: key, collider: op.collider || 'auto', ...(op.params || {}) } };
    } else {
      if (!TYPES[type]) throw new OpError(`unknown type "${type}" -- one of ${Object.keys(TYPES).join(', ')}, or asset:<name>${suggest(type, Object.keys(TYPES)).length ? ` (did you mean ${suggest(type, Object.keys(TYPES)).join(', ')}?)` : ''}`);
      extra = { params: op.params || {} };
    }
    if (op.role && !ROLES.includes(op.role)) throw new OpError(`role must be one of ${ROLES.join(', ')}`);
    if (op.material && typeof op.material === 'string' && !PRESETS[op.material]) throw new OpError(`no material preset "${op.material}" -- one of ${Object.keys(PRESETS).join(', ')}`);
    if (op.parent) findObj(doc, op.parent);
    if (op.id && doc.objects.some((o) => o.id === op.id)) throw new OpError(`id "${op.id}" is taken`);
    const base = type === 'mesh' ? extra.params.asset : type;
    const id = op.id || allocId(doc, base);
    const at = op.at ? vec2(op.at, 'at') : [0, 0];
    const pos = op.pos ? vec3(op.pos, 'pos') : [at[0], 0, at[1]];
    const material = typeof op.material === 'string' ? { preset: op.material } : (op.material || undefined);
    const o = normalizeObject({
      id, name: op.name || (type === 'mesh' ? doc.assets[extra.params.asset].name : id),
      type, parent: op.parent || null, position: pos, rotation: rot3(op.rot), ...extra,
      material, physics: op.role ? { ...(op.physics || {}), role: op.role } : op.physics, tags: op.tags,
    }, doc.objects.length);
    o.id = id;
    doc.objects.push(o);
    // A parented object's `at` is WORLD x,z, like everything else here.
    const r = place(doc, id, { at: op.parent && !op.pos ? (op.at || null) : null, drop: !op.pos && op.drop !== false, fresh: true });
    return { id, type, ...(type === 'mesh' ? { asset: extra.params.asset } : {}), ...r };
  },

  road(doc, op) {
    const pts = (op.points || []).map((p, i) => vec2(p, `point ${i + 1}`));
    if (pts.length < 2) throw new OpError('a road needs at least two points [[x, z], [x, z], ...]');
    const id = op.id || allocId(doc, op.kind || 'road');
    if (doc.objects.some((o) => o.id === id)) throw new OpError(`id "${id}" is taken`);
    const params = { ...(op.params || {}), points: pts.map(([x, z]) => [x, 0, z]) };
    if (op.kind) params.kind = op.kind;
    const o = normalizeObject({ id, name: op.name || id, type: 'road', position: [0, 0, 0], params }, doc.objects.length);
    o.id = id;
    doc.objects.push(o);
    return { id };
  },

  set(doc, op) {
    const o = findObj(doc, op.id);
    const changes = op.set || {};
    for (const [path, value] of Object.entries(changes)) {
      if (!SETTABLE.test(path)) throw new OpError(`cannot set "${path}" -- settable: name, parent, visible, castShadow, receiveShadow, tags, position[.i], rotation[.i], params.*, material.*, physics.*`);
      if (path === 'parent' && value) findObj(doc, value);
      setPath(o, path, value);
    }
    Object.assign(o, normalizeObject(o));
    return { id: o.id, ...(op.drop ? place(doc, o.id, { drop: true }) : { overlaps: overlapsOf(compileScene(doc), subtreeIds(doc, o.id)) }) };
  },

  move(doc, op) {
    const o = findObj(doc, op.id);
    if (op.by) {
      const d = vec3(op.by, 'by');
      o.position = o.position.map((v, i) => r4(v + d[i]));
      return { id: o.id, ...place(doc, o.id, { drop: !!op.drop }) };
    }
    if (op.pos) { o.position = vec3(op.pos, 'pos').slice(); return { id: o.id, ...place(doc, o.id, { drop: false }) }; }
    return { id: o.id, ...place(doc, o.id, { at: op.to ? vec2(op.to, 'to') : null, drop: op.drop !== false }) };
  },

  rotate(doc, op) {
    const o = findObj(doc, op.id);
    if (o.type === 'road' && op.rot != null && !Number.isFinite(op.rot)) throw new OpError('a road turns about Y only: rotate <id> <degrees>');
    o.rotation = rot3(op.rot);
    Object.assign(o, normalizeObject(o));
    return { id: o.id, ...place(doc, o.id, { drop: !!op.drop }) };
  },

  dup(doc, op) {
    const src = findObj(doc, op.id);
    const ids = subtreeIds(doc, src.id);
    const map = new Map();
    for (const o of doc.objects) if (ids.has(o.id)) map.set(o.id, allocId({ objects: [...doc.objects, ...[...map.values()].map((id) => ({ id }))] }, o.id.replace(/_\d+$/, '')));
    const copies = doc.objects.filter((o) => ids.has(o.id)).map((o) => ({ ...clone(o), id: map.get(o.id), parent: o.id === src.id ? o.parent : map.get(o.parent) }));
    doc.objects.push(...copies);
    const id = map.get(src.id);
    const r = op.at ? place(doc, id, { at: vec2(op.at, 'at'), drop: op.drop !== false }) : { overlaps: overlapsOf(compileScene(doc), subtreeIds(doc, id)) };
    return { id, ids: [...map.values()], ...r };
  },

  // Copies along a line, in a grid, or round a ring -- a fence of posts, a
  // street of lamps, a circle of stones -- each dropped onto what is below it.
  //   { id, count, step: [dx, dz] }            a line (the original is the first)
  //   { id, grid: [nx, nz], step: [dx, dz] }   a grid
  //   { id, ring: n, radius, face }            round the original's position; face turns each to the centre
  repeat(doc, op) {
    const src = findObj(doc, op.id);
    const c0 = compileScene(doc).worlds.get(src.id).p;
    const spots = [];
    if (op.ring) {
      const n = Math.round(op.ring), R = op.radius;
      if (!(n >= 2 && n <= 500) || !(R > 0)) throw new OpError('repeat --ring needs a count 2..500 and a --radius > 0');
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n;
        spots.push({ at: [c0[0] + R * Math.sin(a), c0[2] + R * Math.cos(a)], yaw: op.face ? (a * 180) / Math.PI + 180 : null });
      }
    } else {
      const [dx, dz] = vec2(op.step, 'step');
      const [nx, nz] = op.grid ? vec2(op.grid, 'grid').map(Math.round) : [Math.round(op.count), 1];
      if (!(nx >= 1 && nz >= 1 && nx * nz >= 2 && nx * nz <= 500)) throw new OpError('repeat needs --count 2..500 (or --grid nx,nz with 2..500 cells)');
      // A line runs along the step; a grid's second axis is the step turned 90 degrees.
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        if (!i && !j) continue;
        spots.push({ at: op.grid ? [c0[0] + i * dx, c0[2] + j * dz] : [c0[0] + i * dx, c0[2] + i * dz], yaw: null });
      }
    }
    const made = [], overlaps = new Set(), floating = [];
    for (const sp of spots) {
      const r = OPS.dup(doc, { id: src.id, at: sp.at, drop: op.drop !== false });
      if (sp.yaw !== null) {
        const o = doc.objects.find((x) => x.id === r.id);
        o.rotation = [o.rotation[0], r4(sp.yaw), o.rotation[2]];
        if (op.drop !== false) Object.assign(r, place(doc, r.id, { drop: true }));
      }
      made.push(r.id);
      for (const x of r.overlaps || []) overlaps.add(x);
      if (r.nothingBelow) floating.push(r.id);
    }
    return { id: src.id, ids: made, overlaps: [...overlaps].filter((x) => !made.includes(x) && x !== src.id), ...(floating.length ? { nothingBelowIds: floating } : {}) };
  },

  // Re-rest objects on what is below them now -- after a road regraded the
  // terrain, or the box they stood on moved. No ids: every top-level object
  // that no longer touches what is under it.
  settle(doc, op) {
    let ids = op.ids?.length ? op.ids.map((id) => findObj(doc, id).id) : null;
    if (!ids) {
      ids = [];
      for (const o of doc.objects) {
        if (o.parent || NO_DROP.has(o.type) || o.type === 'group' || o.type === 'prefab') continue;
        const sub = subtreeIds(doc, o.id);
        const c = compileScene(doc), prims = c.prims.filter((p) => inSubtree(p, sub) && p.type !== 'instance' && !SURFACE.has(p.type));
        if (!prims.length || isBase(c, prims, sub)) continue;
        const rest = restOffset(prims, compileScene({ ...doc, objects: doc.objects.filter((x) => !sub.has(x.id)) }));
        if (rest && Math.abs(rest.dy) > 0.002) ids.push(o.id);
      }
    }
    const moved = [];
    for (const id of ids) {
      const o = doc.objects.find((x) => x.id === id), y = o.position[1];
      place(doc, id, { drop: true });
      if (Math.abs(o.position[1] - y) > 1e-4) moved.push({ id, by: r4(o.position[1] - y) });
    }
    return { moved };
  },

  // A crowd: n different NPCs (or animals) on clear ground round a point, each
  // facing its own way and playing its own clip.
  //   { role: 'villager' | { guard: 2, villager: 5 }, count, near: [x, z], radius, seed, clips: [...] }
  //   { animal: 'sheep', count, near, radius, seed }
  crowd(doc, op) {
    const n = Math.round(op.count ?? 8);
    if (!(n >= 1 && n <= 200)) throw new OpError('crowd --count must be 1..200');
    const near = op.near ? vec2(op.near, 'near') : [0, 0];
    const radius = op.radius ?? Math.max(3, Math.sqrt(n) * 2);
    if (!(radius > 0)) throw new OpError('crowd --radius must be > 0');
    const seed = Math.round(op.seed ?? 1) >>> 0;
    const rnd = mulberry32((seed * 747796405 + 2891336453) >>> 0);
    let specs;
    if (op.animal) {
      if (!normalizeAnimal({ kind: op.animal }) || normalizeAnimal({ kind: op.animal }).kind !== op.animal) throw new OpError(`no animal "${op.animal}"`);
      specs = Array.from({ length: n }, (_, i) => ({ name: `${op.animal[0].toUpperCase()}${op.animal.slice(1)} ${i + 1}`, gen: 'animal', params: randomAnimal({ kind: op.animal, seed: seed * 1000 + i }), base: op.animal }));
    } else {
      const role = op.role ?? 'villager';
      const names = typeof role === 'string' ? [role] : Object.keys(role || {});
      const RK = Object.keys(NPC_ROLES);
      for (const r of names) if (!NPC_ROLES[r]) throw new OpError(`no role "${r}" -- one of ${RK.join(', ')}${suggest(r, RK).length ? ` (did you mean ${suggest(r, RK).join(', ')}?)` : ''}`);
      specs = npcVariants(role, n, seed).map((v, i) => ({ name: `${NPC_ROLES[v.role].label} ${i + 1}`, gen: 'character', params: v.params, base: v.role }));
    }
    const clips = op.clips?.length ? op.clips : op.animal ? ['idle', 'eat', 'idle', 'lie'] : ['idle', 'talk', 'lookAround', 'idle', 'wave'];
    const made = [], skipped = [];
    for (const sp of specs) {
      const c = compileScene(doc);
      const size = op.animal ? (() => { const a = normalizeAnimal(sp.params); return Math.max(0.6, a.height * a.length * 0.9); })() : 0.9;
      let spot = null;
      for (let t = 0; t < 30 && !spot; t++) {
        const a = rnd() * Math.PI * 2, r = radius * Math.sqrt(rnd());
        const f = findFree(c, doc, { size: [size, size], near: [near[0] + r * Math.cos(a), near[1] + r * Math.sin(a)], count: 1, gap: 0.35, slope: 20, step: 0.5, maxRadius: 1.5, roads: true });
        if (f.length) spot = f[0].at;
      }
      if (!spot) { skipped.push(sp.name); continue; }
      const r = OPS.add(doc, { spec: { name: sp.name, gen: sp.gen, params: sp.params }, asset: sp.base, id: allocId(doc, sp.base), at: spot, rot: Math.round(rnd() * 360), params: { clip: clips[Math.floor(rnd() * clips.length)] } });
      made.push(r.id);
    }
    if (!made.length) throw new OpError(`no clear ground for anyone within ${radius} m of ${near.join(',')} -- try another --near or a larger --radius`);
    return { ids: made, ...(skipped.length ? { skipped } : {}) };
  },

  // A street of different buildings along a line (or a straight road), fronts
  // facing it, lots filling it exactly. side: left | right | both of the line
  // looking from `from` to `to`.
  //   { from: [x, z], to: [x, z], district, seed, side, setback, gap }
  //   { road: 'street_1', district, ... }        (beside a road, outside its width)
  street(doc, op) {
    let from, to, edge = 0;
    if (op.road) {
      const r = findObj(doc, op.road);
      if (r.type !== 'road') throw new OpError(`"${op.road}" is a ${r.type}, not a road`);
      const pts = r.params.points;
      from = [pts[0][0], pts[0][2]]; to = [pts[pts.length - 1][0], pts[pts.length - 1][2]];
      if (pts.length > 2) throw new OpError(`street --road needs a straight (two-point) road; "${op.road}" has ${pts.length} points -- use street x,z x,z beside each straight part`);
      edge = r.params.width / 2;                      // the whole width, pavements included
    } else {
      from = vec2(op.from, 'from'); to = vec2(op.to, 'to');
    }
    if (op.district && !DISTRICTS[op.district]) throw new OpError(`no district "${op.district}" -- one of ${Object.keys(DISTRICTS).join(', ')}`);
    const dx = to[0] - from[0], dz = to[1] - from[1], L = Math.hypot(dx, dz);
    if (!(L > 3)) throw new OpError('a street must be longer than 3 m');
    const d = [dx / L, dz / L];
    const sides = op.side === 'both' ? ['left', 'right'] : [op.side === 'right' ? 'right' : 'left'];
    const setback = op.setback ?? 1;
    const made = [];
    sides.forEach((side, si) => {
      const nrm = side === 'left' ? [d[1], -d[0]] : [-d[1], d[0]];
      const plan = planStreet({ length: L, district: op.district || 'town', seed: (Math.round(op.seed ?? 1) + si * 7919) >>> 0, gap: op.gap ?? null, setback: 0 });
      const yaw = (Math.atan2(nrm[0], nrm[1]) * 180) / Math.PI;
      for (const lot of plan.lots) {
        const off = edge + setback + lot.depth / 2, along = lot.centre[0];
        const at = [from[0] + d[0] * along + nrm[0] * off, from[1] + d[1] * along + nrm[1] * off].map(r4);
        const name = `${lot.params.style[0].toUpperCase()}${lot.params.style.slice(1)} ${made.length + 1}`;
        const r = OPS.add(doc, { spec: { name, gen: 'building', params: lot.params }, asset: lot.params.style, id: allocId(doc, lot.params.style), at, rot: r4(yaw) });
        made.push(r.id);
      }
    });
    return { ids: made, overlaps: [...new Set(made.flatMap((id) => overlapsOf(compileScene(doc), subtreeIds(doc, id))))].filter((x) => !made.includes(x)) };
  },

  rm(doc, op) {
    const o = findObj(doc, op.id);
    const ids = op.recursive ? subtreeIds(doc, o.id) : new Set([o.id]);
    // Children of a removed object keep their place in the world: re-express
    // them in the removed object's parent's frame.
    if (!op.recursive) {
      const c = compileScene(doc);
      const pw = o.parent ? c.worlds.get(o.parent) : { p: [0, 0, 0], q: [0, 0, 0, 1] };
      for (const ch of doc.objects.filter((x) => x.parent === o.id)) {
        const l = worldToLocal(pw, c.worlds.get(ch.id));
        ch.position = l.p.map(r4);
        ch.rotation = eulerDegFromQ(l.q).map(r4);
        ch.parent = o.parent;
      }
    }
    doc.objects = doc.objects.filter((x) => !ids.has(x.id));
    // An asset no object (and no scatter) uses any more goes too.
    const used = new Set(doc.objects.flatMap((x) => [x.type === 'mesh' ? x.params.asset : null, x.type === 'scatter' && x.params.kind.startsWith('asset:') ? x.params.kind.slice(6) : null]));
    const dropped = Object.keys(doc.assets || {}).filter((k) => !used.has(k));
    for (const k of dropped) delete doc.assets[k];
    return { removed: [...ids], assetsRemoved: dropped };
  },
};


/**
 * One op on a scene. Returns { scene, result }. The scene is normalized
 * before and after, so ops compose and the output is what a game loads.
 */
export function applyOp(scene, op) {
  if (!op || typeof op !== 'object') throw new OpError('an op is an object like { "op": "add", ... }');
  const fn = OPS[op.op];
  if (!fn) throw new OpError(`unknown op "${op.op}" -- one of ${Object.keys(OPS).join(', ')}`);
  const doc = normalizeScene(clone(scene));
  const result = fn(doc, op);
  const out = normalizeScene(doc);
  const disturbed = op.op === 'settle' ? [] : disturbedBy(normalizeScene(scene), out, new Set([result.id, ...(result.ids || [])].filter(Boolean)));
  // Where THIS op left it: a later op in the same batch may move it again,
  // and a report that printed the final position would misdescribe this one.
  const placed = result.id ? out.objects.find((o) => o.id === result.id) : null;
  return { scene: out, result: { op: op.op, ...result, ...(placed ? { position: placed.position.slice(), rotation: placed.rotation.slice() } : {}), ...(disturbed.length ? { disturbed } : {}) } };
}

/**
 * Objects the edit left floating or buried without touching them: a road
 * regrades the terrain under a barrel, a moved box leaves what stood on it in
 * the air. Probed cheaply -- the ground under each top-level object's centre
 * and lowest point, before and after, ignoring the object itself.
 */
function disturbedBy(before, after, own) {
  const cb = compileScene(before), ca = compileScene(after);
  const out = [];
  for (const o of after.objects) {
    if (o.parent || own.has(o.id) || NO_DROP.has(o.type) || !before.objects.some((x) => x.id === o.id)) continue;
    const ids = subtreeIds(after, o.id);
    const prims = cb.prims.filter((p) => inSubtree(p, ids) && p.type !== 'instance' && !SURFACE.has(p.type));
    if (!prims.length || isBase(cb, prims, ids)) continue;
    const pts = [];
    let top = -Infinity, bottom = Infinity;
    for (const p of prims) {
      const v = worldVerts(p);
      if (!v.length) continue;
      let lowest = v[0];
      for (const q of v) if (q[1] < lowest[1]) lowest = q;
      const A = tightAabb(p);
      top = Math.max(top, A.max[1]);
      bottom = Math.min(bottom, A.min[1]);
      // Where it actually touches: its lowest point, and its flat bottom's
      // vertices (a box's four corners; a barrel's rim, not its box's corners).
      pts.push(lowest);
      const flat = v.filter((q) => q[1] <= lowest[1] + 0.01);
      const k = Math.max(1, Math.floor(flat.length / 16));
      for (let i = 0; i < flat.length; i += k) pts.push(flat[i]);
    }
    const notMine = (p) => !inSubtree(p, ids) && p.aabb.min[1] <= (bottom + top) / 2;
    // How far it would have to move to rest again, before and after: the
    // ground rising under a point it does not stand on is not a disturbance.
    let d0 = -Infinity, d1 = -Infinity;
    for (const [x, y, z] of pts) {
      const y0 = dropY(cb, x, z, { fromY: top + 0.01, filter: notMine })?.y, y1 = dropY(ca, x, z, { fromY: top + 0.01, filter: notMine })?.y;
      if (y0 !== undefined) d0 = Math.max(d0, y0 - y);
      if (y1 !== undefined) d1 = Math.max(d1, y1 - y);
    }
    if (d0 === -Infinity) continue;
    if (d1 === -Infinity) out.push({ id: o.id, groundMoved: null });
    else if (Math.abs(d1 - d0) > 0.005) out.push({ id: o.id, groundMoved: r3(d1 - d0) });
  }
  return out;
}

/** A list of ops, in order, all or nothing: the first failure throws and nothing is returned. */
export function applyOps(scene, ops) {
  if (!Array.isArray(ops)) throw new OpError('an op file is a JSON array of ops');
  let s = normalizeScene(clone(scene));
  const results = [];
  ops.forEach((op, i) => {
    try {
      const r = applyOp(s, op);
      s = r.scene;
      results.push(r.result);
    } catch (e) {
      if (e instanceof OpError) throw new OpError(`op ${i + 1} (${op?.op}): ${e.message} -- nothing was applied`);
      throw e;
    }
  });
  return { scene: s, results };
}

export const OP_NAMES = Object.keys(OPS);

/* ---------------------------------------------------------- the queries */

function describe(c, doc, o) {
  const ids = subtreeIds(doc, o.id);
  const prims = c.prims.filter((p) => inSubtree(p, ids) && p.type !== 'instance');
  const A = unionAabb(prims);
  const w = c.worlds.get(o.id);
  return {
    id: o.id, type: o.type, name: o.name, parent: o.parent,
    position: o.position, world: w ? w.p.map(r3) : null,
    size: A ? A.max.map((v, i) => r3(v - A.min[i])) : null,
    aabb: A ? { min: A.min.map(r3), max: A.max.map(r3) } : null,
    ...(o.type === 'mesh' ? { asset: o.params.asset } : {}),
  };
}

const QUERIES = {
  ls(doc, c, q) {
    return doc.objects.filter((o) => !q.type || o.type === q.type).map((o) => describe(c, doc, o));
  },

  info(doc, c, q) {
    const o = findObj(doc, q.id);
    const ids = subtreeIds(doc, o.id);
    const base = compileScene({ ...doc, objects: doc.objects.filter((x) => !ids.has(x.id)) });
    const prims = c.prims.filter((p) => inSubtree(p, ids) && p.type !== 'instance' && !SURFACE.has(p.type));
    const rest = prims.length ? restOffset(prims, base) : null;
    return {
      ...describe(c, doc, o),
      object: o,
      children: doc.objects.filter((x) => x.parent === o.id).map((x) => x.id),
      // gap > 0 floats, < 0 is sunk into what is below.
      restsOn: rest ? { id: rest.on, gap: r3(-rest.dy), unevenness: r3(rest.unevenness) } : null,
      overlaps: overlapsOf(c, ids),
    };
  },

  ground(doc, c, q) {
    const [x, z] = vec2(q.at, 'at');
    const h = ground(c, x, z);
    if (!h) return { at: [x, z], y: null, msg: 'nothing below this point' };
    const slope = Math.acos(Math.min(1, Math.abs(h.normal[1]))) * 180 / Math.PI;
    return { at: [x, z], y: r4(h.y), slope: Math.round(slope * 10) / 10, on: h.id, type: c.prims.find((p) => p.id === h.id)?.type ?? null };
  },

  at(doc, c, q) {
    const [x, z] = vec2(q.at, 'at');
    const r = q.radius || 0;
    const hits = new Map();
    for (const p of c.prims) {
      const A = p.aabb;
      if (x >= A.min[0] - r && x <= A.max[0] + r && z >= A.min[2] - r && z <= A.max[2] + r) {
        const id = p.instanceOf || p.owner || (p.id.includes('/') ? p.id.slice(0, p.id.indexOf('/')) : p.id);
        if (!hits.has(id)) hits.set(id, { id, type: p.type, top: r3(A.max[1]) });
        else hits.get(id).top = Math.max(hits.get(id).top, r3(A.max[1]));
      }
    }
    return [...hits.values()].sort((a, b) => b.top - a.top);
  },

  free(doc, c, q) {
    return findFree(c, doc, q);
  },

  reach(doc, c, q) {
    return reachability(c, doc, q);
  },
};

/**
 * Can a player WALK from the spawn to each goal? Bakes the navigation grid
 * (kit/core/nav.js: slope, headroom, step height, a body's width off walls),
 * flood-fills everything reachable from the start, and judges each target:
 *   a zone      -- some reachable cell puts the player's capsule inside it
 *   an object   -- a reachable cell within arm's reach (1.2 m) of its footprint
 *   a point     -- a reachable cell within 1 m of it
 * Reachable targets get the walked path length; unreachable ones get the
 * closest the player can get, and where -- usually where a ramp or a gap is
 * missing. Walking only: jumps are not counted.
 */
export function reachability(c, doc, { from = null, to = null, cell = null } = {}) {
  // The start: a spawn id, a point, or the first spawn.
  let start = null, startId = null;
  if (Array.isArray(from)) start = [vec2(from, 'from')[0], 0, from[1]];
  else {
    const sp = from ? c.spawns.find((s) => s.id === from) : c.spawns[0];
    if (!sp && from) { const w = c.worlds.get(findObj(doc, from).id); start = w.p.slice(); startId = from; }
    else if (sp) { start = sp.p.slice(); startId = sp.id; }
  }
  if (!start) throw new OpError('no spawn to walk from -- add one (add spawn --at x,z) or pass from: [x, z]');
  // The targets: ids, points, or every zone.
  const targets = [];
  const list = to == null ? c.zones.map((z) => z.id) : to;
  if (!list.length) throw new OpError('nothing to reach -- add a zone (add zone --at x,z --params \'{"event":"win"}\') or pass to: [ids or [x, z]]');
  for (const t of list) {
    if (Array.isArray(t)) { targets.push({ kind: 'point', id: `(${vec2(t, 'target').join(', ')})`, p: [t[0], 0, t[1]] }); continue; }
    const z = c.zones.find((x) => x.id === t);
    if (z) { targets.push({ kind: 'zone', id: z.id, event: z.event, zone: z, p: z.p }); continue; }
    const o = findObj(doc, t);
    const prims = c.prims.filter((p) => p.id === o.id || p.id.startsWith(`${o.id}/`));
    const A = unionAabb(prims) || { min: c.worlds.get(o.id).p, max: c.worlds.get(o.id).p };
    targets.push({ kind: 'object', id: o.id, box: A, p: A.min.map((v, i) => (v + A.max[i]) / 2) });
  }
  // The baked area: everything that matters, plus a margin, inside the world.
  const pts = [start, ...targets.map((t) => t.p)];
  const half = (doc.world?.size || 200) / 2;
  const lo = [0, 2].map((k) => Math.max(-half, Math.min(...pts.map((p) => p[k])) - 25));
  const hi = [0, 2].map((k) => Math.min(half, Math.max(...pts.map((p) => p[k])) + 25));
  const area = (hi[0] - lo[0]) * (hi[1] - lo[1]);
  const size = cell || Math.max(0.5, Math.sqrt(area / 250000));
  const nav = bakeNav(c, { cell: size, bounds: { min: [lo[0], c.bounds.min[1], lo[1]], max: [hi[0], c.bounds.max[1], hi[1]] } });
  const s = nearestWalkable(nav, start[0], start[2], 6);
  const r3p = (p) => p.map(r3);
  if (!s) return { from: startId || r3p(start), cell: size, startOnGround: false, targets: targets.map((t) => ({ id: t.id, kind: t.kind, reachable: false, why: 'the start is not on walkable ground' })) };
  // Flood fill: every cell a walker can get to from the start. The grid
  // samples the ground every `size` metres, so a wall thinner than that can
  // fall between two samples and not exist for it at all -- a zone walled in
  // by 40 cm walls came back "reachable". Each step is also checked with two
  // body-height rays between the cells (knee and chest, following the slope)
  // against everything solid that is not ground.
  const walls = c.prims.filter((p) => p.physics.role !== 'none' && p.physics.role !== 'dynamic' && !SURFACE.has(p.type) && (p.render !== false || p.collider));
  const wallSet = new Set(walls);
  const isWall = (p) => wallSet.has(p);
  const H = nav.opts.agentHeight;
  const stepClear = (pa, pb) => {
    for (const up of [0.45, Math.min(1.2, H * 0.67)]) {
      const o = [pa[0], pa[1] + up, pa[2]], e = [pb[0], pb[1] + up, pb[2]];
      const dir = [e[0] - o[0], e[1] - o[1], e[2] - o[2]], L = Math.hypot(...dir);
      if (raycast(c, o, dir, { maxT: L, filter: isWall })) return false;
    }
    return true;
  };
  const { w, d } = nav, seen = new Uint8Array(w * d), queue = [s[0] * d + s[1]];
  seen[queue[0]] = 1;
  for (let qi = 0; qi < queue.length; qi++) {
    const k = queue[qi], i = Math.floor(k / d), j = k % d;
    const pa = cellCentre(nav, i, j);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      if (!(a || b) || !linked(nav, i, j, a, b)) continue;
      const nk = (i + a) * d + j + b;
      if (seen[nk]) continue;
      if (walls.length && !stepClear(pa, cellCentre(nav, i + a, j + b))) continue;
      seen[nk] = 1;
      queue.push(nk);
    }
  }
  const startCell = cellCentre(nav, s[0], s[1]);
  const startGap = Math.hypot(startCell[0] - start[0], startCell[2] - start[2]);
  const out = targets.map((t) => {
    // Every reached cell that satisfies the target, and the nearest reached cell overall.
    let best = null, bestD = Infinity, near = null, nearD = Infinity;
    for (const k of queue) {
      const i = Math.floor(k / d), j = k % d, p = cellCentre(nav, i, j);
      const dist = Math.hypot(p[0] - t.p[0], p[2] - t.p[2]);
      let okHere;
      if (t.kind === 'zone') okHere = capsuleInZone(t.zone, p, nav.opts.agentRadius, nav.opts.agentHeight);
      else if (t.kind === 'object') {
        const dx = Math.max(t.box.min[0] - p[0], 0, p[0] - t.box.max[0]), dz = Math.max(t.box.min[2] - p[2], 0, p[2] - t.box.max[2]);
        okHere = Math.hypot(dx, dz) <= 1.2 + nav.opts.agentRadius && p[1] <= t.box.max[1] + 0.5 && p[1] >= t.box.min[1] - 2;
      } else okHere = dist <= 1 + size;
      if (okHere && dist < bestD) { best = [i, j]; bestD = dist; }
      const dz3 = t.kind === 'point' ? 0 : Math.abs(p[1] - t.p[1]);
      const score = dist + dz3;
      if (score < nearD) { near = p; nearD = score; }
    }
    const straight = r3(Math.hypot(t.p[0] - start[0], t.p[2] - start[2]));
    if (!best) {
      return { id: t.id, kind: t.kind, ...(t.event ? { event: t.event } : {}), reachable: false, straight,
        closest: r3p(near), gap: r3(Math.hypot(near[0] - t.p[0], near[2] - t.p[2])), rise: r3(t.p[1] - near[1]) };
    }
    const path = findPath(nav, startCell, cellCentre(nav, ...best));
    const length = path ? r3(path.length + startGap) : null;
    return { id: t.id, kind: t.kind, ...(t.event ? { event: t.event } : {}), reachable: true, length, straight,
      detour: length && straight > 0.5 ? Math.round((length / straight) * 100) / 100 : null, waypoints: path ? path.points.map(r3p) : [] };
  });
  return { from: startId || r3p(start), cell: r3(size), walkableCells: queue.length, targets: out };
}

/**
 * Footprints of `size` [w, d] (axis-aligned) that are on the ground, flat
 * enough, clear of everything that stands up from it by `gap`, off roads, and
 * inside the world -- nearest to `near` first.
 */
export function findFree(c, doc, { size, near = [0, 0], count = 1, gap = 0.5, slope = 8, step = null, maxRadius = null, roads = false } = {}) {
  const [w, d] = vec2(size, 'size');
  if (!(w > 0 && d > 0)) throw new OpError('size must be positive');
  const [nx, nz] = vec2(near, 'near');
  const half = (doc.world?.size || 200) / 2;
  const st = step || Math.max(0.5, Math.min(4, Math.min(w, d) / 2));
  const R = maxRadius ?? half * Math.SQRT2;
  const solid = c.prims.filter((p) => !SURFACE.has(p.type) && (p.visible || p.physics.role !== 'none'));
  const spawnPts = c.spawns.map((s) => s.p);
  const found = [];
  const maxTan = Math.tan(slope * Math.PI / 180);
  // Ring by ring outward from `near`, each ring's cells sorted by distance,
  // so the first hits are the closest -- and the cost is bounded by count.
  const rings = Math.ceil(R / st);
  for (let k = 0; k <= rings && found.length < count; k++) {
    const cells = [];
    for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) if (Math.max(Math.abs(i), Math.abs(j)) === k) cells.push([nx + i * st, nz + j * st]);
    cells.sort((a, b) => Math.hypot(a[0] - nx, a[1] - nz) - Math.hypot(b[0] - nx, b[1] - nz) || a[0] - b[0] || a[1] - b[1]);
    for (const [x, z] of cells) {
      if (found.length >= count) break;
      if (Math.abs(x) + w / 2 > half || Math.abs(z) + d / 2 > half) continue;
      const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;
      if (found.some((f) => x0 < f.x + f.w / 2 + gap && f.x - f.w / 2 - gap < x1 && z0 < f.z + f.d / 2 + gap && f.z - f.d / 2 - gap < z1)) continue;
      if (spawnPts.some((p) => p[0] > x0 - gap - 0.5 && p[0] < x1 + gap + 0.5 && p[2] > z0 - gap - 0.5 && p[2] < z1 + gap + 0.5)) continue;
      // The ground under the footprint, on a grid fine enough to catch a path.
      const n = (len) => Math.max(2, Math.ceil(len / 0.5));
      let lo = Infinity, hi = -Infinity, bad = false, steepest = 0;
      for (let a = 0; a <= n(w) && !bad; a++) for (let b = 0; b <= n(d) && !bad; b++) {
        const sx = x0 + (x1 - x0) * (a / n(w)) + (a === 0 ? 1e-3 : a === n(w) ? -1e-3 : 0.0131);
        const sz = z0 + (z1 - z0) * (b / n(d)) + (b === 0 ? 1e-3 : b === n(d) ? -1e-3 : 0.0127);
        const h = ground(c, sx, sz);
        if (!h) { bad = true; break; }
        const prim = c.prims.find((p) => p.id === h.id);
        if (prim && prim.type === 'road' && !roads) { bad = true; break; }
        lo = Math.min(lo, h.y); hi = Math.max(hi, h.y);
        steepest = Math.max(steepest, Math.acos(Math.min(1, Math.abs(h.normal[1]))) * 180 / Math.PI);
      }
      if (bad || steepest > slope + 1e-9 || hi - lo > maxTan * Math.hypot(w, d) + 1e-6) continue;
      // Anything standing above the ground here (with the gap around it) is in the way.
      const blocked = solid.some((p) => p.aabb.max[1] > hi + 0.02 &&
        p.aabb.min[0] < x1 + gap && x0 - gap < p.aabb.max[0] && p.aabb.min[2] < z1 + gap && z0 - gap < p.aabb.max[2]);
      if (blocked) continue;
      found.push({ x: r3(x), z: r3(z), w, d, y: r4(hi), unevenness: r3(hi - lo), slope: Math.round(steepest * 10) / 10 });
    }
  }
  return found.map(({ x, z, y, unevenness, slope: s }) => ({ at: [x, z], y, unevenness, slope: s }));
}

/** A read-only question about a scene. */
export function query(scene, q) {
  const fn = QUERIES[q?.q];
  if (!fn) throw new OpError(`unknown query "${q?.q}" -- one of ${Object.keys(QUERIES).join(', ')}`);
  const doc = normalizeScene(scene);
  return fn(doc, compileScene(doc), q);
}

export const QUERY_NAMES = Object.keys(QUERIES);

/** The audit's issues that are in `after` and were not in `before`, keyed on object + kind. */
export function newIssues(before, after) {
  const key = (i) => `${i.id}|${i.code}`;
  const had = new Set(before.map(key));
  return after.filter((i) => !had.has(key(i)));
}
