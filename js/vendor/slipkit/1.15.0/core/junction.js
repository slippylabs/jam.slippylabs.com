// Junction furniture: rounded kerb corners and zebra crossings where two
// roads meet at grade. Pure: no three.js. compile.js finds the junctions,
// masks the roads' kerbs flat where these pieces will stand, and hands the
// pieces (with heights read off the draped roads) to the later road's
// geometry as extra parts.
//
// At each junction the two roads are taken as straight through the point
// where their centrelines cross (or where a road that ENDS at another would
// reach its centreline -- a T). Every pair of half-lines that both carry on
// at least a corner's length makes a corner:
//
//   - two streets: a raised PAVEMENT piece that wraps the corner. Its kerb
//     is the two roads' kerb lines joined by an arc of the kerb radius,
//     tangent to both; behind it, the pavements' outer edges. Each road's own
//     pavement is flattened under it, out past where the arc meets it.
//   - anything else: a flat FILLET of carriageway filling the square corner
//     between the two road edges, out to the same arc.
//
// Zebra crossings are white bars across a road's carriageway on each
// approach, just behind the kerb returns, for a road whose style says so.
//
// The rules, each re-checked by tools/junction.mjs:
//   - a piece never shares a plane with a road: a pavement piece stands
//     1.2 cm proud of the pavement it overlaps, its kerb 2 cm behind the
//     road's kerb line and its back 5 cm inside the road's edge; a fillet sits
//     4 mm under the road surface it tucks beneath; bars stand 1.2 cm proud.
//   - an arc tangent to both kerb lines, of radius at most the corner can
//     hold: a shallow angle would push the tangent points 40 m down the road.

import { roadStations, roadCarriage, roadJunctionStyle, stationStep, KERB } from './road.js';
import { qrot, qconj } from './vec.js';

export const KERB_LIP = 0.012;      // a pavement piece stands this far proud of a pavement it overlaps
export const BAR_PROUD = 0.012;     // a zebra bar stands this far proud of the road
export const FILLET_TUCK = 0.004;   // a fillet sits this far under a road surface it tucks beneath
export const CROSSWALK = '#f2f2ec';

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
// Left of travel, as a road's profile has it: (tz, -tx).
const left = (d) => [d[1], -d[0]];

/** Where line p + d t meets line q + e u, or null when they are parallel. */
function meet(p, d, q, e) {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(q, p), e) / den;
  return add(p, mul(d, t));
}

/**
 * A road's centreline in world XZ: { pts, s, total, closed }, from its
 * stations and its local-to-world map (roads turn about Y only).
 */
export function worldLine(params, toWorld) {
  const st = roadStations(params);
  const pts = st.map((q) => { const w = toWorld([q.x, 0, q.z]); return [w[0], w[2]]; });
  const s = st.map((q) => q.s);
  const total = params.closed && pts.length > 2 ? s[s.length - 1] + len(sub(pts[0], pts[pts.length - 1])) : s[s.length - 1];
  return { pts, s, total, closed: params.closed };
}

function segments(L) {
  const n = L.pts.length, segs = L.closed ? n : n - 1, out = [];
  for (let i = 0; i < segs; i++) {
    const a = L.pts[i], b = L.pts[(i + 1) % n];
    const d = sub(b, a), l = len(d);
    if (l < 1e-9) continue;
    out.push({ a, d: mul(d, 1 / l), l, s0: L.s[i] });
  }
  return out;
}

/** Arc length still to run along L from s, forwards (+1) or backwards (-1). */
function runLeft(L, s, dir) {
  if (L.closed) return Infinity;
  return dir > 0 ? L.total - s : s;
}

/**
 * The points where two roads meet: [{ O, a, b, sA, sB }] -- O in world XZ, a
 * and b their unit directions there (each the way its road runs), sA/sB the
 * arc length along each. A crossing of the centrelines counts, and so does a
 * road that ENDS within the other's width (+50 cm): its end tangent is carried
 * on to the other's centreline (a T-junction).
 */
