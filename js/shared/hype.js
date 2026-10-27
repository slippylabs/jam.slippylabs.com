// Hype abilities that leave something in the arena (v1.1): the thrown Bounce Pad and the Confetti Crash
// rocket. Pure, like ball.js: the room (server and solo Worker) runs them; the browser builds the same pad
// pieces from the snapshot so its prediction bounces off them too. (Big Bean lives in physics.js: it is
// only the bean, bigger.)
//
//   pad    { id, own, x, y (its top), z, born, uses }     -> padPrim(pad) for the arena (arena.with)
//   rocket { id, own, tm, x, y, z, vx, vy, vz, age, tgt }  -> stepRocket() until it says where it blew up

import { PADS, ROCKET, ST, PHYS } from './rules.js';
import { compilePrim } from './geom.js';

const { hypot, sin, cos, max, min, atan2, abs } = Math;
const q4 = (v) => Math.round(v * 1e4) / 1e4;

/** A Bounce Pad thrown by bean b: it lands PADS.throw m ahead, on whatever floor is there, inside the walls. */
export function throwPad(b, seat, C, t, id) {
  const W = C.bounds;
  const x = max(-W.x + 1.5, min(W.x - 1.5, b.x + sin(b.f) * PADS.throw));
  const z = max(-W.z + 1.5, min(W.z - 1.5, b.z + cos(b.f) * PADS.throw));
  const g = C.groundBelow(x, b.y + 4, z, t, 12);
  return { id, own: seat, x: q4(x), y: q4((g ? g.y : 0) + PADS.h), z: q4(z), born: t, uses: PADS.uses };
}
/** The arena piece a pad is: a drum, a bounce top that also kicks you forward. */
export function padPrim(pad) {
  // A low dome, not a drum: any edge you can stand beside stops a capsule whose lower sphere is centred
  // 0.42 m up (thrown onto a walkway's edge the drum stood 0.38 m over the grass and a runner stopped dead
  // against it). Touch a dome from any side and the contact points up: you bounce as you reach it.
  const Rs = (PADS.r * PADS.r + PADS.h * PADS.h) / (2 * PADS.h);
  return compilePrim({ shape: 'sph', x: pad.x, y: pad.y - Rs, z: pad.z, r: Rs, mat: 'bounce', pow: PADS.pow, kick: PADS.kick, padId: pad.id, color: '#ffe066' }, 1000 + pad.id);
}

/** The opponent a rocket from b goes for: the nearest in front (within ROCKET.cone of facing), else the nearest. */
export function rocketTarget(b, seat, beans) {
  let best = -1, bs = Infinity;
  for (let k = 0; k < beans.length; k++) {
    const c = beans[k];
    if (!c || k === seat || c.tm === b.tm || c.st === ST.POOF) continue;
    const dx = c.x - b.x, dz = c.z - b.z, d = hypot(dx, dz);
    if (d > ROCKET.range) continue;
    let off = atan2(dx, dz) - b.f; off = atan2(sin(off), cos(off));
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
    if (T && T.st !== ST.POOF) { const ty = T.y + PHYS.H * 0.5 * (T.bg > 0 ? 2.5 : 1); dx = T.x - R.x; dy = ty - R.y; dz = T.z - R.z; }
    const d = hypot(dx, dy, dz) || 1, k = min(1, ROCKET.turn * dt);
    const v = hypot(R.vx, R.vy, R.vz) || 1;
    R.vx += ((dx / d) * ROCKET.speed - R.vx) * k; R.vy += ((dy / d) * ROCKET.speed - R.vy) * k; R.vz += ((dz / d) * ROCKET.speed - R.vz) * k;
    const s = ROCKET.speed / (hypot(R.vx, R.vy, R.vz) || v);
    R.vx *= s; R.vy *= s; R.vz *= s;
  } else R.vy -= 9 * dt;
  R.x += R.vx * dt; R.y += R.vy * dt; R.z += R.vz * dt;
  for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz']) R[k] = q4(R[k]);
  if (T && hypot(T.x - R.x, T.y + 0.8 - R.y, T.z - R.z) <= ROCKET.hitR + (T.bg > 0 ? 1.5 : 0)) return true;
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
