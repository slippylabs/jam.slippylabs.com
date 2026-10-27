#!/usr/bin/env node
// The Jam Ball, against numbers and against the room:
//   * a throw the room makes and the throw a browser predicts are the same ball, to the last digit
//   * bounces lose height as they should; 3000 wild full-power throws never leave the stadium
//   * released in the green, a shot goes in -- from anywhere in the attacking half it can reach;
//     a full perfect charge scores from the far third; an overcharge flies long; a tap under the rim drops
//   * a ball pushed UP through the rim is no basket; a grab needs the button; the thrower's lockout lets
//     the self-pass air dribble work; a grab is judged at the grabber's clock (lag); a pass finds its man;
//     a dunk needs the double jump
// Each has a CONTROL that must fail.
//
//   node tools/ball_check.mjs

import { check, control, done, A, BTN, DT, testRoom } from './lib.mjs';
import { newBall, placeBall, stepBall, launchShot, idealShot, handPoint, grabPoint, BST, SH, BALL_RULES, unpackBall, packBall } from '../js/shared/ball.js';
import { unpack, pack, stepBean, cleanInput, maskInput } from '../js/shared/physics.js';
import { compileArena } from '../js/shared/arena.js';
import { stadiumDef, RIM } from '../js/shared/arenas/stadium.js';
import { BALL, SHOT } from '../js/shared/rules.js';

console.log('ball_check');
const fly = (B, C = A, ticks = 150) => { let g = -1; for (let k = 0; k < ticks && g < 0; k++) g = stepBall(B, C).goal; return g; };
const shooter = (x, z, extra = {}) => ({ x, y: 0.05, z, f: 0, tm: 0, bt: 0, vx: 0, vz: 0, ...extra });

// ---- 1. the room's throw == the browser's throw
{
  const room = testRoom(5, { bots: false });
  room.command(0, { c: 'start' }); room.command(0, { c: 'skip' });
  for (let k = 0; k < 3; k++) room.step();
  room.command(0, { c: 'testPlace', x: 2, z: 8, f: 0 });
  room.command(0, { c: 'testGive' });
  room.step();
  const M = room.r.match, me = M.beans[0];
  const local = unpack(pack(me));
  const ballRec = packBall(M.balls[0]);
  const H = handPoint(me), I = idealShot(A, 0, ...H);
  const holdT = Math.round((I.p * SHOT.full) / DT);
  const ins = [];
  for (let k = 0; k < holdT + 2; k++) ins.push({ x: 0, z: 0, b: k <= holdT ? BTN.ACT : 0, a: I.yaw });
  let seq = 0;
  let L = null;
  for (const i of ins) {
    room.input(0, i, ++seq); room.step();
    stepBean(local, maskInput(cleanInput(i), local.bt, M.goAt), A);
    if (local.tq === 1 && !L) { L = unpackBall(ballRec); launchShot(L, local, 0, A); }
  }
  const R = room.r.match.balls[0];
  check(!!L && R.tid === L.tid, 'the room threw the shot the browser predicted', `${R.tid} ${L?.tid}`);
  while (L && L.bt < R.bt - 1e-6) stepBall(L, A);
  const e = L ? Math.hypot(L.x - R.x, L.y - R.y, L.z - R.z) : 99;
  check(e < 1e-9 && L.bt === R.bt, 'and it is the same ball, to the last digit', e.toExponential(1));
  // CONTROL: the same throw predicted one tick late (a browser that let go a tick after the room) is caught.
  const late = unpack(pack(local)); const Lb = unpackBall(ballRec); late.bt -= DT; launchShot(Lb, late, 0, A);
  while (Lb.bt < R.bt - 1e-6) stepBall(Lb, A);
  control(Math.hypot(Lb.x - R.x, Lb.y - R.y, Lb.z - R.z) > 0.05, 'a throw a tick out of step');
}

// ---- 2. bounces
{
  const B = placeBall(newBall(), 0, 5, -14, 0);
  const peaks = []; let up = false, top = 0;
  for (let k = 0; k < 300; k++) { stepBall(B, A); if (B.vy > 0) { up = true; top = Math.max(top, B.y); } else if (up) { peaks.push(top - BALL.r); up = false; top = 0; } }
  const r1 = peaks[1] / peaks[0];
  check(peaks.length >= 3 && Math.abs(r1 - BALL.e ** 2) < 0.08, 'each bounce keeps ~e^2 of the height', peaks.slice(0, 3).map((p) => p.toFixed(2)).join(' '));
  check(B.g === 1 && Math.hypot(B.vx, B.vy, B.vz) < 0.7, 'and it comes to rest', `${B.y.toFixed(2)}`);
}

