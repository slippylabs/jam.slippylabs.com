// The mesh builder every asset generator writes through. Pure: no three.js.
//
// Output is the same shape geom.js uses -- { positions, normals, colors,
// parts: [{ start, count, centroid }] } in flat, non-indexed Float32Arrays --
// so the audit, the raycaster, the renderer and the collider all read assets
// exactly as they read primitives. Colours are LINEAR (three reads vertex
// colours as linear); pass sRGB hex and the builder converts once.
//
// Winding: counter-clockwise seen from outside, like everything else. A part
// declares its centroid so the audit can check every triangle faces away from
// it; `open: true` on the result marks shapes that are not closed solids
// (leaf cards), which skips the closedness checks, not the winding ones.

import { sub, cross, norm, add, qrot, qFromEulerDeg } from '../vec.js';
import { parseHex, srgbToLinear } from '../color.js';

const linCache = new Map();
/** sRGB hex -> linear [r, g, b], cached. */
export function lin(hex) {
  let c = linCache.get(hex);
  if (!c) { c = parseHex(hex).map(srgbToLinear); linCache.set(hex, c); }
  return c;
}

export function meshBuilder() {
  const P = [], N = [], C = [], parts = [];
  const parts2 = parts;
  let partStart = 0;
  let colour = [0.8, 0.8, 0.8];
  const api = {
    /** Set the colour for the triangles that follow (sRGB hex or linear triple). */
    color(c) { colour = typeof c === 'string' ? lin(c) : c; return api; },
    tri(a, b, c, na, nb, nc) {
      P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      if (!na) {
        const n = norm(cross(sub(b, a), sub(c, a)));
        na = nb = nc = n;
      }
      N.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], (nc || na)[0], (nc || na)[1], (nc || na)[2]);
      for (let k = 0; k < 3; k++) C.push(colour[0], colour[1], colour[2]);
      return api;
    },
    quad(a, b, c, d) { api.tri(a, b, c); api.tri(a, c, d); return api; },
    endPart(centroid) {
      const count = P.length / 9 - partStart;
      if (count > 0) parts.push({ start: partStart, count, centroid });
      partStart += count;
      return api;
    },
    get triangles() { return P.length / 9; },
    /**
     * Copy another geom in, transformed by { p, q (or euler degrees e), s }.
     * Each of its parts stays a part (centroids transformed with it). A
     * NEGATIVE scale would mirror and flip winding, so it re-orders vertices.
     */
    merge(g, { p = [0, 0, 0], q = null, e = null, s = 1, color = null } = {}) {
      const rq = q || (e ? qFromEulerDeg(e) : [0, 0, 0, 1]);
      const sv = Array.isArray(s) ? s : [s, s, s];
      const flip = sv[0] * sv[1] * sv[2] < 0;
      const T = (x, y, z) => add(p, qrot(rq, [x * sv[0], y * sv[1], z * sv[2]]));
      // Normals transform by the inverse transpose; for a diagonal scale that is 1/s.
      const TN = (x, y, z) => norm(qrot(rq, [x / sv[0], y / sv[1], z / sv[2]]));
      const colourOf = color ? (typeof color === 'string' ? lin(color) : color) : null;
      const GP = g.positions, GN = g.normals, GC = g.colors;
      // A closed solid (lathe, sweep, extrusion, rock) merges as ONE part
      // flagged solid, whatever its internal parts were: its bands are not
      // closed on their own, and it may be concave, so the audit must check it
      // whole, by ray parity, not band by band against a centroid.
      const parts = g.solid ? [{ start: 0, count: GP.length / 9, centroid: g.parts[0]?.centroid || [0, 0, 0], solid: true }] : g.parts;
      for (const part of parts) {
        for (let t = part.start; t < part.start + part.count; t++) {
          const i = t * 9;
          const vs = [0, 3, 6].map((o) => T(GP[i + o], GP[i + o + 1], GP[i + o + 2]));
          const ns = [0, 3, 6].map((o) => TN(GN[i + o], GN[i + o + 1], GN[i + o + 2]));
          const cs = [0, 3, 6].map((o) => colourOf || (GC ? [GC[i + o], GC[i + o + 1], GC[i + o + 2]] : colour));
          const order = flip ? [0, 2, 1] : [0, 1, 2];
          for (const k of order) {
            P.push(...vs[k]); N.push(...ns[k]); C.push(...cs[k]);
          }
        }
        api.endPart(T(...part.centroid));
        if (part.solid) parts2[parts2.length - 1].solid = true;
      }
      return api;
    },
    done(extra = {}) {
      return { positions: new Float32Array(P), normals: new Float32Array(N), colors: new Float32Array(C), parts, ...extra };
    },
  };
  return api;
}

/** An axis-aligned box of half-extents h centred at c, as one part. */
export function boxInto(b, h, c = [0, 0, 0]) {
  const [x0, x1] = [c[0] - h[0], c[0] + h[0]];
  const [y0, y1] = [c[1] - h[1], c[1] + h[1]];
  const [z0, z1] = [c[2] - h[2], c[2] + h[2]];
  b.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
  b.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
  b.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
  b.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  b.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  b.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
  b.endPart(c);
  return b;
}

/** A standalone box geom (for merging with a transform). */
export const boxGeom = (h, colour = '#cccccc') => boxInto(meshBuilder().color(colour), h).done();

