// Roads and paths: a strip laid along control points and draped onto the
// ground. Pure: no three.js.
//
//   params: { kind, points: [[x,y,z], ...] (local), width, smooth, closed,
//             drape: auto|terrain|off, lines, color, edgeColor, lineColor }
//
// A road is ONE closed solid: its cross-section (asphalt and markings, kerbs
// and pavements, a dirt tread) swept along the centreline, with a skirt that
// reaches below the lowest ground under it. The mesh and the collider are the
// same triangles (a static trimesh), like terrain.
//
// The rules, each a bug the oracle (tools/road.mjs) re-checks:
//   - The cross-section banks with a side slope only up to its kind's limit
//     (a road 6%, a trail 25%), and its top sits above the HIGHEST ground
//     sampled under it, so terrain never pokes through; the skirt reaches
//     below the LOWEST, so the low side never shows a gap. (Level, a 12 m
//     street across the open world's hillside stood on a 3 m embankment.)
//   - Markings are vertex colours on the top surface, not decals laid on it:
//     a stripe 5 mm proud of the asphalt z-fights at 60 m, one in the surface
//     cannot.
//   - Two roads that cross are lifted to different layers (1.5 cm apart), or
//     their tops would be coplanar across the whole junction.
//   - The miter at a bend keeps the width; a bend tighter than half the width
//     would fold the inside edge over itself, so roadEdges() collapses that
//     stretch of edge to one corner point instead, and counts anything still
//     folded for the audit.

import { parseHex, srgbToLinear } from './color.js';

export const ROAD_KINDS = {
  // bank: the steepest crossfall it takes from a side slope (rise over run).
  // grade: the steepest it climbs along its length. deck/rail: a bridge's deck
  // depth, and its parapet's width and height. radius: its kerb corners at a
  // junction. crosswalk: whether its junction approaches get zebra crossings.
  road:   { label: 'Road',   width: 7,   bank: 0.06, grade: 0.10, deck: 0.7,  rail: [0.3, 1.0],  radius: 6, crosswalk: false, color: '#3b3d40', edgeColor: '#e9e9e2', lineColor: '#e3b53c' },
  street: { label: 'Street', width: 12,  bank: 0.03, grade: 0.08, deck: 0.7,  rail: [0.3, 1.0],  radius: 4, crosswalk: true, color: '#45474b', edgeColor: '#a9a59c', lineColor: '#ecebe4' },
  path:   { label: 'Path',   width: 2,   bank: 0.15, grade: 0.20, deck: 0.35, rail: [0.1, 1.1],  radius: 1.5, crosswalk: false, color: '#b9ab8f', edgeColor: '#8d826c', lineColor: '#ffffff' },
  trail:  { label: 'Trail',  width: 1.4, bank: 0.25, grade: 0.35, deck: 0.3,  rail: [0.1, 1.1],  radius: 1, crosswalk: false, color: '#8a6a48', edgeColor: '#7b7a4a', lineColor: '#ffffff' },
};
export const ROAD_KIND_NAMES = Object.keys(ROAD_KINDS);
export const DRAPE_MODES = ['auto', 'terrain', 'off'];
export const BRIDGE_MODES = ['auto', 'off'];
export const CROSSING_MODES = ['junction', 'bridge'];
export const CONTROL_MODES = ['auto', 'signals', 'stop', 'allstop', 'yield', 'none'];

export const ROAD_DEFAULTS = {
  kind: 'road', points: [[-8, 0, 0], [8, 0, 0]], width: null, smooth: true, closed: false,
  drape: 'auto', grade: true, maxGrade: null, bridges: 'auto', crossing: 'junction', kerbRadius: null, crosswalks: null, control: 'auto', nameSigns: null,
  lines: true, color: null, edgeColor: null, lineColor: null,
};

export const ROAD_LIFT = 0.04;      // the top sits this far above the highest ground under it
export const LAYER_STEP = 0.015;    // crossing roads are this far apart
export const SKIRT = 0.3;           // how far the solid reaches below the lowest ground
export const KERB = 0.15;           // a street's pavement stands this high
export const MAX_POINTS = 400;
export const GRADE_DROP = 0.02;     // graded terrain sits this far below the road's underside of the lift
export const BRIDGE_CLEAR = 2.5;    // a stretch standing this far above the ground becomes a bridge
export const OVERPASS_CLEAR = 5.2;  // a road bridging another clears its top by this
export const MEET_BAND = 3;         // another road within this of its own level is met at a junction
export const PIER_SPACING = 15;     // metres between a bridge's piers (none on a span shorter than 18 m)
export const PARAPET = '#a8a59e';

const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hexOrNull = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

export function normalizeRoad(p = {}) {
  const kind = ROAD_KINDS[p.kind] ? p.kind : 'road';
  const pts = [];
  if (Array.isArray(p.points)) {
    for (const q of p.points.slice(0, MAX_POINTS)) {
      if (!Array.isArray(q) || q.length !== 3 || !q.every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
      const v = q.map((x) => Math.max(-1e5, Math.min(1e5, x)));
      const last = pts[pts.length - 1];
      if (last && Math.hypot(v[0] - last[0], v[2] - last[2]) < 0.05) continue;   // a double click lands twice
      pts.push(v);
    }
  }
  const points = pts.length >= 2 ? pts : ROAD_DEFAULTS.points.map((q) => q.slice());
  const closed = typeof p.closed === 'boolean' ? p.closed && points.length >= 3 : false;
  return {
    kind,
    points,
    width: num(p.width, ROAD_KINDS[kind].width, 0.5, 40),
    smooth: typeof p.smooth === 'boolean' ? p.smooth : true,
    closed,
    drape: DRAPE_MODES.includes(p.drape) ? p.drape : 'auto',
    grade: typeof p.grade === 'boolean' ? p.grade : true,
    maxGrade: typeof p.maxGrade === 'number' && Number.isFinite(p.maxGrade) ? Math.max(0.01, Math.min(1, p.maxGrade)) : null,
    bridges: BRIDGE_MODES.includes(p.bridges) ? p.bridges : 'auto',
    crossing: CROSSING_MODES.includes(p.crossing) ? p.crossing : 'junction',
    kerbRadius: typeof p.kerbRadius === 'number' && Number.isFinite(p.kerbRadius) ? Math.max(0, Math.min(20, p.kerbRadius)) : null,
    crosswalks: typeof p.crosswalks === 'boolean' ? p.crosswalks : null,
    control: CONTROL_MODES.includes(p.control) ? p.control : 'auto',
    nameSigns: typeof p.nameSigns === 'boolean' ? p.nameSigns : null,
    lines: typeof p.lines === 'boolean' ? p.lines : true,
    color: hexOrNull(p.color), edgeColor: hexOrNull(p.edgeColor), lineColor: hexOrNull(p.lineColor),
  };
}

/**
 * The carriageway's half-width and the pavement width beside it: a street's
 * kerb line is `ca` from its centreline; anything else has no pavement and
 * its edge is the kerb line.
 */
export function roadCarriage(p) {
  const hw = p.width / 2;
  if (p.kind !== 'street') return { ca: hw, pave: 0 };
  const pv = roadProfile(p).pts.filter((q) => q.h > 0).map((q) => Math.abs(q.u));
  const ca = Math.min(...pv);
  return { ca, pave: hw - ca };
}

/** The junction settings a road actually uses: its own, else its kind's. */
export function roadJunctionStyle(p) {
  const k = ROAD_KINDS[p.kind] || ROAD_KINDS.road;
  return { radius: p.kerbRadius ?? k.radius, crosswalks: p.crosswalks ?? k.crosswalk, nameSigns: p.nameSigns ?? (p.kind === 'street' || p.kind === 'road') };
}

/** The colours a road actually uses: its own, else its kind's. */
export function roadColours(p) {
  const k = ROAD_KINDS[p.kind] || ROAD_KINDS.road;
  return { color: p.color || k.color, edgeColor: p.edgeColor || k.edgeColor, lineColor: p.lineColor || k.lineColor };
}

// ---------------------------------------------------------------- centreline

/** Centripetal Catmull-Rom between p1 and p2 (x, y, z), t in [0, 1]. */
function catmull(p0, p1, p2, p3, t) {
  const d = (a, b) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[2] - a[2])));
  const t0 = 0, t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const L = (a, b, ta, tb) => a.map((v, i) => (tb - ta < 1e-12 ? v : ((tb - u) / (tb - ta)) * v + ((u - ta) / (tb - ta)) * b[i]));
  const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
  const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
  return L(B1, B2, t1, t2);
}

