#!/usr/bin/env node
// The practice court (v1.3.1), in a room: just you (bots never come, whatever the setting), no warm-up, no
// clock; a basket comes back to your hands, and so does a ball lying loose away from you; misses count as
// shots; Hype fills fast; ending it goes back to its lobby. CONTROL: an ordinary solo room still has bots and a clock.
//
//   node tools/practice_check.mjs

import { check, control, done, BTN } from './lib.mjs';
import { createRoom } from '../js/shared/room.js';
import { BST, placeBall, idealShot, handPoint } from '../js/shared/ball.js';
import { SHOT, DT } from '../js/shared/rules.js';

console.log('practice_check');
const stepUntil = (room, pred, max = 3000) => { for (let k = 0; k < max && !pred(); k++) room.step(); return pred(); };
const room = createRoom({ seed: 4, fast: true, practice: true });
room.join('me', 'Me');
check(room.join('two', 'Two') !== 2 && typeof room.join('two', 'Two') === 'string', 'a practice court is yours alone (nobody else can join)');
room.command(0, { c: 'start' });
const M = room.r.match;
check(M.entrants.filter(Boolean).length === 1 && room.phase === 'kick', 'just you: no bots, straight to the kickoff (no warm-up)');
stepUntil(room, () => room.phase === 'play');
const c0 = M.clock;
for (let k = 0; k < 90; k++) room.step();
check(M.clock === c0 && room.phase === 'play', 'no clock: it never runs down');
// The ball lying away from you comes back to your hands.
const me = M.beans[0], B = M.balls[0];
let seq = 1;
const idle = (n) => { for (let k = 0; k < n; k++) { room.input(0, {}, ++seq); room.step(); } };
placeBall(B, 8, 0.4, 10, room.r.t, BST.LOOSE);
idle(30);
check(B.st !== BST.HELD, 'a loose ball is left alone for a moment...');
idle(60);
check(B.st === BST.HELD && B.own === 0 && me.hb === 1, '...then comes back to your hands');
// A perfect shot: counted, made, and the ball back in your hands.
Object.assign(me, { x: 0, z: 12, f: 0 });
idle(2);
const I = idealShot(M.C, me.tm, ...handPoint(me));
const hold = Math.round((I.p * SHOT.full) / DT);
for (let k = 0; k <= hold; k++) { room.input(0, { b: BTN.ACT, a: I.yaw }, ++seq); room.step(); }
room.input(0, { b: 0, a: I.yaw }, ++seq); room.step();
let made = false;
for (let k = 0; k < 150; k++) { room.input(0, {}, ++seq); room.step(); for (const e of room.drainEvents()) if (e.ev === 'practiceGoal') made = true; }
check(made && room.snap(0).pr[0] === 1 && room.snap(0).pr[1] === 1, 'a shot counts, a basket is a make (1 / 1)', JSON.stringify(room.snap(0).pr));
check(B.st === BST.HELD && B.own === 0, 'and the ball is back in your hands after it');
check(room.phase === 'play', 'no goal pause, no kickoff: you just keep shooting');
// Hype fills fast.
me.hy = 0; idle(60);
check(me.hy > 50, 'Hype fills fast (try the abilities)', me.hy.toFixed(0));
room.command(0, { c: 'end' });
check(room.phase === 'lobby' && !room.r.results, 'leaving the court goes back to its lobby (no results, no crowns)');
// CONTROL: an ordinary solo room.
const solo = createRoom({ seed: 4, fast: true, solo: true });
solo.join('me', 'Me'); solo.command(0, { c: 'start' });
control(solo.r.match.entrants.filter(Boolean).length === 6 && solo.phase === 'warm', 'an ordinary solo room (bots and a warm-up)');
done('practice_check');
