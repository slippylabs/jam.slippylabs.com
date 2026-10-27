// ENGINE: shared with tumble.slippylabs.com -- keep diffs back-portable.
//
// The course's solid pieces ("prims") and the three questions physics asks of
// them: where is it at time t, does this sphere touch it, and how far down is
// it from here. Pure: no three.js, no DOM. The renderer meshes the SAME
// compiled prims and places them with the SAME pose(), so what you see is
// what you collide with.
//
// A prim is a box, an upright cylinder or a sphere, at a rest pose
// (centre + yaw/pitch/roll, three.js 'YXZ' order: R = Ry * Rx * Rz), moved by
// a motion that is a pure function of time -- so the server, the solo Worker
// and the browser's prediction all agree on where every obstacle is without
// sending a single obstacle over the wire.
//
//   motion { type: 'spin',  w, ph, px, pz }           turn about a vertical axis through (px, pz)
//          { type: 'swing', axis: 'x'|'z', a, w, ph, p: [x,y,z] }   rock about a horizontal axis through p
//          { type: 'slide', d: [x,y,z], a, w, ph }    back and forth along d
//          { type: 'roll',  pts: [[x,y,z]...], speed, ph }  along a polyline at constant speed, then round again
//          { type: 'drop',  period, ph, hold, fall, dy, rise }  a tile that holds still, drops dy, waits, rises back
//          { type: 'axle',  axis: 'x'|'z', w, ph, p: [x,y,z] }      turn round and round a horizontal axis through p
//                                                                   (a log rolling in place, a paddle wheel, a big drum)
//
// A prim with `belt: [vx, vz]` is a conveyor: it stands still, but whatever touches it is carried.

const { sin, cos, sqrt, abs, min, max, hypot, atan2 } = Math;

/** An angle folded into (-PI, PI]. */
export const wrap = (a) => atan2(sin(a), cos(a));
/** The wire's precision: four decimal places (every shared record is rounded to it after each step). */
export const q4 = (v) => Math.round(v * 1e4) / 1e4;

