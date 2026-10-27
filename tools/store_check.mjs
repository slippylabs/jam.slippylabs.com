#!/usr/bin/env node
// Crowns and the locker.
//
//  A. The store itself (server/store.mjs, on a scratch database): a match pays once; buying needs the
//     crowns and spends exactly the price; nothing is bought twice; you can only wear what you own, where
//     it goes; a guest merges into an account with nothing lost, nothing doubled and nothing minted; and a
//     long random run of wins, buys and equips never leaves a balance negative or out of step with the
//     ledger. CONTROL: a balance forced negative behind the store's back is caught by the same audit.
//  B. Over HTTP and real sockets, against a local server started with JAM_TEST=1:
//       JAM_TEST=1 JAM_FAST=1 JAM_STATIC=1 JAM_DB=/tmp/x.db JAM_ORIGIN=http://127.0.0.1:18045 PORT=18045 node server/server.mjs
//     a browser with no cookie gets a guest; a forged guest cookie is not one; cross-site and non-JSON
//     writes are refused; the winning team of a match with bots gets a crown from the SERVER; practice
//     (nobody on the other team) and a match the host ends early pay nothing; a look you do not own is never
//     worn, and a locker skin gives way to the club kit; a guest's crowns merge into an account; the
//     twenty-first new guest from one address in an hour is refused.
//
//   node tools/store_check.mjs [--url http://127.0.0.1:18045] [--store-only]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openStore, StoreError } from '../server/store.mjs';
import { ITEMS, ITEM } from '../js/shared/cosmetics.js';
import { PROTOCOL } from '../js/shared/rules.js';
import { rand, seedOf } from '../js/shared/rng.js';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const URL_ = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://127.0.0.1:18045';
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) { passes++; console.log(`ok   ${msg}`); } else { fails++; console.log(`FAIL ${msg}`); } };
const throws = (fn, status) => { try { fn(); return false; } catch (e) { return e instanceof StoreError && (!status || e.status === status); } };

