#!/usr/bin/env node
// The game over real sockets, against a running server:
//
//   JAM_FAST=1 JAM_TEST=1 PORT=18045 node server/server.mjs      (in another shell)
//   node tools/net_check.mjs [--url http://127.0.0.1:18045]
//
// One run opens four rooms, which is the server's cap per address (ROOMS_PER_IP): a second run straight
// after hits "You already have several rooms open" until the first run's rooms close (~2 min), so give
// it a fresh server or wait.
//
// Every client here is a real browser minus the drawing: js/matchclient.js (the very module the page
// runs) predicts its own bean and its own throws, and sends input at 30 Hz.
//
//  1. Alone (bots off): zero prediction corrections while running and jumping round the pitch, and every
//     shot the client throws is the room's ball to the last digit (stats.throwExact).
//  2. Six clients in one room: three a side, everyone sees all six beans, everyone moves; a seventh is
//     turned away; a dropped client that comes back with its token gets its own seat; a lobby team switch
//     hands the switcher their new seat.
//  3. A tackle across two browsers: the carrier's browser sees the ball popped loose.
//  4. Abuse: junk hellos, commands and inputs do not take the server down, and a client that sends three
//     inputs a tick cannot run faster than the game.

import { createRequire } from 'node:module';
import { createMatchClient } from '../js/matchclient.js';
import { PROTOCOL, PHYS, BTN, SHOT } from '../js/shared/rules.js';
import { idealShot, handPoint, BST } from '../js/shared/ball.js';
import { getArena } from '../js/shared/arenas/index.js';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const { io } = require('socket.io-client');
const URL_ = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://127.0.0.1:18045';
const C = getArena();
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else fails++; console.log(`${ok ? '  ok  ' : '  FAIL'} ${msg}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A headless player. `steer(P, me)` -> { x, y, b, yaw? } (camera-relative stick, buttons, camera yaw). */
function player(name, { code = '', token = null, rate = 1, steer = null, solo = false, practice = false } = {}) {
  const sock = io(URL_, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
  const P = { name, sock, seat: -1, code: null, token: null, board: null, mc: null, refused: null, snaps: 0, maxBeans: 0, errs: [], events: [], yaw: 0 };
  sock.on('connect', () => sock.emit('hello', { code, token, name, protocol: PROTOCOL, solo, practice }));
  sock.on('you', (d) => { if (P.seat >= 0 && d.seat !== P.seat) P.mc = null; P.seat = d.seat; P.code = d.code; P.token = d.token; });
  sock.on('refused', (d) => { P.refused = d.msg; });
  sock.on('err', (d) => P.errs.push(d.msg));
  sock.on('b', (d) => { P.board = d; });
  sock.on('e', (d) => P.events.push(d));
  sock.on('s', (d) => {
    P.snaps++;
    if (d.me) P.serverZ = d.me[2];
    P.maxBeans = Math.max(P.maxBeans, d.b.filter(Boolean).length);
    if (!P.board?.match) return;
    if (!P.mc || P.mc.n !== d.n) {
      P.mc = createMatchClient({
        seat: P.seat,
        // rate > 1: a cheat sending `rate` distinct samples per tick (fresh, rising seqs).
        send: (ev, x) => { if (rate === 1) sock.emit(ev, x); else { const out = []; for (const it of x) for (let k = 0; k < rate; k++) out.push([it[0] * rate + k, ...it.slice(1)]); sock.emit(ev, out); } },
        sample: () => {
          const b = P.mc?.pred;
          if (!b || !steer) return { x: 0, y: 0, b: 0 };
          const s = steer(P, b);
          if (s.yaw !== undefined) P.yaw = s.yaw;
          return s;
        },
      });
      P.mc.n = d.n;
    }
    P.mc.onSnapshot(d, P.board.match.arena);
  });
  let last = performance.now();
  P.timer = setInterval(() => { const now = performance.now(); const fr = P.mc?.frame((now - last) / 1000, P.yaw); if (fr) P.fr = fr; last = now; }, 16);
  P.close = () => { clearInterval(P.timer); sock.close(); };
  return P;
}
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(50); } return false; };
const health = async () => (await fetch(`${URL_}/healthz`)).json();
/** World direction (wx, wz) -> the camera-relative stick at camera yaw 0 (screen-right is -x). */
const stick = (wx, wz) => ({ x: -wx, y: wz });

// ---------------------------------------------------------------- 1. alone
{
  // The pilot: run circles round its half, jumping (and double jumping) now and then; when it holds the
  // ball, face the hoop and charge to the green, then let go.
  let t = 0, charge = 0;
  const steer = (P, b) => {
    t++;
    if (b.hb) {
      const I = idealShot(C, b.tm, ...handPoint(b));
      const want = Math.min(SHOT.maxHold, Math.max(0.05, (Number.isFinite(I.p) ? I.p : 0.5) * SHOT.full));
      if (charge === 0 && b.ca === 0) { charge = 1; return { x: 0, y: 0, b: BTN.ACT, yaw: I.yaw }; }
      if (b.ca && b.ch < want) return { x: 0, y: 0, b: BTN.ACT, yaw: I.yaw };
      charge = 0;
      return { x: 0, y: 0, b: 0, yaw: I.yaw };
    }
    charge = 0;
    const a = t * 0.05;
    const tx = Math.sin(a) * 6, tz = 9 + Math.cos(a * 0.7) * 6;            // the attacking half
    const dx = tx - b.x, dz = tz - b.z, d = Math.hypot(dx, dz) || 1;
    return { ...stick(dx / d, dz / d), b: t % 50 === 0 || t % 50 === 8 ? BTN.JUMP : 0, yaw: 0 };
  };
  // Leaving a solo room or the practice court closes it at once (v1.3.1): kept for the idle sweep, each held
  // one of the address's 4 rooms, and a few Solo/Practice switches got you refused.
  const rooms0 = (await health()).rooms;
  let opened = 0;
  for (let i = 0; i < 6; i++) {
    const P = player(`Hop${i}`, { solo: true, practice: i % 2 === 1 });
    await until(() => P.board || P.refused);
    if (P.board && !P.refused && (i % 2 === 1) === !!P.board.practice) opened++;
    P.sock.disconnect();
    await sleep(150);
  }
  check(opened === 6 && (await health()).rooms === rooms0, `six Solo/Practice rooms in a row, each left: all open, none kept (${opened}/6, rooms ${rooms0} -> ${(await health()).rooms})`);
  // CONTROL: a dropped connection (not a Leave) keeps the room to come back to; the rejoin then leaves properly.
  const Dr = player('Drop', { solo: true });
  await until(() => Dr.token);
  Dr.sock.io.engine.close();
  await sleep(400);
  const kept = (await health()).rooms === rooms0 + 1;
  const Dr2 = player('Drop', { code: Dr.code, token: Dr.token });
  await until(() => Dr2.seat >= 0 || Dr2.refused);
  const back = Dr2.seat === Dr.seat;
  Dr2.sock.disconnect();
  await sleep(300);
  check(kept && back && (await health()).rooms === rooms0, `CONTROL: a dropped solo room is kept, rejoined, then closed on Leave (${kept}, ${back}, ${(await health()).rooms})`);

  const A = player('Solo', { steer, solo: true });
  await until(() => A.board);
  A.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  A.sock.emit('cmd', { c: 'start' });
  await until(() => A.board?.phase === 'warm');
  A.sock.emit('cmd', { c: 'skip' });
  await until(() => A.board?.phase === 'play' && A.mc, 6000);
  for (let k = 0; k < 8; k++) {
    await sleep(800);
    if (A.board?.phase !== 'play') { await until(() => A.board?.phase === 'play', 4000); continue; }
    A.sock.emit('cmd', { c: 'testGive' });
    await sleep(1600);
  }
  const st = A.mc?.stats;
  console.log(`alone: ${st?.sent} inputs, ${st?.snaps} snapshots, ${st?.corrections} corrections (max ${st?.maxCorrection?.toFixed(3)}), ${st?.teleports} kickoff resets, ${st?.throws} throws (${st?.throwExact} exact, worst ${st?.throwErr?.toFixed(4)} m), ${st?.flightJumps} flight jumps`);
  // (The only thing the room changes under a lone bean is the test's own testGive: the carry slowdown
  // reaching inputs already predicted without it -- millimetres. Anything bigger is a prediction fault.)
  check(st && st.maxCorrection < 0.05, `alone: no prediction error beyond the test's own ball hand-outs (${st?.corrections}, max ${st?.maxCorrection?.toFixed(3)} m)`);
  const kicks = A.events.filter((e) => e.ev === 'kickoff').length;
  check(st && st.teleports <= kicks, `alone: the only jumps are the kickoffs after a basket (${st?.teleports} <= ${kicks})`);
  check(st && st.throws >= 5 && st.throwExact === st.throws, `alone: every throw is the room's ball to the last digit (${st?.throwExact}/${st?.throws})`);
  check(st && st.flightJumps === 0, `alone: a ball in the air never jumps (${st?.flightJumps})`);
  check(A.events.some((e) => e.ev === 'goal' && e.scorer === A.seat), 'alone: the pilot\'s green releases score');
  A.close();
}

