// ENGINE: shared with tumble.slippylabs.com -- keep diffs back-portable.
//
// One bean, one input, one 30 Hz tick: run, jump, double jump, air dodge,
// tackle, get knocked flat; carry the ball, charge a shot and let it go. Pure
// and deterministic -- the room (server and solo Worker) steps every bean with
// it, and the browser steps its OWN bean with it too, replaying the inputs the
// room has not applied yet on top of each snapshot. Obstacles are functions of
// time (geom.js), so the prediction meets every spinning disc exactly where
// the room does.
//
// What a bean does to the ball or to another bean is the ROOM's call: a
// stepBean only arms things -- a tackle's lunge (tk), a grab's reach (gw), a
// throw released (tq + ay + ch) -- and the room (room.js) lands them. So the
// browser predicts its own lunge and wind-up exactly, and learns what they
// hit one round trip later.
//
// A bean carries its own clock `bt`: each applied input advances it one tick,
// and the obstacles it meets are posed at that clock. The state is a flat
// record of numbers (FIELDS) rounded to the wire's precision after every step,
// so a snapshot IS the room's state and a replay starts from exactly it.

import { PHYS as P, ST, EV, BTN, DT, SHOT, BALL, HYPE, BIG, ABILITY } from './rules.js';
import { pose, contactSphere, velocityAt } from './geom.js';

const { hypot, max, min, atan2, sin, cos, abs, PI } = Math;

export const FIELDS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz', 'f', 'st', 'tt', 'tg', 'g', 'co', 'jb', 'jh', 'dh', 'kh', 'ah', 'ph',
  'bt', 'gvx', 'gvy', 'gvz', 'tm', 'sl', 'ev',
  'dj', 'dd',               // double jump used / dodge used, this time in the air
  'sc', 'sg', 'sv', 'tk',   // tackle cooldown, stagger, tackle immunity, tackle lunge still able to land
  'hb', 'ca', 'ch',         // has the ball, charge armed (by a press while holding), charge seconds
  'tq', 'ay',               // throw released this tick: 1 shot, 2 pass; the aim yaw it went at
  'gw', 'pc',               // grab reach left, "pass to me" cooldown
  'hy', 'ab', 'bg', 'xh', 'au',   // Hype (0..HYPE.max), the ability picked, Big Bean seconds left, ability button held,
                                  // ability fired this tick (its id: the room spawns a pad or a rocket from it)
  'hm',                           // Hype multiplier: HYPE.surge for the surging ability (v1.3), else 1
];
const q4 = (v) => Math.round(v * 1e4) / 1e4;

// The bean clock `bt` is NOT rounded (rounding 1/30 to 4 places each tick drifts ~0.3 s in five minutes).
export function quantize(b) { for (const k of FIELDS) if (k !== 'bt') b[k] = q4(b[k]); return b; }
export const pack = (b) => FIELDS.map((k) => b[k]);
export function unpack(a) { const b = {}; FIELDS.forEach((k, i) => { b[k] = a[i]; }); return b; }

export const NO_INPUT = Object.freeze({ x: 0, z: 0, b: 0, a: 0 });
const wrap = (a) => atan2(sin(a), cos(a));

/** The input as the room applies it: a world-space direction no longer than 1, the button bits, the aim yaw. */
export function cleanInput(i) {
  let x = Number(i?.x), z = Number(i?.z), a = Number(i?.a);
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(z)) z = 0;
  if (!Number.isFinite(a)) a = 0;
  x = max(-1, min(1, x)); z = max(-1, min(1, z));
  const m = hypot(x, z);
  if (m > 1) { x /= m; z /= m; }
  return { x: q4(x), z: q4(z), b: (Number(i?.b) | 0) & 63, a: q4(wrap(a)) };
}

/**
 * Before the whistle (bean clock < goAt) nobody moves; and the Hype button only works in play (fired in a
 * goal celebration or the warm-up, the kickoff after it threw the ability away). The room and the browser
 * mask the same way.
 */
export function maskInput(i, bt, goAt, abilityOk = true) {
  if (bt < goAt - 1e-6) return { x: 0, z: 0, b: 0, a: i.a };
  return abilityOk || !(i.b & BTN.ABILITY) ? i : { ...i, b: i.b & ~BTN.ABILITY };
}

/** How big a bean is: Big Bean is BIG.scale times everything (body, reach, where it holds the ball). */
export const scaleOf = (b) => (b.bg > 0 ? BIG.scale : 1);