export function meetingPoints(A, B, hwA, hwB) {
  const out = [];
  const SA = segments(A), SB = segments(B);
  for (const p of SA) for (const q of SB) {
    const den = cross(p.d, q.d);
    if (Math.abs(den) < 1e-9) continue;
    const w = sub(q.a, p.a);
    const t = cross(w, q.d) / den, u = cross(w, p.d) / den;
    if (t < 0 || t > p.l || u < 0 || u > q.l) continue;
    out.push({ O: add(p.a, mul(p.d, t)), a: p.d, b: q.d, sA: p.s0 + t, sB: q.s0 + u });
  }
  // Ends: a road stopping inside the other.
  const ends = (X, SX, Y, SY, hwY, flip) => {
    if (X.closed) return;
    for (const [i, outward] of [[0, -1], [X.pts.length - 1, 1]]) {
      const E = X.pts[i];
      const seg = outward > 0 ? SX[SX.length - 1] : SX[0];
      if (!seg) continue;
      const e = mul(seg.d, outward);
      // Nearest approach of Y's centreline to E.
      let best = Infinity;
      for (const q of SY) {
        const t = Math.max(0, Math.min(q.l, dot(sub(E, q.a), q.d)));
        best = Math.min(best, len(sub(E, add(q.a, mul(q.d, t)))));
      }
      if (best > hwY + 0.5) continue;
      if (out.some((m) => len(sub(m.O, E)) < hwY * 2 + 1)) continue;   // a crossing already covers it
      // Carry the end on to Y's centreline.
      let hit = null;
      for (const q of SY) {
        const den = cross(e, q.d);
        if (Math.abs(den) < 1e-9) continue;
        const w = sub(q.a, E);
        const t = cross(w, q.d) / den, u = cross(w, e) / den;
        if (t < -0.01 || t > hwY + 1 || u < 0 || u > q.l) continue;
        if (!hit || t < hit.t) hit = { t, O: add(E, mul(e, t)), y: q.d, sY: q.s0 + u };
      }
      if (!hit) continue;
      const sX = X.s[i] + outward * hit.t;
      // X is road B unless flipped (then X is A and Y is B).
      out.push(flip ? { O: hit.O, a: seg.d, b: hit.y, sA: sX, sB: hit.sY } : { O: hit.O, a: hit.y, b: seg.d, sA: hit.sY, sB: sX });
    }
  };
  ends(B, SB, A, SA, hwA, false);
  ends(A, SA, B, SB, hwB, true);
  // A crossing exactly on a shared station is found by every segment that
  // touches it (four, at a station on each road): keep one.
  return out.filter((m, i) => !out.slice(0, i).some((o) => len(sub(o.O, m.O)) < 1));
}

/**
 * The kerb corner at K between edges running da and db from it: the arc of
 * radius R tangent to both, its tangent points, and each edge's outward
 * normal (pointing away from its own road, toward the other edge).
 */
function cornerFrom(K, da, db, R) {
  const nA = mul(left(da), Math.sign(dot(left(da), db)) || 1), nB = mul(left(db), Math.sign(dot(left(db), da)) || 1);
  const phi = Math.acos(Math.max(-1, Math.min(1, dot(da, db))));
  const half = phi / 2;
  const tlen = R > 0 ? R / Math.tan(half) : 0;
  const TA = add(K, mul(da, tlen)), TB = add(K, mul(db, tlen));
  const arc = [];
  let C = K;
  if (R > 0) {
    C = add(K, mul(norm(add(da, db)), R / Math.sin(half)));
    const v0 = sub(TA, C), v1 = sub(TB, C);
    const ang = Math.atan2(cross(v0, v1), dot(v0, v1));
    const n = Math.max(2, Math.ceil(Math.abs(ang) / (Math.PI / 24)));
    for (let k = 0; k <= n; k++) {
      const a = (ang * k) / n, c = Math.cos(a), sn = Math.sin(a);
      arc.push(add(C, [v0[0] * c - v0[1] * sn, v0[0] * sn + v0[1] * c]));
    }
  } else arc.push(K);
  return { K, TA, TB, arc, nA, nB, tlen, phi, C };
}

/** The same corner with both edges moved out (+) or in (-) by dA, dB: a parallel corner. */
function shifted(c, dA, dB, R) {
  const K = meet(add(c.K, mul(c.nA, dA)), c.da, add(c.K, mul(c.nB, dB)), c.db);
  return K ? { ...cornerFrom(K, c.da, c.db, R), da: c.da, db: c.db } : null;
}