/** Axis-aligned bounds of a geom. */
export function boundsOf(g) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const P = g.positions;
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { if (P[i + k] < lo[k]) lo[k] = P[i + k]; if (P[i + k] > hi[k]) hi[k] = P[i + k]; }
  return P.length ? { min: lo, max: hi } : { min: [0, 0, 0], max: [0, 0, 0] };
}

/**
 * Directed-edge pairing per part: 0 means every part is a closed, consistently
 * wound surface. (T-junctions -- voxels' greedy quads -- are closed but do not
 * pair; the voxel oracle checks area and volume instead.)
 */
export function unpairedEdges(g) {
  const P = g.positions, key = (i) => `${Math.round(P[i] * 1e5)},${Math.round(P[i + 1] * 1e5)},${Math.round(P[i + 2] * 1e5)}`;
  let bad = 0;
  for (const part of g.parts) {
    const dir = new Map();
    for (let t = part.start; t < part.start + part.count; t++) {
      const v = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)];
      if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;      // degenerate: contributes nothing
      for (let k = 0; k < 3; k++) { const e = `${v[k]}>${v[(k + 1) % 3]}`; dir.set(e, (dir.get(e) || 0) + 1); }
    }
    for (const [e, n] of dir) { const [a, b] = e.split('>'); if (n !== 1 || dir.get(`${b}>${a}`) !== 1) bad++; }
  }
  return bad;
}

/**
 * Open edges of a surface judged GEOMETRICALLY: each triangle edge is split at
 * every vertex lying on it (a T-junction, which greedy voxel meshing makes by
 * design -- a long quad's edge meets two short ones), and the surface is
 * closed iff every directed sub-edge a->b is matched by as many b->a. Balanced
 * counts also accept the non-manifold edge where two voxels touch diagonally.
 * `unpairedEdges` above is the strict, per-part, vertex-to-vertex test.
 */
export function openEdges(g, parts = [{ start: 0, count: g.positions.length / 9 }]) {
  const P = g.positions, Q = 1e5;
  const ids = new Map(), V = [];
  const vid = (i) => {
    const k = `${Math.round(P[i] * Q)},${Math.round(P[i + 1] * Q)},${Math.round(P[i + 2] * Q)}`;
    let id = ids.get(k);
    if (id === undefined) { id = V.length; ids.set(k, id); V.push([P[i], P[i + 1], P[i + 2]]); }
    return id;
  };
  let bad = 0;
  for (const part of parts) {
    const edges = [];
    for (let t = part.start; t < part.start + part.count; t++) {
      const v = [vid(t * 9), vid(t * 9 + 3), vid(t * 9 + 6)];
      if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
      for (let k = 0; k < 3; k++) edges.push([v[k], v[(k + 1) % 3]]);
    }
    // Vertices of this part in a hash grid, for "which vertices lie on this edge".
    const used = [...new Set(edges.flat())];
    let ext = 0;
    for (const [a, b] of edges) ext += Math.hypot(V[b][0] - V[a][0], V[b][1] - V[a][1], V[b][2] - V[a][2]);
    const cell = Math.max(1e-6, (ext / Math.max(1, edges.length)) * 2), grid = new Map(), ck = (x, y, z) => `${x},${y},${z}`;
    for (const u of used) { const k = ck(...V[u].map((c) => Math.floor(c / cell))); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(u); }
    const count = new Map(), bump = (a, b) => { const k = `${a}>${b}`; count.set(k, (count.get(k) || 0) + 1); };
    for (const [a, b] of edges) {
      const A = V[a], B = V[b], d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const lo = [0, 1, 2].map((k) => Math.floor(Math.min(A[k], B[k]) / cell)), hi = [0, 1, 2].map((k) => Math.floor(Math.max(A[k], B[k]) / cell));
      const on = [];
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        for (const u of grid.get(ck(x, y, z)) || []) {
          if (u === a || u === b) continue;
          const w = [V[u][0] - A[0], V[u][1] - A[1], V[u][2] - A[2]], t = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / L2;
          if (t <= 1e-9 || t >= 1 - 1e-9) continue;
          const off = Math.hypot(w[0] - d[0] * t, w[1] - d[1] * t, w[2] - d[2] * t);
          if (off < 1e-6) on.push([t, u]);
        }
      }
      on.sort((p, q) => p[0] - q[0]);
      let prev = a;
      for (const [, u] of on) { bump(prev, u); prev = u; }
      bump(prev, b);
    }
    for (const [k, n] of count) { const [a, b] = k.split('>'); if ((count.get(`${b}>${a}`) || 0) !== n) bad++; }
  }
  return bad;
}

/**
 * The one honest closedness rule. A generator that promises a solid (`solid`)
 * is judged as ONE surface, T-junctions allowed; anything else part by part.
 * Returns the number of open (sub-)edges: 0 is closed.
 */
export function openEdgeCount(g) {
  return g.solid ? openEdges(g) : openEdges(g, g.parts);
}

/** Signed volume by the divergence theorem (positive iff outward). */
export function volumeOf(g) {
  const P = g.positions;
  let v = 0;
  for (let i = 0; i < P.length; i += 9) {
    v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  }
  return v / 6;
}

/** Surface area. */
export function areaOf(g) {
  const P = g.positions;
  let a = 0;
  for (let i = 0; i < P.length; i += 9) {
    const u = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]], w = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]];
    const c = cross(u, w);
    a += Math.hypot(c[0], c[1], c[2]) / 2;
  }
  return a;
}
