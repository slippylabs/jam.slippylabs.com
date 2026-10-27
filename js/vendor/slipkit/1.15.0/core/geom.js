// Triangle geometry for every primitive, in its LOCAL frame (origin at the
// centre of its bounding box). Pure: no three.js.
//
// This is the only place a primitive's shape is described. The renderer wraps
// these arrays in a BufferGeometry; the physics wrapper builds hulls and
// compound boxes from the same numbers; the audit checks winding on them. So
// a mesh and its collider cannot disagree, because there is only one of them.
//
// Output: { positions: Float32Array, normals: Float32Array,
//           parts: [{ start, count, centroid }] }   (start/count in triangles)
//
// Winding: counter-clockwise seen from OUTSIDE, always. Skate shipped 1698 of
// 2088 triangles backwards and DoubleSide hid it completely; tools/winding.mjs
// checks every primitive here is closed, consistently wound, and encloses the
// analytic volume with a positive sign.

import { sub, cross, norm } from './vec.js';
import { terrainHeights, normalizeTerrain, splatColour } from './terrain.js';
import { mulberry32 } from './rng.js';
import { srgbToLinear } from './color.js';
import { assetGeometry } from './assets/index.js';
import { roadGeometry } from './road.js';

function builder() {
  const P = [], N = [], parts = [];
  let partStart = 0;
  return {
    tri(a, b, c, na, nb, nc) {
      P.push(...a, ...b, ...c);
      if (!na) {
        const n = norm(cross(sub(b, a), sub(c, a)));
        na = nb = nc = n;
      }
      N.push(...na, ...nb, ...(nc || na));
    },
    // A planar quad a-b-c-d, counter-clockwise from outside.
    quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); },
    endPart(centroid) {
      const count = P.length / 9 - partStart;
      parts.push({ start: partStart, count, centroid });
      partStart += count;
    },
    done() { return { positions: new Float32Array(P), normals: new Float32Array(N), parts }; },
    get count() { return P.length / 9; },
  };
}

/** An axis-aligned box of half-extents h centred at c, into builder b. */
function boxInto(b, h, c = [0, 0, 0]) {
  const [x0, x1] = [c[0] - h[0], c[0] + h[0]];
  const [y0, y1] = [c[1] - h[1], c[1] + h[1]];
  const [z0, z1] = [c[2] - h[2], c[2] + h[2]];
  b.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); // +x
  b.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); // -x
  b.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]); // +y
  b.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -y
  b.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // +z
  b.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]); // -z
  b.endPart(c);
}

export function boxGeom({ size }) {
  const b = builder();
  boxInto(b, size.map((s) => s / 2));
  return b.done();
}

/**
 * Wedge: footprint w x d, height 0 at z = -d/2 rising to h at z = +d/2.
 * Centred on its bounding box, so it spans y in [-h/2, h/2].
 */
export function rampGeom({ size }) {
  const [w, h, d] = size;
  const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, z0 = -d / 2, z1 = d / 2;
  const b = builder();
  b.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // bottom (-y)
  b.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // back wall (+z)
  b.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z1], [x1, y1, z1]); // slope
  b.tri([x1, y0, z0], [x1, y1, z1], [x1, y0, z1]);                 // +x side
  b.tri([x0, y0, z0], [x0, y0, z1], [x0, y1, z1]);                 // -x side
  // Centroid of a triangular prism: a third of the way up, two thirds back.
  b.endPart([0, y0 + h / 3, z0 + (2 * d) / 3]);
  return b.done();
}

/** Hull points of the wedge (its six corners) -- the collider. */
export function rampHull({ size }) {
  const [w, h, d] = size;
  const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, z0 = -d / 2, z1 = d / 2;
  return [[x0, y0, z0], [x1, y0, z0], [x0, y0, z1], [x1, y0, z1], [x0, y1, z1], [x1, y1, z1]];
}

/**
 * Stairs as N stacked boxes, each running from the floor to its tread, so the
 * underside is solid (a stair set you can stand beside, not a floating zigzag).
 * The boxes ARE the colliders -- see stairsParts.
 */
export function stairsParts({ width, rise, run, steps }) {
  const sr = rise / steps, sd = run / steps;
  const parts = [];
  for (let i = 0; i < steps; i++) {
    const hy = (sr * (i + 1)) / 2;
    parts.push({
      half: [width / 2, hy, sd / 2],
      offset: [0, -rise / 2 + hy, -run / 2 + sd * (i + 0.5)],
    });
  }
  return parts;
}

export function stairsGeom(p) {
  const b = builder();
  for (const part of stairsParts(p)) boxInto(b, part.half, part.offset);
  return b.done();
}

