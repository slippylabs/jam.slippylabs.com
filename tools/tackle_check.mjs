#!/usr/bin/env node
// The tackle, in a room: it knocks a carrier flat and pops the ball loose (and the carrier cannot grab it
// straight back); a bean without the ball only staggers (it stays on its feet: no stun-lock); a teammate
// is never hit; a masher lands one tackle per cooldown; a bean just tackled cannot be tackled again for a
// moment; a carrier cannot tackle. CONTROLs: no cooldown, no immunity, friendly fire.
//
//   node tools/tackle_check.mjs

import { check, control, done, testRoom, BTN } from './lib.mjs';
import { PHYS, ST, EV } from '../js/shared/rules.js';
import { BST } from '../js/shared/ball.js';

console.log('tackle_check');

/** Me (seat 0) at (0, -13) facing +z, and seat `k` standing in front of me; everyone else far away and still. */
function setup(k, { give = null } = {}) {
  const room = testRoom(3, { bots: true });
  room.command(0, { c: 'start' }); room.command(0, { c: 'skip' });
  room.step(); room.step();
  const M = room.r.match;
  M.entrants.forEach((e, s) => { if (s) e.kind = 'human'; });       // standing still: nobody steers them
  M.beans.forEach((b, s) => { if (s) Object.assign(b, { x: 10 - s * 2, z: 20, vx: 0, vz: 0 }); });
  room.command(0, { c: 'testPlace', x: 0, z: -13, f: 0 });
  Object.assign(M.beans[k], { x: 0, y: 0.05, z: -12, vx: 0, vy: 0, vz: 0, bt: room.r.t, st: ST.RUN, g: 1 });
  room.command(0, { c: 'testGive' });                             // (it also blows the whistle)
  const B = M.balls[0];
  if (give !== 0) {
    M.beans[0].hb = 0;
    if (give !== null) { Object.assign(B, { own: give, st: BST.HELD }); M.beans[give].hb = 1; }
    else Object.assign(B, { st: BST.LOOSE, own: -1, x: 0, y: 0.4, z: 18, vx: 0, vy: 0, vz: 0 });
  }
  room.step();
  return room;
}
function tackle(room, n = 1, gap = 3) {
  let seq = 1000;
  const evs = [];
  for (let i = 0; i < n; i++) {
    room.input(0, { z: 1, b: BTN.TACKLE }, ++seq); room.step();
    for (let k = 0; k < gap; k++) { room.input(0, { z: 1, b: 0 }, ++seq); room.step(); }
    evs.push(...room.drainEvents());
  }
  for (let k = 0; k < 10; k++) { room.input(0, { b: 0 }, ++seq); room.step(); evs.push(...room.drainEvents()); }
  return evs;
}

// ---- a carrier: knocked flat, ball popped loose, and locked out of it for a moment
{
  const room = setup(3, { give: 3 });
  const M = room.r.match, B = M.balls[0];
  let flat = false, lockedOut = null;
  let seq = 1000;
  room.input(0, { z: 1, b: BTN.TACKLE }, ++seq); room.step();
  for (let k = 0; k < 12; k++) { room.input(0, { b: 0 }, ++seq); room.step(); if (M.beans[3].st === ST.TUMBLE) flat = true; if (lockedOut === null && B.st !== BST.HELD) lockedOut = B.lk === 3 && B.lkT > 0.5; }
  const evs = room.drainEvents();
  check(evs.some((e) => e.ev === 'pop' && e.victim === 3 && e.tackler === 0), 'tackling the carrier pops the ball');
  check(flat, 'and knocks the carrier flat');
  check(B.st !== BST.HELD || B.own === 0, 'the ball comes loose', `st ${B.st} own ${B.own}`);
  check(lockedOut === true, 'and the carrier is locked out of it for a moment');
}
// ---- an opponent without the ball: staggered, never flat
{
  const room = setup(4);
  const M = room.r.match;
  let flat = false;
  const evs = tackle(room, 1);
  for (let k = 0; k < 20; k++) { room.step(); if (M.beans[4].st === ST.TUMBLE) flat = true; }
  check(evs.some((e) => e.ev === 'tackle' && e.victim === 4 && !e.carrier), 'tackling a bean without the ball lands');
  check(!flat, 'but it stays on its feet');
}
// ---- a teammate: never hit
{
  const room = setup(1);
  const evs = tackle(room, 1);
  check(!evs.some((e) => e.ev === 'tackle'), 'a teammate in front is never tackled');
  const save = PHYS.tackleDy;
  // CONTROL: friendly fire (patch tackleTarget's team test by making the teammate look like an opponent).
  const r2 = setup(1); r2.r.match.beans[1].tm = 1;
  const e2 = tackle(r2, 1);
  control(e2.some((e) => e.ev === 'tackle'), 'friendly fire');
  PHYS.tackleDy = save;
}
// ---- a masher: one tackle per cooldown
function mash(cd) {
  const save = PHYS.tackleCd; PHYS.tackleCd = cd;
  const room = setup(4);
  const M = room.r.match;
  let lunges = 0, seq = 1000;
  for (let k = 0; k < 90; k++) {          // 3 s of pressing every other tick, chasing them
    const me = M.beans[0], c = M.beans[4];
    me.ev = 0;
    room.input(0, { x: c.x - me.x, z: c.z - me.z, b: k % 2 ? 0 : BTN.TACKLE }, ++seq); room.step();
    // (Counted by the event: a lunge that lands at once is over -- tk zeroed -- before anything could look at it.)
    if (me.ev & EV.TACKLE) lunges++;
  }
  PHYS.tackleCd = save;
  return lunges;
}
const m = mash(PHYS.tackleCd);
check(m >= 2 && m <= 3, `3 s of mashing: one lunge per ${PHYS.tackleCd} s`, m);
{ const m0 = mash(0); control(m0 >= 4, `no cooldown: the masher lunges again and again (${m0} in 3 s; a lunge and its slide take ~0.5 s)`); }
// ---- immunity: two tacklers at once land one
function twoAtOnce(immune) {
  const save = PHYS.immune; PHYS.immune = immune;
  const room = setup(4);
  const M = room.r.match;
  Object.assign(M.beans[1], { x: 0.6, y: 0.05, z: -13, f: 0, bt: room.r.t, st: ST.RUN });
  M.entrants[1].kind = 'human';
  let seq = 1000, seq1 = 5000;
  room.input(0, { z: 1, b: BTN.TACKLE }, ++seq); room.input(1, { z: 1, b: BTN.TACKLE }, ++seq1);
  room.step();
  for (let k = 0; k < 8; k++) { room.input(0, {}, ++seq); room.input(1, {}, ++seq1); room.step(); }
  PHYS.immune = save;
  return room.drainEvents().filter((e) => e.ev === 'tackle' && e.victim === 4).length;
}
check(twoAtOnce(PHYS.immune) === 1, 'two tackles at once: only one lands (immunity)');
control(twoAtOnce(0) === 2, 'no immunity: both land');
// ---- a carrier cannot tackle
{
  const room = setup(4, { give: 0 });
  const M = room.r.match;
  const evs = tackle(room, 1);
  check(M.beans[0].hb === 1 && !evs.some((e) => e.ev === 'tackle'), 'a carrier cannot tackle (TACKLE does nothing with the ball)');
}
done('tackle_check');