// ---------------------------------------------------------------- 2. six, a seventh, a rejoin, a switch
{
  const wander = (P, b) => { const a = performance.now() / 700 + P.seat; return { ...stick(Math.sin(a), Math.cos(a * 0.8)), b: Math.random() < 0.03 ? BTN.JUMP : 0, yaw: 0 }; };
  const H = player('Host', { steer: wander });
  await until(() => H.code);
  const room = H.code;
  const ps = [H];
  for (let k = 1; k < 6; k++) { ps.push(player(`P${k}`, { code: room, steer: wander })); await sleep(60); }
  await until(() => ps.every((p) => p.seat >= 0), 10000);
  const teams = ps.map((p) => (p.seat < 3 ? 0 : 1));
  check(new Set(ps.map((p) => p.seat)).size === 6 && teams.filter((t) => t === 0).length === 3, `six: six seats, three a side (${ps.map((p) => p.seat).join(',')})`);
  const X = player('Seven', { code: room });
  await until(() => X.refused, 4000);
  check(/full/i.test(X.refused || ''), `a seventh is turned away ("${X.refused}")`);
  X.close();
  // A team switch: one leaves, and a pink player moves to the free blue seat.
  const leaver = ps.find((p) => p.seat === 4);
  leaver.close();
  await sleep(13000);                                   // the lobby grace (12 s) runs out: the seat is free
  const mover = ps.find((p) => p.seat === 1);
  mover.sock.emit('cmd', { c: 'team', t: 1 });
  await until(() => mover.seat === 4, 3000);
  check(mover.seat === 4, `a lobby team switch hands the mover their new seat (1 -> ${mover.seat})`);
  ps.splice(ps.indexOf(leaver), 1);
  ps.push(player('P5b', { code: room, steer: wander }));
  await until(() => ps.every((p) => p.seat >= 0), 5000);
  H.sock.emit('cmd', { c: 'start' });
  await until(() => ps.every((p) => p.board?.phase === 'warm'), 8000);
  await sleep(4000);
  // Drop one mid-match and bring it back with its token.
  const D = ps[2];
  const { seat, token, name } = D;
  D.close();
  await sleep(1500);
  const D2 = player(name, { code: room, token, steer: wander });
  await until(() => D2.seat >= 0, 5000);
  check(D2.seat === seat, `rejoin with the token: same seat (${seat} -> ${D2.seat})`);
  ps[2] = D2;
  await sleep(5000);
  check(ps.every((p) => p.maxBeans === 6), `six: every client sees all six beans (${ps.map((p) => p.maxBeans).join(',')})`);
  const moved = ps.filter((p) => p.mc?.pred && Math.hypot(p.mc.pred.vx, p.mc.pred.vz) + Math.abs(p.mc.pred.x) > 0.5).length;
  check(moved >= 5, `six: they all move (${moved}/6)`);
  const corr = ps.map((p) => p.mc?.stats.maxCorrection ?? 0);
  check(Math.max(...corr) < 3, `six: corrections stay small -- bumps, not teleports (worst ${Math.max(...corr).toFixed(2)} m)`);
  check((D2.mc?.stats.corrections ?? 999) < 60, `rejoin: the reloaded page's inputs are taken at once (${D2.mc?.stats.corrections} corrections)`);
  H.sock.emit('cmd', { c: 'end' });
  await until(() => H.board?.phase === 'results', 4000);
  check(H.board?.results?.rows?.length === 6, `the host can end the match; results list all six (${H.board?.results?.rows?.length})`);
  for (const p of ps) p.close();
}

