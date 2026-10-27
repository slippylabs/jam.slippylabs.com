// Hype abilities that leave something in the arena (v1.1): the thrown Bounce Pad and the Confetti Crash
// rocket. Pure, like ball.js: the room (server and solo Worker) runs them; the browser builds the same pad
// pieces from the snapshot so its prediction bounces off them too. (Big Bean lives in physics.js: it is
// only the bean, bigger.)
//
//   pad    { id, own, x, y (its top), z, born, uses }     -> padPrim(pad) for the arena (arena.with)
//   rocket { id, own, tm, x, y, z, vx, vy, vz, age, tgt }  -> stepRocket() until it says where it blew up

import { PADS, ROCKET, ST, PHYS, PODIUM } from './rules.js';
import { compilePrim, wrap, q4 } from './geom.js';
import { scaleOf } from './physics.js';

const { hypot, sin, cos, max, min, atan2, abs } = Math;

/** What a pad may land on: flat, still floor a bean can walk on (not a backboard, a slope, a turning disc). */
const PAD_FLOOR = new Set(['floor', 'walk', 'apron', 'terrace']);
/**
 * A Bounce Pad thrown by bean b: it lands PADS.throw m ahead -- or nearer, back toward the thrower, until it
 * finds flat floor all the way round its rim, no higher than the thrower stands. null if nowhere will do.
 * (A review found a pad thrown at your own backboard landing ON it, its dome swallowing the rim for 12 s,
 * and pads on the bleachers or the stepped domes bulging up through them, unseen.)
 */
export function throwPad(b, seat, C, t, id) {
  const W = C.bounds;
  for (let d = PADS.throw; d >= 0; d -= 0.5) {
    const x = max(-W.x + 1.5, min(W.x - 1.5, b.x + sin(b.f) * d));
    const z = max(-W.z + 1.5, min(W.z - 1.5, b.z + cos(b.f) * d));
    const ys = [];
    for (const [ox, oz] of [[0, 0], [PADS.r, 0], [-PADS.r, 0], [0, PADS.r], [0, -PADS.r]]) {
      const g = C.groundBelow(x + ox, b.y + 1, z + oz, t, 4);
      if (!g || !PAD_FLOOR.has(g.prim.tag) || g.prim.moving) { ys.length = 0; break; }
      ys.push(g.y);
    }
    if (ys.length < 5 || max(...ys) - min(...ys) > 0.08 || ys[0] > b.y + 1) continue;
    return { id, own: seat, x: q4(x), y: q4(ys[0] + PADS.h), z: q4(z), born: t, uses: PADS.uses };
  }
  return null;
}
/** The arena piece a pad is: a low dome (drawn as a drum) that bounces you up and kicks you forward. */
export function padPrim(pad) {
  // A low dome, not a drum: any edge you can stand beside stops a capsule whose lower sphere is centred
  // 0.42 m up (thrown onto a walkway's edge the drum stood 0.38 m over the grass and a runner stopped dead
  // against it). Touch a dome from any side and the contact points up: you bounce as you reach it.
  const Rs = (PADS.r * PADS.r + PADS.h * PADS.h) / (2 * PADS.h);
  return compilePrim({ shape: 'sph', x: pad.x, y: pad.y - Rs, z: pad.z, r: Rs, mat: 'bounce', pow: PADS.pow, kick: PADS.kick, padId: pad.id, color: '#ffe066' }, 1000 + pad.id);
}

/** The podium after the final whistle (v1.2): a disc on the centre spot (shifted 2 m toward Pink's end, clear
 * of the turning discs), there only in the 'podium' phase, for the room and the browser alike. */
export function podiumPrim() {
  return compilePrim({ shape: 'cyl', x: 0, y: PODIUM.top - 1, z: -2, r: PODIUM.r, h: 2, color: '#fff3c4', color2: '#ffd23f', pattern: 'rings', tag: 'podium', padId: null }, 2000);
}

/** The opponent a rocket from b goes for: the nearest in front (within ROCKET.cone of facing), else the nearest. */
export function rocketTarget(b, seat, beans) {
  let best = -1, bs = Infinity;
  for (let k = 0; k < beans.length; k++) {
    const c = beans[k];
    // (Not a Big Bean, nor one still reeling: the blast cannot touch them.)
    if (!c || k === seat || c.tm === b.tm || c.st === ST.POOF || c.bg > 0 || c.sv > 0) continue;
    const dx = c.x - b.x, dz = c.z - b.z, d = hypot(dx, dz);
    if (d > ROCKET.range) continue;
    const off = wrap(atan2(dx, dz) - b.f);
    const s = d + (abs(off) <= ROCKET.cone ? 0 : 100);
    if (s < bs) { bs = s; best = k; }
  }
  return best;
}
export function launchRocket(b, seat, beans, id) {
  return {
    id, own: seat, tm: b.tm, x: b.x, y: b.y + 2, z: b.z,
    vx: sin(b.f) * 4, vy: ROCKET.up, vz: cos(b.f) * 4, age: 0, tgt: rocketTarget(b, seat, beans),
  };
}
/** One tick of a rocket: climb, then home on its target. Returns true when it blows up (where it is). */
export function stepRocket(R, beans, C, dt) {
  R.age += dt;
  const T = R.tgt >= 0 ? beans[R.tgt] : null;
  if (R.age > ROCKET.home) {
    // Turn toward the target (or keep on), at ROCKET.speed.
    let dx = R.vx, dy = R.vy, dz = R.vz;
    if (T && T.st !== ST.POOF) { const ty = T.y + PHYS.H * 0.5 * scaleOf(T); dx = T.x - R.x; dy = ty - R.y; dz = T.z - R.z; }
    const d = hypot(dx, dy, dz) || 1, k = min(1, ROCKET.turn * dt);
    const v = hypot(R.vx, R.vy, R.vz) || 1;
    R.vx += ((dx / d) * ROCKET.speed - R.vx) * k; R.vy += ((dy / d) * ROCKET.speed - R.vy) * k; R.vz += ((dz / d) * ROCKET.speed - R.vz) * k;
    const s = ROCKET.speed / (hypot(R.vx, R.vy, R.vz) || v);
    R.vx *= s; R.vy *= s; R.vz *= s;
  } else R.vy -= 9 * dt;
  R.x += R.vx * dt; R.y += R.vy * dt; R.z += R.vz * dt;
  for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz']) R[k] = q4(R[k]);
  if (T && hypot(T.x - R.x, T.y + 0.8 - R.y, T.z - R.z) <= ROCKET.hitR + PHYS.R * (scaleOf(T) - 1) * 2) return true;
  const g = C.groundBelow(R.x, R.y + 0.3, R.z, 0, 0.5);
  if (g && R.age > ROCKET.home) return true;
  if (!C.inside(R.x, R.z, 0.3) || R.y < 0.2 || R.y > C.bounds.y || R.age >= ROCKET.life) return true;
  return false;
}
/** Who a blast at (x, y, z) from team tm knocks: opponents within ROCKET.r, on their feet or not, never a Big Bean. */
export function blastVictims(x, y, z, tm, beans) {
  const out = [];
  beans.forEach((c, k) => {
    if (!c || c.tm === tm || c.st === ST.POOF || c.bg > 0 || c.sv > 0) return;
    if (hypot(c.x - x, c.z - z) <= ROCKET.r && abs(c.y + 0.6 - y) <= ROCKET.r) out.push(k);
  });
  return out;
}
