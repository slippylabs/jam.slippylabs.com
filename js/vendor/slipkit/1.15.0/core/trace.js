// Trace: sweep a box (or a point) through a compiled scene and find where it
// stops. The collision underneath the shooter's movement, its bullets and
// rockets, and the arcade car's wheels and bumpers.
//
// Why not Rapier: Quake-style movement is built on "how far can this box move
// before it touches something, and what is the plane it touched" -- asked four
// or five times a tick and answered exactly, then clipped against. That is
// Quake 3's CM_TraceThroughBrush, and this is it (ported from Slip Arena's
// js/engine/brush.js, in metres). It is pure doubles, so it runs under node
// and two runs of the same commands agree to the bit; tools/trace.mjs holds
// it against kit/core/raycast.js on every template.
//
// A BRUSH is a convex solid: the intersection of half-spaces n . x <= d.
// Sweeping a BOX through it is sweeping a POINT through the brush grown by the
// box, and growing a plane by a box is moving it out by the box's support
// distance -- exact on a face, but along a slanted EDGE the grown shape is
// bigger than "every face moved out". Quake's BEVEL planes (axial ones, and
// edge x axis ones) fix that; without them a box catches on air beside the
// corner of any rotated brush.
//
// Every compiled prim becomes brushes:
//   box / hull / compound / cylinder / ball   one convex brush per part
//   heightfield (terrain)                       each grid triangle extruded STRAIGHT
//                                               DOWN to below the lowest point
//                                               (a vertical prism is convex)
//   trimesh (assets, roads, bridges)            each triangle a thin FACET: 4 cm
//                                               along its inward normal (Quake 3's
//                                               patch facets, in effect)
// The two triangle kinds are built LAZILY, cell by cell as traces reach them:
// a 200 m terrain is 80 000 prisms and a trace touches a handful.
//
// Dynamic bodies (the Physics tab's crates) are re-posed every frame with
// setDynamic(); traces see them like anything else and report which one they
// hit, so a bullet can push the crate it struck.
//
//   const tw = createTraceWorld(compiled);
//   const tr = tw.trace(start, end, mins, maxs);   // mins/maxs relative to the moving point
//   tr = { fraction, end, normal, startSolid, allSolid, id, surf, dynamic }   (surf: the material preset)

import { geometryFor } from './geom.js';

export const SURF_EPS = 1 / 320; // ~3 mm: traces stop this short of a surface (Q3's 0.125 units)

export const CONTENTS = { SOLID: 1, PLAYERCLIP: 2, BODY: 4 };
/** What a walking player collides with: the world, player-clip volumes and dynamic bodies. */
export const MASK_PLAYER = 1 | 2 | 4;
/** What a shot collides with: player clips are invisible walls for bodies, not bullets. */
export const MASK_SHOT = 1 | 4;

const CELL = 4;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const qrot = (q, v) => {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
};
const isIdentity = (q) => Math.abs(q[0]) < 1e-12 && Math.abs(q[1]) < 1e-12 && Math.abs(q[2]) < 1e-12;

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

/**
 * A brush from the convex hull of `verts`: face planes by brute force (vertex
 * counts here are tens, so O(n^3) is nothing), then the bevels.
 */
export function brushFromPoints(verts, opts = {}) {
  const V = verts.map((v) => v.slice());
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of V) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const tol = 1e-6 * Math.max(1, size);
  const faces = [];
  const has = (list, n) => list.some((p) => Math.abs(p[0] - n[0]) < 1e-6 && Math.abs(p[1] - n[1]) < 1e-6 && Math.abs(p[2] - n[2]) < 1e-6);
  for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) for (let k = j + 1; k < V.length; k++) {
    let n = cross(sub(V[j], V[i]), sub(V[k], V[i]));
    if (len(n) < 1e-9 * size * size) continue;
    n = norm(n);
    for (const s of [1, -1]) {
      const m = [n[0] * s, n[1] * s, n[2] * s];
      const d = dot(m, V[i]);
      if (V.every((v) => dot(m, v) <= d + tol) && !has(faces, m)) faces.push([m[0], m[1], m[2], d]);
    }
  }
  return finishBrush(V, faces, lo, hi, opts);
}

/** A prism from known faces: no hull search (terrain and mesh triangles, thousands of them). */
function brushFromFaces(V, faces, opts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of V) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  return finishBrush(V, faces, lo, hi, opts);
}

