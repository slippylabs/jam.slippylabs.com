#!/usr/bin/env node
// The bean, against numbers: the jump and the double jump (and that only the double jump -- or a pad --
// gets the ball over the rim), the air dodge only after the double jump, the carrier's slower run,
// the walkway, disc and apron lips a runner crosses without jumping, the spinning disc carrying a
// standing bean, the bumper's side kick, and replay determinism. Each claim has a CONTROL.
//
//   node tools/physics_check.mjs

import { check, control, done, beanAt, drive, variant, A, BTN, DT } from './lib.mjs';
import { pack, unpack, stepBean, cleanInput } from '../js/shared/physics.js';
import { handPoint } from '../js/shared/ball.js';
import { PHYS, ST, EV } from '../js/shared/rules.js';
import { RIM } from '../js/shared/arenas/stadium.js';

console.log('physics_check');
const open = [0, -14];          // a clear patch of grass in Pink's half

// ---- jump and double jump
function apex(doubleJump, C = A) {
  const b = beanAt(...open, { C });
  drive(b, 3, {}, C);
  const y0 = b.y;
  let top = 0, djDone = false;
  drive(b, 60, (bb, k) => {
    const djNow = doubleJump && !djDone && k > 2 && bb.vy < 1.0;
    if (djNow) djDone = true;
    return { b: k === 0 || djNow ? BTN.JUMP : 0 };
  }, C, (bb) => { top = Math.max(top, bb.y - y0); });
  return top;
}
const a1 = apex(false), a2 = apex(true);
check(a1 > 1.5 && a1 < 1.72, 'single jump apex ~1.62 m', a1.toFixed(3));
check(a2 > 2.75 && a2 < 3.2, 'double jump apex ~2.95 m', a2.toFixed(3));
// The ball rides 1.62 m above the feet: only the double jump puts it over the rim (from the 0.2 m apron too).
check(a1 + 0.2 + 1.62 < RIM.y + 0.05, 'a single jump (even off the apron) leaves the ball under the rim', (a1 + 0.2 + 1.62).toFixed(2));
check(a2 + 1.62 > RIM.y + 0.3, 'a double jump lifts the ball over the rim', (a2 + 1.62).toFixed(2));
// CONTROL: the double jump switched off (djV 0) must not reach.
{ const save = PHYS.djV; PHYS.djV = 0; const a = apex(true); PHYS.djV = save; control(a + 1.62 < RIM.y + 0.05, `no double jump -> no dunk height (${(a + 1.62).toFixed(2)})`); }
// A second double jump does nothing.
{
  const b = beanAt(...open); drive(b, 3);
  // One jump, then jump pressed again and again while still in the air (~0.7 s up there).
  let djs = 0;
  drive(b, 18, (bb, k) => ({ b: k === 0 || (k >= 4 && k % 2 === 0) ? BTN.JUMP : 0 }), A, (bb) => { if (bb.ev & EV.DJUMP) djs++; bb.ev = 0; });
  check(djs === 1, 'one double jump per time in the air', djs);
}

// ---- the air dodge: only after the double jump
{
  const b = beanAt(...open); drive(b, 3);
  drive(b, 2, { b: BTN.DODGE });
  check(b.st === ST.RUN, 'a dodge on the ground does nothing');
  const c = beanAt(...open); drive(c, 3);
  drive(c, 6, (bb, k) => ({ b: k === 0 ? BTN.JUMP : k === 4 ? BTN.DODGE : 0 }));
  check(c.st === ST.RUN, 'a dodge after a single jump does nothing');
  const d = beanAt(...open); drive(d, 3);
  drive(d, 10, (bb, k) => ({ z: 1, b: k === 0 ? BTN.JUMP : k === 6 ? BTN.JUMP : k === 8 ? BTN.DODGE : 0 }));
  check(d.st === ST.DIVE && d.dd === 1, 'a dodge after the double jump lunges');
}

// ---- carrying: a little slower
{
  const run = (hb) => { const b = beanAt(-5, -14); b.hb = hb; drive(b, 3); drive(b, 45, { z: 1 }); return Math.hypot(b.vx, b.vz); };
  const v0 = run(0), v1 = run(1);
  check(Math.abs(v0 - PHYS.run) < 0.05, 'top speed 7.2 m/s', v0.toFixed(2));
  check(Math.abs(v1 - PHYS.run * PHYS.carry) < 0.05, 'with the ball 94% of it', v1.toFixed(2));
}

