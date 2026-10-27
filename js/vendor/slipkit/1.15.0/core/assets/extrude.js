// Extrude: a 2D shape (with holes) pushed out along Z -- signs, gears, stars,
// shields, plaques, keys, cut-out letters. Optional bevel on both faces.
//
//   params: { shape: [[x, y], ...], holes: [[[x, y], ...]], depth, bevel, scale, color, sideColor }
//
// Faces come from triangulate.js; the side walls follow every ring (outer and
// holes). With a bevel the side becomes three bands: the face ring inset by
// `bevel` along each vertex's miter, out to the full ring, straight across,
// and back in -- a chamfer. The shape stands up in XY with its base at y = 0,
// centred in X and Z, so it can be placed on the ground like any asset.

import { meshBuilder, lin } from './mesh.js';
import { triangulate, signedArea, starShape, gearShape, arrowShape, shieldShape, heartShape, circleShape } from './triangulate.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const ring = (r) => (Array.isArray(r) ? r.filter((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite)) : []);

export function normalizeExtrude(p = {}) {
  let shape = ring(p.shape);
  if (shape.length < 3) shape = starShape();
  const holes = (Array.isArray(p.holes) ? p.holes : []).map(ring).filter((h) => h.length >= 3).slice(0, 32);
  return {
    shape, holes,
    depth: num(p.depth, 0.2, 0.001, 20), bevel: num(p.bevel, 0, 0, 1), scale: num(p.scale, 1, 0.01, 100),
    color: typeof p.color === 'string' ? p.color : '#d8b04a', sideColor: typeof p.sideColor === 'string' ? p.sideColor : (typeof p.color === 'string' ? p.color : '#b08a2a'),
  };
}

/** Inset a ring by d along each vertex's miter (d > 0 moves inward for a CCW ring). */
function inset(r, d) {
  const n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = r[(i - 1 + n) % n], b = r[i], c = r[(i + 1) % n];
    const e1 = [b[0] - a[0], b[1] - a[1]], e2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    const n1 = [-e1[1] / l1, e1[0] / l1], n2 = [-e2[1] / l2, e2[0] / l2];     // inward normals of a CCW ring
    const m = [n1[0] + n2[0], n1[1] + n2[1]], ml = Math.hypot(...m) || 1;
    const cos = Math.max(0.3, (m[0] * n1[0] + m[1] * n1[1]) / ml);           // clamp the miter on sharp spikes
    out.push([b[0] + (m[0] / ml) * (d / cos), b[1] + (m[1] / ml) * (d / cos)]);
  }
  return out;
}

