#!/usr/bin/env node
// Hype and the three abilities (v1.1), in a room:
//   * the meter fills by itself at HYPE.rate, gets the bonuses for a tackle (+ the steal), and only fires full
//   * Big Bean: 2.5x for 10 s; a single jump puts the ball over the rim (a dunk without the double jump);
//     it flattens an opponent it touches and pops their ball; a normal tackle bounces off it
//   * Bounce Pad: lands 4 m ahead; running onto it launches you higher than the arena's pads; three bounces
//     use it up; the browser's prediction (the arena with the pad in it) bounces exactly as the room does
//   * Confetti Crash: homes on the opponent in front, flattens them and pops the ball, spares teammates
//   * bots use all three, two or three times each a match, and matches still end with real scores
// CONTROLs: a Big Bean the size of a bean cannot single-jump dunk; a pad left out of the prediction misses.
//
//   node tools/hype_check.mjs

import { check, control, done, testRoom, BTN, A } from './lib.mjs';
import { simMatch } from './sim.mjs';
import { HYPE, BIG, PADS, ABILITY, ST, surgeAt, SURGE } from '../js/shared/rules.js';
import { createRoom } from '../js/shared/room.js';
import { BST } from '../js/shared/ball.js';
import { stepBean, cleanInput, unpack, pack, maskInput } from '../js/shared/physics.js';
import { padPrim } from '../js/shared/hype.js';

console.log('hype_check');
/** Me (seat 0) in play at (x, z) facing f, everyone else frozen far away. */
function setup({ x = 0, z = -13, f = 0, ab = ABILITY.BIG, give = false, bots = true } = {}) {
  const room = testRoom(6, { bots });
  room.command(0, { c: 'ability', a: ab });
  room.command(0, { c: 'start' }); room.command(0, { c: 'skip' });
  room.step(); room.step();
  const M = room.r.match;
  M.entrants.forEach((e, s) => { if (s && e) e.kind = 'human'; });
  M.beans.forEach((b, s) => { if (s && b) Object.assign(b, { x: 10 - s * 2, z: 22, vx: 0, vz: 0, bt: room.r.t }); });
  room.command(0, { c: 'testPlace', x, z, f });
  room.command(0, { c: 'testGive' });
  if (!give) { M.beans[0].hb = 0; Object.assign(M.balls[0], { st: BST.LOOSE, own: -1, x: 0, y: 0.4, z: 20, vx: 0, vy: 0, vz: 0 }); }
  room.step();
  return room;
}
let seq = 100;
const send = (room, i) => { room.input(0, i, ++seq); room.step(); };

// ---- the meter
{
  const room = setup();
  const me = room.r.match.beans[0];
  me.hy = 0;
  for (let k = 0; k < 150; k++) send(room, {});
  check(Math.abs(me.hy - 5 * HYPE.rate) < 0.2, 'Hype fills by itself', me.hy.toFixed(2));
  send(room, { b: BTN.ABILITY }); send(room, {});
  check(me.bg === 0 && me.hy > 4, 'pressing it before it is full does nothing');
  room.command(0, { c: 'testHype' });
  send(room, { b: BTN.ABILITY });
  check(me.bg > 9 && me.hy < 1, 'full, it fires (and empties)', `${me.bg.toFixed(1)} ${me.hy.toFixed(1)}`);
}
{
  const room = setup();
  const M = room.r.match, me = M.beans[0], c = M.beans[3];
  me.hy = 0;
  Object.assign(c, { x: 0, y: 0.05, z: -12, vx: 0, vz: 0, bt: room.r.t, st: ST.RUN });
  Object.assign(M.balls[0], { st: BST.HELD, own: 3, x: 0, y: 1.6, z: -12 }); c.hb = 1;
  send(room, { z: 1, b: BTN.TACKLE }); for (let k = 0; k < 6; k++) send(room, {});
  check(me.hy >= HYPE.tackle + HYPE.steal, `a tackle that pops the ball pays ${HYPE.tackle}+${HYPE.steal} Hype`, me.hy.toFixed(1));
}