export function rotYXZ(yaw = 0, pitch = 0, roll = 0) {
  const cy = cos(yaw), sy = sin(yaw), cx = cos(pitch), sx = sin(pitch), cz = cos(roll), sz = sin(roll);
  // Ry * Rx * Rz, row-major
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}
export function mul3(a, b) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
}
const rx = (a) => { const c = cos(a), s = sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const ry = (a) => { const c = cos(a), s = sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rz = (a) => { const c = cos(a), s = sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
const mv = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

/** Polyline length table for a 'roll' motion. */
function rollTable(pts) {
  const seg = [];
  let L = 0;
  for (let i = 1; i < pts.length; i++) { const d = hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]); seg.push(d); L += d; }
  return { seg, L };
}

/** Turn an authored piece into a compiled prim. */
export function compilePrim(a, id) {
  const p = {
    id, shape: a.shape || 'box', mat: a.mat || 'solid', color: a.color || '#ffffff', pattern: a.pattern || null, color2: a.color2 || null,
    pow: a.pow || 0, ghost: !!a.ghost, tag: a.tag || null, belt: a.belt || null,
    // only: 'ball' | 'bean' -- collides with that alone (a hoop's rim stops balls, not beans).
    // hidden: collides but is never drawn (the glass above the stands, the roof).
    only: a.only || null, hidden: !!a.hidden,
    // kick: a bounce pad that also throws you forward (m/s along your facing); padId: which thrown pad it is.
    kick: a.kick || 0, padId: a.padId ?? null,
    rest: { x: a.x, y: a.y, z: a.z, yaw: a.yaw || 0, pitch: a.pitch || 0, roll: a.roll || 0 },
    motion: a.motion ? { ...a.motion } : null,
  };
  if (p.shape === 'box') { p.hx = a.w / 2; p.hy = a.h / 2; p.hz = a.d / 2; p.reach = hypot(p.hx, p.hy, p.hz); }
  else if (p.shape === 'cyl') { p.r = a.r; p.hh = a.h / 2; p.reach = hypot(p.r, p.hh); }
  else if (p.shape === 'sph') { p.r = a.r; p.reach = a.r; }
  else throw new Error(`prim ${id}: unknown shape ${p.shape}`);
  p.restM = rotYXZ(p.rest.yaw, p.rest.pitch, p.rest.roll);
  const m = p.motion;
  let zMin = p.rest.z - p.reach, zMax = p.rest.z + p.reach;
  if (m) {
    m.ph ||= 0;
    if (m.type === 'spin') {
      m.px ??= p.rest.x; m.pz ??= p.rest.z;
      const R = hypot(p.rest.x - m.px, p.rest.z - m.pz) + p.reach;
      zMin = m.pz - R; zMax = m.pz + R;
    } else if (m.type === 'swing' || m.type === 'axle') {
      // Turning about a z axis keeps a piece's z; about an x axis it sweeps round in y-z.
      if (m.axis !== 'z') {
        const R = hypot(p.rest.y - m.p[1], p.rest.z - m.p[2]) + p.reach;
        zMin = m.p[2] - R; zMax = m.p[2] + R;
      }
    } else if (m.type === 'slide') {
      const e = abs(m.d[2]) * m.a;
      zMin -= e; zMax += e;
    } else if (m.type === 'roll') {
      Object.assign(m, rollTable(m.pts));
      zMin = min(...m.pts.map((q) => q[2])) - p.reach; zMax = max(...m.pts.map((q) => q[2])) + p.reach;
    } else if (m.type === 'drop') {
      m.hold ??= 0.6; m.fall ??= 1; m.rise ??= 1.2;
      m.A = (2 * m.dy) / (m.fall * m.fall);
      if (m.hold * m.period + m.fall + m.rise > m.period) throw new Error(`prim ${id}: drop cycle too short`);
    } else throw new Error(`prim ${id}: unknown motion ${m.type}`);
  }
  p.zMin = zMin; p.zMax = zMax;
  p.moving = !!m;
  return p;
}

/** Where a prim is at time t: { c: [x,y,z], m: row-major 3x3 }, plus `d` (distance rolled) for a ball. */
export function pose(p, t) {
  const r = p.rest, m = p.motion;
  if (!m) return { c: [r.x, r.y, r.z], m: p.restM, d: 0 };
  if (m.type === 'spin') {
    const a = m.w * t + m.ph;
    const R = ry(a);
    const o = mv(R, r.x - m.px, 0, r.z - m.pz);
    return { c: [m.px + o[0], r.y, m.pz + o[2]], m: mul3(R, p.restM), d: 0 };
  }
  if (m.type === 'swing' || m.type === 'axle') {
    const a = m.type === 'axle' ? m.w * t + m.ph : m.a * sin(m.w * t + m.ph);
    const R = m.axis === 'z' ? rz(a) : rx(a);
    const o = mv(R, r.x - m.p[0], r.y - m.p[1], r.z - m.p[2]);
    return { c: [m.p[0] + o[0], m.p[1] + o[1], m.p[2] + o[2]], m: mul3(R, p.restM), d: 0 };
  }
  if (m.type === 'slide') {
    const s = m.a * sin(m.w * t + m.ph);
    return { c: [r.x + m.d[0] * s, r.y + m.d[1] * s, r.z + m.d[2] * s], m: p.restM, d: 0 };
  }
  if (m.type === 'drop') return { c: [r.x, r.y + dropOffset(m, t), r.z], m: p.restM, d: 0 };
  // roll: constant speed along the polyline, round and round; ph is a fraction of a lap
  let s = (m.speed * t + m.ph * m.L) % m.L;
  if (s < 0) s += m.L;
  const d = s;
  let i = 0;
  while (i < m.seg.length - 1 && s > m.seg[i]) { s -= m.seg[i]; i++; }
  const u = m.seg[i] > 0 ? min(1, s / m.seg[i]) : 0;
  const a = m.pts[i], b = m.pts[i + 1];
  return { c: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u], m: p.restM, d };
}