/** Station spacing: fine enough to follow 1 m terrain cells and a curve. */
export const stationStep = (width) => Math.max(0.4, Math.min(1.5, width / 4));

/**
 * The centreline, sampled: [{ x, y, z, tx, tz, m, s }] in the road's local
 * frame. (tx, tz) is the horizontal unit tangent, m the miter scale for the
 * lateral offset at that station, s the arc length from the start. A closed
 * road does not repeat its first station at the end.
 */
// Stations are asked for again and again for the same road (every height
// read off it at a junction measured them afresh: a third of the valley's
// compile). Cached by the params object, which compile never mutates.
const stationCache = new WeakMap();
export function roadStations(params) {
  let st = stationCache.get(params);
  if (!st) { st = computeStations(params); stationCache.set(params, st); }
  return st;
}

function computeStations(params) {
  const p = params;
  const P = p.points;
  const n = P.length;
  const ds = stationStep(p.width);
  const segs = p.closed ? n : n - 1;
  // An open spline's ends use a mirrored phantom point: repeating the end
  // point instead gives a zero-length knot and a kink at the last station.
  const at = (i) => {
    if (p.closed) return P[((i % n) + n) % n];
    if (i < 0) return P[0].map((v, c) => 2 * v - P[1][c]);
    if (i > n - 1) return P[n - 1].map((v, c) => 2 * v - P[n - 2][c]);
    return P[i];
  };
  const out = [];
  for (let i = 0; i < segs; i++) {
    const a = at(i), b = at(i + 1);
    const chord = Math.hypot(b[0] - a[0], b[2] - a[2]);
    // Curves are sampled densely and then thinned below; a straight segment needs only its length.
    const k = Math.max(1, Math.ceil((chord / ds) * (p.smooth && n > 2 ? 1.25 : 1)));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const v = p.smooth && n > 2 ? catmull(at(i - 1), a, b, at(i + 2), t) : a.map((x, c) => x + (b[c] - x) * t);
      out.push(v);
    }
  }
  if (!p.closed) out.push(P[n - 1].slice());
  // Drop stations closer than a millimetre (a spline can double back on itself).
  const pts = [];
  for (const v of out) {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(v[0] - l[0], v[2] - l[2]) > 1e-3) pts.push(v);
  }
  if (p.closed && pts.length > 2) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.hypot(f[0] - l[0], f[2] - l[2]) <= 1e-3) pts.pop();
  }
  const N = pts.length;
  const dirTo = (a, b) => { const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
  const st = [];
  let s = 0;
  for (let i = 0; i < N; i++) {
    const prev = i > 0 ? pts[i - 1] : p.closed ? pts[N - 1] : null;
    const next = i < N - 1 ? pts[i + 1] : p.closed ? pts[0] : null;
    if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
    let tx, tz, m = 1;
    if (prev && next) {
      const d0 = dirTo(prev, pts[i]), d1 = dirTo(pts[i], next);
      tx = d0[0] + d1[0]; tz = d0[1] + d1[1];
      const L = Math.hypot(tx, tz);
      if (L < 1e-6) { tx = d1[0]; tz = d1[1]; } else { tx /= L; tz /= L; }
      // Offsetting along the averaged normal by w/2 narrows the road at a bend
      // by cos(half the turn); the miter puts it back, capped at a 120-degree turn.
      m = 1 / Math.max(0.5, tx * d1[0] + tz * d1[1]);
    } else {
      const d = next ? dirTo(pts[i], next) : dirTo(prev, pts[i]);
      tx = d[0]; tz = d[1];
    }
    st.push({ x: pts[i][0], y: pts[i][1], z: pts[i][2], tx, tz, m, s });
  }
  return st;
}

/** Total centreline length, metres. */
export function roadLength(params) {
  const st = roadStations(params);
  if (!st.length) return 0;
  let L = st[st.length - 1].s;
  if (params.closed && st.length > 2) L += Math.hypot(st[0].x - st[st.length - 1].x, st[0].z - st[st.length - 1].z);
  return L;
}

// ---------------------------------------------------------------- cross-section

/**
 * The top of the cross-section, right edge to left (u from -w/2 to +w/2):
 * [{ u, h }] with one colour per gap between consecutive points
 * ('surface' | 'edge' | 'line' | 'dash'). Two points at the same u with
 * different h are a riser -- a kerb.
 */
export function roadProfile(params) {
  const W = params.width, hw = W / 2;
  const pts = [], cols = [];
  const P = (u, h = 0) => pts.push({ u, h });
  const C = (c) => cols.push(c);
  const lw = Math.min(0.15, W * 0.025);              // painted line width
  switch (params.kind) {
    case 'street': {
      const sw = Math.max(0.15, Math.min(3, W * 0.18, (W - 1) / 2));     // always leaves a metre of carriageway
      P(-hw, KERB); C('edge'); P(-hw + sw, KERB); C('edge'); P(-hw + sw, 0); C('surface');
      if (params.lines && W - 2 * sw > 2) { P(-lw / 2); C('dash'); P(lw / 2); C('surface'); }
      P(hw - sw, 0); C('edge'); P(hw - sw, KERB); C('edge'); P(hw, KERB);
      break;
    }
    case 'path': case 'trail': {
      const e = params.kind === 'path' ? Math.min(0.12, W * 0.08) : W * 0.18;
      P(-hw); C('edge'); P(-hw + e); C('surface'); P(hw - e); C('edge'); P(hw);
      break;
    }
    default: {   // road
      if (!params.lines) { P(-hw); C('surface'); P(hw); break; }
      const sh = Math.min(0.3, W * 0.05);           // shoulder outside the edge line
      P(-hw); C('surface'); P(-hw + sh); C('edge'); P(-hw + sh + lw); C('surface');
      P(-lw / 2); C('dash'); P(lw / 2); C('surface');
      P(hw - sh - lw); C('edge'); P(hw - sh); C('surface'); P(hw);
      break;
    }
  }
  return { pts, cols };
}

const DASH = 3, GAP = 3;   // metres: a centre line's dash and gap

// ---------------------------------------------------------------- geometry

const cache = new Map();

/**
 * The road's triangles in its local frame. `drape` is { top: [], bottom: [] },
 * one entry per station (local y) -- compile.js measures it from the ground.
 * Without one the road lies at its drawn heights.
 */
export function roadGeometry(params, drape = null) {
  const key = JSON.stringify(params) + (drape ? JSON.stringify(drape) : '');
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const g = buildRoad(params, drape);
  cache.set(key, g);
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return g;
}

