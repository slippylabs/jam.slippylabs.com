// Nature: trees (oak, pine, birch, palm, dead), rocks and crystal clusters.
// Seeded and deterministic: the same params are the same tree in every game.
//
// Trees are built from closed parts -- tapered branch segments, leaf blobs,
// cone tiers, fronds -- each convex, so every part's winding is checkable
// against its own centre. Rocks are one closed, displaced icosphere; the
// displacement is a function of the vertex POSITION, so the copies of a
// vertex shared by neighbouring triangles move identically and the surface
// stays watertight.

import { meshBuilder, lin, boxInto } from './mesh.js';
import { mulberry32 } from '../rng.js';
import { norm, cross, sub, add, scale, dot, qaxis, qrot, qmul } from '../vec.js';
import { latheGeom } from './lathe.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);

/** A closed tapered cylinder from p0 to p1, as one part. */
export function frustumInto(b, p0, p1, r0, r1, sides = 7) {
  const axis = sub(p1, p0), L = Math.hypot(...axis) || 1e-6, t = scale(axis, 1 / L);
  const up = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(up, t)), w = cross(t, u);
  const ringP = (c, r, k) => { const a = (2 * Math.PI * k) / sides; return add(c, add(scale(u, Math.cos(a) * r), scale(w, Math.sin(a) * r))); };
  for (let k = 0; k < sides; k++) {
    const a0 = ringP(p0, r0, k), a1 = ringP(p0, r0, k + 1), b0 = ringP(p1, r1, k), b1 = ringP(p1, r1, k + 1);
    // u -> w is counter-clockwise about t: outward quads go a0, a1, b1, b0.
    b.quad(a0, a1, b1, b0);
    b.tri(p0, a1, a0);
    b.tri(p1, b0, b1);
  }
  b.endPart(add(p0, scale(axis, 0.5)));
}

/** A low sphere (icosahedron, optionally subdivided), squashed by `s`, as one part. */
export function blobInto(b, c, r, s = [1, 1, 1], detail = 0, rnd = null, jitter = 0) {
  const tris = icosphere(detail);
  const cache = new Map();
  const P = (v) => {
    const k = v.join(',');
    let q = cache.get(k);
    if (!q) {
      const f = rnd ? 1 + (rnd() - 0.5) * 2 * jitter : 1;
      q = [c[0] + v[0] * r * s[0] * f, c[1] + v[1] * r * s[1] * f, c[2] + v[2] * r * s[2] * f];
      cache.set(k, q);
    }
    return q;
  };
  for (const [a, bb, cc] of tris) b.tri(P(a), P(bb), P(cc));
  b.endPart(c);
}