export function newBean(C, team, slot, t, ability = ABILITY.BIG) {
  const b = {};
  for (const k of FIELDS) b[k] = 0;
  b.tm = team; b.sl = slot; b.ab = ability;
  placeAt(b, C);
  b.bt = t;
  b.ev = 0;
  return quantize(b);
}

/** Put a bean on its kickoff spot, still and on its feet. */
export function placeAt(b, C) {
  const s = C.kick(b.tm, b.sl);
  b.x = s.x; b.y = s.y; b.z = s.z; b.f = s.f;
  b.vx = b.vy = b.vz = 0; b.gvx = b.gvy = b.gvz = 0;
  b.st = ST.RUN; b.tt = b.tg = 0; b.g = 0; b.co = 0; b.jb = 0; b.sg = 0; b.dj = b.dd = 0; b.tk = 0;
  b.hb = 0; b.ca = 0; b.ch = 0; b.tq = 0; b.gw = 0; b.bg = 0; b.au = 0;     // (Hype carries over a kickoff)
  b.ev |= EV.SPAWN;
}

function approach(b, tx, tz, step) {
  const dx = tx - b.vx, dz = tz - b.vz, d = hypot(dx, dz);
  if (d <= step) { b.vx = tx; b.vz = tz; } else { b.vx += (dx / d) * step; b.vz += (dz / d) * step; }
}

/** Knock a bean flat (a tackle in the air, a hard landing's cousin). A carrier drops the ball. */
export function knock(b, vx, vy, vz) {
  const hs = hypot(vx, vz);
  if (hs > P.knockCap) { vx *= P.knockCap / hs; vz *= P.knockCap / hs; }
  b.vx = vx; b.vy = min(vy, 12); b.vz = vz;
  b.st = ST.TUMBLE; b.tt = 0; b.tg = 0; b.g = 0; b.co = P.coyote; b.jb = 0; b.tk = 0;
  dropBall(b);
}
function dropBall(b) {
  if (!b.hb) return;
  b.hb = 0; b.ca = 0; b.ch = 0; b.ev |= EV.DROP;
}

/** A lunge or a dodge: Tumble's dive, along the stick (or facing). */
function lunge(b, mx, mz, hs0, up) {
  const m = hypot(mx, mz);
  let dx, dz;
  if (m > 0.2) { dx = mx / m; dz = mz / m; } else { dx = sin(b.f); dz = cos(b.f); }
  const hs = max(hs0, hypot(b.vx, b.vz));
  b.f = atan2(dx, dz);
  b.vx = dx * hs; b.vz = dz * hs;
  b.vy = max(b.vy, up);
  b.st = ST.DIVE; b.tt = 0; b.tg = 0; b.g = 0; b.co = P.coyote; b.jb = 0;
}

function control(b, mx, mz, h) {
  const m = hypot(mx, mz);
  if (b.st === ST.RUN) {
    if (m > 0.05) {
      const want = atan2(mx, mz), d = wrap(want - b.f), s = P.turn * h;
      b.f = abs(d) <= s ? want : wrap(b.f + Math.sign(d) * s);
    }
    const run = P.run * (b.hb ? P.carry : 1) * (b.bg > 0 ? BIG.run : 1);
    const bx = b.g ? b.gvx : 0, bz = b.g ? b.gvz : 0;
    approach(b, bx + mx * run, bz + mz * run, (b.g ? (b.sg > 0 ? P.accStagger : P.accG) : P.accA) * h);
    if (b.jb > 0 && (b.g || b.co < P.coyote)) {
      b.vy = P.jumpV + (b.g ? max(0, b.gvy) : 0);
      b.g = 0; b.co = P.coyote; b.jb = 0; b.ev |= EV.JUMP;
    }
  } else if (b.g) approach(b, b.gvx, b.gvz, (b.st === ST.DIVE ? P.diveFriction : P.tumbleFriction) * h);
}

const hit = { nx: 0, ny: 0, nz: 0, pen: 0, px: 0, py: 0, pz: 0 };