// ---------------------------------------------------------------- 3. a tackle across two browsers
let tackleRoom = null, closeTackle = () => {};
{
  let carrierSeat = -1, tick = 0;
  const hunter = (P, b) => {
    tick++;
    const o = P.fr?.beans?.[carrierSeat];
    if (!o) return { x: 0, y: 0, b: 0 };
    const dx = o.x - b.x, dz = o.z - b.z, d = Math.hypot(dx, dz) || 1;
    return { ...stick(dx / d, dz / d), b: d < 1.6 && tick % 3 === 0 ? BTN.TACKLE : 0, yaw: 0 };
  };
  const A = player('Carrier', { steer: () => ({ x: 0, y: 0, b: 0 }) });
  await until(() => A.code);
  const B = player('Hunter', { code: A.code, steer: hunter });
  await until(() => B.seat >= 0);
  carrierSeat = A.seat;
  check((A.seat < 3) !== (B.seat < 3), `the second player joins the other team (${A.seat}, ${B.seat})`);
  A.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  A.sock.emit('cmd', { c: 'start' });
  await until(() => A.board?.phase === 'warm');
  A.sock.emit('cmd', { c: 'skip' });
  await until(() => A.board?.phase === 'play', 4000);
  A.sock.emit('cmd', { c: 'testGive' });
  await until(() => A.events.some((e) => e.ev === 'pop' && e.victim === A.seat), 10000);
  check(A.events.some((e) => e.ev === 'pop' && e.victim === A.seat && e.tackler === B.seat), 'the hunter tackles the ball out of the carrier\'s hands');
  await sleep(300);
  const ball = A.fr?.balls?.[0];
  check(ball && !(ball.st === BST.HELD && ball.own === A.seat), 'and the carrier\'s browser sees it loose');
  tackleRoom = A.code; closeTackle = () => { A.close(); B.close(); };
}

