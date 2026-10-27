// Pure ray casting against a compiled scene -- no Rapier, no three.
//
// Used where a query has to happen at COMPILE time (scatter placement,
// buildings sitting on terrain, nav baking) or somewhere without a physics
// world. It intersects the very triangles geom.js hands the renderer, so an
// object placed "on the ground" is on the ground you see. Terrain is looked up
// on its grid with the collider's own triangle split.
//
// tools/raycast.mjs checks it against Rapier on every template.

import { geometryFor } from './geom.js';
import { terrainHeightAt } from './terrain.js';
import { qrot, qconj, sub, cross, dot, norm } from './vec.js';

const geomCache = new WeakMap();
function trisOf(prim) {
  let g = geomCache.get(prim);
  if (!g) { g = geometryFor(prim); geomCache.set(prim, g); }
  return g;
}

// A vertical ray against a big mesh (a road a kilometre long, a building)
// tests only the triangles whose XZ footprint covers its column, from a grid
// built once per geometry in the prim's LOCAL frame. Scatter placement and the
// nav bake fire thousands of these; without it each one walked every triangle.
const GRID = 2;
const triGrids = new WeakMap();
function triGrid(g) {
  let G = triGrids.get(g);
  if (G) return G;
  G = new Map();
  const P = g.positions;
  for (let i = 0; i < P.length; i += 9) {
    const x0 = Math.min(P[i], P[i + 3], P[i + 6]), x1 = Math.max(P[i], P[i + 3], P[i + 6]);
    const z0 = Math.min(P[i + 2], P[i + 5], P[i + 8]), z1 = Math.max(P[i + 2], P[i + 5], P[i + 8]);
    for (let a = Math.floor(x0 / GRID); a <= Math.floor(x1 / GRID); a++) {
      for (let b = Math.floor(z0 / GRID); b <= Math.floor(z1 / GRID); b++) {
        const k = `${a},${b}`;
        let list = G.get(k);
        if (!list) G.set(k, list = []);
        list.push(i);
      }
    }
  }
  triGrids.set(g, G);
  return G;
}

