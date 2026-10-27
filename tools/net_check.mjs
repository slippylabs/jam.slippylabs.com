#!/usr/bin/env node
// The game over real sockets, against a running server:
//
//   TUMBLE_FAST=1 PORT=18042 node server/server.mjs      (in another shell)
//   node tools/net_check.mjs [--url http://127.0.0.1:18042]
//
// One run opens four rooms, which is the server's cap per address (ROOMS_PER_IP): a second run straight
// after hits "You already have several rooms open" until the first run's rooms close (~2 min), so give
// it a fresh server or wait.
//
// Every client here is a real browser minus the drawing: js/raceclient.js (the very module the page runs)
// predicts its own bean and sends input at 30 Hz, steered by the pilot reading the PREDICTED bean.
//
//  1. Alone (bots off), on every course: prediction corrections must be zero -- nothing else is on the
//     course to bump you, and belts, fans and drop tiles are all functions of time.
//  2. Twelve clients in one room: everyone gets snapshots of all twelve, everyone moves, corrections
//     (other beans shoving) stay small.
//  3. A thirteenth is turned away; a dropped socket that comes back with its token gets its own seat.
//  4. Abuse: junk hellos, commands and inputs do not take the server down, and a client that sends
//     three inputs a tick cannot run faster than the game.
//  5. (run before 4) Two players, one shoving the other: the shoves land on the other browser, the masher gets one
//     every 3 s, and the one standing there is never knocked flat.

