// The Jam Ball: one in a match (two in the warm-up), owned by the ROOM. Pure
// and deterministic, like physics.js: a flat record of numbers rounded to the
// wire's precision after every step, moving on its own clock `bt`.
//
// A throw is a pure function of the thrower's state at release (position,
// facing, the charge, the aim yaw, the bean clock), so the browser that threw
// it launches the SAME ball with this code at the same moment and sees it fly
// at once, exactly where the room has it (tools/ball_check.mjs proves the
// two match to the last digit). Grabs, catches, tackles and goals are the
// room's to judge (room.js).
//
//   st LOOSE  bouncing/rolling, anyone can grab it
//      HELD   overhead in carrier `own`'s hands
//      SHOT   a shot in flight (becomes LOOSE at its first bounce, off anything but the rim)
//      PASS   a pass in flight to `rcv` (becomes LOOSE if it touches anything)
//      DEAD   in the net after a goal, or waiting above the centre spot for the whistle

import { BALL, SHOT, PASS, DT, BIG } from './rules.js';
import { pose, contactSphere, velocityAt } from './geom.js';

const { hypot, max, min, atan, atan2, sin, cos, sqrt, tan, abs } = Math;

export const BST = { LOOSE: 0, HELD: 1, SHOT: 2, PASS: 3, DEAD: 4 };
/** sh flags: what kind of throw it was. */
export const SH = { PERFECT: 1, TAP: 2, OVER: 4, PASS: 8, SHOT: 16 };

/** Switches the oracles flip to prove they would notice (tools/ball_check.mjs CONTROLs). Never changed in play. */
export const BALL_RULES = { downOnly: true, rescue: true };

export const BFIELDS = ['st', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'bt', 'own', 'last', 'lt', 'tid', 'rcv', 'lk', 'lkT', 'sh', 'sx', 'sz', 'g'];
const q4 = (v) => Math.round(v * 1e4) / 1e4;
export function quantizeBall(B) { for (const k of BFIELDS) if (k !== 'bt') B[k] = q4(B[k]); return B; }
export const packBall = (B) => BFIELDS.map((k) => B[k]);
export function unpackBall(a) { const B = {}; BFIELDS.forEach((k, i) => { B[k] = a[i]; }); return B; }
const wrap = (a) => atan2(sin(a), cos(a));

export function newBall(x = 0, y = 6, z = 0, t = 0) {
  const B = {};
  for (const k of BFIELDS) B[k] = 0;
  B.own = -1; B.last = -1; B.lt = -1; B.rcv = -1; B.lk = -1;
  placeBall(B, x, y, z, t, BST.DEAD);
  return B;
}

/** Put the ball somewhere, still (DEAD: hanging there for the whistle; LOOSE: dropping). */
export function placeBall(B, x, y, z, t, st = BST.LOOSE) {
  Object.assign(B, { st, x, y, z, vx: 0, vy: 0, vz: 0, bt: t, own: -1, rcv: -1, lk: -1, lkT: 0, sh: 0, g: 0 });
  return quantizeBall(B);
}

/** Where a carrier holds the ball: overhead, a touch in front. */
const big = (b) => (b.bg > 0 ? BIG.scale : 1);
export function handPoint(b) { const k = big(b); return [b.x + 0.05 * k * sin(b.f), b.y + BALL.hold * k, b.z + 0.05 * k * cos(b.f)]; }
/** Where a grab reaches to: in front, chest-high (higher in the air: a jump-grab). */
export function grabPoint(b) { const k = big(b); return [b.x + 0.35 * k * sin(b.f), b.y + (b.g ? 0.9 : 1.3) * k, b.z + 0.35 * k * cos(b.f)]; }

/** The ball in carrier b's hands. */
export function holdBall(B, b, seat, t) {
  const h = handPoint(b);
  Object.assign(B, { st: BST.HELD, x: h[0], y: h[1], z: h[2], vx: b.vx, vy: b.vy, vz: b.vz, bt: t, own: seat, last: seat, lt: b.tm, rcv: -1, lk: -1, lkT: 0, sh: 0, sx: 0, sz: 0, g: 0 });
  return quantizeBall(B);
}

const hit = { nx: 0, ny: 0, nz: 0, pen: 0, px: 0, py: 0, pz: 0 };

/**
 * Advance a free ball one tick. Returns { goal: hoop index or -1, bounced: speed of the hardest impact,
 * rim: hit the rim }. A HELD or DEAD ball only has its clock moved on.
 */