// ---- Big Bean
function bigDunk() {
  const room = setup({ x: 0, z: 19.5, give: true });
  room.command(0, { c: 'testHype' });
  send(room, { b: BTN.ABILITY });
  let kind = null;
  for (let k = 0; k < 70 && !kind; k++) {
    const me = room.r.match.beans[0];
    send(room, { z: 24.5 - me.z > 0.4 ? 1 : 0, b: k === 8 ? BTN.JUMP : 0 });
    for (const e of room.drainEvents()) if (e.ev === 'goal') kind = e.kind;
  }
  return kind;
}
check(bigDunk() === 'dunk', 'Big Bean keeps the ball and dunks with a single jump');
{ const save = BIG.scale; BIG.scale = 1; const k = bigDunk(); BIG.scale = save; control(k !== 'dunk', 'a "Big" Bean the size of a bean cannot'); }
{
  const room = setup();
  const M = room.r.match, me = M.beans[0], c = M.beans[4];
  room.command(0, { c: 'testHype' }); send(room, { b: BTN.ABILITY });
  Object.assign(c, { x: 0, y: 0.05, z: -10.5, vx: 0, vz: 0, bt: room.r.t, st: ST.RUN });
  Object.assign(M.balls[0], { st: BST.HELD, own: 4 }); c.hb = 1;
  let hit = null;
  for (let k = 0; k < 30 && !hit; k++) { send(room, { z: 1 }); for (const e of room.drainEvents()) if (e.ev === 'bigHit') hit = e; }
  check(hit && hit.victim === 4 && hit.carrier && M.balls[0].st !== BST.HELD, 'a Big Bean running into a carrier flattens them and pops the ball');
  // A normal tackle bounces off a Big Bean.
  const t = M.beans[3];
  Object.assign(t, { x: me.x, y: me.y, z: me.z - 1.6, f: 0, vx: 0, vz: 0, bt: room.r.t, st: ST.RUN, sc: 0 });
  M.entrants[3].kind = 'human';
  room.input(3, { z: 1, b: BTN.TACKLE }, 9001); room.step();
  for (let k = 0; k < 6; k++) room.step();
  check(!room.drainEvents().some((e) => e.ev === 'tackle' && e.victim === 0), 'a normal tackle cannot stop a Big Bean');
}

// ---- Bounce Pad
{
  const room = setup({ ab: ABILITY.PAD, z: -17, f: 0 });
  const M = room.r.match, me = M.beans[0];
  room.command(0, { c: 'testHype' });
  send(room, { b: BTN.ABILITY });
  const pad = M.pads[0];
  check(pad && Math.abs(pad.z - (-17 + PADS.throw)) < 0.05 && Math.abs(pad.x) < 0.05, 'a thrown pad lands 4 m ahead', pad && `${pad.x} ${pad.z}`);
  // The browser's prediction: my bean, stepped with the arena-with-the-pad, against the room's.
  const local = unpack(pack(me)), Cx = A.with(M.pads.map(padPrim));
  let top = 0, diff = 0;
  for (let k = 0; k < 40; k++) {
    const i = { z: me.z < pad.z ? 0.6 : 0 };
    send(room, i);
    stepBean(local, maskInput(cleanInput(i), local.bt, M.goAt), Cx);
    top = Math.max(top, me.y); diff = Math.max(diff, Math.hypot(local.x - me.x, local.y - me.y, local.z - me.z));
  }
  check(top > 5, 'running onto it launches you higher than the arena\'s pads (~4.6 m)', top.toFixed(2));
  check(diff < 1e-6, 'the browser predicts the bounce exactly (the arena with the pad in it)', diff.toExponential(1));
  // CONTROL: the same steps with the pad left out of the prediction.
  const l2 = unpack(pack(me)); void l2;
  const room2 = setup({ ab: ABILITY.PAD, z: -17, f: 0 });
  room2.command(0, { c: 'testHype' }); room2.input(0, { b: BTN.ABILITY }, ++seq); room2.step();
  const me2 = room2.r.match.beans[0], lc = unpack(pack(me2));
  let d2 = 0;
  for (let k = 0; k < 40; k++) { const i = { z: me2.z < room2.r.match.pads[0]?.z ? 0.6 : 0 }; room2.input(0, i, ++seq); room2.step(); stepBean(lc, maskInput(cleanInput(i), lc.bt, room2.r.match.goAt), A); d2 = Math.max(d2, Math.abs(lc.y - me2.y)); }
  control(d2 > 1, 'a prediction without the pad in its arena misses the bounce');
  // Three bounces and it is gone.
  for (let k = 0; k < 150 && M.pads.length; k++) send(room, { z: Math.sign(pad.z - me.z) * 0.3, x: Math.sign(pad.x - me.x) * 0.3 });
  check(M.pads.length === 0, 'three bounces (or 12 s) use it up');
}

