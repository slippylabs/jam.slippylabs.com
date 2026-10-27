// Polygon triangulation by ear clipping, with holes.
//
//   triangulate(outer, holes) -> [[a, b, c], ...]  indices into the returned `points`
//
// Holes are joined to the outer ring by BRIDGES: the rightmost vertex of each
// hole (rightmost hole first) is connected to a mutually visible outer vertex,
// found by casting a ray to +x and picking the edge endpoint, or -- if a reflex
// vertex lies inside the candidate triangle -- the reflex vertex with the
// smallest angle to the ray (Eberly's method). The joined ring is then clipped
// ear by ear. O(n^2), which is fine for the few hundred points a sign has.
//
// The oracle (tools/extrude.mjs) checks that the triangles' area equals the
// polygon's area minus its holes', exactly, on random shapes -- the failure
// mode of a triangulator is to drop or double-cover a sliver, and area catches it.

export const signedArea = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
};

const cross3 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function pointInTri(p, a, b, c) {
  const d1 = cross3(a, b, p), d2 = cross3(b, c, p), d3 = cross3(c, a, p);
  const neg = d1 < -1e-12 || d2 < -1e-12 || d3 < -1e-12, pos = d1 > 1e-12 || d2 > 1e-12 || d3 > 1e-12;
  return !(neg && pos);
}