function collide(b, C, t, h) {
  const k0 = scaleOf(b), R = P.R * k0, SPH = [R, (P.H - P.R) * k0];
  const near = C.near(b.z, P.H * k0 + 0.5);
  const poses = near.map((p) => pose(p, t));
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < near.length; k++) {
      const p = near[k], Pp = poses[k];
      for (const sy of SPH) {
        if (!contactSphere(p, Pp, b.x, b.y + sy, b.z, R, hit)) continue;
        b.x += hit.nx * hit.pen; b.y += hit.ny * hit.pen; b.z += hit.nz * hit.pen;
        const v = velocityAt(p, Pp, t, h, hit.px, hit.py, hit.pz, P.primVelCap);
        if (p.mat === 'bounce' && hit.ny > 0.6) {
          b.vy = p.pow + max(0, v[1]);
          // A thrown Bounce Pad also kicks you on the way you face (and the room counts the bounce: lp).
          if (p.kick) { b.vx += sin(b.f) * p.kick; b.vz += cos(b.f) * p.kick; b.lp = p.padId; }
          b.g = 0; b.co = P.coyote; b.jb = 0; b.dj = 0; b.dd = 0;
          if (b.st === ST.DIVE) b.st = ST.RUN;
          b.ev |= EV.BOING;
          continue;
        }
        // A bumper (the centre pucks) throws you off its side; its top is a bounce pad.
        if (p.mat === 'bumper') {
          if (hit.ny > 0.6) { b.vy = p.pow; b.g = 0; b.co = P.coyote; b.jb = 0; b.ev |= EV.BOING; continue; }
          const hn = hypot(hit.nx, hit.nz) || 1;
          b.vx = (hit.nx / hn) * P.bumpH; b.vz = (hit.nz / hn) * P.bumpH; b.vy = max(b.vy, P.bumpUp);
          b.g = 0; b.co = P.coyote;
          b.ev |= EV.BOING;
          continue;
        }
        if (p.mat === 'hazard') {
          const sp = hypot(v[0], v[1], v[2]);
          if (sp > P.hazardSpeed && !(b.st === ST.TUMBLE && b.tt < 0.25)) {
            knock(b, v[0] * 1.1 + hit.nx * 5, max(v[1], 0) + 5 + hit.ny * 2, v[2] * 1.1 + hit.nz * 5);
            b.ev |= EV.HIT;
            continue;
          }
        }
        const rvx = b.vx - v[0], rvy = b.vy - v[1], rvz = b.vz - v[2];
        const vn = rvx * hit.nx + rvy * hit.ny + rvz * hit.nz;
        if (vn < 0) {
          const e = b.st === ST.TUMBLE ? P.tumbleBounce : 0;
          b.vx -= hit.nx * vn * (1 + e); b.vy -= hit.ny * vn * (1 + e); b.vz -= hit.nz * vn * (1 + e);
        }
        if (hit.ny > 0.55) { b.g = 1; b.gvx = v[0]; b.gvy = v[1]; b.gvz = v[2]; }
      }
    }
  }
}