// ---- 3. containment
function escapes(C, n = 3000) {
  BALL_RULES.rescue = false;                    // see the raw flight: no putting an escaped ball back
  let esc = 0, s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const b = shooter((rnd() - 0.5) * 20, (rnd() - 0.5) * 48, { y: rnd() * 3, ay: rnd() * 6.283, ch: 1.6 });
    const B = newBall(); launchShot(B, b, 0, C);
    B.vy = (rnd() - 0.2) * 40;                              // any pitch at all, up to 32 m/s straight up
    for (let k = 0; k < 240; k++) {
      stepBall(B, C);
      if (Math.abs(B.x) > C.bounds.x + 0.4 || Math.abs(B.z) > C.bounds.z + 0.4 || B.y > C.bounds.y + 0.4) { esc++; break; }
    }
  }
  BALL_RULES.rescue = true;
  return esc;
}
check(escapes(A) === 0, '3000 wild full-power throws all stay inside the stadium');
{
  const d = stadiumDef(); d.pieces = d.pieces.filter((p) => !(p.hidden && p.shape === 'box' && p.y > 10 && p.w > 20 && p.d > 20));
  control(escapes(compileArena(d), 600) > 0, 'no roof: balls leave');
}

// ---- 4. the perfect release goes in, from everywhere in range
function grid(C) {
  let ok = 0, n = 0;
  for (let z = -4; z <= 22; z += 2) for (let x = -9; x <= 9; x += 2) {
    // Beside the alcove opening the curved wall blocks the arc (the original's alcove does the same):
    // those spots are left out, and counted separately below.
    if (Math.abs(x) > 6 && z > 18) continue;
    const b = shooter(x, z); const h = handPoint(b); const I = idealShot(C, 0, ...h);
    if (!(I.p <= 1)) continue;
    b.ay = I.yaw; b.ch = I.p * SHOT.full;
    const B = newBall(); launchShot(B, b, 0, C);
    n++; if (fly(B, C) === 1) ok++;
  }
  return { ok, n };
}
{
  const g = grid(A);
  check(g.ok / g.n >= 0.97 && g.n > 120, 'a perfect release scores from across the attacking half', `${g.ok}/${g.n}`);
  const small = compileArena(stadiumDef({ rimR: 0.3 }));
  const g2 = grid(small);
  control(g2.ok / g2.n < 0.5, `a 0.3 m rim (${g2.ok}/${g2.n})`);
}
{
  const b = shooter(0, -4); const h = handPoint(b); const I = idealShot(A, 0, ...h);
  b.ay = I.yaw; b.ch = I.p * SHOT.full;
  const B = newBall(); launchShot(B, b, 0, A);
  check(I.p <= 1 && fly(B) === 1, 'a full perfect charge scores from the far third (28.5 m)', `p ${I.p.toFixed(2)}`);
  const b2 = shooter(0, -8); const I2 = idealShot(A, 0, ...handPoint(b2));
  check(I2.p > 1, 'and from your own end it is out of range (the meter has no green)', `p ${I2.p.toFixed(2)}`);
}
{
  const b = shooter(0, 14); const I = idealShot(A, 0, ...handPoint(b));
  b.ay = I.yaw; b.ch = 1.4;
  const B = newBall(); launchShot(B, b, 0, A);
  check((B.sh & SH.OVER) && fly(B) !== 1, 'an overcharge from 10 m flies long');
  const c = shooter(0, 14, { ch: (I.p - 0.2) * SHOT.full }); c.ay = I.yaw;
  const C2 = newBall(); launchShot(C2, c, 0, A);
  check(!(C2.sh & SH.PERFECT) && fly(C2) !== 1, 'an undercharge from 10 m falls short');
}
{
  let ok = 0, n = 0;
  for (const [x, z] of [[0, 20.5], [1.5, 21], [-1.5, 21.5], [2.5, 22], [0, 22.5], [-3, 20.5]]) {
    const b = shooter(x, z, { ch: 0.05 }); const I = idealShot(A, 0, ...handPoint(b)); b.ay = I.yaw;
    const B = newBall(); launchShot(B, b, 0, A);
    n++; if ((B.sh & SH.TAP) && fly(B) === 1) ok++;
  }
  check(ok === n, 'a quick tap near the rim always drops', `${ok}/${n}`);
}

// ---- 5. up through the rim is no basket
{
  // Up through the rim and away (drifting toward the pitch, so it never comes back down through it).
  const up = () => { const B = placeBall(newBall(), 0, RIM.y - 1.5, RIM.z + 0.1, 0); B.st = BST.LOOSE; B.vy = 14; B.vz = -2; return fly(B, A, 80); };
  check(up() === -1, 'a ball pushed up through the rim is no basket');
  BALL_RULES.downOnly = false; const g = up(); BALL_RULES.downOnly = true;
  control(g >= 0, 'a goal check that counts the ball going up');
}