export function stepBall(B, C, dt = DT) {
  const out = { goal: -1, bounced: 0, rim: false };
  if (B.st === BST.HELD || B.st === BST.DEAD) { B.bt += dt; return out; }
  B.lkT = max(0, B.lkT - dt);
  if (B.lkT <= 0) B.lk = -1;
  const h = dt / BALL.sub, r = BALL.r;
  for (let s = 0; s < BALL.sub; s++) {
    const t = B.bt + (s + 1) * h;
    const px = B.x, py = B.y, pz = B.z;
    B.vy -= BALL.g * h;
    B.x += B.vx * h; B.y += B.vy * h; B.z += B.vz * h;
    B.g = 0;
    for (const p of C.nearBall(B.z, r + 0.6)) {
      const P = pose(p, t);
      if (!contactSphere(p, P, B.x, B.y, B.z, r, hit)) continue;
      B.x += hit.nx * hit.pen; B.y += hit.ny * hit.pen; B.z += hit.nz * hit.pen;
      const v = velocityAt(p, P, t, h, hit.px, hit.py, hit.pz, 25);
      const rvx = B.vx - v[0], rvy = B.vy - v[1], rvz = B.vz - v[2];
      const vn = rvx * hit.nx + rvy * hit.ny + rvz * hit.nz;
      const rim = p.mat === 'rim';
      if (rim) out.rim = true;
      if (p.mat === 'bounce' && hit.ny > 0.6) {
        B.vy = p.pow * BALL.ePad;
      } else if (vn < 0) {
        const e = rim ? BALL.eRim : p.mat === 'bumper' ? BALL.eBump : hit.ny > 0.55 ? BALL.e : BALL.eWall;
        // Normal: reflected with restitution. Tangential: an impact scuffs some speed off; resting contact does not.
        const tx = rvx - vn * hit.nx, ty = rvy - vn * hit.ny, tz = rvz - vn * hit.nz;
        const kf = -vn > 1 ? BALL.fric : 1;
        let nvx = v[0] + tx * kf - hit.nx * vn * e, nvy = v[1] + ty * kf - hit.ny * vn * e, nvz = v[2] + tz * kf - hit.nz * vn * e;
        if (p.mat === 'bumper') { const hn = hypot(hit.nx, hit.nz) || 1; nvx += (hit.nx / hn) * 4; nvz += (hit.nz / hn) * 4; }
        B.vx = nvx; B.vy = nvy; B.vz = nvz;
        out.bounced = max(out.bounced, -vn);
      }
      if (hit.ny > 0.55) B.g = 1;
      // A shot is a shot until it bounces off something that is not the rim; a pass until it touches anything.
      if ((B.st === BST.SHOT && !rim) || B.st === BST.PASS) { B.st = BST.LOOSE; B.rcv = -1; }
    }
    // Rolling: drag on the ground, and a slow ball comes to rest (riding whatever it rests on).
    if (B.g) {
      const gr = C.groundBelow(B.x, B.y, B.z, t, r + 0.1);
      const gv = gr ? velocityAt(gr.prim, pose(gr.prim, t), t, h, B.x, gr.y, B.z, 25) : [0, 0, 0];
      const dx = B.vx - gv[0], dz = B.vz - gv[2], sp = hypot(dx, dz);
      if (sp < BALL.sleep) { B.vx = gv[0]; B.vz = gv[2]; } else { const k = max(0, sp - BALL.roll * h) / sp; B.vx = gv[0] + dx * k; B.vz = gv[2] + dz * k; }
      if (abs(B.vy) < 0.6) B.vy = max(B.vy, 0);
    }
    // A goal: down through a rim, inside it. (Coming up from below never counts.)
    if (out.goal < 0 && (B.vy < 0 || !BALL_RULES.downOnly)) {
      for (const H of C.hoops) {
        if (!(py > H.y && B.y <= H.y) && !(!BALL_RULES.downOnly && py < H.y && B.y >= H.y)) continue;
        const u = (py - H.y) / (py - B.y);
        const cx = px + (B.x - px) * u, cz = pz + (B.z - pz) * u;
        if (hypot(cx - H.x, cz - H.z) <= H.r - 0.12) { out.goal = H.k; break; }
      }
    }
  }
  B.bt += dt;
  // The walls and roof hold it; if anything ever let it out, it comes back to the centre spot.
  const W = C.bounds;
  if (BALL_RULES.rescue && (abs(B.x) > W.x + 1 || abs(B.z) > W.z + 1 || B.y > W.y + 1 || B.y < C.floor)) { placeBall(B, 0, 4, 0, B.bt); B.tid++; }
  quantizeBall(B);
  return out;
}