function finishBrush(V, faces, lo, hi, opts) {
  const planes = faces.slice();
  const has = (n) => planes.some((p) => Math.abs(p[0] - n[0]) < 1e-6 && Math.abs(p[1] - n[1]) < 1e-6 && Math.abs(p[2] - n[2]) < 1e-6);
  const support = (n) => V.reduce((m, v) => Math.max(m, dot(n, v)), -Infinity);
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const a of axes) if (!has(a)) planes.push([a[0], a[1], a[2], support(a)]);
  // Edge bevels: every pair of faces gives an edge direction where they meet;
  // the plane through that direction and each axis is kept when it is new.
  // Support is exact by construction, so it is always a supporting plane.
  const edges = [];
  for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
    const e = cross(faces[i], faces[j]);
    if (len(e) > 1e-6) edges.push(norm(e));
  }
  for (const e of edges) for (const a of [axes[0], axes[2], axes[4]]) {
    const n = cross(e, a);
    if (len(n) < 1e-6) continue;
    for (const s of [1, -1]) {
      const m = norm([n[0] * s, n[1] * s, n[2] * s]);
      if (!has(m)) planes.push([m[0], m[1], m[2], support(m)]);
    }
  }
  return {
    planes, faces: faces.length, verts: V, lo, hi,
    contents: opts.contents || CONTENTS.SOLID,
    id: opts.id ?? null,
    surf: opts.surf ?? null,
    dynamic: !!opts.dynamic,
  };
}

/** An oriented box: centre, half extents, quaternion [x,y,z,w]. */
export function brushFromBox(center, half, q = [0, 0, 0, 1], opts = {}) {
  const V = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const r = qrot(q, [sx * half[0], sy * half[1], sz * half[2]]);
    V.push([center[0] + r[0], center[1] + r[1], center[2] + r[2]]);
  }
  const faces = [];
  for (const [ax, h] of [[[1, 0, 0], half[0]], [[0, 1, 0], half[1]], [[0, 0, 1], half[2]]]) {
    for (const s of [1, -1]) {
      const n = norm(qrot(q, [ax[0] * s, ax[1] * s, ax[2] * s]));
      faces.push([n[0], n[1], n[2], dot(n, center) + h]);
    }
  }
  // Snap near-axial normals: a box turned by 0 or 90 degrees through
  // Euler->quat comes back with 1e-17 crumbs, and a not-quite-axial plane
  // would be added again as a bevel.
  for (const f of faces) for (let k = 0; k < 3; k++) if (Math.abs(f[k]) < 1e-12) f[k] = 0; else if (Math.abs(Math.abs(f[k]) - 1) < 1e-12) f[k] = Math.sign(f[k]);
  return brushFromFaces(V, faces, opts);
}

/** A local-Y-axis cylinder as an n-gon prism, circumscribed so it never sits inside the drawn one. */
export function brushFromCylinder(center, r, halfH, q = [0, 0, 0, 1], sides = 12, opts = {}) {
  const V = [];
  const rr = r / Math.cos(Math.PI / sides);
  for (let i = 0; i < sides; i++) {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    for (const y of [-halfH, halfH]) {
      const p = qrot(q, [Math.cos(a) * rr, y, Math.sin(a) * rr]);
      V.push([center[0] + p[0], center[1] + p[1], center[2] + p[2]]);
    }
  }
  return brushFromPoints(V, opts);
}

// The 42 unit directions of a once-subdivided icosahedron, made once.
const BALL_DIRS = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  const out = V.slice();
  // Edge midpoints: pairs at the icosahedron's edge length.
  const edge = len(sub(V[0], V[1]));
  for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) {
    if (Math.abs(len(sub(V[i], V[j])) - edge) < 1e-6) out.push(norm(addv(V[i], V[j])));
  }
  return out;
})();
// Every direction is within 0.364 rad (measured, 200k samples) of one of the
// 42, so the solid's corners reach at most r / cos(0.364) = 1.07 r.
const BALL_REACH = 1 / Math.cos(0.3645);

/**
 * A ball as 42 planes tangent to it (a once-subdivided icosahedron's
 * directions): never inside the ball, and at most 7% outside it at the
 * corners between the tangent points. Planes only: the six axial directions are among
 * the 42 (edge midpoints), and no edge bevel is needed for a shape this round.
 */