/** Levels for an undraped road: the drawn heights, lifted, with the standard skirt. */
export function flatDrape(params, lift = ROAD_LIFT) {
  const st = roadStations(params);
  const no = st.map(() => false);
  return { top: st.map((s) => +(s.y + lift).toFixed(4)), bottom: st.map((s) => +(s.y + lift - SKIRT).toFixed(4)), bank: st.map(() => 0), graded: no, joins: no, span: no, under: no, ground: st.map((s) => s.y) };
}

function buildRoad(params, drape) {
  const st = roadStations(params);
  const N = st.length;
  const d = drape && drape.top.length === N ? drape : flatDrape(params);
  const { pts, cols } = roadProfile(params);
  const K = pts.length;
  const hexes = roadColours(params);
  const lin = (hex) => parseHex(hex).map(srgbToLinear);
  // side: the walls of an embankment or abutment, and the end caps -- the
  // pavement's concrete on a street, the tread's edge on a path or trail,
  // concrete on a road (its edge colour is the white line).
  const side = params.kind === 'road' ? lin(PARAPET) : lin(hexes.edgeColor);
  const COL = { surface: lin(hexes.color), edge: lin(hexes.edgeColor), line: lin(hexes.lineColor), dash: lin(hexes.lineColor), side };
  const P = [], Nn = [], C = [];
  const tri = (a, b, c, col) => {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const L = Math.hypot(n[0], n[1], n[2]);
    if (L < 1e-12) return;                          // a zero-width strip (a riser's cap column)
    n = n.map((v) => v / L);
    P.push(...a, ...b, ...c); Nn.push(...n, ...n, ...n); C.push(...col, ...col, ...col);
  };
  const quad = (a, b, c, e, col) => { tri(a, b, c, col); tri(a, c, e, col); };
  // Section vertices: top points, then bottom-left, bottom-right.
  const E = roadEdges(params, st, pts);
  // Each station's ring: the top, right to left, then the bottom back again
  // under EVERY top point. A bottom of just two corners would leave the end
  // caps' columns meeting it in T-junctions, which float32 cannot keep exact
  // on a diagonal road.
  // Junctions: a profile point inside another road's footprint (compile.js
  // measures it, d.junction[i][k]) drops its kerb flat, and the strips at it
  // lose their markings -- the road is one surface where two roads meet.
  const J = (i, k) => !!(d.junction && d.junction[i] && d.junction[i][k]);
  const sect = st.map((s, i) => {
    const bank = d.bank ? d.bank[i] : 0;
    const top = pts.map((q, k) => [E.curves[k][i][0], d.top[i] + bank * q.u + (J(i, k) ? 0 : q.h), E.curves[k][i][1]]);
    const bot = pts.map((q, k) => [E.curves[k][i][0], d.bottom[i], E.curves[k][i][1]]).reverse();
    return [...top, ...bot];
  });
  const ring = 2 * K;
  const segs = params.closed ? N : N - 1;
  for (let i = 0; i < segs; i++) {
    const A = sect[i], B = sect[(i + 1) % N];
    const sMid = (st[i].s + (i + 1 < N ? st[i + 1].s : st[i].s + Math.hypot(st[0].x - st[i].x, st[0].z - st[i].z))) / 2;
    const dashOn = (sMid % (DASH + GAP)) < DASH;
    for (let k = 0; k < ring; k++) {
      const k2 = (k + 1) % ring;
      let col = COL.side;                           // the two sides
      if (k < K - 1) {
        const c = cols[k];
        const inJ = J(i, k) || J(i, k + 1) || J((i + 1) % N, k) || J((i + 1) % N, k + 1);
        col = inJ ? COL.surface : c === 'dash' ? (dashOn ? COL.dash : COL.surface) : COL[c];
      }
      else if (k >= K && k < ring - 1) col = COL.surface;   // the underside
      quad(A[k], B[k], B[k2], A[k2], col);
    }
  }
  if (!params.closed) {
    // End caps: one column per strip, from the top down to the bottom plane.
    const cap = (S, i, outward) => {
      const bot = d.bottom[i];
      const atB = (k) => [E.curves[k][i][0], bot, E.curves[k][i][1]];
      for (let k = 0; k < K - 1; k++) {
        const t0 = S[k], t1 = S[k + 1], b0 = atB(k), b1 = atB(k + 1);
        if (outward > 0) quad(t0, b0, b1, t1, COL.side); else quad(t0, t1, b1, b0, COL.side);
      }
    };
    cap(sect[0], 0, -1);
    cap(sect[N - 1], N - 1, 1);
  }
  // Parts: the road itself, then each parapet and pier -- every one its own
  // closed solid, so the audit judges each by parity on its own triangles
  // (a parapet stands IN the deck, and the deck would confuse its count).
  const parts = [];
  let start = 0;
  const endPart = () => {
    const count = P.length / 9 - start;
    if (!count) return;
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = start * 9; i < P.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i + k]); hi[k] = Math.max(hi[k], P[i + k]); }
    parts.push({ start, count, centroid: lo.map((v, k) => (v + hi[k]) / 2), solid: true });
    start += count;
  };
  endPart();
  const bridges = buildBridges(params, st, d, E, pts, J, tri, endPart);
  // Junction furniture handed over by compile.js (kit/core/junction.js):
  // kerb corners and fillets as prisms, zebra bars as sweeps. Local frame.
  for (const x of d.extras || []) {
    const col = parseHex(x.color).map(srgbToLinear);
    if (x.kind === 'prism') prismSolid(x.poly, x.top, x.bottom, tri, col);
    else if (x.kind === 'bar') sweepSolid(x.rings, tri, col);
    endPart();
  }

  const positions = new Float32Array(P);
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], positions[i + k]); hi[k] = Math.max(hi[k], positions[i + k]); }
  if (!positions.length) { lo = [0, 0, 0]; hi = [0, 0, 0]; }
  return {
    positions, normals: new Float32Array(Nn), colors: new Float32Array(C),
    parts, solid: parts.length === 1, bounds: { min: lo, max: hi }, folds: E.folds, pinches: E.pinches, overlaps: roadOverlaps(params, st, E),
    bridges,
  };
}

/**
 * Ear clipping for a simple polygon (no holes): triangles as index triples,
 * counter-clockwise in (x, z) when the polygon is. Collinear corners (a
 * densified edge is full of them) are clipped as slivers, never dropped.
 */
export function earClip(poly) {
  const n = poly.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const idx = [...Array(n).keys()];
  if (area < 0) idx.reverse();
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => cr(a, b, p) > 1e-12 && cr(b, c, p) > 1e-12 && cr(c, a, p) > 1e-12;
  const out = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      const c3 = cr(a, b, c);
      if (c3 < -1e-12) continue;                         // reflex
      // Collinear in plan: still a triangle. The corner has a height of its
      // own (a kerb piece on a sloping junction), so dropping it would leave
      // the top a crack's width off the wall that runs through it.
      if (c3 <= 1e-12) { out.push([i0, i1, i2]); idx.splice(k, 1); clipped = true; break; }
      let ok = true;
      for (const j of idx) { if (j === i0 || j === i1 || j === i2) continue; if (inTri(poly[j], a, b, c)) { ok = false; break; } }
      if (!ok) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx.slice());       // the last, sliver or not
  return out;
}

/** Close a list of triangles' winding by its signed volume (see sweepSolid). */
function emitClosed(T, tri, colour) {
  let vol = 0;
  for (const [a, b, c] of T) vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  for (const [a, b, c] of T) if (vol >= 0) tri(a, b, c, colour); else tri(a, c, b, colour);
}