/** Advance bean b by one tick (DT) with input i (already through cleanInput), in arena C. Mutates and returns b. */
export function stepBean(b, i, C, dt = DT) {
  const h = dt / P.sub;
  const mx = i.x, mz = i.z;
  const j = !!(i.b & BTN.JUMP), act = !!(i.b & BTN.ACT), ps = !!(i.b & BTN.PASS), tk = !!(i.b & BTN.TACKLE), dg = !!(i.b & BTN.DODGE), xa = !!(i.b & BTN.ABILITY);
  const jPress = j && !b.jh, aPress = act && !b.ah, pPress = ps && !b.ph, kPress = tk && !b.kh, dPress = dg && !b.dh, xPress = xa && !b.xh;
  b.jh = j ? 1 : 0; b.ah = act ? 1 : 0; b.ph = ps ? 1 : 0; b.kh = tk ? 1 : 0; b.dh = dg ? 1 : 0; b.xh = xa ? 1 : 0;
  b.au = 0;
  // Hype fills by itself (not while you are big), and full, the button fires your ability.
  b.bg = max(0, b.bg - dt);
  if (b.bg <= 0) b.hy = min(HYPE.max, b.hy + HYPE.rate * (b.hm || 1) * dt);
  if (xPress && b.hy >= HYPE.max && b.ab && b.st === ST.RUN) {
    b.hy = 0; b.au = b.ab; b.ev |= EV.HYPE;
    if (b.ab === ABILITY.BIG) b.bg = BIG.secs;
  }
  b.sc = max(0, b.sc - dt); b.sg = max(0, b.sg - dt); b.sv = max(0, b.sv - dt); b.tk = max(0, b.tk - dt);
  b.gw = max(0, b.gw - dt); b.pc = max(0, b.pc - dt);
  b.tq = 0;
  if (b.st === ST.POOF) {
    b.tt += dt;
    if (b.tt >= P.poof) placeAt(b, C);
    b.bt += dt;
    return quantize(b);
  }
  const up = b.st === ST.RUN;
  // The ball: charge while ACT is held (armed by a press made while holding it), throw on release.
  if (b.hb) {
    if (aPress && up) { b.ca = 1; b.ch = 0; }
    if (b.ca && act) b.ch = min(SHOT.maxHold, b.ch + dt);
    else if (b.ca && !act) { b.tq = 1; b.ay = i.a; b.hb = 0; b.ca = 0; b.ev |= EV.THROW; }
    if (b.hb && pPress && up) { b.tq = 2; b.ay = i.a; b.hb = 0; b.ca = 0; b.ch = 0; b.ev |= EV.PASS; }
  } else {
    if (b.tq === 0 && b.ch && !b.ca) b.ch = 0;         // the charge is read the tick it is thrown, then spent
    if (aPress) { b.gw = BALL.grabWin; b.ev |= EV.GRAB; }
    if (pPress && b.pc <= 0) { b.pc = P.callCd; b.ev |= EV.CALL; }
    // The tackle: a lunge that can land for tackleWin seconds (the room decides on whom).
    if (kPress && up && b.sc <= 0) {
      lunge(b, mx, mz, P.tackleH, P.tackleUp);
      b.tk = P.tackleWin; b.sc = P.tackleCd;
      b.ev |= EV.TACKLE;
    }
  }
  if (jPress) {
    // In the air with the first jump spent (or walked off an edge): the double jump, once.
    if (b.st === ST.RUN && !b.g && b.co >= P.coyote && !b.dj && b.bg <= 0) {
      b.vy = P.djV;
      const m = hypot(mx, mz);
      if (m > 0.2) {
        const hs = max(hypot(b.vx, b.vz), P.run * P.djRun * m);
        b.vx = (mx / m) * hs; b.vz = (mz / m) * hs;
      }
      b.dj = 1; b.jb = 0; b.ev |= EV.DJUMP;
    } else b.jb = P.buffer;
  }
  // The air dodge: only once the double jump is spent.
  if (dPress && b.st === ST.RUN && !b.g && b.dj && !b.dd) {
    lunge(b, mx, mz, P.dodgeH, P.dodgeUp);
    b.dd = 1; b.ev |= EV.DODGE;
  }
  for (let k = 0; k < P.sub; k++) {
    const t = b.bt + (k + 1) * h;
    control(b, mx, mz, h);
    b.vy = max(b.vy - P.g * h, -P.maxFall);
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
    const vyBefore = b.vy, wasG = b.g;
    b.g = 0;
    collide(b, C, t, h);
    if (!b.g && wasG && b.vy <= 1.5 && b.st !== ST.TUMBLE) {
      const gr = C.groundBelow(b.x, b.y + 0.05, b.z, t, P.snap + 0.05);
      if (gr && gr.prim.mat !== 'bounce' && gr.prim.mat !== 'bumper') {
        b.y = gr.y; b.g = 1;
        if (b.vy < 0) b.vy = 0;
        const v = velocityAt(gr.prim, pose(gr.prim, t), t, h, b.x, gr.y, b.z, P.primVelCap);
        b.gvx = v[0]; b.gvy = v[1]; b.gvz = v[2];
      }
    }
    if (b.g) {
      if (!wasG && vyBefore < P.hardLand && b.st === ST.RUN) { b.st = ST.TUMBLE; b.tt = 0; b.tg = 0; b.ev |= EV.THUD; dropBall(b); }
      b.co = 0;
      if (b.st === ST.RUN) { b.dj = 0; b.dd = 0; }
    } else b.co = min(b.co + h, 1);
    b.jb = max(0, b.jb - h);
    if (b.st === ST.DIVE) {
      b.tt += h;
      if (b.g) b.tg += h;
      if (b.tg >= P.diveSlide || b.tt >= P.stateMax) { b.st = ST.RUN; b.tt = b.tg = 0; }
    } else if (b.st === ST.TUMBLE) {
      b.tt += h;
      if (b.g) b.tg += h;
      if ((b.tt >= P.tumbleMin && b.tg >= P.tumbleGround) || b.tt >= P.stateMax) { b.st = ST.RUN; b.tt = b.tg = 0; }
    }
  }
  if (b.st !== ST.RUN) { b.ca = 0; if (!b.tq) b.ch = 0; }
  b.bt += dt;
  if (b.y < C.killY()) {
    b.st = ST.POOF; b.tt = 0; b.vx = b.vy = b.vz = 0; b.g = 0; b.ev |= EV.POOF;
    dropBall(b);
  }
  return quantize(b);
}