/** A drop tile's height offset at t: 0 while it holds, then it falls (accelerating), waits at -dy, and eases back up. */
function dropOffset(m, t) {
  let u = (t / m.period + m.ph) % 1;
  if (u < 0) u += 1;
  const tau = u * m.period, up = m.hold * m.period;
  if (tau < up) return 0;
  const s = tau - up;
  if (s < m.fall) return -0.5 * m.A * s * s;
  const back = m.period - m.rise;
  if (tau < back) return -m.dy;
  const v = (tau - back) / m.rise;
  return -m.dy * (1 - v * v * (3 - 2 * v));
}
/** How close a drop tile is to dropping: 0 (safe) .. 1 (going now); for the renderer's warning wobble. */
export function dropWarn(p, t, lead = 0.9) {
  const m = p.motion;
  if (!m || m.type !== 'drop') return 0;
  let u = (t / m.period + m.ph) % 1;
  if (u < 0) u += 1;
  const left = m.hold * m.period - u * m.period;
  return left > 0 && left < lead ? 1 - left / lead : 0;
}

/** World -> the prim's local frame. */
export function toLocal(P, x, y, z) {
  const dx = x - P.c[0], dy = y - P.c[1], dz = z - P.c[2], m = P.m;
  return [m[0] * dx + m[3] * dy + m[6] * dz, m[1] * dx + m[4] * dy + m[7] * dz, m[2] * dx + m[5] * dy + m[8] * dz];
}
export function toWorld(P, lx, ly, lz) {
  const m = P.m;
  return [P.c[0] + m[0] * lx + m[1] * ly + m[2] * lz, P.c[1] + m[3] * lx + m[4] * ly + m[5] * lz, P.c[2] + m[6] * lx + m[7] * ly + m[8] * lz];
}
const dirWorld = (P, x, y, z) => mv(P.m, x, y, z);

/** The velocity of the prim's material at world point (x,y,z), from its pose at t and t - h. */
export function velocityAt(p, P1, t, h, x, y, z, cap = 25) {
  if (p.belt) return [p.belt[0], 0, p.belt[1]];
  if (!p.moving) return [0, 0, 0];
  const P0 = pose(p, t - h);
  const l = toLocal(P1, x, y, z);
  const w0 = toWorld(P0, l[0], l[1], l[2]);
  let vx = (x - w0[0]) / h, vy = (y - w0[1]) / h, vz = (z - w0[2]) / h;
  const sp = hypot(vx, vy, vz);
  if (sp > cap) { const k = cap / sp; vx *= k; vy *= k; vz *= k; }
  return [vx, vy, vz];
}

/**
 * Does a sphere (centre x,y,z, radius r) touch prim p posed at P? Fills `out` with the push-out normal
 * (world), the depth, and the contact point; returns false if not touching.
 */