/**
 * A polygon (x, z) extruded between per-corner heights: an ear-clipped top
 * and bottom and a wall on every edge. The top need not be flat -- a kerb
 * corner on a sloping junction follows the road. The polygon is put
 * counter-clockwise first, so the ears and the walls agree; the signed
 * volume then settles which way the whole solid faces.
 */
function prismSolid(poly0, top0, bottom0, tri, colour) {
  let poly = poly0, top = top0, bottom = bottom0;
  const n = poly.length;
  const area = poly.reduce((acc, a, i) => { const b = poly[(i + 1) % n]; return acc + a[0] * b[1] - b[0] * a[1]; }, 0);
  if (area < 0) { poly = poly.slice().reverse(); top = top.slice().reverse(); bottom = bottom.slice().reverse(); }
  const T = [];
  const P = (i, y) => [poly[i][0], y[i], poly[i][1]];
  // Counter-clockwise in (x, z) faces DOWN in a right-handed y-up frame, so
  // the top takes each ear reversed and the bottom takes it as it comes.
  for (const [a, b, c] of earClip(poly)) { T.push([P(a, top), P(c, top), P(b, top)]); T.push([P(a, bottom), P(b, bottom), P(c, bottom)]); }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (Math.hypot(poly[j][0] - poly[i][0], poly[j][1] - poly[i][1]) < 1e-9) continue;
    // Edge i->j of a counter-clockwise polygon: this order faces outward.
    T.push([P(i, top), P(j, top), P(j, bottom)]); T.push([P(i, top), P(j, bottom), P(i, bottom)]);
  }
  emitClosed(T, tri, colour);
}

/**
 * A closed solid swept through `rings` (each the same number of points, in
 * the same order), capped at both ends by fans -- each ring must be convex.
 * Its winding is settled by its signed volume rather than by working out
 * which way each ring happens to run: build it, measure it, and flip it if
 * it came out inside out.
 */
function sweepSolid(rings, tri, colour) {
  const T = [];
  const add = (a, b, c) => T.push([a, b, c]);
  const n = rings[0].length;
  for (let r = 0; r + 1 < rings.length; r++) {
    const A = rings[r], B = rings[r + 1];
    for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; add(A[k], B[k], B[k2]); add(A[k], B[k2], A[k2]); }
  }
  const f = rings[0], l = rings[rings.length - 1];
  // The sides use each ring's edges backwards at the first ring and forwards
  // at the last, so the caps take them the other way round.
  for (let k = 1; k + 1 < n; k++) { add(f[0], f[k], f[k + 1]); add(l[0], l[k + 1], l[k]); }
  let vol = 0;
  for (const [a, b, c] of T) vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  for (const [a, b, c] of T) if (vol >= 0) tri(a, b, c, colour); else tri(a, c, b, colour);
}

/**
 * Parapets along both edges of every span, onto the abutment by a station,
 * and piers under spans longer than 18 m, about PIER_SPACING apart -- never
 * on a road the bridge crosses, never at the abutments. Returns
 * [{ from, to, length, piers }] (station indices, metres).
 */
function buildBridges(params, st, d, E, pts, J, tri, endPart) {
  const N = st.length, K = pts.length;
  if (!d.span || !d.span.some(Boolean)) return [];
  const kind = ROAD_KINDS[params.kind] || ROAD_KINDS.road;
  const [pw, ph] = kind.rail;
  const grey = parseHex(PARAPET).map(srgbToLinear);
  const pierCol = parseHex('#8f8b83').map(srgbToLinear);
  const out = [];
  for (const [a, b] of spanRuns(d.span, 0, 1)) {
    // Two stations onto each abutment: one stopped 30 cm short of a cliff edge.
    const from = Math.max(0, a - 2), to = Math.min(N - 1, b + 2);
    // Parapets: inset from each outer edge toward the centreline by pw.
    for (const [k, sideU] of [[0, pts[0].u], [K - 1, pts[K - 1].u]]) {
      const rings = [];
      for (let i = from; i <= to; i++) {
        const s = st[i], O = E.curves[k][i];
        const dx = s.x - O[0], dz = s.z - O[1], L = Math.hypot(dx, dz) || 1;
        const w = Math.min(pw, L * 0.5);
        const I = [O[0] + (dx / L) * w, O[1] + (dz / L) * w];
        const y0 = d.top[i] + (d.bank ? d.bank[i] : 0) * sideU + (J(i, k) ? 0 : pts[k].h) - 0.05;   // set into the deck
        rings.push([[O[0], y0, O[1]], [O[0], y0 + ph + 0.05, O[1]], [I[0], y0 + ph + 0.05, I[1]], [I[0], y0, I[1]]]);
      }
      sweepSolid(rings, tri, grey);
      endPart();
    }
    // Piers.
    const length = st[to].s - st[from].s;
    let piers = 0;
    if (length >= 18) {
      const n = Math.max(1, Math.round(length / PIER_SPACING) - 1);
      const used = new Set();
      for (let q = 1; q <= n; q++) {
        const want = st[from].s + (length * q) / (n + 1);
        let best = -1;
        for (let i = a + 1; i <= b - 1; i++) {
          // Its footprint (a station either way) keeps off any road it crosses.
          if (d.under && [i - 1, i, i + 1].some((j) => d.under[j])) continue;
          if (used.has(i) || d.ground[i] === null || d.ground[i] === undefined) continue;
          if (best < 0 || Math.abs(st[i].s - want) < Math.abs(st[best].s - want)) best = i;
        }
        if (best < 0 || Math.abs(st[best].s - want) > PIER_SPACING / 2) continue;
        used.add(best);
        const s = st[best];
        const yTop = d.bottom[best] + 0.1, yBot = d.ground[best] - 0.6;
        if (yTop - yBot < 1) continue;
        const ax = s.tx, az = s.tz, lx = s.tz, lz = -s.tx;              // along, left
        const hl = 0.6, hc = Math.max(0.3, (params.width / 2) * 0.55);
        const corner = (ua, ul, y) => [s.x + ax * ua + lx * ul, y, s.z + az * ua + lz * ul];
        const ring = (y) => [corner(-hl, -hc, y), corner(hl, -hc, y), corner(hl, hc, y), corner(-hl, hc, y)];
        sweepSolid([ring(yBot), ring(yTop)], tri, pierCol);
        endPart();
        piers++;
      }
    }
    out.push({ from, to, length: +length.toFixed(2), piers });
  }
  return out;
}

/**
 * The XZ path of every point of the cross-section along the road: curves[k][i]
 * for profile point k at station i.
 *
 * Offsetting a curve by more than its radius turns the offset BACKWARDS -- the
 * inside of a bend tighter than half the road is wide folds over itself (a
 * zig-zag drawn with a 7 m road did it at once: 40 triangles inside out). So
 * each offset curve is unfolded: a run of stations whose offset points go
 * backwards collapses to one point, the inside corner, growing until the
 * curve runs forward on both sides of it. `pinches` counts those corners;
 * `folds` counts what is still wrong afterwards (a segment running backwards,
 * or two neighbouring strips crossing) and should be 0.
 */
