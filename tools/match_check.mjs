#!/usr/bin/env node
// The match, in a room: the phases come round in order; nobody moves before the whistle; the clock stops
// for a goal; a four-point lead ends it at once; a tie at 0:00 goes to overtime and the next basket wins
// it; a shot in the air at 0:00 still counts. Then 20 seeded bots-only matches: every one ends, with
// baskets for both sides across the seeds, no ball left lying for long, and the same seed replays the
// same match. CONTROL: bots that never grab score nothing, and the check must say so.
//
//   node tools/match_check.mjs [--seeds N]

import { check, control, done, testRoom, BTN } from './lib.mjs';
import { simMatch } from './sim.mjs';
import { BOT_TUNING } from '../js/shared/bots.js';
import { BST, placeBall } from '../js/shared/ball.js';
import { MATCH } from '../js/shared/rules.js';

console.log('match_check');
const SEEDS = process.argv.includes('--seeds') ? +process.argv[process.argv.indexOf('--seeds') + 1] : 20;

/** A room with me and five bots, at kickoff of the first play. */
function live(seed = 2) {
  const room = testRoom(seed);
  room.command(0, { c: 'start' });
  return room;
}
/** Drop the ball through team t's target hoop (a basket for t). */
function basket(room, t) {
  const M = room.r.match, H = M.C.target(t), B = M.balls[0];
  for (const b of M.beans) if (b) b.hb = 0;
  placeBall(B, H.x, H.y + 0.8, H.z, room.r.t, BST.LOOSE);
  B.last = t === 0 ? 1 : 4; B.lt = t;
}
const stepUntil = (room, pred, max = 3000) => { for (let k = 0; k < max && !pred(); k++) room.step(); return pred(); };

// ---- the phases, and the freeze before the whistle
{
  const room = live();
  const seen = [room.phase];
  const M = room.r.match;
  stepUntil(room, () => room.phase === 'kick');
  seen.push(room.phase);
  const at = M.beans.map((b) => [b.x, b.z]);
  let moved = 0;
  while (room.phase === 'kick') { room.input(0, { z: 1, b: BTN.JUMP }, 1 + Math.floor(room.r.t * 30)); room.step(); }
  M.beans.forEach((b, k) => { if (Math.hypot(b.x - at[k][0], b.z - at[k][1]) > 0.05 && room.r.t - M.goAt < 0.05) moved++; });
  check(seen.join() === 'warm,kick', 'warm-up, then kickoff', seen.join());
  check(moved === 0, 'nobody moves before the whistle (bots or me)', moved);
  check(room.phase === 'play' && M.balls[0].st === BST.LOOSE, 'the whistle drops the ball');
  // the clock runs in play, stops in a goal
  const c0 = M.clock; for (let k = 0; k < 30; k++) room.step();
  check(Math.abs(c0 - M.clock - 1) < 0.05, 'the clock runs in play', (c0 - M.clock).toFixed(2));
  basket(room, 0); stepUntil(room, () => room.phase === 'goal');
  const c1 = M.clock; for (let k = 0; k < 5; k++) room.step();
  check(room.phase === 'goal' && M.clock === c1 && M.score[0] === 1, 'a basket: 1-0, and the clock stops for it');
  stepUntil(room, () => room.phase === 'kick');
  check(room.phase === 'kick' && M.balls[0].st === BST.DEAD, 'then everyone lines up for another kickoff');
}
// ---- mercy
{
  const room = live(); const M = room.r.match;
  stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'testScore', t: 0, n: 3 });
  basket(room, 0);
  stepUntil(room, () => room.phase === 'results');
  const R = room.r.results;
  check(R && R.mercy && R.winner === 0 && R.score[0] === 4 && M.clock > 200, 'four points up: the mercy rule ends it at once', JSON.stringify(R?.score));
}
// ---- the clock: a lead wins at 0:00; a tie goes to overtime, next basket wins
{
  const room = live(); stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'testScore', t: 1, n: 2 }); room.command(0, { c: 'testClock', s: 0.2 });
  stepUntil(room, () => room.phase === 'results', 60);
  check(room.r.results?.winner === 1 && !room.r.results.ot, 'ahead at 0:00 wins');
}
{
  const room = live(); const M = room.r.match;
  stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'testScore', t: 0, n: 2 }); room.command(0, { c: 'testScore', t: 1, n: 2 });
  for (const b of M.beans) b.hb = 0;
  placeBall(M.balls[0], 0, 0.5, 0, room.r.t, BST.LOOSE);
  room.command(0, { c: 'testClock', s: 0.2 });
  const evs = [];
  for (let k = 0; k < 30; k++) { room.step(); evs.push(...room.drainEvents()); }
  check(evs.some((e) => e.ev === 'overtime') && room.phase === 'play' && M.ot === 1, 'tied at 0:00: overtime');
  basket(room, 1);
  stepUntil(room, () => room.phase === 'results', 400);
  check(room.r.results?.winner === 1 && room.r.results.ot, 'the next basket in overtime wins it');
}
// ---- the buzzer: a shot in the air at 0:00 counts
{
  const room = live(); const M = room.r.match;
  stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'testScore', t: 1, n: 1 });
  const H = M.C.target(0), B = M.balls[0];
  for (const b of M.beans) b.hb = 0;
  placeBall(B, H.x, H.y + 3, H.z - 0.6, room.r.t, BST.SHOT); B.vz = 0.4; B.last = 1; B.lt = 0; B.vy = 2;
  room.command(0, { c: 'testClock', s: 0.05 });
  const evs = [];
  for (let k = 0; k < 120; k++) { room.step(); evs.push(...room.drainEvents()); }
  const g = evs.find((e) => e.ev === 'goal');
  check(evs.some((e) => e.ev === 'buzzer') && g && g.buzzer, 'a shot in the air at 0:00 still counts (buzzer beater)');
  check(M.ot === 1, 'and a tying buzzer-beater sends it to overtime', `ot ${M.ot}`);
  // ...from a kickoff: the ball was in the net (a review found overtime then never ended: the ball stayed dead).
  stepUntil(room, () => room.phase === 'play' && M.balls[0].st !== BST.DEAD, 400);
  check(room.phase === 'play' && M.balls[0].st !== BST.DEAD, 'overtime starts from a kickoff, with a live ball');
  basket(room, 0);
  stepUntil(room, () => room.phase === 'results', 400);
  check(room.r.results?.ot && room.r.results.winner === 0, 'and the next basket ends it');
}
// ---- a seat a bot is playing (joined mid-match) spectates: no own-bean record to predict
{
  const room = live(); stepUntil(room, () => room.phase === 'play');
  const k = room.join('late', 'Late');
  check(typeof k === 'number' && room.r.match.entrants[k].kind === 'bot' && room.snap(k).me === null, 'joining mid-match: a bot plays your seat and you spectate (no "me" in your snapshot)');
}
// ---- a stalled browser's charge stays held (it used to be let go, aimed due north)
{
  const room = testRoom(2, { bots: false }); room.command(0, { c: 'start' }); const M = room.r.match;
  stepUntil(room, () => room.phase === 'kick');
  room.command(0, { c: 'testGive' }); room.step();               // (no bots: nobody to tackle me meanwhile)
  const me = M.beans[0];
  let seq = 5000;
  for (let k = 0; k < 6; k++) { room.input(0, { b: BTN.ACT, a: 1.0 }, ++seq); room.step(); }
  for (let k = 0; k < 40; k++) room.step();                    // the browser goes quiet for 1.3 s
  check(me.hb === 1 && me.ca === 1 && M.balls[0].st === BST.HELD, 'a stalled browser keeps holding its charge (no shot thrown north)', `hb ${me.hb} ca ${me.ca} ball ${M.balls[0].st} ph ${room.phase}`);
}