// ---- lips a runner crosses without jumping: across the S walkway, onto the apron, onto a centre disc
function crosses(from, to, ticks, C = A) {
  const b = beanAt(...from, { C }); drive(b, 3, {}, C);
  const dx = to[0] - from[0], dz = to[1] - from[1], m = Math.hypot(dx, dz);
  drive(b, ticks, { x: dx / m, z: dz / m }, C);
  return Math.hypot(b.x - from[0], b.z - from[1]) / m;
}
const walkCross = crosses([-8.5, -3], [-1.5, -3], 40);
check(walkCross > 0.95, 'a runner crosses the walkway (0.2 m lip) without jumping', walkCross.toFixed(2));
check(crosses([0, -14], [0, -21], 45) > 0.95, 'a runner climbs onto the apron', crosses([0, -14], [0, -21], 45).toFixed(2));
{
  const b = beanAt(5.5, -5.5); drive(b, 3);
  let on = 0;
  drive(b, 20, { z: 1 }, A, (bb) => { if (bb.g && bb.y > 0.15) on++; });
  check(on > 3, 'a runner steps up onto a centre disc', `${on} ticks on it`);
}
{
  // (A bean's upper sphere rides up any lip below ~0.8 m -- Tumble's capsule does the same -- so the
  // control is a lip it cannot: 1.2 m.)
  const high = variant((p) => (p.tag === 'walk' ? { ...p, y: p.y + 1.0 } : p));
  control(crosses([-8.5, -3], [-1.5, -3], 40, high) < 0.8, 'a 1.2 m walkway stops the runner');
}
// The stepped dome: three 0.3 m steps -- a runner climbs to the top.
{
  const b = beanAt(-7.5, -14); drive(b, 3);
  let top = 0;
  drive(b, 40, { z: 1 }, A, (bb) => { if (bb.g) top = Math.max(top, bb.y); });
  check(top > 0.85, 'a runner climbs the stepped dome to the top step', top.toFixed(2));
}

// ---- a centre disc turns: a bean standing on it is carried round
{
  const b = beanAt(7.5, 0); drive(b, 10);
  const x0 = b.x, z0 = b.z;
  drive(b, 60);
  const moved = Math.hypot(b.x - x0, b.z - z0);
  check(moved > 0.8, 'a centre disc carries a standing bean', moved.toFixed(2));
}
// ---- the bumper puck throws a runner off sideways
{
  const b = beanAt(6, -4); drive(b, 3);
  let boing = false;
  drive(b, 30, { z: 1 }, A, (bb) => { if (bb.ev & EV.BOING) boing = true; });
  check(boing && b.z < -0.5, 'the bumper puck bounces a runner back', `${boing} z=${b.z.toFixed(2)}`);
}
// ---- bounce pads launch (a pad-assisted dunk height)
{
  const b = beanAt(-8.2, -14); drive(b, 3);
  let top = 0;
  drive(b, 60, (bb) => ({ z: bb.z < -17 ? 0 : -0.4 }), A, (bb) => { top = Math.max(top, bb.y); });
  check(top + 1.62 > RIM.y + 0.3, 'a bounce pad lifts the ball over rim height', (top + 1.62).toFixed(2));
}

// ---- determinism: a replay from a packed record is exact
{
  const b = beanAt(-3, -10); drive(b, 5);
  const rec = pack(b);
  const ins = Array.from({ length: 90 }, (_, k) => cleanInput({ x: Math.sin(k * 0.3), z: Math.cos(k * 0.2), b: k % 17 === 0 ? BTN.JUMP : k % 23 === 0 ? BTN.TACKLE : 0, a: k * 0.05 }));
  const r1 = unpack(rec), r2 = unpack(rec);
  for (const i of ins) stepBean(r1, i, A);
  for (const i of ins) stepBean(r2, i, A);
  check(JSON.stringify(pack(r1)) === JSON.stringify(pack(r2)), 'a replay from a packed record is bit-exact');
}
// ---- the charge: held on the bean clock, thrown on release, never armed by the press that caught
{
  const b = beanAt(...open); b.hb = 1; drive(b, 2);
  drive(b, 1, { b: BTN.ACT });
  drive(b, 20, { b: BTN.ACT });
  check(b.ca === 1 && Math.abs(b.ch - 21 * DT) < 1e-3, 'holding ACT charges on the bean clock', b.ch.toFixed(3));
  drive(b, 1, { b: 0, a: 0.5 });
  check(b.tq === 1 && b.hb === 0 && Math.abs(b.ay - 0.5) < 1e-4, 'letting go throws at the aim yaw');
  const c = beanAt(...open); drive(c, 2, { b: BTN.ACT });
  c.hb = 1;                                       // caught while the button was already down
  drive(c, 10, { b: BTN.ACT }); drive(c, 1, {});
  check(c.tq === 0 && c.hb === 1, 'the press that caught the ball does not throw it');
}
done('physics_check');