export function brushFromBall(center, r, opts = {}) {
  const planes = BALL_DIRS.map((n) => [n[0], n[1], n[2], dot(n, center) + r]);
  const R = r * BALL_REACH;
  return {
    planes, faces: planes.length, verts: null,
    lo: [center[0] - R, center[1] - R, center[2] - R], hi: [center[0] + R, center[1] + R, center[2] + R],
    contents: opts.contents || CONTENTS.SOLID, id: opts.id ?? null, surf: opts.surf ?? null, dynamic: !!opts.dynamic,
  };
}

/**
 * A triangle as a prism. `down` set: extruded straight down to y = down (terrain).
 * Otherwise `thick` metres along the face's inward normal. Faces are known, so
 * no hull search. Returns null for a degenerate triangle.
 */
export function brushFromTriangle(a, b, c, { down = null, thick = 0.04, id = null, surf = null, contents = CONTENTS.SOLID } = {}) {
  let n = cross(sub(b, a), sub(c, a));
  const L = len(n);
  if (L < 1e-10) return null;
  n = [n[0] / L, n[1] / L, n[2] / L];
  const off = down !== null ? null : [-n[0] * thick, -n[1] * thick, -n[2] * thick];
  // Below-face vertices.
  const a2 = off ? addv(a, off) : [a[0], down, a[2]];
  const b2 = off ? addv(b, off) : [b[0], down, b[2]];
  const c2 = off ? addv(c, off) : [c[0], down, c[2]];
  const V = [a, b, c, a2, b2, c2];
  const faces = [];
  // Top face: the triangle's own plane, normal pointing out of the solid.
  // For terrain the solid is below, so the outward normal must point UP.
  let top = n;
  if (down !== null && top[1] < 0) top = [-top[0], -top[1], -top[2]];
  faces.push([top[0], top[1], top[2], dot(top, a)]);
  if (off) faces.push([-n[0], -n[1], -n[2], dot([-n[0], -n[1], -n[2]], a2)]);
  else faces.push([0, -1, 0, -down]);
  // Side faces: through each edge and the extrusion direction, facing away from the third vertex.
  const ext = off ? norm(off) : [0, -1, 0];
  for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
    let s = norm(cross(sub(q, p), ext));
    if (len(s) < 1e-9) continue;
    if (dot(s, sub(r, p)) > 0) s = [-s[0], -s[1], -s[2]];
    faces.push([s[0], s[1], s[2], dot(s, p)]);
  }
  return brushFromFaces(V, faces, { id, surf, contents });
}

/** Brushes for one compiled prim's NON-triangle shape at pose (p, q). Triangle shapes go through the lazy sources. */
export function brushesForShape(shape, p, q, opts = {}) {
  const out = [];
  if (!shape) return out;
  switch (shape.kind) {
    case 'box': out.push(brushFromBox(p, shape.half, q, opts)); break;
    case 'ball': out.push(brushFromBall(p, shape.r, opts)); break;
    case 'cylinder': out.push(brushFromCylinder(p, shape.r, shape.halfH, q, 12, opts)); break;
    case 'hull': if (shape.points?.length >= 4) out.push(brushFromPoints(shape.points.map((v) => addv(p, qrot(q, v))), opts)); break;
    case 'compound': for (const part of shape.parts || []) out.push(brushFromBox(addv(p, qrot(q, part.offset || [0, 0, 0])), part.half, q, opts)); break;
    default: break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lazy triangle sources
// ---------------------------------------------------------------------------

/** A terrain prim, unrotated: prisms made per grid cell on first touch. */
function terrainSource(prim) {
  const sh = prim.shape, res = sh.res, size = sh.size, H = sh.heights;
  const dx = size[0] / (res - 1), dz = size[1] / (res - 1);
  const x0 = prim.p[0] - size[0] / 2, z0 = prim.p[2] - size[1] / 2, y0 = prim.p[1];
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < H.length; i++) { mn = Math.min(mn, H[i]); mx = Math.max(mx, H[i]); }
  const down = y0 + mn - 2;
  const surf = prim.material?.preset ?? null;
  const cache = new Map();
  const vtx = (i, j) => [x0 + i * dx, y0 + H[i * res + j], z0 + j * dz];
  return {
    lo: [x0, down, z0], hi: [x0 + size[0], y0 + mx, z0 + size[1]],
    collect(alo, ahi, out) {
      const i0 = Math.max(0, Math.floor((alo[0] - x0) / dx)), i1 = Math.min(res - 2, Math.floor((ahi[0] - x0) / dx));
      const j0 = Math.max(0, Math.floor((alo[2] - z0) / dz)), j1 = Math.min(res - 2, Math.floor((ahi[2] - z0) / dz));
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = i * res + j;
        let pair = cache.get(k);
        if (!pair) {
          // The collider's own split: (x0,z1)-(x1,z0), the triangle holding corner 00 first.
          const p00 = vtx(i, j), p10 = vtx(i + 1, j), p01 = vtx(i, j + 1), p11 = vtx(i + 1, j + 1);
          pair = [brushFromTriangle(p00, p01, p10, { down, id: prim.id, surf }), brushFromTriangle(p11, p10, p01, { down, id: prim.id, surf })].filter(Boolean);
          cache.set(k, pair);
        }
        for (const b of pair) out.push(b);
      }
    },
    get built() { return cache.size * 2; },
  };
}