// ---------------------------------------------------------------- A. the store
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-store-'));
const st = openStore(path.join(dir, 't.db'));
{
  check(st.me('ann').crowns === 0 && st.me('ann').owned.length === 0, 'a new player has no crowns and an empty locker');
  check(st.payWin('ann', 'r1', 'candy')?.crowns === 1, 'winning a match pays one crown');
  check(st.payWin('ann', 'r1', 'candy') === null && st.me('ann').crowns === 1, 'the same match never pays twice');
  check(throws(() => st.buy('ann', 'hat.viking'), 402) && st.me('ann').crowns === 1, 'a hat dearer than your crowns is refused, and nothing is spent');
  const m = st.buy('ann', 'hat.party');
  check(m.crowns === 0 && m.owned.includes('hat.party') && m.equipped.hat === 'hat.party', 'a 1-crown party hat: paid, owned, and straight on');
  st.payWin('ann', 'r2'); st.payWin('ann', 'r3');
  check(throws(() => st.buy('ann', 'hat.party'), 409) && st.me('ann').crowns === 2, 'buying what you own is refused, and nothing is spent');
  check(throws(() => st.buy('ann', 'hat.nope'), 404), 'an item that does not exist cannot be bought');
  check(throws(() => st.equip('ann', 'face', 'face.shades'), 403), 'you cannot wear what you do not own');
  check(throws(() => st.equip('ann', 'face', 'hat.party')), 'a hat does not go on your face');
  check(throws(() => st.equip('ann', 'pants', null)), 'there is no such slot');
  check(st.equip('ann', 'hat', null).equipped.hat === null && st.equip('ann', 'hat', 'hat.party').equipped.hat === 'hat.party', 'take it off, put it back on');
  // Two purchases with crowns for only one: the second must fail (each is one transaction).
  st.payWin('bo', 'b1'); st.payWin('bo', 'b2');
  let ok2 = 0;
  for (const it of ['hat.bunny', 'face.shades']) { try { st.buy('bo', it); ok2++; } catch { /* */ } }
  check(ok2 === 1 && st.me('bo').crowns === 0, `crowns for one 2-crown item buy exactly one of two (${ok2}), and the balance lands on 0`);
}
{
  // Guest merge: a guest won 3 and bought a party hat; the account already has a party hat and 1 crown.
  st.payWin('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'g1'); st.payWin('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'g2'); st.payWin('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'g3');
  st.buy('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'hat.party');
  st.buy('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'face.smug');
  st.payWin('cy', 'c1'); st.payWin('cy', 'c2'); st.buy('cy', 'hat.party');
  const before = st.me('cy');
  const moved = st.mergeGuest('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'cy');
  const after = st.me('cy');
  check(after.crowns === before.crowns + 1 + 1 && moved.refund === 1, `merge: the guest's 1 crown comes over, and the party hat both owned is refunded (${before.crowns} -> ${after.crowns})`);
  check(after.owned.filter((x) => x === 'hat.party').length === 1 && after.owned.includes('face.smug'), 'merge: the account owns the guest\'s new face, and still only one party hat');
  check(after.wins === before.wins + 3, `merge: the guest's 3 wins count for the account (${after.wins})`);
  check(st.guestOffer('guest:aaaaaaaaaaaaaaaaaaaaaaaa') === null, 'merge: the guest is gone');
  const again = st.mergeGuest('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'cy');
  check(again.crowns === 0 && again.items === 0 && st.me('cy').crowns === after.crowns, 'merging the same guest again brings nothing (no minting)');
  // A socket that connected as the guest keeps winning after the merge: those crowns go to the account.
  const c0 = st.me('cy').crowns;
  st.payWin('guest:aaaaaaaaaaaaaaaaaaaaaaaa', 'after-merge');
  check(st.me('cy').crowns === c0 + 1 && st.guestOffer('guest:aaaaaaaaaaaaaaaaaaaaaaaa') === null, 'a win paid to a merged guest lands in its account, not a guest nobody can reach');
  check(throws(() => st.mergeGuest('cy', 'guest:bbbbbbbbbbbbbbbbbbbbbbbb')) && throws(() => st.mergeGuest('ann', 'cy')), 'only a guest merges, and only into an account');
}
/** Every balance equals wins paid minus what was spent on what is owned (plus merge refunds already counted). */
function audit(users, refunds = {}) {
  for (const u of users) {
    const m = st.me(u);
    const spent = m.owned.reduce((a, it) => a + ITEM[it].price, 0);
    const paid = st.db.prepare('SELECT COUNT(*) n FROM wins WHERE user = ?').get(u).n;
    if (m.crowns < 0 || m.crowns !== paid + (refunds[u] || 0) - spent) return `${u}: ${m.crowns} crowns, ${paid} paid, ${spent} spent`;
  }
  return null;
}
{
  const o = { rs: seedOf(5) }, r = () => rand(o);
  const users = ['f1', 'f2', 'f3'];
  for (let k = 0; k < 3000; k++) {
    const u = users[Math.floor(r() * 3)], x = r();
    try {
      if (x < 0.35) st.payWin(u, `fz${k}`);
      else if (x < 0.75) st.buy(u, ITEMS[Math.floor(r() * ITEMS.length)].id);
      else { const it = ITEMS[Math.floor(r() * ITEMS.length)]; st.equip(u, it.slot, r() < 0.2 ? null : it.id); }
    } catch (e) { if (!(e instanceof StoreError)) throw e; }
  }
  const bad = audit(users);
  check(!bad, `3000 random wins, buys and equips: every balance is wins minus spending, never negative (${bad || 'clean'})`);
  st.db.prepare("UPDATE players SET crowns = -1 WHERE user = 'f2'").run();
  check(!!audit(users), 'CONTROL: a balance forced negative behind the store\'s back is caught by the audit');
}
{
  // A guest unplayed for a year is purged; one played recently, and accounts, are not.
  st.payWin('guest:cccccccccccccccccccccccc', 'old1'); st.buy('guest:cccccccccccccccccccccccc', 'hat.party');
  st.payWin('guest:dddddddddddddddddddddddd', 'new1');
  st.db.prepare("UPDATE players SET seen = seen - 400 * 86400 WHERE user IN ('guest:cccccccccccccccccccccccc', 'ann')").run();
  const n = st.purgeGuests(365);
  check(n === 1 && st.guestOffer('guest:cccccccccccccccccccccccc') === null && st.guestOffer('guest:dddddddddddddddddddddddd') && st.me('ann').crowns > 0,
    `a guest unplayed for a year is purged (${n}); a recent guest and an old account are kept`);
}
st.close();
fs.rmSync(dir, { recursive: true, force: true });

// ---------------------------------------------------------------- B. HTTP and sockets
if (!process.argv.includes('--store-only')) {
  const { io } = require('socket.io-client');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(50); } return false; };
  const ip = () => `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const get = (cookie = '', headers = {}) => fetch(`${URL_}/api/me`, { headers: { cookie, ...headers } });
  const post = (p, body, cookie, headers = {}) => fetch(`${URL_}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: JSON.stringify(body) });
  const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

  const a = await get('', { 'x-real-ip': ip() });
  const ja = await a.json();
  const guest = cookieOf(a);
  check(ja.guest === true && /^jb_guest=[0-9a-f]{24}\.[0-9a-f]{32}$/.test(guest) && ja.crowns === 0, `a browser with no cookie becomes a guest (${guest.slice(0, 20)}...)`);
  check(Array.isArray(ja.catalog?.items) && ja.catalog.items.length === ITEMS.length, 'and /api/me hands it the catalog');
  const forged = guest.replace(/\.[0-9a-f]/, (m) => `.${m[1] === '0' ? '1' : '0'}`);
  const f = await get(forged, { 'x-real-ip': ip() });
  check(cookieOf(f) && cookieOf(f) !== forged, 'a forged guest cookie is not a guest (a new one is issued)');
  check((await post('/api/buy', { item: 'hat.party' }, guest, { origin: 'https://evil.example' })).status === 403, 'a cross-site write is refused');
  check((await fetch(`${URL_}/api/buy`, { method: 'POST', headers: { 'content-type': 'text/plain', cookie: guest }, body: 'item=hat.party' })).status === 415, 'a form post (not JSON) is refused');
  check((await post('/api/buy', { item: 'hat.party' }, guest)).status === 402, 'a guest with no crowns cannot buy');

  /** A headless player: hosts (bots on or off), plays a match and wins it (the test switches), or ends it early. */
  async function raceAndWin(cookie, { bots = true, look = null, early = false } = {}) {
    // (Each from its own address: one address may hold only four rooms, and this opens five.)
    const sock = io(URL_, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { cookie, 'x-real-ip': ip() } });
    const P = { crowns: [], board: null };
    sock.on('connect', () => sock.emit('hello', { code: '', name: 'Tester', protocol: PROTOCOL }));
    sock.on('b', (d) => { P.board = d; });
    sock.on('you', (d) => { P.seat = d.seat; });
    sock.on('crown', (d) => P.crowns.push(d));
    await until(() => P.board);
    if (look) { sock.emit('look'); await sleep(300); }
    sock.emit('cmd', { c: 'bots', on: bots });
    await sleep(150);
    sock.emit('cmd', { c: 'start' });
    await until(() => P.board?.phase === 'warm');
    P.raceLook = P.board.match.entrants[P.seat]?.look;
    if (early) { sock.emit('cmd', { c: 'testScore', t: P.seat < 3 ? 0 : 1, n: 3 }); await sleep(100); sock.emit('cmd', { c: 'end' }); }
    else {
      sock.emit('cmd', { c: 'skip' });
      await until(() => P.board?.phase === 'play');
      sock.emit('cmd', { c: 'testScore', t: P.seat < 3 ? 0 : 1, n: 1 });
      sock.emit('cmd', { c: 'testClock', s: 0.1 });
    }
    await until(() => P.crowns.length, 15000);
    sock.close();
    return P;
  }
  const w = await raceAndWin(guest);
  check(w.crowns[0]?.gained === 1 && w.crowns[0]?.crowns === 1, `winning a match with bots: the server pays the guest a crown (${JSON.stringify(w.crowns[0])})`);
  check((await (await get(guest)).json()).crowns === 1, 'and /api/me shows it');
  const pr = await raceAndWin(guest, { bots: false });
  check(pr.crowns[0]?.gained === 0 && pr.crowns[0]?.why === 'practice', `alone with bots off is practice: no crown (${JSON.stringify(pr.crowns[0])})`);
  const er = await raceAndWin(guest, { early: true });
  check(er.crowns[0]?.gained === 0 && er.crowns[0]?.why === 'early', `ahead when the host ends it early: still no crown (${JSON.stringify(er.crowns[0])})`);
  const bought = await (await post('/api/buy', { item: 'hat.party' }, guest)).json();
  check(bought.crowns === 0 && bought.equipped?.hat === 'hat.party', 'the guest buys a party hat with it, and it goes on');
  const w2 = await raceAndWin(guest);
  check(w2.raceLook?.hat === 'hat.party' && w2.raceLook?.skin === null, `the room puts the hat on the guest's bean, over the club kit (${JSON.stringify(w2.raceLook)})`);
  // A look you do not own: equip refuses it, so the room never sees it.
  check((await post('/api/equip', { slot: 'hat', item: 'hat.crown' }, guest)).status === 403, 'equipping a crown you do not own is refused');
  const acct = 'jb_test_user=storecheck' + Math.floor(Math.random() * 1e6);
  const offer = await (await get(`${acct}; ${guest}`)).json();
  check(offer.signedIn && offer.guestOffer?.crowns === 1 && offer.guestOffer.items.includes('hat.party'), `signed in, the account is offered the guest's crown and hat (${JSON.stringify(offer.guestOffer)})`);
  const mg = await post('/api/guest/merge', {}, `${acct}; ${guest}`);
  const mj = await mg.json();
  check(mg.status === 200 && mj.crowns === 1 && mj.owned.includes('hat.party'), `merge: the account now has the crown and the hat (${mj.crowns}, ${mj.owned})`);
  check(/jb_guest=;/.test(mg.headers.get('set-cookie') || ''), 'and the guest cookie is cleared');
  check((await (await get(guest)).json()).crowns === 0, 'the old guest is empty (no double spending after a merge)');
  const wa = await raceAndWin(acct);
  check(wa.crowns[0]?.gained === 1 && wa.crowns[0]?.crowns === 2, `a signed-in winner is paid to the account (${JSON.stringify(wa.crowns[0])})`);
  // One person, one crown: the same account in two seats of the winning team is paid once; on both teams, not at all.
  {
    const who = 'jb_test_user=twotabs' + Math.floor(Math.random() * 1e6);
    const mk = (code) => {
      const sock = io(URL_, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { cookie: who, 'x-real-ip': ip() } });
      const P = { sock, crowns: [], board: null, seat: -1 };
      sock.on('connect', () => sock.emit('hello', { code, name: 'Tab', protocol: PROTOCOL }));
      sock.on('b', (d) => { P.board = d; }); sock.on('you', (d) => { P.seat = d.seat; P.code = d.code; }); sock.on('crown', (d) => P.crowns.push(d));
      return P;
    };
    const A = mk(''); await until(() => A.code);
    const B = mk(A.code); await until(() => B.seat >= 0);
    const C = mk(A.code); await until(() => C.seat >= 0);
    // A and C are on Pink (seats 0, 1), B on Blue (3): one person, both sides.
    A.sock.emit('cmd', { c: 'start' }); await until(() => A.board?.phase === 'warm');
    A.sock.emit('cmd', { c: 'skip' }); await until(() => A.board?.phase === 'play');
    A.sock.emit('cmd', { c: 'testScore', t: 0, n: 1 }); A.sock.emit('cmd', { c: 'testClock', s: 0.1 });
    await until(() => A.crowns.length && C.crowns.length, 8000);
    check(!A.crowns[0]?.gained && !C.crowns[0]?.gained && A.crowns[0]?.why === 'both', `one person on both teams wins no crown (${JSON.stringify(A.crowns[0])})`);
    B.sock.close();
    await until(() => A.board?.phase === 'lobby', 20000);
    A.crowns = []; C.crowns = [];
    await sleep(13000);                                   // B's seat is given up (the lobby grace)
    A.sock.emit('cmd', { c: 'start' }); await until(() => A.board?.phase === 'warm');
    A.sock.emit('cmd', { c: 'skip' }); await until(() => A.board?.phase === 'play');
    A.sock.emit('cmd', { c: 'testScore', t: 0, n: 1 }); A.sock.emit('cmd', { c: 'testClock', s: 0.1 });
    await until(() => A.crowns.length && C.crowns.length, 8000);
    const got = [A.crowns[0], C.crowns[0]].filter((c) => c?.gained).length;
    check(got === 1, `the same person in two winning seats is paid one crown (${JSON.stringify([A.crowns[0], C.crowns[0]])})`);
    A.sock.close(); C.sock.close();
  }
  // Rate limit: 20 new guests an hour per address.
  const addr = ip();
  let issued = 0;
  for (let k = 0; k < 21; k++) if (cookieOf(await get('', { 'x-real-ip': addr }))) issued++;
  check(issued === 20, `one address gets 20 new guests an hour, not 21 (${issued})`);
}

console.log(`${fails ? 'FAILED' : 'ok'}: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