export function extrudeGeom(params) {
  const p = normalizeExtrude(params);
  const s = p.scale;
  // Orientation: outer CCW, holes CW (in XY seen from +Z).
  const outer = (signedArea(p.shape) < 0 ? p.shape.slice().reverse() : p.shape).map(([x, y]) => [x * s, y * s]);
  const holes = p.holes.map((h) => (signedArea(h) > 0 ? h.slice().reverse() : h).map(([x, y]) => [x * s, y * s]));
  // Base at y = 0, centred in x.
  let minY = Infinity, minX = Infinity, maxX = -Infinity;
  for (const [x, y] of outer) { minY = Math.min(minY, y); minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
  const ox = -(minX + maxX) / 2, oy = -minY;
  const shift = (r) => r.map(([x, y]) => [x + ox, y + oy]);
  // When bevelling, drop outline points closer together than 1.5 bevels: at a
  // cusp (the heart's point and cleft) points bunch up millimetres apart and
  // their inset copies cross over each other even though every edge still
  // points the right way -- walls through walls, faces inside out.
  const thin = (r, gap) => {
    if (!(gap > 0)) return r;
    const out = [r[0]];
    for (let i = 1; i < r.length; i++) {
      const q = out[out.length - 1];
      if (Math.hypot(r[i][0] - q[0], r[i][1] - q[1]) >= gap) out.push(r[i]);
    }
    while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < gap) out.pop();
    return out.length >= 3 ? out : r;
  };
  const gap = p.bevel > 0 ? 1.5 * Math.min(p.bevel, p.depth / 2) : 0;
  const O = thin(shift(outer), gap), Hs = holes.map((h) => thin(shift(h), gap));
  // A bevel wider than a shape's narrowest feature folds the inset ring over
  // itself at sharp notches (the heart's cleft came out with inside-out faces).
  // Halve it until every inset edge still runs the way its original did and no
  // ring flips orientation; give up to no bevel rather than ship a fold.
  const crosses = (q) => {
    // Any two non-adjacent edges intersecting: the inset ring folded over itself
    // (the heart's cleft does this with no edge reversing and no area flip).
    const n = q.length, o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = q[i], b = q[(i + 1) % n], c = q[j], d = q[(j + 1) % n];
      if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true;
    }
    return false;
  };
  const clean = (bv) => [O, ...Hs].every((r) => {
    const q = inset(r, bv);
    if (Math.sign(signedArea(q)) !== Math.sign(signedArea(r))) return false;
    if (crosses(q)) return false;
    for (let i = 0; i < r.length; i++) {
      const e = [r[(i + 1) % r.length][0] - r[i][0], r[(i + 1) % r.length][1] - r[i][1]];
      const f = [q[(i + 1) % q.length][0] - q[i][0], q[(i + 1) % q.length][1] - q[i][1]];
      if (e[0] * f[0] + e[1] * f[1] <= 0) return false;
    }
    return true;
  });
  let bev = Math.min(p.bevel, p.depth / 2 - 1e-4);
  for (let k = 0; k < 8 && bev > 0 && !clean(bev); k++) bev /= 2;
  if (bev > 0 && !clean(bev)) bev = 0;
  const z0 = -p.depth / 2, z1 = p.depth / 2;
  const b = meshBuilder();

  // Faces: the (possibly inset) shape at both ends. For holes, "inset" means
  // growing the hole -- a CW ring's miter points outward -- which inset() gets
  // right by the same formula.
  const faceO = bev ? inset(O, bev) : O, faceH = bev ? Hs.map((h) => inset(h, bev)) : Hs;
  const tr = triangulate(faceO, faceH);
  b.color(p.color);
  for (const [i, j, k] of tr.triangles) {
    const A = tr.points[i], B = tr.points[j], C = tr.points[k];
    b.tri([A[0], A[1], z1], [B[0], B[1], z1], [C[0], C[1], z1]);         // front, +Z
    b.tri([A[0], A[1], z0], [C[0], C[1], z0], [B[0], B[1], z0]);         // back, -Z
  }
  // Sides.
  b.color(p.sideColor);
  const wall = (ra, za, rb, zb) => {
    for (let i = 0; i < ra.length; i++) {
      const a0 = ra[i], a1 = ra[(i + 1) % ra.length], b0 = rb[i], b1 = rb[(i + 1) % rb.length];
      // Ring order is CCW for the outer (outward = right of travel) and CW for holes
      // (outward from the solid = into the hole) -- one winding rule serves both.
      b.quad([a0[0], a0[1], za], [a1[0], a1[1], za], [b1[0], b1[1], zb], [b0[0], b0[1], zb]);
    }
  };
  for (const [full, face] of [[O, faceO], ...Hs.map((h, i) => [h, faceH[i]])]) {
    if (bev) {
      wall(face, z0, full, z0 + bev);
      wall(full, z0 + bev, full, z1 - bev);
      wall(full, z1 - bev, face, z1);
    } else wall(full, z0, full, z1);
  }
  // Part centre: any point inside the solid. The centroid of the first
  // triangle of the face triangulation is inside the shape by construction.
  const t0 = tr.triangles[0];
  const c = t0 ? [0, 1, 2].map((k) => (tr.points[t0[0]][k] ?? 0) / 3 + (tr.points[t0[1]][k] ?? 0) / 3 + (tr.points[t0[2]][k] ?? 0) / 3) : [0, 0];
  b.endPart([c[0], c[1], 0]);
  return b.done({ solid: true });
}

/** Exact volume without bevel: shape area minus holes, times depth. */
export function extrudeVolume(params) {
  const p = normalizeExtrude(params);
  return (Math.abs(signedArea(p.shape)) - p.holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0)) * p.scale * p.scale * p.depth;
}

const ring4 = (r) => circleShape(r, 20);
export const EXTRUDE_PRESETS = {
  star: { shape: starShape(5, 0.5, 0.22), depth: 0.12, bevel: 0.02, color: '#f2c84a' },
  gear: { shape: gearShape(14, 0.5, 0.09), holes: [ring4(0.14)], depth: 0.12, color: '#9aa0a8' },
  arrow: { shape: arrowShape().map(([x, y]) => [x * 0.6, y * 0.6]), depth: 0.06, color: '#d8433a' },
  shield: { shape: shieldShape().map(([x, y]) => [x * 0.5, y * 0.5]), depth: 0.08, bevel: 0.02, color: '#3a5f9a', sideColor: '#c8a040' },
  heart: { shape: heartShape().map(([x, y]) => [x * 0.4, y * 0.4]), depth: 0.1, bevel: 0.02, color: '#e84a6a' },
  plaque: { shape: [[-0.6, -0.3], [0.6, -0.3], [0.6, 0.3], [-0.6, 0.3]], holes: [ring4(0.04).map(([x, y]) => [x - 0.5, y + 0.2]), ring4(0.04).map(([x, y]) => [x + 0.5, y + 0.2])], depth: 0.04, bevel: 0.01, color: '#8a5a2a' },
  ring: { shape: circleShape(0.5, 40), holes: [circleShape(0.35, 40)], depth: 0.1, color: '#c8a040' },
};