/** Any triangle soup in world space (meshes, roads, a rotated terrain): an XZ grid of triangle indices, prisms on first touch. */
function soupSource(id, P, { down = null, thick = 0.04, surf = null } = {}) {
  const grid = new Map();
  const key = (i, j) => `${i},${j}`;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < P.length; t += 9) {
    let ax = Infinity, bx = -Infinity, az = Infinity, bz = -Infinity;
    for (let v = 0; v < 9; v += 3) {
      ax = Math.min(ax, P[t + v]); bx = Math.max(bx, P[t + v]); az = Math.min(az, P[t + v + 2]); bz = Math.max(bz, P[t + v + 2]);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[t + v + k]); hi[k] = Math.max(hi[k], P[t + v + k]); }
    }
    const pad = down === null ? thick : 0;
    for (let i = Math.floor((ax - pad) / CELL); i <= Math.floor((bx + pad) / CELL); i++) {
      for (let j = Math.floor((az - pad) / CELL); j <= Math.floor((bz + pad) / CELL); j++) {
        const k = key(i, j);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(t);
      }
    }
  }
  for (let k = 0; k < 3; k++) { lo[k] -= thick; hi[k] += thick; }
  if (down !== null) lo[1] = down;
  const cache = new Map();
  const seen = new Set();
  // How deep a triangle's facet may reach behind it: `thick`, unless the
  // solid is thinner there. A road deck a few centimetres thick, extruded a
  // full 25 cm from its underside, stood 22 cm proud of its own surface
  // (tools/trace.mjs caught it on the Roads template). Rays from the centroid
  // and toward each corner, inward, against the triangles sharing its cells.
  function depthBehind(t, A, Bv, C) {
    let n = cross(sub(Bv, A), sub(C, A));
    const L = len(n);
    if (L < 1e-12) return thick;
    n = [-n[0] / L, -n[1] / L, -n[2] / L];
    const g = [(A[0] + Bv[0] + C[0]) / 3, (A[1] + Bv[1] + C[1]) / 3, (A[2] + Bv[2] + C[2]) / 3];
    const starts = [g, ...[A, Bv, C].map((v) => [g[0] + (v[0] - g[0]) * 0.85, g[1] + (v[1] - g[1]) * 0.85, g[2] + (v[2] - g[2]) * 0.85])];
    let best = thick;
    const near = new Set();
    for (const o of starts) {
      for (const k of [key(Math.floor(o[0] / CELL), Math.floor(o[2] / CELL)), key(Math.floor((o[0] + n[0] * thick) / CELL), Math.floor((o[2] + n[2] * thick) / CELL))]) {
        for (const u of grid.get(k) || []) near.add(u);
      }
    }
    for (const o of starts) {
      for (const u of near) {
        if (u === t) continue;
        const d = rayTriangle(o, n, P, u);
        if (d > 1e-6 && d < best) best = d;
      }
    }
    // Leave a hair so the prism never quite reaches the far face.
    return best < thick ? Math.max(1e-3, best * 0.9) : thick;
  }
  return {
    lo, hi,
    collect(alo, ahi, out) {
      seen.clear();
      for (let i = Math.floor(alo[0] / CELL); i <= Math.floor(ahi[0] / CELL); i++) {
        for (let j = Math.floor(alo[2] / CELL); j <= Math.floor(ahi[2] / CELL); j++) {
          for (const t of grid.get(key(i, j)) || []) {
            if (seen.has(t)) continue;
            seen.add(t);
            let b = cache.get(t);
            if (b === undefined) {
              const A = [P[t], P[t + 1], P[t + 2]], Bv = [P[t + 3], P[t + 4], P[t + 5]], C = [P[t + 6], P[t + 7], P[t + 8]];
              b = brushFromTriangle(A, Bv, C, { down, thick: down === null ? depthBehind(t, A, Bv, C) : thick, id, surf });
              cache.set(t, b);
            }
            if (b) out.push(b);
          }
        }
      }
    },
    get built() { return cache.size; },
  };
}