export function contactSphere(p, P, x, y, z, r, out) {
  const l = toLocal(P, x, y, z);
  let qx, qy, qz, inside = false, nx = 0, ny = 0, nz = 0, pen = 0;
  if (p.shape === 'sph') {
    const d = hypot(l[0], l[1], l[2]);
    if (d >= r + p.r) return false;
    if (d < 1e-9) { nx = 0; ny = 1; nz = 0; } else { nx = l[0] / d; ny = l[1] / d; nz = l[2] / d; }
    pen = r + p.r - d;
    qx = nx * p.r; qy = ny * p.r; qz = nz * p.r;
  } else {
    if (p.shape === 'box') {
      qx = max(-p.hx, min(p.hx, l[0])); qy = max(-p.hy, min(p.hy, l[1])); qz = max(-p.hz, min(p.hz, l[2]));
      inside = qx === l[0] && qy === l[1] && qz === l[2];
    } else {   // upright cylinder
      const rr = hypot(l[0], l[2]);
      qy = max(-p.hh, min(p.hh, l[1]));
      if (rr > p.r) { qx = l[0] * p.r / rr; qz = l[2] * p.r / rr; } else { qx = l[0]; qz = l[2]; }
      inside = rr <= p.r && qy === l[1];
    }
    if (!inside) {
      const dx = l[0] - qx, dy = l[1] - qy, dz = l[2] - qz;
      const d = hypot(dx, dy, dz);
      if (d >= r) return false;
      nx = dx / d; ny = dy / d; nz = dz / d; pen = r - d;
    } else if (p.shape === 'box') {
      // The centre is inside: out through the nearest face.
      const ex = p.hx - abs(l[0]), ey = p.hy - abs(l[1]), ez = p.hz - abs(l[2]);
      if (ey <= ex && ey <= ez) { ny = l[1] >= 0 ? 1 : -1; pen = ey + r; qy = ny * p.hy; }
      else if (ex <= ez) { nx = l[0] >= 0 ? 1 : -1; pen = ex + r; qx = nx * p.hx; }
      else { nz = l[2] >= 0 ? 1 : -1; pen = ez + r; qz = nz * p.hz; }
    } else {
      const rr = hypot(l[0], l[2]);
      const ey = p.hh - abs(l[1]), er = p.r - rr;
      if (ey <= er || rr < 1e-9) { ny = l[1] >= 0 ? 1 : -1; pen = ey + r; qy = ny * p.hh; }
      else { nx = l[0] / rr; nz = l[2] / rr; pen = er + r; qx = nx * p.r; qz = nz * p.r; }
    }
  }
  const n = dirWorld(P, nx, ny, nz);
  const q = toWorld(P, qx, qy, qz);
  out.nx = n[0]; out.ny = n[1]; out.nz = n[2]; out.pen = pen;
  out.px = q[0]; out.py = q[1]; out.pz = q[2];
  return true;
}

/** Distance straight down from (x,y,z) to prim p posed at P, or Infinity. Bots and blob shadows use it. */
export function rayDown(p, P, x, y, z) {
  const o = toLocal(P, x, y, z);
  const m = P.m;
  const d = [-m[3], -m[4], -m[5]];
  if (p.shape === 'box') {
    let t0 = -Infinity, t1 = Infinity;
    const h = [p.hx, p.hy, p.hz];
    for (let i = 0; i < 3; i++) {
      if (abs(d[i]) < 1e-9) { if (o[i] < -h[i] || o[i] > h[i]) return Infinity; continue; }
      let a = (-h[i] - o[i]) / d[i], b = (h[i] - o[i]) / d[i];
      if (a > b) [a, b] = [b, a];
      t0 = max(t0, a); t1 = min(t1, b);
      if (t0 > t1) return Infinity;
    }
    return t0 >= 0 ? t0 : (t1 >= 0 ? 0 : Infinity);
  }
  if (p.shape === 'cyl') {
    // Where the ray ENTERS: through the cap facing it or through the curved side, whichever it meets first
    // (a cylinder lying on its side is nearly all side -- before v1.6 only the caps were tried, and a log
    // was invisible to the ground finder). A ray starting inside finds nothing, as it always has.
    let best = Infinity;
    if (abs(d[1]) > 1e-6) {
      const t = ((d[1] < 0 ? p.hh : -p.hh) - o[1]) / d[1];
      if (t >= 0 && hypot(o[0] + d[0] * t, o[2] + d[2] * t) <= p.r) best = t;
    }
    const A = d[0] * d[0] + d[2] * d[2];
    if (A > 1e-9) {
      const B = o[0] * d[0] + o[2] * d[2], Cq = o[0] * o[0] + o[2] * o[2] - p.r * p.r;
      const disc = B * B - A * Cq;
      if (disc >= 0) {
        const t = (-B - sqrt(disc)) / A;
        if (t >= 0 && t < best && abs(o[1] + d[1] * t) <= p.hh) best = t;
      }
    }
    return best;
  }
  // sphere
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - p.r * p.r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - sqrt(disc);
  return t >= 0 ? t : Infinity;
}