export function roadEdges(params, st = roadStations(params), pts = roadProfile(params).pts) {
  const N = st.length, closed = params.closed;
  const segs = closed ? N : N - 1;
  const fwd = [];
  for (let i = 0; i < segs; i++) { const a = st[i], b = st[(i + 1) % N]; fwd.push([b.x - a.x, b.z - a.z]); }
  const byU = new Map();
  let pinches = 0;
  const curveFor = (u) => {
    if (byU.has(u)) return byU.get(u);
    const E0 = st.map((s) => [s.x + s.tz * u * s.m, s.z - s.tx * u * s.m]);
    const E = E0.map((v) => v.slice());
    const g = st.map((_, i) => i);
    const okSeg = (i) => {
      const j = (i + 1) % N;
      if (g[i] === g[j]) return true;
      return (E[j][0] - E[i][0]) * fwd[i][0] + (E[j][1] - E[i][1]) * fwd[i][1] > 1e-9;
    };
    for (let guard = 0; guard < N + 2; guard++) {
      let bad = -1;
      for (let i = 0; i < segs; i++) if (!okSeg(i)) { bad = i; break; }
      if (bad < 0) break;
      const keep = g[bad], drop = g[(bad + 1) % N];
      for (let i = 0; i < N; i++) if (g[i] === drop) g[i] = keep;
      // The corner is where the edge coming in meets the edge going out --
      // for a right-angled turn, exactly the inside corner. If that point lies
      // behind the last station before the run (or past the first after it),
      // that station is folded too: the run takes it in and tries again. Only
      // near-parallel edges (a hairpin) or a run reaching an open end fall
      // back to the run's centroid.
      const idx = (i) => (closed ? (i + N) % N : i);
      const valid = (i) => i >= 0 && i < N;
      const fwdAt = (i) => fwd[Math.max(0, Math.min(segs - 1, i))];
      let X = null;
      for (let grow = 0; grow < N && !X; grow++) {
        let a = -1, b = -1, n = 0;
        for (let i = 0; i < N; i++) if (g[i] === keep) {
          n++;
          const pv = idx(i - 1), nx = idx(i + 1);
          if (!valid(pv) || g[pv] !== keep) a = i;
          if (!valid(nx) || g[nx] !== keep) b = i;
        }
        const pa = idx(a - 1), pa2 = idx(a - 2), pb = idx(b + 1), pb2 = idx(b + 2);
        if (n >= N || !valid(pa) || !valid(pb)) break;
        // The edge's own direction just outside the run, else the centreline's.
        const d0 = valid(pa2) && g[pa2] !== g[pa] && Math.hypot(E[pa][0] - E[pa2][0], E[pa][1] - E[pa2][1]) > 1e-6 ? [E[pa][0] - E[pa2][0], E[pa][1] - E[pa2][1]] : fwdAt(pa);
        const d1 = valid(pb2) && g[pb2] !== g[pb] && Math.hypot(E[pb2][0] - E[pb][0], E[pb2][1] - E[pb][1]) > 1e-6 ? [E[pb2][0] - E[pb][0], E[pb2][1] - E[pb][1]] : fwdAt(pb);
        const P0 = E[pa], P1 = E[pb];
        const den = d0[0] * d1[1] - d0[1] * d1[0];
        if (Math.abs(den) <= 0.17 * Math.hypot(...d0) * Math.hypot(...d1)) break;   // within ~10 degrees of parallel
        const t = ((P1[0] - P0[0]) * d1[1] - (P1[1] - P0[1]) * d1[0]) / den;
        const sB = ((P1[0] - P0[0]) * d0[1] - (P1[1] - P0[1]) * d0[0]) / den;
        if (t > 1e-9 && sB < -1e-9) { X = [P0[0] + d0[0] * t, P0[1] + d0[1] * t]; break; }
        if (t <= 1e-9) { const o = g[pa]; for (let i = 0; i < N; i++) if (g[i] === o) g[i] = keep; }
        else { const o = g[pb]; for (let i = 0; i < N; i++) if (g[i] === o) g[i] = keep; }
      }
      if (!X) {
        let sx = 0, sz = 0, n = 0;
        for (let i = 0; i < N; i++) if (g[i] === keep) { sx += E0[i][0]; sz += E0[i][1]; n++; }
        X = [sx / n, sz / n];
      }
      for (let i = 0; i < N; i++) if (g[i] === keep) E[i] = X.slice();
    }
    const sizes = new Map();
    for (const id of g) sizes.set(id, (sizes.get(id) || 0) + 1);
    pinches = Math.max(pinches, [...sizes.values()].filter((v) => v > 1).length);
    byU.set(u, E);
    return E;
  };
  const curves = pts.map((q) => curveFor(q.u));
  // What is still wrong: a curve running backwards, or a strip between two
  // neighbouring curves turned over (its XZ area changing sign).
  let folds = 0;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % N;
    let bad = false;
    for (const E of curves) {
      const dx = E[j][0] - E[i][0], dz = E[j][1] - E[i][1];
      if (dx * fwd[i][0] + dz * fwd[i][1] < -1e-9) bad = true;
    }
    for (let k = 0; k + 1 < curves.length && !bad; k++) {
      if (pts[k].u === pts[k + 1].u) continue;     // a riser: the same path twice
      const A = curves[k][i], B = curves[k][j], Cc = curves[k + 1][j], D = curves[k + 1][i];
      // Shoelace on A-B-C-D, seen from above: left of travel is +u, so a healthy strip has one sign.
      const area = (A[0] * B[1] - B[0] * A[1]) + (B[0] * Cc[1] - Cc[0] * B[1]) + (Cc[0] * D[1] - D[0] * Cc[1]) + (D[0] * A[1] - A[0] * D[1]);
      if (area > 1e-9) bad = true;
    }
    if (bad) folds++;
  }
  return { curves, folds, pinches };
}

/**
 * Segments where the road runs over ANOTHER stretch of itself: a hairpin
 * whose legs are closer than the road is wide, or a figure-eight. Its two
 * tops are then coplanar (they flicker) and the solid is no longer simple.
 *
 * Judged on the real footprint -- each segment's strip between the outer
 * edges, AFTER tight corners are collapsed -- not on centreline distance:
 * the legs of a sharp corner are closer than the road is wide near the
 * corner, and the collapse already makes that corner clean.
 */
export function roadOverlaps(params, st = roadStations(params), E = roadEdges(params, st)) {
  const N = st.length, segs = params.closed ? N : N - 1;
  const R = E.curves[0], L = E.curves[E.curves.length - 1];
  const polys = [], boxes = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % N;
    let poly = [R[i], R[j], L[j], L[i]].filter((v, k, arr) => k === 0 || Math.hypot(v[0] - arr[k - 1][0], v[1] - arr[k - 1][1]) > 1e-7);
    if (poly.length > 2 && Math.hypot(poly[0][0] - poly[poly.length - 1][0], poly[0][1] - poly[poly.length - 1][1]) <= 1e-7) poly.pop();
    if (poly.length < 3 || area2(poly) === 0) { polys.push(null); boxes.push(null); continue; }
    if (area2(poly) < 0) poly = poly.reverse();
    polys.push(poly);
    boxes.push([Math.min(...poly.map((v) => v[0])), Math.min(...poly.map((v) => v[1])), Math.max(...poly.map((v) => v[0])), Math.max(...poly.map((v) => v[1]))]);
  }
  let count = 0;
  for (let i = 0; i < segs; i++) {
    if (!polys[i]) continue;
    for (let j = i + 2; j < segs; j++) {
      if (!polys[j] || (params.closed && i === 0 && j === segs - 1)) continue;
      const A = boxes[i], B = boxes[j];
      if (A[0] >= B[2] || B[0] >= A[2] || A[1] >= B[3] || B[1] >= A[3]) continue;
      const shared = clipConvex(polys[i], polys[j]);
      if (shared.length > 2 && area2(shared) / 2 > 1e-3) { count++; break; }
    }
  }
  return count;
}