// A pad thrown at your own backboard (or across a walkway edge, or up a bleacher) lands on flat floor short of
// it -- never on the board, where its dome swallowed the rim (a review: 25/25 baskets became 0/25).
{
  const room = setup({ ab: ABILITY.PAD, z: -22, f: Math.PI });
  const M = room.r.match;
  room.command(0, { c: 'testHype' }); send(room, { b: BTN.ABILITY });
  const pad = M.pads[0];
  check(pad && pad.y < 0.6, 'a pad thrown at your own backboard lands on the floor, not on the board over the rim', pad && `${pad.y} ${pad.z}`);
  const r2 = setup({ ab: ABILITY.PAD, x: 7, z: -14, f: Math.PI / 2 });
  r2.command(0, { c: 'testHype' }); r2.input(0, { b: BTN.ABILITY }, ++seq); r2.step();
  const p2 = r2.r.match.pads[0];
  const flat = p2 && [[1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]].every(([ox, oz]) => Math.abs(A.groundBelow(p2.x + ox, 5, p2.z + oz, 0).y + 0.25 - p2.y) < 0.09);
  check(flat, 'a pad thrown toward the bleachers lands where the floor is flat all round it', p2 && `${p2.x} ${p2.y}`);
}
// The Hype button only works in play: pressed in a goal celebration it does nothing (and keeps the meter).
{
  const room = setup();
  const M = room.r.match, me = M.beans[0];
  room.command(0, { c: 'testScore', t: 0, n: 0 });
  Object.assign(M.balls[0], { st: BST.LOOSE, own: -1, x: 0, y: 4.4, z: 24.5, vx: 0, vy: -1, vz: 0 }); M.balls[0].last = 0; M.balls[0].lt = 0;
  for (let k = 0; k < 30 && room.phase !== 'goal'; k++) send(room, {});
  room.command(0, { c: 'testHype' });
  send(room, { b: BTN.ABILITY });
  check(room.phase === 'goal' && me.bg === 0 && me.hy === HYPE.max, 'the Hype button does nothing in a goal celebration (the meter is kept)', `${room.phase} ${me.bg} ${me.hy}`);
}
// The warm-up pays no Hype and counts no stats.
{
  const room = testRoom(9, { fast: false });
  room.command(0, { c: 'start' });
  for (let k = 0; k < 450; k++) room.step();          // 15 s of a 20 s warm-up, bots busy
  const M = room.r.match;
  const earned = M.beans.some((b) => b && b.hy > 15.5) || M.stats.some((st) => st.steals || st.passes);
  check(room.phase === 'warm' && !earned, 'the warm-up pays no bonus Hype and counts no stats');
}

// ---- Confetti Crash
{
  const room = setup({ ab: ABILITY.ROCKET, z: -10, f: 0 });
  const M = room.r.match;
  const foe = M.beans[4], mate = M.beans[1];
  Object.assign(foe, { x: 2, y: 0.05, z: 2, vx: 0, vz: 0, st: ST.RUN, bt: room.r.t });
  Object.assign(mate, { x: 2.8, y: 0.05, z: 2.5, vx: 0, vz: 0, st: ST.RUN, bt: room.r.t });
  Object.assign(M.balls[0], { st: BST.HELD, own: 4 }); foe.hb = 1;
  room.command(0, { c: 'testHype' });
  send(room, { b: BTN.ABILITY });
  check(M.rockets.length === 1 && M.rockets[0].tgt === 4, 'the rocket picks the opponent in front');
  let boom = null;
  for (let k = 0; k < 150 && !boom; k++) { send(room, {}); for (const e of room.drainEvents()) if (e.ev === 'boom') boom = e; }
  check(boom && boom.hit.includes(4) && boom.pops === 1 && M.balls[0].st !== BST.HELD, 'it homes in, flattens the carrier and pops the ball');
  check(boom && !boom.hit.includes(1) && mate.st === ST.RUN, 'and spares the teammate beside them');
  // A Big Bean is no target: the blast cannot hurt one.
  const r2 = setup({ ab: ABILITY.ROCKET, z: -10, f: 0 });
  const M2 = r2.r.match;
  Object.assign(M2.beans[4], { x: 0, z: 0, bg: 5 }); Object.assign(M2.beans[3], { x: 6, z: 2 });
  r2.command(0, { c: 'testHype' }); r2.input(0, { b: BTN.ABILITY }, ++seq); r2.step();
  check(M2.rockets[0]?.tgt === 3, 'a rocket passes over a Big Bean for an opponent it can hurt', M2.rockets[0]?.tgt);
}