/** Möller-Trumbore, two-sided: distance along d (unit) to triangle u of P, or -1. */
function rayTriangle(o, d, P, i) {
  const ax = P[i], ay = P[i + 1], az = P[i + 2];
  const e1 = [P[i + 3] - ax, P[i + 4] - ay, P[i + 5] - az];
  const e2 = [P[i + 6] - ax, P[i + 7] - ay, P[i + 8] - az];
  const p = cross(d, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-14) return -1;
  const inv = 1 / det;
  const s = [o[0] - ax, o[1] - ay, o[2] - az];
  const u = dot(s, p) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return -1;
  const q = cross(s, e1);
  const v = dot(d, q) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
  return dot(e2, q) * inv;
}

/** World-space triangle positions of a prim's trimesh (or its render geometry). */
function worldTriangles(prim) {
  let P = null;
  if (prim.shape?.kind === 'trimesh') {
    const V = prim.shape.vertices, I = prim.shape.indices;
    P = new Float64Array(I.length * 3);
    for (let i = 0; i < I.length; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = V[I[i] * 3 + k];
  } else {
    const g = geometryFor(prim);
    if (!g) return null;
    P = Float64Array.from(g.positions);
  }
  for (let i = 0; i < P.length; i += 3) {
    const w = addv(prim.p, qrot(prim.q, [P[i], P[i + 1], P[i + 2]]));
    P[i] = w[0]; P[i + 1] = w[1]; P[i + 2] = w[2];
  }
  return P;
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

/**
 * Brushes for every collidable prim of a compiled scene.
 *   opts.thickness   how deep a mesh triangle's facet reaches behind its face (0.04 m)
 *   opts.include     (prim) => bool; default: everything that collides and is not dynamic
 *   opts.clips       zones tagged 'clip' become PLAYERCLIP (invisible walls); default true
 */
export function createTraceWorld(compiled, opts = {}) {
  // Thin on purpose. A prism is only inside its solid if the solid is at
  // least that deep everywhere behind the face; a side wall of a cambered
  // trail extruded 25 cm inward stood 1.8 cm above the trail's own surface
  // (tools/trace.mjs, Roads). A sweep is continuous, so a facet cannot be
  // tunnelled through however thin it is.
  const thick = opts.thickness ?? 0.04;
  const include = opts.include || ((p) => p.physics?.role !== 'none' && p.physics?.role !== 'dynamic' && !(p.render === false && !p.collider && p.type !== 'instance'));
  const brushes = [];
  const sources = [];
  for (const prim of compiled.prims || []) {
    if (!include(prim)) continue;
    const sh = prim.shape;
    if (!sh) continue;
    if (sh.kind === 'heightfield') {
      if (isIdentity(prim.q)) sources.push(terrainSource(prim));
      else {
        const P = worldTriangles(prim);
        if (P) {
          let mn = Infinity;
          for (let i = 1; i < P.length; i += 3) mn = Math.min(mn, P[i]);
          sources.push(soupSource(prim.id, P, { down: mn - 2, surf: prim.material?.preset }));
        }
      }
    } else if (sh.kind === 'trimesh') {
      const P = worldTriangles(prim);
      if (P && P.length) sources.push(soupSource(prim.id, P, { thick, surf: prim.material?.preset }));
    } else {
      for (const b of brushesForShape(sh, prim.p, prim.q, { id: prim.id, surf: prim.material?.preset })) brushes.push(b);
    }
  }
  if (opts.clips !== false) {
    for (const z of compiled.zones || []) {
      if (!(z.tags || []).includes('clip')) continue;
      brushes.push(brushFromBox(z.p, z.half, z.q, { id: z.id, contents: CONTENTS.PLAYERCLIP }));
    }
  }

  // The static grid.
  const grid = new Map();
  const key = (i, j) => (i * 73856093) ^ (j * 19349663);
  brushes.forEach((b) => {
    for (let i = Math.floor(b.lo[0] / CELL); i <= Math.floor(b.hi[0] / CELL); i++) {
      for (let j = Math.floor(b.lo[2] / CELL); j <= Math.floor(b.hi[2] / CELL); j++) {
        const k = key(i, j);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(b);
      }
    }
  });
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const b of [...brushes, ...sources]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.lo[k]); hi[k] = Math.max(hi[k], b.hi[k]); }
  if (!Number.isFinite(lo[0])) { lo.fill(0); hi.fill(0); }
  let dynamic = [];
  const disabled = new Set();

  const seen = new Set();
  function query(alo, ahi, out) {
    out.length = 0;
    seen.clear();
    const i0 = Math.floor(alo[0] / CELL), i1 = Math.floor(ahi[0] / CELL);
    const j0 = Math.floor(alo[2] / CELL), j1 = Math.floor(ahi[2] / CELL);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) {
      for (const b of brushes) if (overlaps(b, alo, ahi)) out.push(b);
    } else {
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const list = grid.get(key(i, j));
        if (!list) continue;
        for (const b of list) {
          if (seen.has(b)) continue;
          seen.add(b);
          if (overlaps(b, alo, ahi)) out.push(b);
        }
      }
    }
    for (const s of sources) {
      if (!overlaps(s, alo, ahi) || alo[1] > s.hi[1] || ahi[1] < s.lo[1]) continue;
      const n0 = out.length;
      s.collect(alo, ahi, out);
      for (let i = out.length - 1; i >= n0; i--) if (!overlaps(out[i], alo, ahi)) out.splice(i, 1);
    }
    for (const b of dynamic) if (overlaps(b, alo, ahi)) out.push(b);
    return out;
  }
  const scratch = [];

  /**
   * Sweep the box [mins, maxs] (relative to the moving point) from start to
   * end. A ray is mins = maxs = [0,0,0].
   */
  function trace(start, end, mins = ZERO, maxs = ZERO, mask = MASK_PLAYER) {
    // A long trace (a 300 m railgun shot) would gather every terrain prism in a
    // 300 x 300 m box. Walked in 16 m pieces, each piece's broadphase stays small.
    const L = Math.hypot(end[0] - start[0], end[2] - start[2]);
    if (L > 24) {
      const n = Math.ceil(L / 16);
      let from = start, startSolid = false;
      for (let s = 1; s <= n; s++) {
        const to = s === n ? end : [start[0] + (end[0] - start[0]) * s / n, start[1] + (end[1] - start[1]) * s / n, start[2] + (end[2] - start[2]) * s / n];
        const part = traceOnce(from, to, mins, maxs, mask);
        if (s === 1) startSolid = part.startSolid;
        if (part.allSolid && s === 1) return part;
        if (part.fraction < 1) {
          // The pieces are equal, so the fraction over the whole trace is exact.
          return { ...part, fraction: (s - 1 + part.fraction) / n, startSolid, allSolid: false };
        }
        from = to;
      }
      return { fraction: 1, end: end.slice(), normal: null, startSolid, allSolid: false, id: null, dynamic: false, brush: null };
    }
    return traceOnce(start, end, mins, maxs, mask);
  }

  function traceOnce(start, end, mins, maxs, mask) {
    const tr = { fraction: 1, end: end.slice(), normal: null, startSolid: false, allSolid: false, brush: null, id: null, dynamic: false };
    const alo = [0, 0, 0], ahi = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      alo[k] = Math.min(start[k], end[k]) + mins[k] - 0.01;
      ahi[k] = Math.max(start[k], end[k]) + maxs[k] + 0.01;
    }
    const list = query(alo, ahi, scratch);
    for (const b of list) {
      if (!(b.contents & mask)) continue;
      if (disabled.size && disabled.has(b.id)) continue;
      if (alo[1] > b.hi[1] || ahi[1] < b.lo[1]) continue;
      traceBrush(tr, b, start, end, mins, maxs);
      if (tr.allSolid) break;
    }
    if (tr.fraction < 1) for (let k = 0; k < 3; k++) tr.end[k] = start[k] + tr.fraction * (end[k] - start[k]);
    else if (tr.allSolid) for (let k = 0; k < 3; k++) tr.end[k] = start[k];
    if (tr.brush) { tr.id = tr.brush.id; tr.surf = tr.brush.surf; tr.dynamic = tr.brush.dynamic; }
    return tr;
  }

  /** Is the box at p inside anything? */
  const solidAt = (p, mins = ZERO, maxs = ZERO, mask = MASK_PLAYER) => trace(p, p, mins, maxs, mask).startSolid;

  /**
   * The ground straight down from (x, top, z) to `bottom`: { y, normal, id } or null.
   * What the arcade car's wheels stand on.
   */
  function groundAt(x, z, top, bottom = top - 50, mask = MASK_PLAYER) {
    const tr = trace([x, top, z], [x, bottom, z], ZERO, ZERO, mask);
    if (tr.fraction >= 1 || tr.startSolid || !tr.normal) return null;
    // A ray stops SURF_EPS short of the face, measured along the face normal.
    return { y: tr.end[1] - SURF_EPS / Math.max(0.2, tr.normal[1]), normal: tr.normal, id: tr.id, surf: tr.surf ?? null, dynamic: tr.dynamic };
  }

  /**
   * Replace the dynamic brushes: [{ id, shape, p, q }] -- e.g. the Physics
   * tab's moving crates, re-posed from Rapier each frame.
   */
  function setDynamic(list) {
    dynamic = [];
    for (const d of list) for (const b of brushesForShape(d.shape, d.p, d.q, { id: d.id, surf: d.surf ?? null, dynamic: true, contents: CONTENTS.BODY })) dynamic.push(b);
  }

  /** Switch a prim's brushes off (a destroyed target) or back on. */
  function setEnabled(id, on) { if (on) disabled.delete(id); else disabled.add(id); }

  return {
    trace, solidAt, groundAt, setDynamic, setEnabled,
    query: (a, b) => query(a, b, []).slice(),
    /** The dynamic brushes as posed now: [{ id, lo, hi }] (an explosion's reach test). */
    get dynamics() { return dynamic.map((b) => ({ id: b.id, lo: b.lo, hi: b.hi })); },
    bounds: { lo, hi },
    get stats() { return { brushes: brushes.length, sources: sources.length, built: sources.reduce((s, x) => s + x.built, 0), dynamic: dynamic.length }; },
  };
}