const area2 = (poly) => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a;
};

/** Sutherland-Hodgman: convex subject clipped by a convex, counter-clockwise clip polygon. */
function clipConvex(subject, clip) {
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const p = input[k], q = input[(k + 1) % input.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
  }
  return out;
}

/** Distance in XZ from (x, z) to the centreline (local frame). */
export function distanceToCentreline(st, closed, x, z) {
  let best = Infinity;
  const N = st.length, segs = closed ? N : N - 1;
  if (N === 1) return Math.hypot(x - st[0].x, z - st[0].z);
  for (let i = 0; i < segs; i++) {
    const a = st[i], b = st[(i + 1) % N];
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-12;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
  }
  return best;
}

// ---------------------------------------------------------------- draping

/**
 * Measure the ground under a road: { top, bottom } per station, local y.
 * `groundAt(x, z, yHint)` returns the world ground height at a world point,
 * or null; `toWorld(local)` maps the road's local frame (which turns about Y
 * only) to world. Samples across the full width, at each station and halfway
 * to its neighbours, so a ridge between stations cannot break the surface.
 */
export function drapeRoad(params, toWorld, groundAt, lift = ROAD_LIFT, layer = 0) {
  const st = roadStations(params);
  const N = st.length;
  if (params.drape === 'off') return flatDrape(params, lift);
  const hw = params.width / 2;
  const lat = Math.max(3, Math.ceil(params.width / 0.5) + 1);
  const low = new Array(N);
  const origin = toWorld([0, 0, 0]);
  const at = (x, z, u, s, y) => {
    const w = toWorld([x + s.tz * u * s.m, y, z - s.tx * u * s.m]);
    return groundAt(w[0], w[2], w[1]);
  };
  const maxBank = (ROAD_KINDS[params.kind] || ROAD_KINDS.road).bank;
  const bank = new Array(N);
  const samples = new Array(N);
  // Pass 1: what is under each station, and the crossfall it wants.
  for (let i = 0; i < N; i++) {
    const s = st[i];
    const got = [];                                 // [u, level, floor, soft, over]
    const probe = (x, z, y) => {
      for (let j = 0; j < lat; j++) {
        const u = -hw + (params.width * j) / (lat - 1);
        // A number (a hard surface), or { y, floor, soft, over }: `y` is the
        // level it must clear, `floor` the ground the skirt must reach
        // below, `soft` means that ground is terrain (grading may cut it),
        // and `over` is the level that rides over a road laid before it.
        const g = at(x, z, u, s, y);
        if (g !== null) got.push(typeof g === 'number' ? [u, g, g, false, undefined] : [u, g.y, g.floor ?? g.y, !!g.soft, g.over]);
      }
    };
    probe(s.x, s.z, s.y);
    for (const nb of [i - 1, i + 1]) {
      const o = st[params.closed ? (nb + N) % N : nb];
      if (!o || o === s) continue;
      probe((s.x + o.x) / 2, (s.z + o.z) / 2, (s.y + o.y) / 2);
    }
    samples[i] = got;
    if (!got.length) { bank[i] = 0; continue; }
    // Crossfall: the least-squares side slope, limited to the kind's bank.
    // Across another road the limit gives way: a street meeting a lane on a
    // 12% grade must tilt to it, or it stands above the lane's high side.
    let su = 0, sg = 0, suu = 0, sug = 0;
    for (const [u, g] of got) { su += u; sg += g; suu += u * u; sug += u * g; }
    const den = got.length * suu - su * su;
    const lim = got.some((q) => q[4] !== undefined) ? Math.max(maxBank, 0.3) : maxBank;
    bank[i] = den > 1e-9 ? Math.max(-lim, Math.min(lim, (got.length * sug - su * sg) / den)) : 0;
  }
  // The crossfall changes gradually: a jump between stations twists the
  // strip between them, and a twisted quad's two triangles sit up to a
  // quarter of the twist off the surface it stands for (30 cm, at a junction).
  const rawBank = bank.slice();
  for (let i = 0; i < N; i++) {
    let sum = 0, n = 0;
    for (let k = -3; k <= 3; k++) {
      const j = params.closed ? (i + k + N) % N : i + k;
      if (j < 0 || j >= N) continue;
      sum += rawBank[j]; n++;
    }
    bank[i] = +(sum / n).toFixed(4);
  }
  // Pass 2: what the ground under each station asks for.
  const graded_ = !!params.grade;
  const want = new Array(N), hard = new Array(N).fill(-Infinity), gmax = new Array(N).fill(null), others = new Array(N).fill(null), soft = new Array(N).fill(false);
  for (let i = 0; i < N; i++) {
    const s = st[i], got = samples[i], b = bank[i];
    if (!got.length) { want[i] = s.y; low[i] = s.y; continue; }   // nothing under it: it stays where it was drawn
    let mx = -Infinity, mn = Infinity, mean = 0, nSoft = 0, anyHard = false, oth = -Infinity;
    for (const [u, , f, isSoft, over] of got) {
      mx = Math.max(mx, f - b * u); mn = Math.min(mn, f);
      if (isSoft) { mean += f - b * u; nSoft++; } else if (over === undefined) anyHard = true;
      if (over !== undefined) oth = Math.max(oth, over - b * u);
    }
    // On terrain it may grade, the road takes the best-fit level and the
    // terrain is cut and filled to meet it. On anything else it must sit
    // above the highest point under it.
    soft[i] = nSoft > 0 && !anyHard;
    want[i] = (graded_ && soft[i] ? mean / nSoft : mx) - origin[1];
    if (!(graded_ && soft[i])) hard[i] = mx - origin[1];
    gmax[i] = mx - origin[1]; low[i] = mn - origin[1];
    if (oth > -Infinity) others[i] = oth - origin[1];   // the level that meets the road under it
  }

  // The long profile: as close to what the ground wants as the road's grade
  // allows. Pinned stations (where it meets an earlier road) do not move;
  // lower bounds (hard ground, clearance over a road it bridges) push up.
  const G = params.maxGrade ?? (ROAD_KINDS[params.kind] || ROAD_KINDS.road).grade;
  const segs = params.closed ? N : N - 1;
  const segLen = [];
  for (let i = 0; i < segs; i++) { const p = st[i], q = st[(i + 1) % N]; segLen.push(Math.hypot(q.x - p.x, q.z - p.z)); }
  const solve = (lbs, pins) => {
    const p = want.map((v, i) => (pins[i] !== undefined ? pins[i] : Math.max(v, lbs[i])));
    for (let it = 0; it < 600; it++) {
      let worst = 0;
      // Alternate the sweep, so a constraint reaches both ways along the road.
      for (let n = 0; n < segs; n++) {
        const i = it % 2 ? segs - 1 - n : n, j = (i + 1) % N;
        const lim = G * segLen[i], d = p[j] - p[i], ex = Math.abs(d) - lim;
        if (ex <= 1e-6) continue;
        worst = Math.max(worst, ex);
        const fi = pins[i] !== undefined, fj = pins[j] !== undefined;
        if (fi && fj) continue;
        const sg = Math.sign(d);
        // Lowering is blocked by a bound, so whichever side is free moves.
        const mi = fi ? 0 : fj ? ex : ex / 2, mj = fi ? ex : fj ? 0 : ex / 2;
        p[i] += sg * mi; p[j] -= sg * mj;
        if (!fi) p[i] = Math.max(p[i], lbs[i]);
        if (!fj) p[j] = Math.max(p[j], lbs[j]);
      }
      if (worst < 1e-4) break;
    }
    return p;
  };
  const none = [];
  const pA = solve(hard, none);
  // Every road under it is met, bridged or passed beneath, by where the road
  // would be without it: within MEET_BAND it is a junction (or a bridge, if
  // this road bridges what it crosses); far above it, a bridge; far below,
  // it passes under (that road is a bridge already).
  const lbs = hard.slice(), pins = [], clear = new Array(N).fill(false);
  for (let i = 0; i < N; i++) {
    if (others[i] === null) continue;
    const diff = pA[i] - others[i];
    if (params.crossing === 'bridge' || diff > MEET_BAND) { lbs[i] = Math.max(lbs[i], others[i] + OVERPASS_CLEAR); clear[i] = true; }
    else if (diff >= -MEET_BAND) pins[i] = others[i];
  }
  let p = solve(lbs, pins);
  // Smooth what the grade limit left (pins and bounds still hold).
  const sm = p.map((_, i) => {
    let sum = 0, n = 0;
    for (let k = -2; k <= 2; k++) {
      const j = params.closed ? (i + k + N) % N : i + k;
      if (j < 0 || j >= N) continue;
      sum += p[j]; n++;
    }
    return pins[i] !== undefined ? pins[i] : Math.max(sum / n, lbs[i]);
  });
  p = sm;

  // Bridges: wherever it stands BRIDGE_CLEAR above the ground (or crosses a
  // road it bridges), a deck on piers instead of an embankment. Runs closer
  // than 3 stations merge; a run of fewer than 3 stays an embankment. Each
  // deck runs straight from abutment to abutment.
  const span = new Array(N).fill(false);
  if (params.bridges !== 'off') {
    for (let i = 0; i < N; i++) {
      if (gmax[i] === null) continue;
      const under = clear[i] ? Math.max(gmax[i], others[i] - LAYER_STEP + lift) : gmax[i];
      span[i] = clear[i] || p[i] - under > BRIDGE_CLEAR;
    }
    const runs = spanRuns(span, 3, 3);
    span.fill(false);
    // The deck is the straight line between its abutments -- but a FLOOR,
    // not the answer: re-solved over it, a clearance it must keep (a road it
    // bridges) ramps up at the grade limit. Setting the deck to the line and
    // then lifting just the cleared stations left a 3 m step mid-deck that a
    // character walked straight into.
    if (runs.length) {
      const lbs2 = lbs.slice();
      for (const [a, b] of runs) {
        const L = a > 0 ? a - 1 : a, R = b < N - 1 ? b + 1 : b;
        for (let i = a; i <= b; i++) {
          span[i] = true;
          const t = st[R].s - st[L].s > 1e-9 ? (st[i].s - st[L].s) / (st[R].s - st[L].s) : 0;
          lbs2[i] = Math.max(lbs2[i], p[L] + (p[R] - p[L]) * t);
        }
      }
      const q = solve(lbs2, pins);
      for (let i = 0; i < N; i++) p[i] = q[i];
    }
  }

  const top = new Array(N), bottom = new Array(N), graded = new Array(N);
  const deck = (ROAD_KINDS[params.kind] || ROAD_KINDS.road).deck;
  for (let i = 0; i < N; i++) {
    graded[i] = graded_ && soft[i] && !span[i];
    top[i] = +(p[i] + lift).toFixed(4);
    if (span[i]) { bottom[i] = +(p[i] + lift - Math.abs(bank[i]) * hw - deck).toFixed(4); continue; }
    // Below the lowest ground AND below the low edge of a banked top -- then
    // down to a 10 cm step, less 2 cm per layer, so the undersides of two
    // crossing roads can never share a plane (they did, by chance, buried in
    // the open world's hill: 0.9 m² of z-fight nobody could see but the audit).
    const raw = Math.min(low[i], p[i] - Math.abs(bank[i]) * hw) + lift - SKIRT;
    bottom[i] = +(Math.floor(raw / 0.1) * 0.1 - 0.02 * (layer % 5) - 0.005).toFixed(4);
  }
  // joins: stations pinned to a road laid before it. span: bridge deck.
  // under: stations over a road it bridges (no pier there). ground: the
  // lowest ground under each station, for a pier's foot.
  const joins = st.map((_, i) => pins[i] !== undefined);
  return { top, bottom, bank, graded, joins, span, under: clear, ground: low.map((v) => +(+v).toFixed(4)) };
}