// ---- the Hype Surge (v1.3): the first SURGE.mins minutes of each hour, the abilities taking turns
{
  const h = 3600e3;
  const sched = [0, 1, 2, 3].map((k) => surgeAt(k * h + 60e3).ab);
  check(sched.join() === '1,2,3,1', 'the surge goes round the three abilities, an hour each', sched.join());
  check(surgeAt(5 * h + (SURGE.mins - 0.01) * 60e3).ab > 0 && surgeAt(5 * h + (SURGE.mins + 0.01) * 60e3).ab === 0, `it lasts the first ${SURGE.mins} minutes of the hour`);
  // A match started in a surge: the surging ability's beans fill x5 (by themselves and from bonuses), the rest x1.
  const at = 7 * h + 60e3, surging = surgeAt(at).ab;
  const room = createRoom({ seed: 3, fast: true, test: true, clock: () => at });
  room.join('me', 'Me'); room.command(0, { c: 'ability', a: surging }); room.command(0, { c: 'start' });
  const M = room.r.match;
  check(M.surge === surging && M.beans[0].hm === HYPE.surge && M.beans.every((b) => b.hm === (b.ab === surging ? HYPE.surge : 1)), `the surge (${surging}) is set at the start: x${HYPE.surge} for its beans only`);
  room.command(0, { c: 'skip' });
  for (let k = 0; k < 10; k++) room.step();
  const me = M.beans[0], other = M.beans.find((b) => b.hm === 1);
  M.entrants.forEach((e, s) => { if (s) e.kind = 'human'; });
  me.hy = 0; other.hy = 0;
  const t0 = [me.bt, other.bt];
  for (let k = 0; k < 90; k++) room.step();
  // (Per second of each bean's own clock: a human bean with no inputs steps in catch-up bursts.)
  const rate = [me.hy / (me.bt - t0[0]), other.hy / (other.bt - t0[1])];
  check(Math.abs(rate[0] - HYPE.surge * HYPE.rate) < 0.05 && Math.abs(rate[1] - HYPE.rate) < 0.05, 'and fills five times as fast by itself (per second of play)', rate.map((x) => x.toFixed(2)).join(' vs '));
  const quiet = createRoom({ seed: 3, fast: true, clock: () => at + 30 * 60e3 });
  quiet.join('me', 'Me'); quiet.command(0, { c: 'start' });
  control(quiet.r.match.beans.every((b) => b.hm === 1), 'half past the hour: no surge');
}

// ---- bots
const runs = [];
for (let s = 201; s < 207; s++) runs.push(simMatch(s));
const uses = runs.reduce((a, r) => a + (r.events.ability || 0), 0);
const per = uses / (runs.length * 6) / (runs.reduce((a, r) => a + r.t, 0) / runs.length / 300);
check(runs.every((r) => r.ended), 'bot matches with abilities all end');
check(per > 1 && per < 5, 'a bot fires its ability two or three times in five minutes', per.toFixed(2));
check(runs.reduce((a, r) => a + (r.events.bigHit || 0), 0) > 0 && runs.reduce((a, r) => a + (r.events.boom || 0), 0) > 0, 'Big Beans flatten and rockets blow up');
const mercy = runs.filter((r) => r.mercy).length;
console.log(`  (${mercy}/6 mercy, scores ${runs.map((r) => r.score?.join('-')).join(' ')})`);
check(mercy < 6, 'not every match is a mercy rout');
done('hype_check');