let icoCache = new Map();
/** Unit icosphere triangles (CCW outward), vertices as exact arrays. */
export function icosphere(detail = 0) {
  if (icoCache.has(detail)) return icoCache.get(detail);
  const t = (1 + Math.sqrt(5)) / 2;
  let V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let d = 0; d < detail; d++) {
    const mid = new Map(), nf = [];
    const m = (a, bb) => { const k = a < bb ? `${a}_${bb}` : `${bb}_${a}`; if (!mid.has(k)) { V.push(norm(scale(add(V[a], V[bb]), 0.5))); mid.set(k, V.length - 1); } return mid.get(k); };
    for (const [a, bb, c] of F) { const ab = m(a, bb), bc = m(bb, c), ca = m(c, a); nf.push([a, ab, ca], [bb, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    F = nf;
  }
  // Round to 1e-9 so shared vertices hash identically wherever they appear.
  V = V.map((v) => v.map((x) => Math.round(x * 1e9) / 1e9));
  const out = F.map((f) => f.map((i) => V[i]));
  icoCache.set(detail, out);
  return out;
}

// ---------------------------------------------------------------- trees
export const TREE_DEFAULTS = { species: 'oak', height: 5, seed: 1, trunk: '#6b4a2f', leaves: '#4f8a3a', leaves2: '#3f7a30', density: 1 };

export function normalizeTree(p = {}) {
  const D = TREE_DEFAULTS;
  return {
    species: ['oak', 'pine', 'birch', 'palm', 'dead'].includes(p.species) ? p.species : D.species,
    height: num(p.height, D.height, 0.5, 40), seed: Math.round(num(p.seed, 1, 0, 2 ** 31)),
    trunk: hex(p.trunk, D.trunk), leaves: hex(p.leaves, D.leaves), leaves2: hex(p.leaves2, D.leaves2),
    density: num(p.density, 1, 0.2, 3),
  };
}

export function treeGeom(params) {
  const p = normalizeTree(params);
  const rnd = mulberry32(p.seed * 2654435761 >>> 0);
  const H = p.height, b = meshBuilder();
  const trunkCol = p.species === 'birch' ? '#e8e4dc' : p.trunk;
  const leafCol = () => lin(rnd() < 0.5 ? p.leaves : p.leaves2);

  const branch = (p0, dir, length, radius, depth, maxDepth) => {
    const p1 = add(p0, scale(dir, length));
    b.color(trunkCol);
    frustumInto(b, p0, p1, radius, radius * 0.72, depth === 0 ? 8 : 6);
    if (depth >= maxDepth) {
      if (p.species !== 'dead') { b.color(leafCol()); blobInto(b, p1, H * (p.species === 'birch' ? 0.13 : 0.2) * (0.8 + rnd() * 0.4), [1, 0.8, 1], 1, rnd, 0.12); }
      return;
    }
    const kids = depth === 0 ? Math.round(3 * p.density + rnd()) : 2 + (rnd() < 0.4 * p.density ? 1 : 0);
    for (let k = 0; k < kids; k++) {
      const az = (k / kids) * Math.PI * 2 + rnd() * 1.2, tilt = 0.45 + rnd() * 0.5;
      const side = norm(cross(dir, Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const q = qmul(qaxis(dir, az), qaxis(side, tilt));
      const nd = norm(qrot(q, dir));
      const at = depth === 0 ? 0.55 + rnd() * 0.4 : 0.7 + rnd() * 0.3;
      branch(add(p0, scale(dir, length * at)), nd, length * (0.55 + rnd() * 0.2), radius * 0.6, depth + 1, maxDepth);
    }
    if (depth > 0 && p.species !== 'dead') { b.color(leafCol()); blobInto(b, p1, H * 0.12, [1, 0.75, 1], 0, rnd, 0.1); }
  };

  if (p.species === 'pine') {
    b.color(trunkCol);
    frustumInto(b, [0, 0, 0], [0, H * 0.35, 0], H * 0.045, H * 0.035, 7);
    const tiers = 4;
    for (let k = 0; k < tiers; k++) {
      const y0 = H * (0.22 + k * 0.19), r = H * (0.26 - k * 0.05), h = H * 0.34;
      b.color(leafCol());
      b.merge(latheGeom({ profile: [[r, 0], [0, h]], segments: 9, color: k % 2 ? p.leaves : p.leaves2 }), { p: [0, y0, 0], e: [0, rnd() * 40, 0] });
    }
  } else if (p.species === 'palm') {
    let pt = [0, 0, 0], dir = norm([0.25, 1, 0]);
    const segs = 7;
    for (let k = 0; k < segs; k++) {
      // The first segment stands straight up so its base ring lies ON the
      // ground; a leaning one dipped 1% of the height below y = 0.
      const nd = k === 0 ? [0, 1, 0] : norm(add(dir, [-0.06, 0, 0]));
      const np = add(pt, scale(nd, H / segs));
      b.color(k % 2 ? trunkCol : '#8a6a44');
      // Each segment starts 0.5% narrower than the last one ends: the trunk bends
      // in the XY plane, so equal radii put the +-z faces of neighbouring
      // (differently coloured) segments in one plane, overlapping at the joint.
      frustumInto(b, pt, np, H * 0.05 * (1 - k * 0.06) * (k ? 0.995 : 1), H * 0.05 * (1 - (k + 1) * 0.06), 7);
      pt = np; if (k > 0) dir = nd;       // the lean carries on from segment 1
    }
    const fronds = 7;
    for (let f = 0; f < fronds; f++) {
      const az = (f / fronds) * Math.PI * 2 + rnd() * 0.3;
      let q = pt, d = [Math.cos(az), 0.35, Math.sin(az)];
      for (let s = 0; s < 4; s++) {
        const nd = norm(add(d, [0, -0.28, 0]));
        const nq = add(q, scale(nd, H * 0.12));
        b.color(leafCol());
        frustumInto(b, q, nq, H * 0.045 * (1 - s * 0.2), H * 0.045 * (1 - (s + 1) * 0.2) + 0.005, 4);
        q = nq; d = nd;
      }
    }
    b.color(p.trunk);
    blobInto(b, pt, H * 0.05, [1, 1, 1], 0);
  } else {
    const maxDepth = p.species === 'birch' ? 2 : 3;
    branch([0, 0, 0], [0, 1, 0], H * (p.species === 'birch' ? 0.55 : 0.45), H * (p.species === 'birch' ? 0.035 : 0.055), 0, maxDepth);
  }
  return b.done();
}

// ---------------------------------------------------------------- rocks
function hash3(x, y, z, s) {
  let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(s, 2654435761)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** Smooth 3D value noise in [0, 1). */
export function valueNoise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const f = (t) => t * t * (3 - 2 * t);
  const u = f(x - xi), v = f(y - yi), w = f(z - zi);
  let r = 0;
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
    r += hash3(xi + a, yi + b, zi + c, seed) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
  }
  return r;
}

export const ROCK_DEFAULTS = { size: 1, seed: 1, roughness: 0.35, flatness: 0.7, detail: 2, color: '#8a857c', color2: '#6f6a62' };

export function normalizeRock(p = {}) {
  const D = ROCK_DEFAULTS;
  return { size: num(p.size, 1, 0.05, 30), seed: Math.round(num(p.seed, 1, 0, 2 ** 31)), roughness: num(p.roughness, D.roughness, 0, 0.8), flatness: num(p.flatness, D.flatness, 0.2, 1.5), detail: Math.round(num(p.detail, 2, 0, 3)), color: hex(p.color, D.color), color2: hex(p.color2, D.color2) };
}

export function rockGeom(params) {
  const p = normalizeRock(params);
  const tris = icosphere(p.detail);
  const cache = new Map();
  const raw = (v) => {
    const k = v.join(',');
    if (cache.has(k)) return cache.get(k);
    const n = valueNoise3(v[0] * 1.7, v[1] * 1.7, v[2] * 1.7, p.seed) * 0.65 + valueNoise3(v[0] * 4.1, v[1] * 4.1, v[2] * 4.1, p.seed + 7) * 0.35;
    const r = p.size * 0.5 * (1 + (n - 0.5) * 2 * p.roughness);
    const q = [v[0] * r, v[1] * r * p.flatness, v[2] * r];
    cache.set(k, q);
    return q;
  };
  // A flat bottom to sit on. The floor is at least as high as the lowest
  // triangle's highest corner, so one whole face is always cut flat -- a
  // detail-0 rock has a single vertex at the bottom and used to balance on it.
  let lowestTop = Infinity;
  for (const t of tris) lowestTop = Math.min(lowestTop, Math.max(raw(t[0])[1], raw(t[1])[1], raw(t[2])[1]));
  const floor = Math.max(-p.size * 0.5 * p.flatness * 0.55, lowestTop);
  // Points below it move RADIALLY onto the plane, not straight up: radial
  // scaling keeps the surface star-shaped about the centre, so no triangle can
  // flip. (Clamping y alone folded a rough rock's underside inside out.)
  const disp = (v) => {
    const q = raw(v);
    return q[1] < floor ? q.map((c) => c * (floor / q[1])) : q;
  };
  const b = meshBuilder();
  for (const [a, bb, c] of tris) {
    const A = disp(a), B = disp(bb), C = disp(c);
    const shade = hash3(Math.round((A[0] + B[0]) * 50), Math.round((A[1] + B[1]) * 50), Math.round((A[2] + B[2]) * 50), p.seed) < 0.5;
    b.color(shade ? p.color : p.color2);
    b.tri(A, B, C);
  }
  // Sit it on the ground: shift so the flat bottom is y = 0.
  const g = b.endPart([0, 0, 0]).done({ solid: true });
  let minY = Infinity;
  for (let i = 1; i < g.positions.length; i += 3) minY = Math.min(minY, g.positions[i]);
  for (let i = 1; i < g.positions.length; i += 3) g.positions[i] -= minY;
  g.parts[0].centroid = [0, -minY, 0];
  return g;
}

export const CRYSTAL_DEFAULTS = { count: 6, size: 1, seed: 1, color: '#8ad9ff', color2: '#c77bff', base: '#5a5f68' };

/** A crystal's params, clamped -- the one place, so a stored spec says what is built. */
export function normalizeCrystal(params = {}) {
  return { count: Math.round(num(params.count, 6, 1, 24)), size: num(params.size, 1, 0.05, 20), seed: Math.round(num(params.seed, 1, 0, 2 ** 31)), color: hex(params.color, CRYSTAL_DEFAULTS.color), color2: hex(params.color2, CRYSTAL_DEFAULTS.color2), base: hex(params.base, CRYSTAL_DEFAULTS.base) };
}

export function crystalGeom(params = {}) {
  const p = normalizeCrystal(params);
  const rnd = mulberry32(p.seed * 97 + 3);
  const b = meshBuilder();
  b.color(p.base);
  blobInto(b, [0, p.size * 0.08, 0], p.size * 0.35, [1, 0.35, 1], 1, rnd, 0.15);
  for (let k = 0; k < p.count; k++) {
    const h = p.size * (0.5 + rnd() * 0.7), r = p.size * (0.07 + rnd() * 0.06);
    const shape = latheGeom({ profile: [[r, 0], [r, h * 0.78], [0, h]], segments: 6, color: rnd() < 0.6 ? p.color : p.color2 });
    const az = rnd() * Math.PI * 2, tilt = k === 0 ? 0 : 12 + rnd() * 30;
    b.merge(shape, { p: [Math.cos(az) * p.size * 0.12 * (k ? 1 : 0), 0, Math.sin(az) * p.size * 0.12 * (k ? 1 : 0)], e: [Math.cos(az) * tilt, rnd() * 60, -Math.sin(az) * tilt] });
  }
  return b.done();
}