/** Runs of true in `flags` as [first, last], gaps up to `gap` closed, runs shorter than `min` dropped. */
export function spanRuns(flags, gap = 3, min = 3) {
  const runs = [];
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    const last = runs[runs.length - 1];
    if (last && i - last[1] - 1 <= gap) last[1] = i; else runs.push([i, i]);
  }
  return runs.filter(([a, b]) => b - a + 1 >= min);
}

/**
 * Cut and fill a terrain to the roads graded across it. Pure, and never
 * touches `heights` (the terrain's own cache): returns a new array, or null
 * when no road grades this terrain.
 *
 * Each road is { hw, lift, closed, pts: [{ x, z, top, bank, graded }] } in
 * the TERRAIN's local frame (top in its local y). Within the road's core --
 * its half-width plus one terrain cell, so every triangle under the road is
 * graded at all three corners -- the ground goes to GRADE_DROP below the
 * underside of the lift; beyond, it blends back to the original over
 * 2 m + half the width. Where cores meet (a crossing), the ground takes the
 * LOWER, so no road's grading lifts the ground into another road; and a core
 * always beats another road's blend.
 */
export function gradeHeights(heights, tp, roads, pads = []) {
  const { res, size } = tp;
  const cx = size[0] / (res - 1), cz = size[1] / (res - 1), cell = Math.max(cx, cz);
  const h = Float64Array.from(heights);
  const cap = new Float64Array(res * res).fill(Infinity), padCap = new Float64Array(res * res).fill(Infinity), padIn = new Float64Array(res * res).fill(Infinity);
  let touched = false;
  const blends = [];
  const bestD = new Float64Array(res * res), bestT = new Float64Array(res * res), bestW = new Float64Array(res * res), bestC = new Uint8Array(res * res);
  for (const r of roads) {
    const P = r.pts, N = P.length;
    const segs = r.closed ? N : N - 1;
    const core = r.hw + cell * 0.75, F = 2 + r.hw;   // core: the straight-road reach (mitres widen it per segment)
    const drop = r.lift + GRADE_DROP + cell * 0.01;   // coarse grids sag more between vertices
    bestD.fill(Infinity);
    const used = [];
    // Where the grade changes at a station (a kink), the straight chord of a
    // terrain cell across it stands above the road by up to a quarter of the
    // change times the cell: a street pinned to the lane it meets bent 30%
    // in one station and the ground showed through by 2 cm.
    const slope = [];
    for (let i = 0; i < segs; i++) { const A = P[i], B = P[(i + 1) % N]; slope.push((B.top - A.top) / (Math.hypot(B.x - A.x, B.z - A.z) || 1)); }
    const kink = (i) => {
      const prev = r.closed ? slope[(i - 1 + segs) % segs] : slope[i - 1], next = r.closed ? slope[(i + 1) % segs] : slope[i + 1];
      return Math.max(prev === undefined ? 0 : Math.abs(slope[i] - prev), next === undefined ? 0 : Math.abs(next - slope[i])) * cell / 4;
    };
    for (let i = 0; i < segs; i++) {
      const A = P[i], B = P[(i + 1) % N];
      if (!A.graded || !B.graded) continue;
      const sag = kink(i);
      const reach = core * 2 + F;
      const x0 = Math.min(A.x, B.x) - reach, x1 = Math.max(A.x, B.x) + reach, z0 = Math.min(A.z, B.z) - reach, z1 = Math.max(A.z, B.z) + reach;
      const i0 = Math.max(0, Math.floor((x0 + size[0] / 2) / cx)), i1 = Math.min(res - 1, Math.ceil((x1 + size[0] / 2) / cx));
      const j0 = Math.max(0, Math.floor((z0 + size[1] / 2) / cz)), j1 = Math.min(res - 1, Math.ceil((z1 + size[1] / 2) / cz));
      const dx = B.x - A.x, dz = B.z - A.z, L2 = dx * dx + dz * dz || 1e-12, L = Math.sqrt(L2);
      // The outside of a mitred bend reaches hw x m from the centreline.
      const m = Math.max(A.m || 1, B.m || 1), coreS = r.hw * m + cell * 0.75;
      for (let ix = i0; ix <= i1; ix++) {
        const x = -size[0] / 2 + ix * cx;
        for (let iz = j0; iz <= j1; iz++) {
          const z = -size[1] / 2 + iz * cz;
          const t = Math.max(0, Math.min(1, ((x - A.x) * dx + (z - A.z) * dz) / L2));
          const d = Math.hypot(x - A.x - dx * t, z - A.z - dz * t);
          if (d > coreS + F) continue;
          const v = ix * res + iz;
          if (d >= bestD[v]) continue;
          if (bestD[v] === Infinity) used.push(v);
          // Signed lateral offset (+ is left of travel, as in roadProfile), clamped to the road.
          const u = Math.max(-r.hw, Math.min(r.hw, ((x - A.x) * dz - (z - A.z) * dx) / L / m));
          bestD[v] = d;
          // Less the twist: a strip whose crossfall changes between its
          // stations is two triangles, which sag below the blended surface
          // by up to a quarter of the change across them.
          bestT[v] = A.top + (B.top - A.top) * t + (A.bank + (B.bank - A.bank) * t) * u - drop - Math.abs(B.bank - A.bank) * Math.abs(u) / 2 - sag;
          const s = d <= coreS ? 0 : (d - coreS) / F;
          bestW[v] = 1 - s * s * (3 - 2 * s);
          bestC[v] = d <= coreS ? 1 : 0;
        }
      }
    }
    for (const v of used) {
      touched = true;
      if (bestC[v]) cap[v] = Math.min(cap[v], bestT[v]);
      else blends.push([v, bestT[v], bestW[v]]);
    }
  }
  // Pads: a junction's corner fillets lie outside both roads, so their ground
  // is no road's core. Every vertex under a pad (or within 1.5 cells of its
  // edge) goes to the pad's level there -- a function of (x, z), because
  // one flat level for a fillet on a slope cut the ground 67 cm out from
  // under the road beside it.
  for (const pad of pads) {
    const xs = pad.poly.map((q) => q[0]), zs = pad.poly.map((q) => q[1]);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - cell + size[0] / 2) / cx)), i1 = Math.min(res - 1, Math.ceil((Math.max(...xs) + cell + size[0] / 2) / cx));
    const j0 = Math.max(0, Math.floor((Math.min(...zs) - cell + size[1] / 2) / cz)), j1 = Math.min(res - 1, Math.ceil((Math.max(...zs) + cell + size[1] / 2) / cz));
    for (let ix = i0; ix <= i1; ix++) for (let iz = j0; iz <= j1; iz++) {
      const p = [-size[0] / 2 + ix * cx, -size[1] / 2 + iz * cz];
      // 1.5 cells: every terrain triangle touching the pad is graded at all
      // three corners, or a steep cut beside it rises through its edge.
      if (!inPoly(p, pad.poly) && polyDist(p, pad.poly) > cell * 1.5) continue;
      const v = ix * res + iz;
      const y = pad.top ? padTop(pad, p) - pad.below : typeof pad.y === 'function' ? pad.y(p[0], p[1]) : pad.y;
      // Under the pad it wins outright (the pad covers that ground); around
      // its edge it gives way to any road core.
      if (inPoly(p, pad.poly)) padIn[v] = Math.min(padIn[v], y); else padCap[v] = Math.min(padCap[v], y);
      touched = true;
    }
  }
  if (!touched) return null;
  // Blends first, then every core wins outright: a later road's soft edge
  // must not pull the ground out from under an earlier road (it did, leaving
  // the lane's edge 0.9 m above the ground where the street's verge passed).
  // A pad shapes only ground no road's core already holds: on a slope two
  // roads disagree near a corner, and a pad cutting under one of them left
  // its edge half a metre above the ground.
  for (const [v, t, w] of blends) if (cap[v] === Infinity && padCap[v] === Infinity && padIn[v] === Infinity) h[v] += (t - h[v]) * w;
  for (let v = 0; v < h.length; v++) {
    if (cap[v] < Infinity) h[v] = cap[v]; else if (padCap[v] < Infinity) h[v] = padCap[v];
    // Under a pad its own level wins -- but by no more than 20 cm under a
    // road's core (a fillet is only laid where the roads agree within 15).
    if (padIn[v] < h[v]) h[v] = cap[v] < Infinity ? Math.max(padIn[v], cap[v] - 0.2) : padIn[v];
  }
  return h;
}