/**
 * The bean a tackle from `b` lands on: the nearest OPPONENT in front, within reach and about level,
 * not out and not still reeling from the last tackle. -1 if none.
 */
export function tackleTarget(b, beans) {
  const fx = sin(b.f), fz = cos(b.f);
  let best = -1, bd = Infinity;
  for (let k = 0; k < beans.length; k++) {
    const c = beans[k];
    if (!c || c === b || c.tm === b.tm || c.st === ST.POOF || c.sv > 0 || abs(c.y - b.y) > P.tackleDy * scaleOf(b)) continue;
    if (c.bg > 0 && b.bg <= 0) continue;                // only a Big Bean can stop a Big Bean
    const dx = c.x - b.x, dz = c.z - b.z, d = hypot(dx, dz);
    if (d > P.tackleReach + P.R * (scaleOf(b) + scaleOf(c) - 2) || d < 1e-6 || (dx * fx + dz * fz) / d < P.tackleCone) continue;
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}

/**
 * A tackle from `b` lands on `c`. A carrier is knocked flat (and drops the ball -- the room pops it loose);
 * anyone else on their feet hops and staggers but stays up (no stun-lock), and one in the air or mid-dodge
 * is knocked flat. Either way c cannot be tackled again for `immune` seconds. The room only.
 */
export function tackleHit(b, c) {
  let ux = sin(b.f) + (c.x - b.x), uz = cos(b.f) + (c.z - b.z);
  const m = hypot(ux, uz) || 1;
  ux /= m; uz /= m;
  const carrier = !!c.hb;
  if (carrier) knock(c, c.vx * 0.3 + ux * P.shoveAir, max(c.vy, P.shoveAirUp), c.vz * 0.3 + uz * P.shoveAir);
  else if (c.g && c.st !== ST.TUMBLE) {
    c.vx += ux * P.shovePush; c.vz += uz * P.shovePush; c.vy = max(c.vy, P.shoveHop);
    c.g = 0; c.co = P.coyote; c.sg = P.stagger;
    if (c.st === ST.DIVE) { c.st = ST.RUN; c.tt = c.tg = 0; }
  } else if (c.st === ST.TUMBLE) {
    c.vx += ux * P.shovePush * 0.6; c.vz += uz * P.shovePush * 0.6;
  } else knock(c, c.vx * 0.5 + ux * P.shoveAir, max(c.vy, P.shoveAirUp), c.vz * 0.5 + uz * P.shoveAir);
  c.sv = P.immune;
  c.ev |= EV.TACKLED;
  b.tk = 0;
  b.vx *= 0.5; b.vz *= 0.5;
  quantize(b); quantize(c);
  return { carrier, ux, uz };
}

/** Beans push each other apart (the room only: the browser cannot predict another player). */
export function separate(beans) {
  for (let i = 0; i < beans.length; i++) {
    const a = beans[i];
    if (!a || a.st === ST.POOF) continue;
    for (let k = i + 1; k < beans.length; k++) {
      const c = beans[k];
      if (!c || c.st === ST.POOF || abs(a.y - c.y) > P.H * Math.max(scaleOf(a), scaleOf(c))) continue;
      const D = P.R * (scaleOf(a) + scaleOf(c));
      const dx = c.x - a.x, dz = c.z - a.z, d = hypot(dx, dz);
      if (d >= D) continue;
      const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
      const push = (D - d) * P.push;
      a.x -= nx * push; a.z -= nz * push; c.x += nx * push; c.z += nz * push;
      const vn = (c.vx - a.vx) * nx + (c.vz - a.vz) * nz;
      if (vn < 0) { a.vx += nx * vn * 0.5; a.vz += nz * vn * 0.5; c.vx -= nx * vn * 0.5; c.vz -= nz * vn * 0.5; }
      quantize(a); quantize(c);
    }
  }
}