import { createRequire } from 'node:module';
import { createRaceClient } from '../js/raceclient.js';
import { botInput, newBotMem } from '../js/shared/bots.js';
import { getCourse, COURSE_IDS } from '../js/shared/courses/index.js';
import { PROTOCOL, PHYS, EV, ST } from '../js/shared/rules.js';
import { FIELDS } from '../js/shared/physics.js';
import { rand, seedOf } from '../js/shared/rng.js';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const { io } = require('socket.io-client');
const URL_ = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://127.0.0.1:18042';
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log(`FAIL ${msg}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A headless player. */
function player(name, { code = '', token = null, seed = 1, rate = 1, steer = null } = {}) {
  const sock = io(URL_, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
  const P = { name, sock, seat: -1, code: null, token: null, board: null, rc: null, refused: null, snaps: 0, maxBeans: 0, errs: [] };
  const o = { rs: seedOf(seed) }, rnd = () => rand(o);
  const mem = newBotMem(rnd);
  mem.skill = 0.95;
  sock.on('connect', () => sock.emit('hello', { code, token, name, protocol: PROTOCOL }));
  sock.on('you', (d) => { P.seat = d.seat; P.code = d.code; P.token = d.token; });
  sock.on('refused', (d) => { P.refused = d.msg; });
  sock.on('err', (d) => P.errs.push(d.msg));
  sock.on('b', (d) => { P.board = d; });
  sock.on('s', (d) => {
    P.snaps++;
    if (d.me) {
      P.serverZ = d.me[2];
      const ev = d.me[FIELDS.indexOf('ev')], st = d.me[FIELDS.indexOf('st')];
      if (ev & EV.SHOVED) P.shoved = (P.shoved || 0) + 1;
      if (ev & EV.SHOVE) P.thrown = (P.thrown || 0) + 1;
      if (st === ST.TUMBLE) P.tumbled = true;
    }
    P.maxBeans = Math.max(P.maxBeans, d.b.filter(Boolean).length);
    if (!P.board?.race) return;
    if (!P.rc || P.rc.n !== d.n) {
      P.rc = createRaceClient({
        seat: P.seat,
        // rate > 1: a cheat sending `rate` distinct samples per tick (fresh, rising seqs).
        send: (ev, x) => { if (rate === 1) sock.emit(ev, x); else { const out = []; for (const it of x) for (let k = 0; k < rate; k++) out.push([it[0] * rate + k, ...it.slice(1)]); sock.emit(ev, out); } },
        sample: () => {
          const b = P.rc?.pred;
          if (!b || !P.board?.race) return { x: 0, y: 0, b: 0 };
          if (steer) return steer(P, b);
          const i = botInput({ ...b }, getCourse(P.board.race.course), mem, rnd);
          return { x: -i.x, y: i.z, b: i.b };     // camera yaw 0: screen-right is -x
        },
      });
      P.rc.n = d.n;
    }
    P.rc.onSnapshot(d, P.board.race.course);
  });
  let last = performance.now();
  P.timer = setInterval(() => { const now = performance.now(); const fr = P.rc?.frame((now - last) / 1000, 0); if (fr) P.fr = fr; last = now; }, 16);
  P.close = () => { clearInterval(P.timer); sock.close(); };
  return P;
}
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(50); } return false; };

const health = async () => (await fetch(`${URL_}/healthz`)).json();

// ---------------------------------------------------------------- 1. alone, on every course
{
  const A = player('Solo', { seed: 3 });
  await until(() => A.board);
  A.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  for (const id of COURSE_IDS) {
    A.sock.emit('cmd', { c: 'course', id });
    await until(() => A.board?.settings.course === id);
    A.sock.emit('cmd', { c: 'start' });
    await until(() => A.board?.phase === 'race' && A.rc && A.board.race.course === id);
    const secs = id === COURSE_IDS[0] ? 25 : 15;
    // The furthest the bean got, not where it is at the end: a press can send it back to the start.
    let z = 0;
    for (let k = 0; k < secs * 5; k++) { await sleep(200); z = Math.max(z, A.rc?.pred?.z ?? 0); }
    const st = A.rc?.stats;
    console.log(`alone on ${id}: ${st?.sent} inputs, ${st?.snaps} snapshots, ${st?.corrections} corrections (max ${st?.maxCorrection?.toFixed(3)} m), bean got to z ${z.toFixed(1)}`);
    check(st && st.corrections === 0, `alone on ${id}: zero prediction corrections (${st?.corrections})`);
    check(z > 8, `alone on ${id}: the pilot got going (z ${z.toFixed(1)})`);
    check(st && st.snaps > secs * 13, `alone on ${id}: ~15 snapshots a second (${st?.snaps} in ${secs} s)`);
    A.sock.emit('cmd', { c: 'end' });
    await until(() => A.board?.phase === 'lobby', 8000);
    A.rc = null;
  }
  A.close();
}

// ---------------------------------------------------------------- 2 + 3. twelve, a thirteenth, a rejoin
{
  const H = player('Host', { seed: 1 });
  await until(() => H.code);
  const room = H.code;
  const ps = [H];
  for (let k = 1; k < 12; k++) { ps.push(player(`P${k}`, { code: room, seed: k + 1 })); await sleep(60); }
  await until(() => ps.every((p) => p.seat >= 0), 10000);
  check(new Set(ps.map((p) => p.seat)).size === 12, `twelve: twelve distinct seats (${ps.map((p) => p.seat).join(',')})`);
  const X = player('Thirteen', { code: room });
  await until(() => X.refused, 4000);
  check(/full/i.test(X.refused || ''), `a thirteenth is turned away ("${X.refused}")`);
  X.close();
  H.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  H.sock.emit('cmd', { c: 'start' });
  await until(() => ps.every((p) => p.board?.phase === 'race'), 8000);
  await sleep(12000);
  // Drop one mid-race and bring it back with its token.
  const D = ps[5];
  const { seat, token, name } = D;
  D.close();
  await sleep(1500);
  const D2 = player(name, { code: room, token, seed: 99 });
  await until(() => D2.seat >= 0, 5000);
  check(D2.seat === seat, `rejoin with the token: same seat (${seat} -> ${D2.seat})`);
  ps[5] = D2;
  await sleep(8000);
  const zs = ps.map((p) => p.rc?.pred?.z ?? 0);
  const moving = zs.filter((z) => z > 30).length;
  const corr = ps.map((p) => p.rc?.stats.maxCorrection ?? 0);
  ps.forEach((p, k) => { if (p.rc?.stats.big.length) console.log(`  big corrections, player ${k}: ${JSON.stringify(p.rc.stats.big)}`); });
  console.log(`twelve: z ${zs.map((z) => z.toFixed(0)).join(' ')}; worst correction ${Math.max(...corr).toFixed(2)} m; corrections ${ps.map((p) => p.rc?.stats.corrections ?? 0).join(' ')}`);
  check(ps.every((p) => p.maxBeans === 12), `twelve: every client sees all twelve beans (${ps.map((p) => p.maxBeans).join(',')})`);
  check(moving >= 10, `twelve: they are all racing (${moving}/12 past 30 m)`);
  // The rejoined page numbers its inputs from 1 again: the room must take them (it used to drop them all as
  // stale until the count passed the old page's, and this client corrected every single snapshot).
  check((D2.rc?.stats.corrections ?? 999) < 90 && (D2.rc?.stats.maxCorrection ?? 99) < 1.5, `rejoin: the reloaded page's inputs are taken at once (${D2.rc?.stats.corrections} corrections, worst ${D2.rc?.stats.maxCorrection.toFixed(2)} m)`);
  check(Math.max(...corr) < 3, `twelve: corrections stay small -- shoves, not teleports (worst ${Math.max(...corr).toFixed(2)} m)`);
  H.sock.emit('cmd', { c: 'end' });
  await until(() => H.board?.phase === 'results', 4000);
  check(H.board?.results?.rows?.length === 12, `the host can end the race; results list all twelve (${H.board?.results?.rows?.length})`);
  for (const p of ps) p.close();
}