/** Möller-Trumbore; returns t or -1. Two-sided, because a ray from inside a box must still find its roof. */
function rayTri(o, d, P, i) {
  const ax = P[i], ay = P[i + 1], az = P[i + 2];
  const e1 = [P[i + 3] - ax, P[i + 4] - ay, P[i + 5] - az];
  const e2 = [P[i + 6] - ax, P[i + 7] - ay, P[i + 8] - az];
  const p = cross(d, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det;
  const s = [o[0] - ax, o[1] - ay, o[2] - az];
  const u = dot(s, p) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return -1;
  const q = cross(s, e1);
  const v = dot(d, q) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
  const t = dot(e2, q) * inv;
  return t > 1e-9 ? t : -1;
}

/**
 * First hit of a ray (world space). Returns { t, point, normal, id } or null.
 * `filter(prim)` may exclude prims (scatter instances exclude themselves).
 */
// A lazily built XZ bucket index per compiled scene. Vertical rays -- all of
// scatter placement and nav baking -- only test the prims whose footprint
// covers their column instead of every prim in the scene (5.3 s -> well under
// a second for the open-world nav bake).
const indexCache = new WeakMap();
const CELL = 4;
function columnIndex(compiled) {
  // Keyed on the array AND its length: compile builds this index while placing
  // scatter, then appends the instance colliders to the same array -- a stale
  // index silently could not see a single rock.
  const cached = indexCache.get(compiled.prims);
  if (cached && cached.len === compiled.prims.length) return cached.ix;
  const ix = new Map();
  for (const prim of compiled.prims) {
    const A = prim.aabb;
    for (let i = Math.floor(A.min[0] / CELL); i <= Math.floor(A.max[0] / CELL); i++) {
      for (let j = Math.floor(A.min[2] / CELL); j <= Math.floor(A.max[2] / CELL); j++) {
        const k = `${i},${j}`;
        if (!ix.has(k)) ix.set(k, []);
        ix.get(k).push(prim);
      }
    }
  }
  indexCache.set(compiled.prims, { len: compiled.prims.length, ix });
  return ix;
}

export function raycast(compiled, origin, dir, { maxT = Infinity, filter = null } = {}) {
  const d = norm(dir);
  let best = null;
  const vertical = Math.abs(d[0]) < 1e-9 && Math.abs(d[2]) < 1e-9;
  const candidates = vertical ? (columnIndex(compiled).get(`${Math.floor(origin[0] / CELL)},${Math.floor(origin[2] / CELL)}`) || []) : compiled.prims;
  for (const prim of candidates) {
    if (prim.render === false && !prim.collider) continue;
    if (filter && !filter(prim)) continue;
    // Slab test against the world AABB first.
    const A = prim.aabb;
    let t0 = 0, t1 = maxT;
    let miss = false;
    for (let k = 0; k < 3 && !miss; k++) {
      if (Math.abs(d[k]) < 1e-12) { if (origin[k] < A.min[k] - 1e-6 || origin[k] > A.max[k] + 1e-6) miss = true; continue; }
      let a = (A.min[k] - 1e-6 - origin[k]) / d[k], b = (A.max[k] + 1e-6 - origin[k]) / d[k];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
      if (t0 > t1) miss = true;
    }
    if (miss || (best && t0 > best.t)) continue;
    const iq = qconj(prim.q);
    const lo = qrot(iq, sub(origin, prim.p)), ld = qrot(iq, d);
    let hit = null;
    if (prim.type === 'terrain' && Math.abs(ld[0]) < 1e-9 && Math.abs(ld[2]) < 1e-9) {
      // A vertical ray on terrain, up or down: read the grid, not 18k triangles.
      // The compiled shape already holds the heights; looking them up by params
      // would stringify the whole grid for a cache key on every ray.
      const p = prim.params, h = prim.shape.heights;
      const y = terrainHeightAt(h, p.res, p.size, lo[0], lo[2]);
      if (y !== null) {
        const t = ld[1] < 0 ? lo[1] - y : y - lo[1];
        if (t > 1e-9) hit = { t, n: terrainNormal(h, p, lo[0], lo[2]) };
      }
    } else {
      const g = trisOf(prim);
      if (!g) continue;
      const P = g.positions;
      const test = (i) => {
        const t = rayTri(lo, ld, P, i);
        if (t > 0 && (!hit || t < hit.t)) {
          hit = { t, n: norm(cross([P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]], [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]])) };
        }
      };
      if (P.length > 9 * 64 && Math.abs(ld[0]) < 1e-9 && Math.abs(ld[2]) < 1e-9) {
        for (const i of triGrid(g).get(`${Math.floor(lo[0] / GRID)},${Math.floor(lo[2] / GRID)}`) || []) test(i);
      } else {
        for (let i = 0; i < P.length; i += 9) test(i);
      }
      if (hit && dot(hit.n, ld) > 0) hit.n = hit.n.map((v) => -v);   // face the ray
    }
    if (hit && hit.t <= maxT && (!best || hit.t < best.t)) {
      best = { t: hit.t, id: prim.id, normal: qrot(prim.q, hit.n) };
    }
  }
  if (!best) return null;
  best.point = [origin[0] + d[0] * best.t, origin[1] + d[1] * best.t, origin[2] + d[2] * best.t];
  return best;
}

/**
 * The normal of the terrain TRIANGLE under (x, z) -- the face Rapier and the
 * character controller actually stand on. A smoothed (vertex-averaged) normal
 * reads gentler than the face on a ridge, which let pines onto 30-degree
 * slopes that a slope filter of 28 should have rejected.
 */
function terrainNormal(h, p, x, z) {
  const { res, size } = p;
  const dx = size[0] / (res - 1), dz = size[1] / (res - 1);
  const fx = Math.max(0, Math.min(res - 1 - 1e-9, (x + size[0] / 2) / dx)), fz = Math.max(0, Math.min(res - 1 - 1e-9, (z + size[1] / 2) / dz));
  const ix = Math.min(res - 2, Math.floor(fx)), iz = Math.min(res - 2, Math.floor(fz));
  const u = fx - ix, v = fz - iz;
  const H = (i, j) => h[i * res + j];
  if (u + v <= 1) {
    const h00 = H(ix, iz), h10 = H(ix + 1, iz), h01 = H(ix, iz + 1);
    return norm([-(h10 - h00) / dx, 1, -(h01 - h00) / dz]);
  }
  const h11 = H(ix + 1, iz + 1), h01 = H(ix, iz + 1), h10 = H(ix + 1, iz);
  return norm([-(h11 - h01) / dx, 1, -(h11 - h10) / dz]);
}

/** The ground straight down from (x, fromY, z): { y, normal, id } or null. */
export function dropY(compiled, x, z, { fromY = null, filter = null } = {}) {
  const top = fromY ?? compiled.bounds.max[1] + 10;
  const h = raycast(compiled, [x, top, z], [0, -1, 0], { filter });
  return h ? { y: h.point[1], normal: h.normal, id: h.id } : null;
}