const ZERO = [0, 0, 0];

function overlaps(b, alo, ahi) {
  return !(alo[0] > b.hi[0] || ahi[0] < b.lo[0] || alo[2] > b.hi[2] || ahi[2] < b.lo[2]);
}

function traceBrush(tr, b, start, end, mins, maxs) {
  let enterFrac = -1, leaveFrac = 1, clip = null, startOut = false, getOut = false;
  for (const p of b.planes) {
    // The box corner that reaches farthest INTO the plane's half-space.
    const ox = p[0] < 0 ? maxs[0] : mins[0];
    const oy = p[1] < 0 ? maxs[1] : mins[1];
    const oz = p[2] < 0 ? maxs[2] : mins[2];
    const dist = p[3] - (ox * p[0] + oy * p[1] + oz * p[2]);
    const d1 = start[0] * p[0] + start[1] * p[1] + start[2] * p[2] - dist;
    const d2 = end[0] * p[0] + end[1] * p[1] + end[2] * p[2] - dist;
    if (d2 > 0) getOut = true;
    if (d1 > 0) startOut = true;
    // Completely in front of a face: no contact with this brush at all.
    if (d1 > 0 && (d2 >= SURF_EPS || d2 >= d1)) return;
    if (d1 <= 0 && d2 <= 0) continue;
    if (d1 > d2) {
      let f = (d1 - SURF_EPS) / (d1 - d2);
      if (f < 0) f = 0;
      if (f > enterFrac) { enterFrac = f; clip = p; }
    } else {
      let f = (d1 + SURF_EPS) / (d1 - d2);
      if (f > 1) f = 1;
      if (f < leaveFrac) leaveFrac = f;
    }
  }
  if (!startOut) {
    tr.startSolid = true;
    if (!getOut) { tr.allSolid = true; tr.fraction = 0; tr.brush = b; }
    return;
  }
  if (enterFrac < leaveFrac && enterFrac > -1 && enterFrac < tr.fraction) {
    tr.fraction = Math.max(0, enterFrac);
    tr.normal = [clip[0], clip[1], clip[2]];
    tr.brush = b;
  }
}