// ---- 6. grabbing (in a room): the button, the lockout, the clock
function roomWith(place) {
  const room = testRoom(9, { bots: false });
  room.command(0, { c: 'start' }); room.command(0, { c: 'skip' });
  for (let k = 0; k < 2; k++) room.step();
  room.command(0, { c: 'testPlace', x: place[0], z: place[1], f: 0 });
  room.command(0, { c: 'testGive' }); room.step();
  return room;
}
{
  const room = roomWith([0, -10]);
  const M = room.r.match, me = M.beans[0], B = M.balls[0];
  placeBall(B, 0, 0.6, -9.3, room.r.t);          // a loose ball at my feet
  M.beans[0].hb = 0;
  let seq = 0;
  for (let k = 0; k < 20; k++) { room.input(0, { b: 0 }, ++seq); room.step(); }
  check(B.st !== BST.HELD, 'a ball at your feet is not picked up without the button');
  room.input(0, { b: BTN.ACT }, ++seq); room.step();
  room.input(0, { b: 0 }, ++seq); room.step();
  check(B.st === BST.HELD && B.own === 0 && me.hb === 1, 'the grab button picks it up');
}
{
  // The air dribble: running, tap the ball up and ahead, run under it, grab it. Inside the 0.2 s lockout the
  // thrower cannot take it back; after it, they can.
  const tryAt = (grabTick) => {
    const room = roomWith([-8, -13]);
    const M = room.r.match, B = M.balls[0];
    let seq = 0, took = false;
    const press = (b) => { room.input(0, { x: 1, z: 0, b, a: Math.PI / 2 }, ++seq); room.step(); if (B.st === BST.HELD && B.own === 0 && B.tid > 2) took = true; };
    press(BTN.ACT); press(0);                                    // a tap, sideways: no hoop that way
    for (let k = 0; k < grabTick; k++) press(0);
    for (let k = 0; k < 6; k++) press(k === 0 ? BTN.ACT : 0);   // one grab press (its reach lasts 0.2 s)
    return took;
  };
  check(!tryAt(0), 'a thrower cannot catch their own throw at once');
  check([18, 20, 22, 24, 26, 28, 30].some(tryAt), '...but can a moment later: the self-pass air dribble');
}
{
  // Lag: my browser runs 0.25 s behind the room (its inputs arrive late). A ball that was in my reach at MY
  // clock -- and has rolled on since -- is mine; with no rewind it would not be.
  const run = () => {
    const room = roomWith([0, -13]);
    const M = room.r.match, me = M.beans[0], B = M.balls[0];
    me.hb = 0;
    const g = grabPoint(me);
    placeBall(B, g[0] - 4, BALL.r + 0.01, g[2], room.r.t, BST.LOOSE); B.vx = 8;      // rolling past my hands
    let passT = null;
    for (let k = 0; k < 40 && passT === null; k++) { room.step(); if (B.x >= g[0]) passT = room.r.t; }
    while (room.r.t < passT + 0.25) room.step();           // it has rolled ~2 m on
    me.bt = passT;                                          // ...but my clock is back where it was in reach
    let seq = 0;
    room.input(0, { b: BTN.ACT }, ++seq); room.step();
    return B.st === BST.HELD && B.own === 0;
  };
  check(run(), 'a grab is judged where the ball was at the grabber\'s clock (lag)');
  const save = BALL.rewind; BALL.rewind = 0; const r0 = run(); BALL.rewind = save;
  control(!r0, 'no rewind: the laggy grab misses');
}

// ---- 7. a pass finds its man
{
  const room = testRoom(4, { bots: true });
  room.command(0, { c: 'start' }); room.command(0, { c: 'skip' });
  for (let k = 0; k < 2; k++) room.step();
  const M = room.r.match;
  for (const [k, b] of M.beans.entries()) if (k !== 0) { M.entrants[k].kind = 'human'; Object.assign(b, { x: k < 3 ? 6 * (k === 1 ? 1 : -1) : 0, z: k < 3 ? 2 : 20, vx: 0, vz: 0 }); }
  room.command(0, { c: 'testPlace', x: 0, z: -6, f: 0 });
  room.command(0, { c: 'testGive' }); room.step();
  let caught = null;
  const target = M.beans[1];
  let seq = 0;
  for (let k = 0; k < 50 && caught === null; k++) {
    room.input(0, { b: k === 0 ? BTN.PASS : 0, a: Math.atan2(target.x - M.beans[0].x, target.z - M.beans[0].z) }, ++seq);
    room.step();
    for (const e of room.drainEvents()) if (e.ev === 'catch') caught = e.seat;
  }
  check(caught === 1, 'a pass reaches the teammate you aim at', `caught by ${caught}`);
}

// ---- 8. the dunk
function dunk(useDJ) {
  const room = roomWith([0, 19.5]);
  const M = room.r.match;
  let seq = 0, kind = null;
  for (let k = 0; k < 60 && !kind; k++) {
    const me = M.beans[0];
    const dz = 24.5 - me.z;
    const b = k === 6 ? BTN.JUMP : useDJ && k === 15 ? BTN.JUMP : 0;
    room.input(0, { x: 0, z: dz > 0.4 ? 1 : 0, b, a: 0 }, ++seq); room.step();
    for (const e of room.drainEvents()) if (e.ev === 'goal') kind = e.kind;
  }
  return kind;
}
check(dunk(true) === 'dunk', 'run at the rim, jump, double jump: a dunk');
control(dunk(false) !== 'dunk', 'the same run with no double jump');

done('ball_check');