/**
 * A pad's own top surface under a point: inside, interpolated across its
 * ear triangles; outside, at the nearest point of its edge. The ground under
 * a fillet follows the fillet, not either road's guess beside it.
 */
function padTop(pad, p) {
  const P = pad.poly, Y = pad.top;
  if (inPoly(p, P)) {
    for (const [a, b, c] of pad.tris || (pad.tris = earClip(P))) {
      const A = P[a], B = P[b], C = P[c];
      const den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
      if (Math.abs(den) < 1e-12) continue;
      const w1 = ((B[1] - C[1]) * (p[0] - C[0]) + (C[0] - B[0]) * (p[1] - C[1])) / den;
      const w2 = ((C[1] - A[1]) * (p[0] - C[0]) + (A[0] - C[0]) * (p[1] - C[1])) / den;
      const w3 = 1 - w1 - w2;
      if (w1 >= -1e-9 && w2 >= -1e-9 && w3 >= -1e-9) return w1 * Y[a] + w2 * Y[b] + w3 * Y[c];
    }
  }
  let best = Infinity, y = Y[0];
  for (let i = 0; i < P.length; i++) {
    const j = (i + 1) % P.length, a = P[i], b = P[j];
    const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-12;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
    const d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    if (d < best) { best = d; y = Y[i] + (Y[j] - Y[i]) * t; }
  }
  return y;
}

function inPoly(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) c = !c;
  }
  return c;
}
function polyDist(p, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-12;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
    best = Math.min(best, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t));
  }
  return best;
}

/**
 * Layers for a list of road footprints ({ min:[x,z], max:[x,z] }, in scene
 * order): each road takes the lowest layer no EARLIER overlapping road uses,
 * so two that cross never share a top height.
 */
export function roadLayers(boxes) {
  const layers = [];
  boxes.forEach((b, i) => {
    const used = new Set();
    for (let j = 0; j < i; j++) {
      const o = boxes[j];
      if (o.min[0] <= b.max[0] + 0.5 && b.min[0] <= o.max[0] + 0.5 && o.min[1] <= b.max[1] + 0.5 && b.min[1] <= o.max[1] + 0.5) used.add(layers[j]);
    }
    let L = 0;
    while (used.has(L) && L < 8) L++;
    layers.push(L);
  });
  return layers;
}
