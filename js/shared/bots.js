// Bots: a bean's input, decided from the room's true state, so a bot plays
// fair (the same stepBean, the same buttons) and a seed replays the match.
// Every random draw comes from the room's seeded stream.
//
// Each team sorts itself by distance to the ball every few ticks and plays
// roles off that order:
//   our ball   the carrier dunks from close in, shoots on a clear lane, taps
//              in under the rim, passes when pressed, else dribbles; the
//              other two get open -- one wide and forward, one trailing --
//              and never stand on each other (the anti-clump rule)
//   their ball the nearest presses and tackles, the next marks the carrier's
//              nearest teammate (and jumps for passes), the last keeps the
//              apron and jumps for shots
//   loose      the two nearest run to where it will come down and grab it;
//              the third holds back between the ball and our hoop

import { BTN, SHOT, BALL, DT, HYPE, ABILITY, ST, BOT_LEVELS } from './rules.js';
import { wrap } from './geom.js';
import { BST, idealShot, handPoint, grabPoint, stepBall } from './ball.js';

const { hypot, atan2, sin, cos, max, min, abs } = Math;

/** Switches the oracles flip to prove they would notice (tools/match_check.mjs, bot_check.mjs). Never changed in play. */
export const BOT_TUNING = { grab: true, antiClump: true };

export function newBotMem(rnd, level = 'normal') {
  const L = BOT_LEVELS[level] || BOT_LEVELS.normal;
  const skill = L.skill[0] + rnd() * (L.skill[1] - L.skill[0]);
  return {
    skill, L,
    react: L.react + (1 - skill) * 0.15,   // seconds between seeing something and acting on it
    dec: 0, prev: 0, plan: null, chargeTo: 0, aim: 0, abT: 0,
    tx: 0, tz: 0, stuckT: 0, jumpT: 0, grabT: 0, wait: 0, tapT: 0,
    shooty: 0.55 + rnd() * 0.35, side: rnd() < 0.5 ? -1 : 1,
  };
}

/** Where bean b (seat `seat`) ranks among itself and its teammates by distance to pt (0 = nearest; ties by seat). */
function rankOf(seat, b, mates, beans, pt) {
  const d = dist2(b, pt);
  let n = 0;
  for (const m of mates) { const dm = dist2(m, pt); if (dm < d || (dm === d && beans.indexOf(m) < seat)) n++; }
  return n;
}
/**
 * Hammer Time: steer round a hammer's sweep (they ran straight through it -- ~23 knockdowns a minute of
 * play), unless what they are after is in there; then they go in and take their chances.
 */
const SWEEP = 5.8;
function skirt(b, C, x, z, tx, tz) {
  const hubs = C.hubs || (C.hubs = C.prims.filter((p) => p.tag === 'hammer-hub').map((p) => ({ x: p.rest.x, z: p.rest.z })));
  for (const h of hubs) {
    const d = hypot(b.x - h.x, b.z - h.z);
    if (d >= SWEEP || d < 1e-3 || hypot(tx - h.x, tz - h.z) < SWEEP - 2) continue;
    const w = 2.6 * (SWEEP - d) / SWEEP;
    x += ((b.x - h.x) / d) * w; z += ((b.z - h.z) / d) * w;
    const m = hypot(x, z);
    if (m > 1) { x /= m; z /= m; }
  }
  return [x, z];
}
const gauss = (rnd) => { let s = 0; for (let i = 0; i < 4; i++) s += rnd(); return (s - 2) / 0.577; };
const dist2 = (a, b) => hypot(a.x - b.x, a.z - b.z);

/** Where a free ball will be low enough to grab (forward-simulated on a copy), or where it is. */
function landing(B, C, maxTicks = 45) {
  if (B.st === BST.HELD || B.st === BST.DEAD) return { x: B.x, z: B.z, y: B.y, t: 0 };
  if (B.y < 2.2 && hypot(B.vx, B.vz) < 3) return { x: B.x, z: B.z, y: B.y, t: 0 };
  const X = { ...B };
  for (let k = 1; k <= maxTicks; k++) {
    stepBall(X, C, DT);
    if (X.y < 2.0 && X.vy <= 0) return { x: X.x, z: X.z, y: X.y, t: k * DT };
  }
  return { x: X.x, z: X.z, y: X.y, t: maxTicks * DT };
}