/** UV sphere with real poles (triangle fans), so there are no degenerate triangles. */
export function sphereGeom({ radius: r, segments }) {
  const seg = Math.max(6, segments), rings = Math.max(3, Math.round(seg / 2));
  const b = builder();
  const V = (i, j) => {
    const th = (Math.PI * i) / rings, ph = (2 * Math.PI * (j % seg)) / seg;
    const n = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
    return { p: n.map((c) => c * r), n };
  };
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const a = V(i, j), bb = V(i + 1, j), c = V(i + 1, j + 1), d = V(i, j + 1);
      if (i === 0) b.tri(a.p, bb.p, c.p, a.n, bb.n, c.n);
      else if (i === rings - 1) b.tri(a.p, bb.p, d.p, a.n, bb.n, d.n);
      else {
        b.tri(a.p, bb.p, c.p, a.n, bb.n, c.n);
        b.tri(a.p, c.p, d.p, a.n, c.n, d.n);
      }
    }
  }
  b.endPart([0, 0, 0]);
  return b.done();
}

/** Cylinder along Y: smooth sides, flat caps. */
export function cylinderGeom({ radius: r, height, segments }) {
  const seg = Math.max(3, segments), hy = height / 2;
  const b = builder();
  const ring = (j) => {
    const a = (2 * Math.PI * (j % seg)) / seg;
    return [Math.sin(a), Math.cos(a)];
  };
  for (let j = 0; j < seg; j++) {
    const [s0, c0] = ring(j), [s1, c1] = ring(j + 1);
    const p00 = [r * s0, -hy, r * c0], p01 = [r * s1, -hy, r * c1];
    const p10 = [r * s0, hy, r * c0], p11 = [r * s1, hy, r * c1];
    const n0 = [s0, 0, c0], n1 = [s1, 0, c1];
    b.tri(p00, p01, p11, n0, n1, n1);
    b.tri(p00, p11, p10, n0, n1, n0);
    b.tri([0, hy, 0], p10, p11);        // top cap
    b.tri([0, -hy, 0], p01, p00);       // bottom cap
  }
  b.endPart([0, 0, 0]);
  return b.done();
}

/**
 * The geometry for a compiled primitive. Rails are cylinders -- compile.js
 * folds the 90-degree turn into the primitive's quaternion, so the mesh and
 * the collider both inherit it and neither can forget it.
 */
export function geometryFor(prim) {
  const p = prim.params;
  switch (prim.type) {
    case 'box': return boxGeom(p);
    case 'model': return boxGeom(p);  // a stand-in; the real mesh loads async
    case 'ramp': return rampGeom(p);
    case 'stairs': return stairsGeom(p);
    case 'sphere': return sphereGeom(p);
    case 'cylinder': return cylinderGeom(p);
    case 'rail': return cylinderGeom({ radius: p.radius, height: p.length, segments: p.segments });
    case 'terrain': return terrainGeom(p, prim.gradedHeights || null);   // graded by roads, if any (compile.js)
    case 'mesh': return prim.asset ? assetGeometry(prim.asset) : null;
    case 'road': return roadGeometry(p, prim.drape);   // the drape is measured by compile.js
    case 'instance': {
      // A scatter instance's collider, drawn only by debug views and used by the pure raycaster.
      const sh = prim.shape;
      if (sh.kind === 'ball') return sphereGeom({ radius: sh.r, segments: 12 });
      if (sh.kind === 'cylinder') return cylinderGeom({ radius: sh.r, height: sh.halfH * 2, segments: 10 });
      if (sh.kind === 'box') return boxGeom({ size: sh.half.map((v) => v * 2) });
      return null;
    }
    default: return null;
  }
}

/** A closed cone along Y, base at y0, apex at y0 + h. */
export function coneInto(b, r, h, seg, y0 = 0) {
  const apex = [0, y0 + h, 0];
  const slope = r / h;
  for (let j = 0; j < seg; j++) {
    const a0 = (2 * Math.PI * j) / seg, a1 = (2 * Math.PI * (j + 1)) / seg;
    const p0 = [r * Math.sin(a0), y0, r * Math.cos(a0)], p1 = [r * Math.sin(a1), y0, r * Math.cos(a1)];
    const n0 = norm([Math.sin(a0), slope, Math.cos(a0)]), n1 = norm([Math.sin(a1), slope, Math.cos(a1)]);
    const na = norm([Math.sin((a0 + a1) / 2), slope, Math.cos((a0 + a1) / 2)]);
    b.tri(p0, p1, apex, n0, n1, na);
    b.tri([0, y0, 0], p1, p0);
  }
  b.endPart([0, y0 + h / 4, 0]);
}