/** A road's edge in world XZ: its centreline moved `off` along its own left normal times `side`. */
function offsetLine(L, off, side) {
  const P = L.pts, n = P.length;
  return P.map((p, i) => {
    const a = P[L.closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = P[L.closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const t = norm(sub(b, a));
    return add(p, mul(left(t), off * side));
  });
}

/**
 * Where the two edges facing a corner actually cross, near O -- on the
 * roads' real (possibly curving) edges, not on straight lines through O: a
 * lane curving through a junction put a fillet 4 m off its edge that way.
 * Returns { K, da, db } with the edges' directions there, or null.
 */
function edgeMeet(A, B, O, da0, db0, offA, offB, sideA, sideB) {
  const EA = offsetLine(A, offA, sideA), EB = offsetLine(B, offB, sideB);
  const segs = (E, closed) => { const out = []; for (let i = 0; i + 1 < E.length + (closed ? 1 : 0); i++) out.push([E[i], E[(i + 1) % E.length]]); return out; };
  let best = null;
  for (const [p0, p1] of segs(EA, A.closed)) {
    const d = sub(p1, p0), l = len(d);
    if (l < 1e-9 || len(sub(p0, O)) > 40) continue;
    for (const [q0, q1] of segs(EB, B.closed)) {
      const e = sub(q1, q0), m = len(e);
      if (m < 1e-9 || len(sub(q0, O)) > 40) continue;
      const den = cross(d, e);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(q0, p0), t = cross(w, e) / den, u = cross(w, d) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const K = add(p0, mul(d, t));
      // In this corner's quadrant: on the far side of O along both half-lines.
      if (dot(sub(K, O), da0) < -0.5 || dot(sub(K, O), db0) < -0.5) continue;
      const dist = len(sub(K, O));
      if (!best || dist < best.dist) {
        const ua = norm(d), ub = norm(e);
        best = { dist, K, da: dot(ua, da0) >= 0 ? ua : mul(ua, -1), db: dot(ub, db0) >= 0 ? ub : mul(ub, -1) };
      }
    }
  }
  return best;
}

/** Position and direction at arc length s along a world centreline. */
function frameAt(L, s) {
  const P = L.pts, n = P.length;
  if (L.closed) s = ((s % L.total) + L.total) % L.total;
  for (let i = 0; i + 1 < n + (L.closed ? 1 : 0); i++) {
    const s0 = L.s[i], s1 = i + 1 < n ? L.s[i + 1] : L.total;
    if (s <= s1 || i + 2 === n + (L.closed ? 1 : 0)) {
      const a = P[i], b = P[(i + 1) % n], t = s1 - s0 > 1e-9 ? (s - s0) / (s1 - s0) : 0;
      return { p: add(a, mul(sub(b, a), t)), d: norm(sub(b, a)) };
    }
  }
  return { p: P[n - 1], d: norm(sub(P[n - 1], P[n - 2])) };
}

/**
 * How far a road surface sags below the straight chord of each polygon edge
 * (sampled every 50 cm): a piece whose corners sit on the road but whose
 * edges run straight would stand proud of it by that much in between. Its
 * corners are not split instead -- a corner in the middle of a straight edge
 * with a height of its own leaves a sliver standing in the wall's plane.
 */
export function chordSag(poly, level) {
  let worst = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const n = Math.ceil(len(sub(b, a)) / 0.5);
    if (n < 2) continue;
    const ya = level(a[0], a[1]), yb = level(b[0], b[1]);
    for (let k = 1; k < n; k++) {
      const p = add(a, mul(sub(b, a), k / n));
      worst = Math.max(worst, ya + (yb - ya) * (k / n) - level(p[0], p[1]));
    }
  }
  return worst;
}

/**
 * Plan a junction between road a (earlier) and road b, from their world
 * centrelines and params. Returns null, or
 *   { O, corners: [...], zones: [{ road: 0|1, nA, da, O, K, reach }] (where a
 *     road's pavement must lie flat), crossings: [...] }
 * Pieces carry XZ only; heights are read off the draped roads later.
 */
export function planJunction(m, A, B) {
  const ra = roadJunctionStyle(A.params), rb = roadJunctionStyle(B.params);
  const ca = roadCarriage(A.params), cb = roadCarriage(B.params);
  const hwA = A.params.width / 2, hwB = B.params.width / 2;
  const streets = A.params.kind === 'street' && B.params.kind === 'street';
  const offA = streets ? ca.ca : hwA, offB = streets ? cb.ca : hwB;
  const R0 = Math.min(ra.radius, rb.radius);
  const corners = [], zones = [];
  const halves = (L, s, off, R) => [1, -1].filter((h) => runLeft(L, s, h) >= off + R + 2);
  const HA = halves(A.line, m.sA, offB, R0), HB = halves(B.line, m.sB, offA, R0);
  for (const ha of HA) for (const hb of HB) {
    const da0 = mul(m.a, ha), db0 = mul(m.b, hb);
    if (Math.abs(cross(da0, db0)) < 0.25) continue;                 // too shallow to make a corner
    // Which side of each road (its own left = +1) faces this corner.
    const sideA = Math.sign(dot(left(m.a), db0)) || 1, sideB = Math.sign(dot(left(m.b), da0)) || 1;
    const hit = edgeMeet(A.line, B.line, m.O, da0, db0, offA, offB, sideA, sideB);
    const K = hit ? hit.K : meet(add(m.O, mul(left(m.a), offA * sideA)), da0, add(m.O, mul(left(m.b), offB * sideB)), db0);
    if (!K) continue;
    const da = hit ? hit.da : da0, db = hit ? hit.db : db0;
    if (Math.abs(cross(da, db)) < 0.25) continue;
    const phi = Math.acos(Math.max(-1, Math.min(1, dot(da, db))));
    // A radius the corner can hold: tangent points within 10 m of the corner,
    // and (two streets) an arc that stays inside the pavements it joins.
    let R = Math.min(R0, 10 * Math.tan(phi / 2));
    if (streets) R = Math.min(R, 3.2 * Math.min(ca.pave, cb.pave));
    const c = { ...cornerFrom(K, da, db, R), da, db };
    const corner = { R, streets, ...c };
    if (streets) {
      // The piece: kerb 2 cm behind the kerb lines, back 5 cm inside the edges.
      const k = shifted(c, 0.02, 0.02, R);
      if (!k) continue;
      // Where the pavements' outer edges meet. At an acute corner that is
      // further out than the kerb's own reach, and an arm stopping short of
      // it folds the piece over itself.
      const KO = meet(add(k.K, mul(k.nA, ca.pave - 0.07)), da, add(k.K, mul(k.nB, cb.pave - 0.07)), db);
      if (!KO) continue;
      const arm = (width, d) => Math.max(c.tlen + 1 + stationStep(width) + 0.3, dot(sub(KO, k.K), d) + 0.5);
      const lenA = arm(A.params.width, da), lenB = arm(B.params.width, db);
      const SAin = add(k.K, mul(da, lenA)), SBin = add(k.K, mul(db, lenB));
      const SAout = add(SAin, mul(k.nA, ca.pave - 0.07)), SBout = add(SBin, mul(k.nB, cb.pave - 0.07));
      corner.poly = [SAin, SAout, KO, SBout, SBin, ...k.arc.slice().reverse()];
      corner.type = 'pavement';
    } else if (R > 0.05) {
      // The fillet: the corner out to the arc, tucked 20 cm under both roads.
      const k2 = shifted(c, -0.2, -0.2, 0);
      if (!k2) continue;
      corner.poly = [k2.K, sub(c.TA, mul(c.nA, 0.2)), ...c.arc, sub(c.TB, mul(c.nB, 0.2))];
      corner.type = 'fillet';
    } else continue;
    // Each road's pavement lies flat wherever the corner piece or the flare
    // will be (a street meeting a road too: a turning car must not meet a
    // kerb inside the curve).
    zones.push({ road: 0, O: m.O, n: c.nA, d: da, K: c.K, reach: c.tlen + 1 });
    zones.push({ road: 1, O: m.O, n: c.nB, d: db, K: c.K, reach: c.tlen + 1 });
    corners.push(corner);
  }
  // Zebra crossings: across each road that wants them, on every approach,
  // just behind the kerb returns.
  const crossings = [];
  for (const [ri, R, H, style, carr, dir, s0O] of [[0, A, HA, ra, ca, m.a, m.sA], [1, B, HB, rb, cb, m.b, m.sB]]) {
    if (!style.crosswalks) continue;
    const hw = R.params.width / 2;
    const range = (R.params.kind === 'street' ? carr.ca : hw - 0.5) - 0.35;
    if (range < 0.8) continue;
    for (const h of H) {
      const d0 = mul(dir, h);
      const mine = corners.filter((c) => dot(ri === 0 ? c.da : c.db, d0) > 0.5);
      if (!mine.length) continue;
      // Behind the kerb returns, measured along this road from the junction.
      const back = Math.max(...mine.map((c) => dot(sub(ri === 0 ? c.TA : c.TB, m.O), d0))) + 0.6;
      const L = R.params.kind === 'street' ? 3 : 4;
      const nb = Math.max(1, Math.floor((2 * range + 0.5) / 1.0));
      const total = nb - 0.5;
      const steps = Math.ceil(L / 0.75);
      const frames = [];
      for (let k = 0; k <= steps; k++) frames.push(frameAt(R.line, s0O + h * (back + (L * k) / steps)));
      const bars = [];
      for (let q = 0; q < nb; q++) {
        const u0 = -total / 2 + q, u1 = u0 + 0.5;
        bars.push(frames.map((f) => { const n = left(f.d); return [add(f.p, mul(n, u0)), add(f.p, mul(n, u1))]; }));
      }
      crossings.push({ road: ri, bars });
    }
  }
  return { O: m.O, corners, zones, crossings, furniture: planFurniture(m, A, B, HA, HB, corners, ca, cb) };
}

// ---------------------------------------------------------------- furniture

const RANK = { street: 3, road: 2, path: 0, trail: 0 };

/**
 * How a junction is controlled: the later road's own setting, else the
 * earlier road's, else by rule --
 *   - a path or trail is not a junction to sign;
 *   - a crossroads where both roads carry traffic and one is a street: signals;
 *   - otherwise the MINOR road stops (the one that ends here, then the lesser
 *     kind, then the narrower, then the later).
 * Returns { mode, minor } (minor: 0 = road A, 1 = road B, or null).
 */
export function junctionControl(A, B, HA, HB) {
  const set = B.params.control !== 'auto' ? B.params.control : A.params.control !== 'auto' ? A.params.control : null;
  const ra = RANK[A.params.kind] ?? 0, rb = RANK[B.params.kind] ?? 0;
  let minor;
  if (HA.length !== HB.length) minor = HA.length < HB.length ? 0 : 1;
  else if (ra !== rb) minor = ra < rb ? 0 : 1;
  else if (A.params.width !== B.params.width) minor = A.params.width < B.params.width ? 0 : 1;
  else minor = 1;
  if (set) return { mode: set, minor };
  if (!ra || !rb) return { mode: 'none', minor };
  if (HA.length === 2 && HB.length === 2 && (ra === 3 || rb === 3)) return { mode: 'signals', minor };
  return { mode: 'stop', minor };
}

/**
 * Where a junction's signals and signs stand, in plan, and which way they
 * face. Traffic drives on the RIGHT: each approach's light or sign stands on
 * the right-hand side of the lane coming in, just past the end of the kerb
 * return and before the crossing, on the pavement (a street) or the verge,
 * facing the traffic coming toward it. One street-name sign stands on the
 * first corner, its upper blade along road A.
 *
 * [{ kind: trafficLight|stopSign|yieldSign|streetSign, at: [x, z], face: [dx, dz], road: 0|1 }]
 * `face` is the way the sign's face (a light's lenses) looks.
 */
function planFurniture(m, A, B, HA, HB, corners, ca, cb) {
  const out = [];
  if (!corners.length) return out;
  const { mode, minor } = junctionControl(A, B, HA, HB);
  const sign = { signals: 'trafficLight', stop: 'stopSign', allstop: 'stopSign', yield: 'yieldSign' }[mode];
  for (const [ri, R, H, carr, dir, s0O] of [[0, A, HA, ca, m.a, m.sA], [1, B, HB, cb, m.b, m.sB]]) {
    if (!sign) break;
    if ((mode === 'stop' || mode === 'yield') && ri !== minor) continue;
    for (const h of H) {
      const d0 = mul(dir, h);
      const mine = corners.filter((c) => dot(ri === 0 ? c.da : c.db, d0) > 0.5);
      if (!mine.length) continue;
      const back = Math.max(...mine.map((c) => dot(sub(ri === 0 ? c.TA : c.TB, m.O), d0)));
      const f = frameAt(R.line, s0O + h * (back + 0.2));
      const out_ = mul(f.d, h);                                // pointing away from the junction
      const hw = R.params.width / 2;
      const off = R.params.kind === 'street' ? carr.ca + 0.6 : hw + 0.7;
      // Right of the traffic coming IN (travelling -out_) is left(out_).
      out.push({ kind: sign, at: add(f.p, mul(left(out_), off)), face: out_, road: ri });
    }
  }
  // A path or trail meeting a road gets no name sign.
  if ((RANK[A.params.kind] ?? 0) && (RANK[B.params.kind] ?? 0) && (roadJunctionStyle(A.params).nameSigns || roadJunctionStyle(B.params).nameSigns)) {
    // On the corner farthest from the signals and signs already placed.
    const far = (c) => Math.min(Infinity, ...out.map((o) => len(sub(o.at, c.arc[c.arc.length >> 1]))));
    const c = corners.reduce((best, x) => (far(x) > far(best) + 1e-9 ? x : best), corners[0]);
    const mid = c.arc[c.arc.length >> 1];
    // Behind the kerb's curve, toward the arc's centre: 50 cm onto a kerb
    // corner's pavement (an acute corner's pavement is narrow past its arc),
    // 90 cm onto a verge.
    const into = c.C && len(sub(c.C, mid)) > 1e-6 ? norm(sub(c.C, mid)) : norm(add(c.nA, c.nB));
    out.push({ kind: 'streetSign', at: add(mid, mul(into, c.type === 'pavement' ? 0.5 : 0.9)), face: c.da, road: 0 });
  }
  return out;
}

/** Is a world XZ point in a zone where a road's pavement must lie flat? */
export function inZone(z, P) {
  const r = sub(P, z.O);
  return dot(r, z.n) > 0 && dot(r, z.d) >= 0 && dot(sub(P, z.K), z.d) <= z.reach;
}

/**
 * The carriageway level of a draped road under a world point: its top
 * (lift included) at the nearest stretch of centreline, plus the crossfall,
 * with the lateral offset held to the road's width. World y.
 */
export function levelOn(prim, x, z) {
  const st = roadStations(prim.params);
  const l = qrot(qconj(prim.q), [x - prim.p[0], 0, z - prim.p[2]]);
  const N = st.length, segs = prim.params.closed ? N : N - 1;
  let best = null;
  for (let i = 0; i < segs; i++) {
    const a = st[i], b = st[(i + 1) % N];
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-12;
    const t = Math.max(0, Math.min(1, ((l[0] - a.x) * dx + (l[2] - a.z) * dz) / L2));
    const d = Math.hypot(l[0] - a.x - dx * t, l[2] - a.z - dz * t);
    if (!best || d < best.d) best = { d, i, j: (i + 1) % N, t, u: ((l[0] - a.x) * dz - (l[2] - a.z) * dx) / Math.sqrt(L2) };
  }
  const D = prim.drape, hw = prim.params.width / 2;
  if (!best) return { y: prim.p[1] + D.top[0], d: Infinity };
  const u = Math.max(-hw, Math.min(hw, best.u));
  const top = D.top[best.i] + (D.top[best.j] - D.top[best.i]) * best.t;
  const bank = (D.bank?.[best.i] ?? 0) + ((D.bank?.[best.j] ?? 0) - (D.bank?.[best.i] ?? 0)) * best.t;
  return { y: prim.p[1] + top + bank * u, d: best.d };
}