/** The aim point for team `tm`'s shots: the target rim's centre, pulled a touch toward the shooter. */
function aimPoint(C, tm, x, z) {
  const H = C.target(tm);
  const dx = x - H.x, dz = z - H.z, d = hypot(dx, dz) || 1;
  return [H.x + (dx / d) * 0.1, H.y + SHOT.aimUp, H.z + (dz / d) * 0.1];
}

/**
 * The perfect shot from (x, y, z) at team tm's hoop: { v, theta, yaw, d, p } -- the launch speed and pitch
 * that drop it through the rim, and the charge p (0..1) that gives that speed. v is NaN when there is no
 * such shot (right under the rim). The HUD draws the green band at p; the bots aim for it.
 */
export function idealShot(C, tm, x, y, z, steep = SHOT.theta) {
  const A = aimPoint(C, tm, x, z);
  const dx = A[0] - x, dz = A[2] - z, d = hypot(dx, dz), dy = A[1] - y;
  const H = C.target(tm);
  // The flattest arc from `steep` up that comes down into the rim steeply enough (a ball 0.32 m round needs
  // ~40 degrees to drop through a 0.68 m hoop clean) and clears the rim's near edge on the way (from close in,
  // a 60-degree lob rises straight into the front of it).
  const height = (s, th, v) => s * tan(th) - (BALL.g * s * s) / (2 * v * v * cos(th) ** 2);
  const front = d - 0.1 - H.r;                 // the near tube, from the shooter (the aim point is 0.1 nearer)
  let theta = min(SHOT.thetaMax, max(steep, atan((2.4 * dy) / max(d, 1e-3)))), v = NaN;
  for (; ; theta = min(SHOT.thetaMax, theta + 0.02)) {
    const den = 2 * cos(theta) ** 2 * (d * tan(theta) - dy);
    v = den > 1e-6 ? sqrt((BALL.g * d * d) / den) : NaN;
    const ok = Number.isFinite(v)
      && -(tan(theta) - (BALL.g * d) / (v * v * cos(theta) ** 2)) >= tan(SHOT.entry)
      && (!(front - 0.3 > 0) || height(front - 0.3, theta, v) >= dy + 0.5)
      && (!(front > 0) || height(front, theta, v) >= dy + 0.42);
    if (ok || theta >= SHOT.thetaMax) break;
  }
  return { v, theta, yaw: atan2(dx, dz), d, p: (v - SHOT.vMin) / (SHOT.vMax - SHOT.vMin) };
}

/** How fast a charge of ch seconds throws, and whether that is overcharged. */
export function chargeSpeed(ch) {
  const p = ch / SHOT.full;
  return p <= 1 ? { v: SHOT.vMin + (SHOT.vMax - SHOT.vMin) * p, over: false } : { v: SHOT.vMax * SHOT.over, over: true };
}
/** How far off the perfect speed still counts as perfect, as a charge fraction (the HUD's band half-width). */
export function perfectBand(v) { return max(SHOT.winAbs, SHOT.winRel * v) / (SHOT.vMax - SHOT.vMin); }

/**
 * Bean b (seat `seat`) lets go of a charged shot: ch seconds of charge, aimed at yaw b.ay. Fills B and
 * returns it. Aimed within SHOT.cone of the hoop, the throw snaps onto it; released in the green band
 * (the perfect speed, give or take) it goes in; a quick tap near the rim always does.
 */
export function launchShot(B, b, seat, C) {
  const h = handPoint(b);
  const I = idealShot(C, b.tm, h[0], h[1], h[2]);
  const snapped = abs(wrap(b.ay - I.yaw)) <= SHOT.cone && Number.isFinite(I.v);
  const { v: vc, over } = chargeSpeed(b.ch);
  let v = vc, theta = SHOT.thetaFree, yaw = b.ay, sh = SH.SHOT | (over ? SH.OVER : 0);
  if (snapped) {
    yaw = I.yaw; theta = I.theta;
    if (b.ch <= SHOT.tap && I.d <= SHOT.tapRange) {
      const T = idealShot(C, b.tm, h[0], h[1], h[2], 68 * Math.PI / 180);
      if (Number.isFinite(T.v)) { v = T.v; theta = T.theta; yaw = T.yaw; sh |= SH.TAP | SH.PERFECT; }
    } else if (!over && abs(vc - I.v) <= max(SHOT.winAbs, SHOT.winRel * I.v)) { v = I.v; sh |= SH.PERFECT; }
  }
  Object.assign(B, {
    st: BST.SHOT, x: h[0], y: h[1], z: h[2],
    vx: v * cos(theta) * sin(yaw), vy: v * sin(theta), vz: v * cos(theta) * cos(yaw),
    bt: b.bt, own: -1, last: seat, lt: b.tm, tid: B.tid + 1, rcv: -1, lk: seat, lkT: BALL.lockThrower, sh, sx: b.x, sz: b.z, g: 0,
  });
  return quantizeBall(B);
}