function cylInto(b, r, h, seg, y0 = 0) {
  for (let j = 0; j < seg; j++) {
    const a0 = (2 * Math.PI * j) / seg, a1 = (2 * Math.PI * (j + 1)) / seg;
    const s0 = Math.sin(a0), c0 = Math.cos(a0), s1 = Math.sin(a1), c1 = Math.cos(a1);
    const p00 = [r * s0, y0, r * c0], p01 = [r * s1, y0, r * c1], p10 = [r * s0, y0 + h, r * c0], p11 = [r * s1, y0 + h, r * c1];
    b.tri(p00, p01, p11, [s0, 0, c0], [s1, 0, c1], [s1, 0, c1]);
    b.tri(p00, p11, p10, [s0, 0, c0], [s1, 0, c1], [s0, 0, c0]);
    b.tri([0, y0 + h, 0], p10, p11);
    b.tri([0, y0, 0], p01, p00);
  }
  b.endPart([0, y0 + h / 2, 0]);
}

/**
 * A lumpy rock: a low sphere whose vertices are pushed in and out by a hash of
 * their POSITION, so the two triangles either side of an edge move the shared
 * vertex identically and the surface stays closed.
 */
function rockInto(b, r, seed) {
  const g = sphereGeom({ radius: r, segments: 8 });
  const P = g.positions;
  const bump = (x, y, z) => {
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let h = seed >>> 0;
    for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 0x01000193);
    return 0.78 + ((h >>> 0) / 4294967296) * 0.4;
  };
  for (let i = 0; i < P.length; i += 9) {
    const v = [0, 3, 6].map((o) => {
      const x = P[i + o], y = P[i + o + 1], z = P[i + o + 2];
      const f = bump(x, y, z);
      return [x * f, y * f * 0.72 + r * 0.7, z * f];
    });
    b.tri(v[0], v[1], v[2]);
  }
  b.endPart([0, r * 0.7, 0]);
}

/**
 * The mesh parts of a scatter kind, each { geom, role }, in the instance's
 * frame (base at y = 0, height ~ 1 m per unit scale for grass, ~3-4 m trees).
 * role picks the colour: 'a' (foliage / body) or 'b' (trunk / accent).
 */
export function scatterParts(kind, seed = 1, assetSpec = null) {
  // 'asset:<id>' scatters a generated asset (its own vertex colours).
  if (typeof kind === 'string' && kind.startsWith('asset:')) return assetSpec ? [{ role: 'asset', geom: assetGeometry(assetSpec) }] : [];
  const part = (fn) => { const b = builder(); fn(b); return b.done(); };
  switch (kind) {
    case 'tree': return [
      { role: 'b', geom: part((b) => cylInto(b, 0.14, 1.6, 7)) },
      { role: 'a', geom: part((b) => { const g = sphereGeom({ radius: 1.1, segments: 10 }); const P = g.positions; for (let i = 0; i < P.length; i += 9) b.tri([P[i], P[i + 1] + 2.4, P[i + 2]], [P[i + 3], P[i + 4] + 2.4, P[i + 5]], [P[i + 6], P[i + 7] + 2.4, P[i + 8]]); b.endPart([0, 2.4, 0]); }) },
    ];
    case 'pine': return [
      { role: 'b', geom: part((b) => cylInto(b, 0.16, 1.0, 7)) },
      { role: 'a', geom: part((b) => { coneInto(b, 1.3, 2.2, 9, 0.8); coneInto(b, 0.95, 1.8, 9, 2.1); coneInto(b, 0.6, 1.4, 9, 3.2); }) },
    ];
    case 'rock': return [{ role: 'a', geom: part((b) => rockInto(b, 0.55, seed)) }];
    case 'bush': return [{ role: 'a', geom: part((b) => { const g = sphereGeom({ radius: 0.6, segments: 8 }); const P = g.positions; for (let i = 0; i < P.length; i += 9) b.tri([P[i], P[i + 1] * 0.7 + 0.4, P[i + 2]], [P[i + 3], P[i + 4] * 0.7 + 0.4, P[i + 5]], [P[i + 6], P[i + 7] * 0.7 + 0.4, P[i + 8]]); b.endPart([0, 0.4, 0]); }) }];
    case 'grass': return [{ role: 'a', geom: part((b) => { for (let k = 0; k < 3; k++) { const a = (k * Math.PI) / 3; boxIntoRot(b, [0.03, 0.22, 0.012], [Math.cos(a) * 0.05, 0.22, Math.sin(a) * 0.05], a); } }) }];
    case 'crate': return [{ role: 'a', geom: part((b) => boxInto(b, [0.5, 0.5, 0.5], [0, 0.5, 0])) }];
    default: return [];
  }
}