// ---------------------------------------------------------------- 5. shoving a friend
let shoveRoom = null, closeShove = () => {};
{
  let other = -1, tick = 0;
  // The shover walks up to the other bean and mashes shove (press, release, ...) whenever it is close.
  const steer = (P, b) => {
    tick++;
    const o = P.fr?.beans?.[other];
    if (!o) return { x: 0, y: 0, b: 0 };
    const dx = o.x - b.x, dz = o.z - b.z, d = Math.hypot(dx, dz);
    if (d > 1.25) return { x: -dx / d, y: dz / d, b: 0 };
    return { x: -dx / d * 0.05, y: dz / d * 0.05, b: tick % 2 ? 4 : 0 };
  };
  const A = player('Shover', { steer });
  await until(() => A.code);
  const B = player('Target', { code: A.code, steer: () => ({ x: 0, y: 0, b: 0 }) });
  await until(() => B.seat >= 0);
  other = B.seat;
  A.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  A.sock.emit('cmd', { c: 'start' });
  await until(() => A.board?.phase === 'race' && B.board?.phase === 'race');
  const t0 = Date.now();
  await sleep(10000);
  const secs = (Date.now() - t0) / 1000;
  if (!B.shoved) console.log(`shove diag: A phase ${A.board?.phase} seat ${A.seat} rc ${!!A.rc} fr ${!!A.fr} pred ${JSON.stringify(A.rc?.pred && [A.rc.pred.x, A.rc.pred.z])} other ${other} at ${JSON.stringify(A.fr?.beans?.[other] && [A.fr.beans[other].x, A.fr.beans[other].z])}; B phase ${B.board?.phase} seat ${B.seat} snaps ${B.snaps}`);
  console.log(`shove: ${A.thrown || 0} thrown, ${B.shoved || 0} landed on the other browser in ${secs.toFixed(1)} s; target ever knocked flat: ${!!B.tumbled}`);
  check((B.shoved || 0) >= 2, `shove: the other browser gets shoved (${B.shoved || 0})`);
  check((A.thrown || 0) <= Math.floor(secs / PHYS.shoveCd) + 1, `shove: mashing it every tick throws one per ${PHYS.shoveCd} s (${A.thrown || 0} in ${secs.toFixed(1)} s)`);
  check(!B.tumbled, 'shove: the target, standing, is never knocked flat');
  shoveRoom = A.code; closeShove = () => { A.close(); B.close(); };
}

// ---------------------------------------------------------------- 4. abuse
{
  const raw = io(URL_, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
  await until(() => raw.connected, 3000);
  for (const bad of [null, 7, 'x', { protocol: PROTOCOL, code: { toUpperCase: 1 } }, { protocol: PROTOCOL, code: shoveRoom, name: 'x'.repeat(5000) }]) raw.emit('hello', bad);
  for (const bad of [null, 'constructor', { c: 'constructor' }, { c: 'kick', seat: '__proto__' }, { c: 'course', id: '__proto__' }]) raw.emit('cmd', bad);
  for (const bad of [null, [null], [[1, 'a', {}, 9]], [[NaN, 1e309, -1e309, -1]], 'x'.repeat(10000)]) raw.emit('in', bad);
  await sleep(500);
  const h = await health().catch(() => null);
  check(h?.ok === true, 'junk hellos, commands and inputs: the server is still up');
  raw.close();
  closeShove();
  // Three inputs per tick: the bean may not outrun the game.
  const F = player('Fast', { seed: 4, rate: 3 });
  await until(() => F.board);
  F.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  F.sock.emit('cmd', { c: 'start' });
  await until(() => F.board?.phase === 'race');
  const t0 = Date.now();
  await sleep(6000);
  const secs = (Date.now() - t0) / 1000;
  const z = F.serverZ ?? 0;
  check(z < 6 + PHYS.run * secs * 1.1, `a client sending 3 inputs a tick cannot outrun the game (z ${z.toFixed(1)} in ${secs.toFixed(1)} s)`);
  F.close();
}

console.log(`${fails ? 'FAILED' : 'ok'}: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