// ---------------------------------------------------------------- 4a. a client sending three inputs a tick
{
  // Three inputs a tick against one, side by side in one room (four rooms is this address's cap): the cheat
  // may not get further than the honest client does.
  const fwd = (P) => ({ x: 0, y: P.seat < 3 ? 1 : -1, b: 0, yaw: 0 });
  const Hn = player('Honest', { steer: fwd });
  await until(() => Hn.code || Hn.refused);
  const F = player('Fast', { code: Hn.code, rate: 3, steer: fwd });
  await until(() => F.seat >= 0 || F.refused);
  Hn.sock.emit('cmd', { c: 'bots', on: false });
  await sleep(200);
  Hn.sock.emit('cmd', { c: 'start' });
  await until(() => Hn.board?.phase === 'warm');
  Hn.sock.emit('cmd', { c: 'skip' });
  await until(() => Hn.board?.phase === 'play' && Hn.serverZ !== undefined && F.serverZ !== undefined, 4000);
  await sleep(300);
  const h0 = Hn.serverZ, f0 = F.serverZ, t0 = Date.now();
  await sleep(1500);
  const secs = (Date.now() - t0) / 1000, hd = Math.abs(Hn.serverZ - h0), fd = Math.abs(F.serverZ - f0);
  check(hd > PHYS.run * secs * 0.6, `an honest client runs (${hd.toFixed(1)} m in ${secs.toFixed(1)} s)`);
  check(fd > 1 && fd < PHYS.run * secs * 1.15 + 0.5, `a client sending 3 inputs a tick runs no faster (${fd.toFixed(1)} m in ${secs.toFixed(1)} s)`);
  Hn.close(); F.close();
}

// ---------------------------------------------------------------- 4b. abuse (last: a junk hello opens a room)
{
  const raw = io(URL_, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
  await until(() => raw.connected, 3000);
  for (const bad of [null, 7, 'x', { protocol: PROTOCOL, code: { toUpperCase: 1 } }, { protocol: PROTOCOL, code: tackleRoom, name: 'x'.repeat(5000) }]) raw.emit('hello', bad);
  for (const bad of [null, 'constructor', { c: 'constructor' }, { c: 'kick', seat: '__proto__' }, { c: 'team', t: '__proto__' }, { c: 'testGive' }]) raw.emit('cmd', bad);
  for (const bad of [null, [null], [[1, 'a', {}, 9, 'q']], [[NaN, 1e309, -1e309, -1, 1e309]], 'x'.repeat(10000)]) raw.emit('in', bad);
  await sleep(500);
  const h = await health().catch(() => null);
  check(h?.ok === true, 'junk hellos, commands and inputs: the server is still up');
  raw.close();
  closeTackle();
}

console.log(`${fails ? 'FAILED' : 'ok'}: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
