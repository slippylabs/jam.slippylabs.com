// LODs by vertex clustering: snap vertices to a grid of `cell`-sized boxes,
// replace each box's vertices by their average, drop triangles that collapse.
//
// Crude next to quadric simplification, but it has a guarantee worth more to
// a game than elegance: every output vertex is the average of original
// vertices in one cell, so it lies within one cell diagonal of the original
// surface -- the error is bounded by a number you chose. tools/decimate.mjs
// measures it. Colours are averaged; normals become flat (it is an LOD).

import { meshBuilder } from './mesh.js';

export function decimate(g, cell) {
  if (!(cell > 0)) return g;
  const P = g.positions, C = g.colors;
  const key = (i) => `${Math.floor(P[i] / cell)},${Math.floor(P[i + 1] / cell)},${Math.floor(P[i + 2] / cell)}`;
  const acc = new Map();
  for (let i = 0; i < P.length; i += 3) {
    const k = key(i);
    let a = acc.get(k);
    if (!a) { a = { p: [0, 0, 0], c: [0, 0, 0], n: 0 }; acc.set(k, a); }
    a.p[0] += P[i]; a.p[1] += P[i + 1]; a.p[2] += P[i + 2];
    if (C) { a.c[0] += C[i]; a.c[1] += C[i + 1]; a.c[2] += C[i + 2]; }
    a.n++;
  }
  const rep = new Map();
  for (const [k, a] of acc) rep.set(k, { p: a.p.map((v) => v / a.n), c: a.c.map((v) => v / a.n) });
  const b = meshBuilder();
  const seen = new Set();
  for (let i = 0; i < P.length; i += 9) {
    const ks = [key(i), key(i + 3), key(i + 6)];
    if (ks[0] === ks[1] || ks[1] === ks[2] || ks[0] === ks[2]) continue;      // collapsed
    // Drop exact duplicates: key by the cells in winding order, rotated to start
    // at the smallest -- the same triangle whichever corner it was written from.
    // (Sorted keys plus an "ks[0] < ks[1]" bit was not rotation-invariant and let
    // up to 43 duplicates through on the oak's far LOD.)
    const s0 = ks.indexOf(ks.reduce((m, k) => (k < m ? k : m))), tk = `${ks[s0]}|${ks[(s0 + 1) % 3]}|${ks[(s0 + 2) % 3]}`;
    if (seen.has(tk)) continue;
    seen.add(tk);
    const r = ks.map((k) => rep.get(k));
    b.color([(r[0].c[0] + r[1].c[0] + r[2].c[0]) / 3, (r[0].c[1] + r[1].c[1] + r[2].c[1]) / 3, (r[0].c[2] + r[1].c[2] + r[2].c[2]) / 3]);
    b.tri(r[0].p, r[1].p, r[2].p);
  }
  b.endPart([0, 0, 0]);
  return b.done({ lod: true, cell });
}

/** Two LODs, clustering at 1/16 and 1/7 of the asset's largest dimension (finer cells did nothing to low-poly props). */
export function lods(g) {
  const P = g.positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i + k]); hi[k] = Math.max(hi[k], P[i + k]); }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6);
  // The two grids are not nested, so a coarser cell can KEEP more triangles
  // (the ladder went 192 -> 36 -> 42). A LOD never bigger than the one before.
  const out = [g];
  for (const cell of [size / 16, size / 7]) {
    const d = decimate(g, cell), prev = out[out.length - 1];
    out.push(d.positions.length <= prev.positions.length ? d : prev);
  }
  return out;
}