/** Is nobody standing in the first `reach` metres of the lane from p toward the hoop? (A shot is a lob: only a
 * defender right in front of the shooter can jump and block it.) */
function laneClear(p, H, opps, reach = 3, w = 1.4) {
  const dx = H.x - p.x, dz = H.z - p.z, L = hypot(dx, dz) || 1;
  for (const o of opps) {
    const u = ((o.x - p.x) * dx + (o.z - p.z) * dz) / (L * L);
    if (u < 0 || u * L > reach) continue;
    const px = p.x + dx * u, pz = p.z + dz * u;
    if (hypot(o.x - px, o.z - pz) < w) return false;
  }
  return true;
}

/** The input that walks bean b toward (tx, tz), easing off at the end. */
function walk(b, tx, tz, slow = 0.6) {
  const dx = tx - b.x, dz = tz - b.z, d = hypot(dx, dz);
  if (d < 0.25) return [0, 0];
  const k = d < slow ? d / slow : 1;
  return [(dx / d) * k, (dz / d) * k];
}

export function botInput(b, C, mem, rnd, view) {
  const { beans, balls, seat } = view;
  let x = 0, z = 0, btn = 0, a = mem.aim;
  mem.dec -= DT; mem.jumpT -= DT; mem.grabT -= DT; mem.tapT -= DT; mem.abT -= DT;
  if (b.st !== ST.RUN) { mem.prev = 0; mem.plan = null; return { x: 0, z: 0, b: 0, a }; }
  const team = b.tm;
  const H = C.target(team), OWN = C.own(team);
  const mates = [], opps = [];
  for (let k = 0; k < beans.length; k++) { const c = beans[k]; if (c && k !== seat) (c.tm === team ? mates : opps).push(c); }
  // The ball that matters: the one I hold, else the nearest live one.
  let B = null, bd = Infinity;
  for (const X of balls) {
    if (X.st === BST.DEAD) continue;
    const d = hypot(X.x - b.x, X.z - b.z);
    if (X.own === seat) { B = X; bd = 0; break; }
    if (d < bd) { bd = d; B = X; }
  }
  const press = (bit) => { if (!(mem.prev & bit)) btn |= bit; };

  if (!B) {
    // Nothing to play: drift back toward our spot.
    [x, z] = walk(b, 0, team === 0 ? -6 : 6);
  } else if (b.hb) {
    // ------------------------------------------------ carrying
    const hp = handPoint(b);
    const dH = hypot(H.x - b.x, H.z - b.z);
    const I = idealShot(C, team, hp[0], hp[1], hp[2]);
    const nearOpp = opps.reduce((m, o) => min(m, dist2(o, b)), Infinity);
    if (mem.plan === 'charge') {
      a = mem.aim = I.yaw;
      [x, z] = walk(b, H.x, H.z); x *= 0.15; z *= 0.15;
      if (!(mem.prev & BTN.ACT)) btn |= BTN.ACT;                     // the press that arms the charge
      else if (b.ca && b.ch < mem.chargeTo) btn |= BTN.ACT;          // hold it...
      else mem.plan = null;                                           // ...and let go: the throw
    } else if (mem.plan === 'dunk') {
      a = mem.aim = I.yaw;
      [x, z] = walk(b, H.x, H.z, 0.2);
      if (b.g && dH < 3.4 && mem.jumpT <= 0) { press(BTN.JUMP); mem.jumpT = 0.25; }
      else if (!b.g && !b.dj && b.vy < 2.5 && mem.jumpT <= 0) { press(BTN.JUMP); mem.jumpT = 0.3; }
      if (b.g && dH > 5) mem.plan = null;
    } else if (mem.plan === 'tap') {
      a = mem.aim = I.yaw;
      if (mem.tapT > 0) btn |= BTN.ACT; else mem.plan = null;
    } else {
      [x, z] = walk(b, H.x + mem.side * 1.5 * min(1, dH / 12), H.z);
      a = mem.aim = atan2(x, z);
      if (mem.dec <= 0) {
        mem.dec = mem.react;
        const pressured = nearOpp < 2.4;
        const open = mates.filter((m) => m.st === ST.RUN).map((m) => ({ m, o: opps.reduce((q, o) => min(q, dist2(o, m)), Infinity), d: hypot(H.x - m.x, H.z - m.z) }))
          .filter((q) => q.o > 3).sort((p, q) => (q.o - 0.3 * q.d) - (p.o - 0.3 * p.d));
        if (dH < 3.6) mem.plan = rnd() < 0.7 ? 'dunk' : 'tap';
        else if (dH < 5.2 && rnd() < 0.5) mem.plan = 'tap';
        else if (Number.isFinite(I.v) && dH < 23 && I.p < 1 && laneClear(b, H, opps) && rnd() < mem.shooty * (dH < 14 ? 0.9 : 0.35)) {
          mem.plan = 'charge';
          mem.chargeTo = max(0.04, (I.p + (1 - mem.skill) * 0.11 * gauss(rnd)) * SHOT.full);
        } else if (pressured && open.length && rnd() < 0.3) {
          a = mem.aim = atan2(open[0].m.x - b.x, open[0].m.z - b.z);
          press(BTN.PASS);
        }
        if (mem.plan === 'tap') { mem.tapT = DT * 1.5; btn |= BTN.ACT; }
        if (mem.plan === 'charge') btn |= BTN.ACT;
      }
    }
  } else {
    // ------------------------------------------------ not carrying
    mem.plan = null;
    const cache = view.cache || (view.cache = {});
    const key = balls.indexOf(B);
    const L = cache[key] || (cache[key] = landing(B, C));
    const ballPt = { x: L.x, z: L.z };
    const rank = rankOf(seat, b, mates, beans, ballPt);
    const carrier = B.st === BST.HELD ? beans[B.own] : null;
    const ourBall = carrier && carrier.tm === team;
    const theirBall = carrier && carrier.tm !== team;
    const toward = team === 0 ? 1 : -1;             // +z for Pink
    let tx, tz;
    if (ourBall) {
      // Get open: one wide and forward, one trailing; keep 3 m off teammates.
      const fwd = rank <= 1;
      tx = (fwd ? 6 : -4) * mem.side; tz = carrier.z + toward * (fwd ? 7 : -2);
      tz = max(-20, min(20, tz));
    } else if (theirBall) {
      const crank = rankOf(seat, b, mates, beans, carrier);
      if (crank === 0) {
        // Press: run at where the carrier is going, tackle in reach.
        tx = carrier.x + carrier.vx * 0.25; tz = carrier.z + carrier.vz * 0.25;
        const d = dist2(b, carrier);
        // A chance a second, not a sure thing a tick (in reach, every tick was 35-75%: an instant tackle).
        if (d < 1.7 && b.sc <= 0 && rnd() < mem.L.tackle * DT) { press(BTN.TACKLE); }
      } else if (crank === 1) {
        // Mark: stand between the carrier and our hoop.
        const k = 0.35;
        tx = carrier.x + (OWN.x - carrier.x) * k; tz = carrier.z + (OWN.z - carrier.z) * k;
      } else {
        // Keep: the front of our apron.
        tx = OWN.x * 0.5 + carrier.x * 0.15; tz = OWN.z - Math.sign(OWN.z) * 3.2;
      }
    } else {
      // Loose (or in flight): the two nearest go for it, the third hangs back.
      if (rank <= 1 || B.st === BST.PASS && B.rcv === seat) { tx = L.x; tz = L.z; }
      else { tx = (L.x + OWN.x) / 2; tz = (L.z + OWN.z) / 2; }
      // A shot coming at our hoop: the keeper (nearest the hoop) gets under it.
      if (B.st === BST.SHOT && B.lt !== team && hypot(B.x - OWN.x, B.z - OWN.z) < 14) {
        const kr = rankOf(seat, b, mates, beans, OWN);
        if (kr === 0) { tx = OWN.x + (B.x - OWN.x) * 0.25; tz = OWN.z + (B.z - OWN.z) * 0.25; }
      }
    }
    // Anti-clump: step away from any teammate closer than 3 m (unless going for a loose ball).
    if (BOT_TUNING.antiClump && (ourBall || theirBall || rank > 1)) {
      for (const m of mates) {
        const d = dist2(m, { x: tx, z: tz });
        if (d < 3 && d > 1e-3) { tx += ((tx - m.x) / d) * (3 - d); tz += ((tz - m.z) / d) * (3 - d); }
      }
    }
    tx = max(-C.bounds.x + 0.7, min(C.bounds.x - 0.7, tx)); tz = max(-C.bounds.z + 0.7, min(C.bounds.z - 0.7, tz));
    [x, z] = walk(b, tx, tz);
    mem.gx = tx; mem.gz = tz;
    // Grab: a ball that is not ours, within reach -- jump for it if it is high.
    if (BOT_TUNING.grab && !ourBall && B.st !== BST.HELD && !(B.lk === seat && B.lkT > 0)) {
      const g = grabPoint(b);
      const dh = hypot(B.x - b.x, B.z - b.z), dy = B.y - g[1];
      const reach = (b.g ? BALL.grabR : BALL.grabRAir) - 0.1;
      if (hypot(g[0] - B.x, g[1] - B.y, g[2] - B.z) < reach && mem.grabT <= 0) { press(BTN.ACT); mem.grabT = 0.25; }
      else if (dh < 1.6 && dy > 0.6 && dy < 3.2 && b.g && mem.jumpT <= 0 && B.vy < 4) { press(BTN.JUMP); mem.jumpT = 0.35; }
      else if (!b.g && !b.dj && dh < 1.6 && dy > 0.9 && b.vy < 1 && mem.jumpT <= 0) { press(BTN.JUMP); mem.jumpT = 0.3; }
    }
    a = mem.aim = atan2(x || sin(b.f), z || cos(b.f));
  }
  // Hype full: Big Bean to bulldoze to the hoop (or flatten a nearby carrier), a Bounce Pad thrown just ahead
  // when closing on the hoop with the ball, Confetti Crash at an opposing carrier in front.
  if (b.hy >= HYPE.max && b.ab && mem.abT <= 0 && B) {
    const carrier = B.st === BST.HELD ? beans[B.own] : null;
    const theirs = carrier && carrier.tm !== team ? carrier : null;
    const dH = hypot(H.x - b.x, H.z - b.z);
    let off = 0;
    if (theirs) off = Math.abs(wrap(atan2(theirs.x - b.x, theirs.z - b.z) - b.f));
    const hoopOff = Math.abs(wrap(atan2(H.x - b.x, H.z - b.z) - b.f));
    const use = b.ab === ABILITY.BIG ? (b.hb && dH < 16) || (theirs && dist2(theirs, b) < 7)
      : b.ab === ABILITY.PAD ? b.hb && dH > 6 && dH < 10 && hoopOff < 0.5
        : theirs && theirs.bg <= 0 && dist2(theirs, b) < 22 && off < 1.0;
    if (use && rnd() < 0.5) { press(BTN.ABILITY); mem.abT = 1; }
  }
  // The level's pace (Easy and Normal bots jog), then round a hammer (Hammer Time).
  x *= mem.L.pace; z *= mem.L.pace;
  // Round a hammer (Hammer Time), toward wherever this bot is heading.
  if (b.hb) { mem.gx = H.x; mem.gz = H.z; }
  [x, z] = skirt(b, C, x, z, mem.gx ?? x, mem.gz ?? z);
  // Stuck against something: hop.
  const want = hypot(x, z), sp = hypot(b.vx, b.vz);
  if (want > 0.5 && sp < 1.2 && b.g) mem.stuckT += DT; else mem.stuckT = 0;
  if (mem.stuckT > 0.5 && mem.jumpT <= 0) { press(BTN.JUMP); mem.jumpT = 0.4; mem.stuckT = 0; }
  mem.prev = btn;
  return { x, z, b: btn, a };
}