/** A box rotated about Y by `yaw`, into builder b. */
function boxIntoRot(b, h, c, yaw) {
  const tmp = builder();
  boxInto(tmp, h);
  const g = tmp.done(), P = g.positions;
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const R = (x, y, z) => [c[0] + x * cs + z * sn, c[1] + y, c[2] - x * sn + z * cs];
  for (let i = 0; i < P.length; i += 9) b.tri(R(P[i], P[i + 1], P[i + 2]), R(P[i + 3], P[i + 4], P[i + 5]), R(P[i + 6], P[i + 7], P[i + 8]));
  b.endPart(c);
}

/**
 * Terrain: two triangles per cell, split along (x0,z1)-(x1,z0) -- Rapier's
 * split -- so the mesh IS the collider. Smooth normals from central
 * differences; vertex colours from the splat rules. It is an open surface, so
 * its one part's "centroid" is placed far below: every triangle then faces
 * away from it iff it faces up, which is what winding means for a terrain.
 */
export function terrainGeom(params, graded = null) {
  const p = normalizeTerrain(params);
  const h = graded || terrainHeights(p);
  const { res, size, height, splat } = p;
  const dx = size[0] / (res - 1), dz = size[1] / (res - 1);
  const X = (i) => -size[0] / 2 + i * dx, Z = (j) => -size[1] / 2 + j * dz;
  const H = (i, j) => h[Math.max(0, Math.min(res - 1, i)) * res + Math.max(0, Math.min(res - 1, j))];
  const vn = (i, j) => norm([-(H(i + 1, j) - H(i - 1, j)) / (2 * dx), 1, -(H(i, j + 1) - H(i, j - 1)) / (2 * dz)]);
  const cells = (res - 1) * (res - 1);
  const P = new Float32Array(cells * 18), N = new Float32Array(cells * 18), C = new Float32Array(cells * 18);
  const colourCache = new Float32Array(res * res * 3);
  for (let i = 0; i < res; i++) for (let j = 0; j < res; j++) {
    const n = vn(i, j);
    const slope = (Math.acos(Math.min(1, n[1])) * 180) / Math.PI;
    // Vertex colours are read as LINEAR by three; the splat palette is sRGB
    // (what a picker shows). Unconverted, every colour washed out pale.
    const c = splatColour(splat, h[i * res + j] / height, slope).map(srgbToLinear);
    colourCache.set(c, (i * res + j) * 3);
  }
  let o = 0;
  const put = (i, j) => {
    const n = vn(i, j);
    P[o] = X(i); P[o + 1] = h[i * res + j]; P[o + 2] = Z(j);
    N[o] = n[0]; N[o + 1] = n[1]; N[o + 2] = n[2];
    const k = (i * res + j) * 3;
    C[o] = colourCache[k]; C[o + 1] = colourCache[k + 1]; C[o + 2] = colourCache[k + 2];
    o += 3;
  };
  for (let i = 0; i < res - 1; i++) for (let j = 0; j < res - 1; j++) {
    put(i, j); put(i, j + 1); put(i + 1, j);
    put(i + 1, j); put(i, j + 1); put(i + 1, j + 1);
  }
  return { positions: P, normals: N, colors: C, parts: [{ start: 0, count: cells * 2, centroid: [0, -1e6, 0] }], open: true };
}

/** Analytic volume, for the winding oracle and for mass readouts. */
export function analyticVolume(prim) {
  const p = prim.params;
  switch (prim.type) {
    case 'box': case 'model': return p.size[0] * p.size[1] * p.size[2];
    case 'ramp': return (p.size[0] * p.size[1] * p.size[2]) / 2;
    case 'stairs': return stairsParts(p).reduce((s, q) => s + 8 * q.half[0] * q.half[1] * q.half[2], 0);
    case 'sphere': return (4 / 3) * Math.PI * p.radius ** 3;
    case 'cylinder': return Math.PI * p.radius ** 2 * p.height;
    case 'rail': return Math.PI * p.radius ** 2 * p.length;
    default: return 0;
  }
}

/** Signed volume by the divergence theorem. Positive iff wound outward. */
export function signedVolume(g) {
  const P = g.positions;
  let v = 0;
  for (let i = 0; i < P.length; i += 9) {
    const ax = P[i], ay = P[i + 1], az = P[i + 2];
    const bx = P[i + 3], by = P[i + 4], bz = P[i + 5];
    const cx = P[i + 6], cy = P[i + 7], cz = P[i + 8];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

export const triangleCount = (g) => g.positions.length / 9;