/** Join holes into the outer ring; returns a single ring of point indices into `pts`. */
function bridgeHoles(pts, outerIdx, holesIdx) {
  let ring = outerIdx.slice();
  const holes = holesIdx.map((h) => {
    let m = 0;
    for (let k = 1; k < h.length; k++) if (pts[h[k]][0] > pts[h[m]][0]) m = k;
    return { h, m, x: pts[h[m]][0] };
  }).sort((a, b) => b.x - a.x);
  for (const { h, m } of holes) {
    const M = pts[h[m]];
    // Ray to +x: nearest intersection with a ring edge.
    let best = null, bestX = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = pts[ring[i]], b = pts[ring[(i + 1) % ring.length]];
      if ((a[1] > M[1]) === (b[1] > M[1])) continue;
      const x = a[0] + ((M[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (x >= M[0] - 1e-12 && x < bestX) { bestX = x; best = i; }
    }
    if (best === null) throw new Error('hole outside the outer ring');
    const a = ring[best], b = ring[(best + 1) % ring.length];
    let pi = pts[a][0] > pts[b][0] ? best : (best + 1) % ring.length;
    const I = [bestX, M[1]], P = pts[ring[pi]];
    // Any reflex ring vertex inside triangle (M, I, P) blocks the view; take the one closest in angle.
    // When the ray hits P itself (I == P) the triangle is degenerate and would
    // "contain" every point on the ray's line -- including ones BEHIND M, which
    // once bridged a hole straight through itself. P is visible then; no search.
    const direct = Math.abs(I[0] - P[0]) < 1e-12 && Math.abs(I[1] - P[1]) < 1e-12;
    let angleBest = Infinity;
    for (let k = 0; k < ring.length && !direct; k++) {
      const v = pts[ring[k]];
      if (ring[k] === ring[pi] || v[0] < M[0]) continue;
      const prev = pts[ring[(k - 1 + ring.length) % ring.length]], next = pts[ring[(k + 1) % ring.length]];
      const reflex = cross3(prev, v, next) <= 0;
      if (!reflex || !pointInTri(v, M, I, P)) continue;
      const ang = Math.abs(Math.atan2(v[1] - M[1], v[0] - M[0]));
      if (ang < angleBest || (ang === angleBest && v[0] < pts[ring[pi]][0])) { angleBest = ang; pi = k; }
    }
    // Splice: ... P, hole from m round to m, M again, P again, ...
    const loop = [];
    for (let k = 0; k <= h.length; k++) loop.push(h[(m + k) % h.length]);
    ring = [...ring.slice(0, pi + 1), ...loop, ring[pi], ...ring.slice(pi + 1)];
  }
  return ring;
}

/**
 * Triangulate. `outer` counter-clockwise (it is re-oriented if not); holes
 * clockwise (likewise). Returns { points, triangles } -- triangles CCW.
 */
export function triangulate(outer, holes = []) {
  const o = signedArea(outer) < 0 ? outer.slice().reverse() : outer.slice();
  const hs = holes.map((h) => (signedArea(h) > 0 ? h.slice().reverse() : h.slice()));
  const points = [...o, ...hs.flat()];
  let off = o.length;
  const holesIdx = hs.map((h) => { const idx = h.map((_, i) => off + i); off += h.length; return idx; });
  const ring = bridgeHoles(points, o.map((_, i) => i), holesIdx);
  const tris = [];
  const V = ring.slice();
  let guard = 0;
  while (V.length > 3 && guard++ < 100000) {
    let clipped = false;
    for (let i = 0; i < V.length; i++) {
      const ia = V[(i - 1 + V.length) % V.length], ib = V[i], ic = V[(i + 1) % V.length];
      const a = points[ia], b = points[ib], c = points[ic];
      if (cross3(a, b, c) <= 1e-14) continue;              // reflex or degenerate: not an ear
      let inside = false;
      for (const j of V) {
        if (j === ia || j === ib || j === ic) continue;
        const p = points[j];
        // Bridge duplicates share coordinates with the ear's own corners; they do not block it.
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (pointInTri(p, a, b, c)) { inside = true; break; }
      }
      if (inside) continue;
      tris.push([ia, ib, ic]);
      V.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Only collinear/degenerate corners are left: drop the flattest one.
      let k = 0, best = Infinity;
      for (let i = 0; i < V.length; i++) {
        const c = Math.abs(cross3(points[V[(i - 1 + V.length) % V.length]], points[V[i]], points[V[(i + 1) % V.length]]));
        if (c < best) { best = c; k = i; }
      }
      V.splice(k, 1);
    }
  }
  if (V.length === 3 && cross3(points[V[0]], points[V[1]], points[V[2]]) > 1e-14) tris.push([V[0], V[1], V[2]]);
  return { points, triangles: tris };
}

// ---- shape presets (unit-ish sizes, counter-clockwise) -------------------------

export function starShape(points = 5, outerR = 1, innerR = 0.45) {
  const out = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? innerR : outerR, a = Math.PI / 2 + (i * Math.PI) / points;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}
export function circleShape(r = 1, n = 32) {
  return Array.from({ length: n }, (_, i) => [Math.cos((i * 2 * Math.PI) / n) * r, Math.sin((i * 2 * Math.PI) / n) * r]);
}
export function gearShape(teeth = 12, r = 1, depth = 0.18) {
  const out = [];
  for (let i = 0; i < teeth; i++) {
    const a0 = (i * 2 * Math.PI) / teeth, step = (2 * Math.PI) / teeth;
    for (const [f, rr] of [[0, r - depth], [0.2, r], [0.5, r], [0.7, r - depth]]) out.push([Math.cos(a0 + f * step) * rr, Math.sin(a0 + f * step) * rr]);
  }
  return out;
}
export const arrowShape = () => [[-1, -0.25], [0.2, -0.25], [0.2, -0.6], [1, 0], [0.2, 0.6], [0.2, 0.25], [-1, 0.25]];
export const shieldShape = () => [[-0.8, 0.9], [0.8, 0.9], [0.8, 0.1], [0.55, -0.45], [0, -0.95], [-0.55, -0.45], [-0.8, 0.1]];
export const heartShape = () => {
  const out = [];
  for (let i = 0; i < 40; i++) {
    const t = (i / 40) * 2 * Math.PI;
    out.push([16 * Math.sin(t) ** 3 / 17, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17]);
  }
  return out;
};
