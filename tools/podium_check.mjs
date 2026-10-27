#!/usr/bin/env node
// v1.2's match dressing and ending, in a room:
//   * clubs: two different ones each match, the kits are their shades, and the next match draws again
//   * the podium: after the final whistle the winners stand on the disc, the rest round it, no ball, the
//     Hype button dead -- and they can still move and tackle -- then the results
//   * a match the host ends early skips the podium and says so (no crowns for it: server/server.mjs)
//   * emotes: any of the four, at most one every EMOTE_CD s, nothing else accepted
// CONTROL: a room whose two clubs were forced the same is caught by the club check.
//
//   node tools/podium_check.mjs

import { check, control, done, testRoom, BTN } from './lib.mjs';
import { CLUBS, clubOf, PODIUM, EMOTE_CD, teamOf, ST } from '../js/shared/rules.js';

console.log('podium_check');
const stepUntil = (room, pred, max = 4000) => { for (let k = 0; k < max && !pred(); k++) room.step(); return pred(); };
const clubsOk = (room) => { const [a, b] = room.board().teams.map((t) => t.id); return a !== b && CLUBS.some((c) => c.id === a) && CLUBS.some((c) => c.id === b); };

// ---- clubs
{
  const seen = new Set();
  let ok = true;
  for (let seed = 1; seed <= 30; seed++) {
    const room = testRoom(seed);
    ok &&= clubsOk(room);
    room.board().teams.forEach((t) => seen.add(t.id));
  }
  check(ok, 'every room draws two different clubs');
  check(seen.size === 6, 'all six clubs come up', [...seen].join(' '));
  const room = testRoom(4);
  const forced = testRoom(4); forced.r.clubs = [forced.r.clubs[0], forced.r.clubs[0]];
  control(!clubsOk(forced), 'two clubs the same');
  room.command(0, { c: 'start' });
  const M = room.r.match;
  const kitOk = M.entrants.every((e, s) => e && clubOf(M.clubs[teamOf(s)]).shades.includes(e.color) && e.look.skin === null);
  check(kitOk, 'every bean wears its club\'s kit (a shade of its colour, no locker skin)');
  // Four quick matches (ended at once): the pairing changes from match to match.
  const pairs = [room.r.clubs.join()];
  for (let k = 0; k < 4; k++) {
    if (room.phase === 'lobby') room.command(0, { c: 'start' });
    room.command(0, { c: 'end' });
    stepUntil(room, () => room.phase === 'lobby');
    pairs.push(room.r.clubs.join());
  }
  check(new Set(pairs).size >= 3, 'each match draws its clubs again', pairs.join(' | '));
}

// ---- the podium
{
  const room = testRoom(7);
  room.command(0, { c: 'start' });
  stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'testScore', t: 1, n: 2 }); room.command(0, { c: 'testClock', s: 0.1 });
  const evs = [];
  for (let k = 0; k < 30 && room.phase !== 'podium'; k++) { room.step(); evs.push(...room.drainEvents()); }
  const M = room.r.match;
  const over = evs.find((e) => e.ev === 'matchOver');
  check(room.phase === 'podium' && over && over.winner === 1 && !over.early && over.contested, 'the final whistle: matchOver (a real, contested match), then the podium');
  const winnersUp = M.beans.every((b, s) => !b || (teamOf(s) === 1) === (b.y >= PODIUM.top - 0.01));
  check(winnersUp && M.balls.length === 0, 'the winners stand on the podium, the rest round it, no ball');
  for (let k = 0; k < 6; k++) room.step();
  const still = M.beans.every((b, s) => !b || (teamOf(s) === 1) === (b.y >= PODIUM.top - 0.05));
  check(still, 'and they stay up there (the disc is solid for them)');
  // The Hype button is dead there; a tackle still works.
  const me = M.beans[0];
  me.hy = 450; M.entrants[0].kind = 'human';
  room.input(0, { b: BTN.ABILITY }, 9001); room.step();
  check(me.bg === 0 && me.hy === 450, 'the Hype button does nothing on the podium');
  const foe = M.beans[3];
  Object.assign(me, { x: foe.x, z: foe.z - 1.2, y: foe.y, f: 0, st: ST.RUN, sc: 0, bt: room.r.t });
  room.input(0, { z: 1, b: BTN.TACKLE }, 9002); room.step();
  for (let k = 0; k < 8; k++) room.step();
  check(room.drainEvents().some((e) => e.ev === 'tackle' && e.tackler === 0), 'but a tackle still lands');
  stepUntil(room, () => room.phase === 'results', 600);
  check(room.phase === 'results' && room.r.results.winner === 1, 'then the results');
}
// ---- the host ends it early
{
  const room = testRoom(8);
  room.command(0, { c: 'start' });
  stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'end' });
  const evs = room.drainEvents();
  check(room.phase === 'results' && evs.some((e) => e.ev === 'matchOver' && e.early) && room.r.results.early, 'ended early by the host: straight to the results, marked early (no crowns)');
}
// ---- a host behind on the scoreboard forfeits: the leaders' win stands (paid), the podium follows
{
  const room = testRoom(10);
  room.command(0, { c: 'start' });
  stepUntil(room, () => room.phase === 'play');
  room.command(0, { c: 'testScore', t: 1, n: 2 });
  room.command(0, { c: 'end' });
  const ev = room.drainEvents().find((e) => e.ev === 'matchOver');
  check(ev && !ev.early && ev.winner === 1 && room.phase === 'podium' && room.r.results.forfeit, 'a trailing host ending it forfeits: the leaders win, not called off');
  // The podium layout: nobody stands on a turning disc (at (+-6, 0), radius 2.8), nobody on anybody.
  const M = room.r.match;
  const onDisc = M.beans.filter((b) => b && Math.hypot(Math.abs(b.x) - 6, b.z) < 2.8 + 0.5).length;
  let close = 0;
  M.beans.forEach((a, i) => M.beans.forEach((c, k) => { if (a && c && i < k && Math.hypot(a.x - c.x, a.z - c.z, a.y - c.y) < 1.0) close++; }));
  check(onDisc === 0 && close === 0, 'the podium line-up: nobody on a turning disc, nobody on top of anybody', `${onDisc} ${close}`);
}
// ---- emotes
{
  const room = testRoom(9);
  room.command(0, { c: 'start' });
  stepUntil(room, () => room.phase === 'play');
  check(room.command(0, { c: 'emote', e: 2 }) === null, 'an emote plays');
  check(room.command(0, { c: 'emote', e: 3 }) !== null, `a second within ${EMOTE_CD} s is refused`);
  for (let k = 0; k < EMOTE_CD * 30 + 2; k++) room.step();
  check(room.command(0, { c: 'emote', e: 3 }) === null, '...and allowed after it');
  for (let k = 0; k < EMOTE_CD * 30 + 2; k++) room.step();
  check(room.command(0, { c: 'emote', e: 9 }) !== null && room.command(0, { c: 'emote', e: '__proto__' }) !== null, 'nothing but emotes 1-4');
  const evs = room.drainEvents().filter((e) => e.ev === 'emote' && e.seat === 0);
  check(evs.length === 2 && evs[0].e === 2 && evs[1].e === 3, 'everyone hears them (emote events)');
}
done('podium_check');