// ---- seeded bot matches
const runs = [];
for (let s = 1; s <= SEEDS; s++) runs.push(simMatch(s));
const allEnd = runs.every((r) => r.ended);
const goals = runs.map((r) => r.goals.length);
const mean = goals.reduce((a, b) => a + b, 0) / runs.length;
const t0 = runs.reduce((a, r) => a + (r.score?.[0] || 0), 0), t1 = runs.reduce((a, r) => a + (r.score?.[1] || 0), 0);
check(allEnd, `${SEEDS} bot matches all end`, runs.filter((r) => !r.ended).map((r) => r.seed).join(','));
check(mean >= 3 && mean <= 16, 'a match has a sensible number of baskets', `mean ${mean.toFixed(1)} (${goals.join(' ')})`);
check(t0 > 0 && t1 > 0 && Math.abs(t0 - t1) / (t0 + t1) < 0.3, 'both ends score (no side favoured)', `${t0}-${t1}`);
const longest = Math.max(...runs.map((r) => r.longestLoose));
check(longest < 12, 'the ball never lies loose for long', `${longest.toFixed(1)} s`);
const kinds = {}; for (const r of runs) for (const g of r.goals) kinds[g.kind] = (kinds[g.kind] || 0) + 1;
check(kinds.shot > 0 && kinds.dunk > 0, 'baskets come as shots and dunks', JSON.stringify(kinds));
const mercy = runs.filter((r) => r.mercy).length, ot = runs.filter((r) => r.ot).length;
console.log(`  (${mercy} mercy, ${ot} overtime, scores ${runs.map((r) => r.score?.join('-')).join(' ')})`);
check(simMatch(1).hash === runs[0].hash, 'the same seed replays the same match');
BOT_TUNING.grab = false;
const dead = simMatch(1, { maxT: 400 });
BOT_TUNING.grab = true;
control(dead.goals.length === 0, `bots that never grab score nothing (${dead.goals.length})`);
done('match_check');