/**
 * Who a pass from b goes to: the teammate nearest the way b is aiming (b.ay), then the nearest.
 * -1 if there is nobody to pass to.
 */
export function passTarget(b, seat, beans) {
  let best = -1, bs = Infinity;
  for (let k = 0; k < beans.length; k++) {
    const c = beans[k];
    if (!c || k === seat || c.tm !== b.tm || c.st === 4) continue;
    const dx = c.x - b.x, dz = c.z - b.z, d = hypot(dx, dz);
    const off = abs(wrap(atan2(dx, dz) - b.ay));
    const s = (off <= PASS.cone ? 0 : 10) + off / 0.6 + d / 30;
    if (s < bs) { bs = s; best = k; }
  }
  return best;
}

/** Bean b passes: a lob that lands in the receiver's hands where they are running to. Fills B. */
export function launchPass(B, b, seat, beans, C) {
  const h = handPoint(b);
  const k = passTarget(b, seat, beans);
  let tx, ty, tz, T;
  if (k >= 0) {
    const c = beans[k], ch = handPoint(c);
    const d0 = hypot(ch[0] - h[0], ch[2] - h[2]);
    T = min(PASS.tMax, max(PASS.tMin, PASS.tMin + d0 * PASS.tPerM));
    let lx = c.vx * T, lz = c.vz * T;
    const lm = hypot(lx, lz);
    if (lm > PASS.lead) { lx *= PASS.lead / lm; lz *= PASS.lead / lm; }
    tx = ch[0] + lx; tz = ch[2] + lz; ty = c.y + 1.3;
    const W = C.bounds;
    tx = max(-W.x + 1, min(W.x - 1, tx)); tz = max(-W.z + 1, min(W.z - 1, tz));
  } else {
    T = 0.8; tx = h[0] + 8 * sin(b.ay); tz = h[2] + 8 * cos(b.ay); ty = 1.3;
  }
  Object.assign(B, {
    st: BST.PASS, x: h[0], y: h[1], z: h[2],
    vx: (tx - h[0]) / T, vy: (ty - h[1]) / T + 0.5 * BALL.g * T, vz: (tz - h[2]) / T,
    bt: b.bt, own: -1, last: seat, lt: b.tm, tid: B.tid + 1, rcv: k, lk: seat, lkT: BALL.lockThrower, sh: SH.PASS, sx: b.x, sz: b.z, g: 0,
  });
  return quantizeBall(B);
}

/** The ball pops out of a tackled (or fallen) carrier's hands along (ux, uz). */
export function popBall(B, victim, seat, ux, uz, t, soft = false) {
  const h = handPoint(victim);
  const f = soft ? 0.4 : 1;
  Object.assign(B, {
    st: BST.LOOSE, x: h[0], y: h[1], z: h[2],
    vx: victim.vx * 0.3 + ux * BALL.popFwd * f, vy: BALL.popUp * (soft ? 0.5 : 1), vz: victim.vz * 0.3 + uz * BALL.popFwd * f,
    bt: t, own: -1, rcv: -1, tid: B.tid + 1, lk: seat, lkT: BALL.lockVictim, sh: 0, g: 0,
  });
  return quantizeBall(B);
}

/**
 * A dunk: carrier b, in the air and on its feet, has the ball over a rim -- the hoop's index, or -1.
 * (The room decides whose hoop it is: you cannot dunk on your own.)
 */
export function dunkHoop(b, C) {
  if (!b.hb || b.g || b.st !== 0 || b.vy > 3) return -1;
  const h = handPoint(b);
  for (const H of C.hoops) {
    if (hypot(h[0] - H.x, h[2] - H.z) <= 1.1 && h[1] >= H.y + 0.05 && h[1] <= H.y + 1.3) return H.k;
  }
  return -1;
}

/** Can bean b's grab (its reach open) take a ball at (x, y, z)? */
export function inReach(b, x, y, z) {
  const g = grabPoint(b);
  return hypot(g[0] - x, g[1] - y, g[2] - z) <= (b.g ? BALL.grabR : BALL.grabRAir) * big(b);
}
