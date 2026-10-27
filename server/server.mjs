// Bean Jam's game server: room codes, sockets and a 30 Hz clock around
// js/shared/room.js -- the very file the solo Worker runs, through the same
// js/shared/host.js -- so a game online and a game solo are one engine.
// (Tumble Rush's server, crowns and all.)
//
//   node server/server.mjs                         127.0.0.1:8045, socket.io only (nginx serves the files)
//   JAM_STATIC=1 PORT=18045 node server/server.mjs  also serves the repo, for a local play test
//   JAM_FAST=1                                      every room on the fast clock (tests only)
//   JAM_DB=path JAM_SECRET=hex                      the crown store and the guest-cookie key (/etc/jam.env)
//   JAM_TEST=1                                      LOCAL TESTS ONLY: a jb_test_user cookie names the account,
//                                                   and the test commands (testGive, testScore, ...) work
//
// Rooms live in memory: a restart ends every game in progress. Crowns and the
// locker live in SQLite (server/store.mjs), and are paid only here, by the
// server, to every human on the winning team of a real match -- never by a browser.
//
//   GET  /api/me            crowns, locker, equipped (+ a guest cookie for a browser with no account)
//   POST /api/buy           { item }
//   POST /api/equip         { slot, item | null }
//   POST /api/guest/merge   bring this browser's guest crowns and items into the signed-in account

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { createRoom } from '../js/shared/room.js';
import { createHost } from '../js/shared/host.js';
import { PROTOCOL } from '../js/shared/rules.js';
import { ITEMS, SLOTS } from '../js/shared/cosmetics.js';
import { openStore, StoreError } from './store.mjs';
import { createIdentity, GUEST_COOKIE } from './identity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8045;
const HOST = process.env.HOST || '127.0.0.1';
const STATIC = process.env.JAM_STATIC === '1';
const FAST = process.env.JAM_FAST === '1';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/package.json'), 'utf8')).version;
const log = (...a) => console.log(new Date().toISOString(), ...a);
const TEST_AUTH = process.env.JAM_TEST === '1';
const ORIGIN = process.env.JAM_ORIGIN || 'https://jam.slippylabs.com';
if (TEST_AUTH) log('JAM_TEST is on: anyone can be anyone, and the test commands work. Local testing only.');

// ------------------------------------------------------------------ crowns
let SECRET = process.env.JAM_SECRET || '';
if (SECRET.length < 32) { SECRET = crypto.randomBytes(32).toString('hex'); log('JAM_SECRET is not set: guest cookies will not survive a restart'); }
let store = null;
try { store = openStore(process.env.JAM_DB || '/var/lib/jam/jam.db'); }
catch (e) { log(`the crown store did not open (${e.message}): matches work, crowns do not`); }
// Guests nobody has played for a year go (the privacy page says so): at start, then daily.
const purge = () => { try { const n = store?.purgeGuests(365); if (n) log(`purged ${n} guest(s) unplayed for a year`); } catch (e) { log(`guest purge failed: ${e.message}`); } };
purge();
setInterval(purge, 24 * 3600e3).unref();
const ident = createIdentity({ secret: SECRET, testAuth: TEST_AUTH, log });
/** Who a request or socket is: { user, account } -- an account name, else a guest, else null. */
async function whoIs(cookieHeader, address) {
  const acc = await ident.account(cookieHeader, address);
  if (acc) return { user: acc, account: true };
  const g = ident.guest(cookieHeader);
  return g ? { user: g, account: false } : null;
}
// nginx resolves the visitor's address from Cloudflare's own ranges (conf.d/cloudflare-realip.conf) into
// X-Real-IP; a CF-Connecting-IP header is the client's to forge, so it is never read here.
const addressOf = (req) => String(req.headers['x-real-ip'] || req.socket.remoteAddress || '?');
const guestSetCookie = (cookie) => `${GUEST_COOKIE}=${cookie}; Max-Age=${365 * 86400}; Path=/; HttpOnly; SameSite=Lax${ORIGIN.startsWith('https:') ? '; Secure' : ''}`;
const CATALOG = { items: ITEMS, slots: SLOTS };

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}
/** A JSON body from our own page. Requiring JSON is the CSRF guard: a cross-site form cannot send it. */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const o = req.headers.origin;
    if (o && o !== ORIGIN && !(STATIC && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o))) { reject(new StoreError('Wrong origin', 403)); return; }
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) { reject(new StoreError('Expected JSON', 415)); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; if (body.length > 4096) { reject(new StoreError('Too big', 413)); req.destroy(); } });
    req.on('end', () => { try { const j = JSON.parse(body); if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(); resolve(j); } catch { reject(new StoreError('Expected a JSON object')); } });
    req.on('error', reject);
  });
}

async function api(req, res, url) {
  if (!store) { sendJson(res, 503, { error: 'Crowns are resting -- try again soon' }); return; }
  const cookie = req.headers.cookie || '';
  const who = await whoIs(cookie, addressOf(req));
  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (who?.account) {
      const g = ident.guest(cookie);
      sendJson(res, 200, { signedIn: true, guest: false, name: who.user, ...store.me(who.user), guestOffer: g ? store.guestOffer(g) : null, catalog: CATALOG });
      return;
    }
    let user = who?.user, set = {};
    if (!user) {
      const fresh = ident.newGuest(addressOf(req));
      if (!fresh) { sendJson(res, 200, { signedIn: false, guest: false, limited: true, crowns: 0, wins: 0, owned: [], equipped: {}, catalog: CATALOG }); return; }
      user = fresh.user;
      set = { 'set-cookie': guestSetCookie(fresh.cookie) };
    } else { set = { 'set-cookie': guestSetCookie(ident.guestCookie(user.slice(6))) }; store.touch(user); }    // every visit renews the year
    sendJson(res, 200, { signedIn: false, guest: true, ...store.me(user), catalog: CATALOG }, set);
    return;
  }
  if (req.method !== 'POST') { sendJson(res, 405, { error: 'No' }); return; }
  const body = await readJson(req);
  if (url.pathname === '/api/guest/merge') {
    if (!who?.account) throw new StoreError('Sign in first', 401);
    const g = ident.guest(cookie);
    if (!g) throw new StoreError('No guest in this browser', 404);
    const moved = store.mergeGuest(g, who.user);
    log(`guest ${g} merged into ${who.user}: ${JSON.stringify(moved)}`);
    sendJson(res, 200, { moved, ...store.me(who.user) }, { 'set-cookie': `${GUEST_COOKIE}=; Max-Age=0; Path=/` });
    return;
  }
  if (!who) throw new StoreError('Allow cookies (or sign in) to keep crowns', 401);
  if (url.pathname === '/api/buy') { sendJson(res, 200, store.buy(who.user, String(body.item ?? ''))); return; }
  if (url.pathname === '/api/equip') { sendJson(res, 200, store.equip(who.user, String(body.slot ?? ''), body.item == null ? null : String(body.item))); return; }
  sendJson(res, 404, { error: 'Not found' });
}

/** A room nobody is connected to is closed after this long (ms); a finished one sooner. */
const IDLE_CLOSE = 10 * 60 * 1000;
const MAX_ROOMS = 200;

// ------------------------------------------------------------------ http
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') {
    let humans = 0, playing = 0;
    for (const g of rooms.values()) { humans += g.host.humans; if (g.room.phase !== 'lobby') playing++; }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, version: VERSION, protocol: PROTOCOL, rooms: rooms.size, playing, humans, sockets: io.engine.clientsCount }));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((e) => {
      if (e instanceof StoreError) sendJson(res, e.status, { error: e.message });
      else { log(`api ${url.pathname} threw: ${e.stack}`); sendJson(res, 500, { error: 'Something went wrong' }); }
    });
    return;
  }
  if (!STATIC) { res.writeHead(404); res.end(); return; }
  // Local play testing only: the repo's own files, nothing above it, no dotfiles, no server code.
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(ROOT, path.normalize(rel));
  if (!file.startsWith(ROOT + path.sep) || /\/\.|\/server\/|\/tools\/|\/deploy\//.test(file.slice(ROOT.length)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

// A plain socket.io: the browser's plain io() starts on polling and upgrades, so a network that blocks
// WebSockets still plays. A polling handshake sends no Origin, so none is required.
const io = new Server(server, { path: '/socket.io', maxHttpBufferSize: 16 * 1024, pingInterval: 10000, pingTimeout: 15000, serveClient: false });

const connErrSeen = new Map();
io.engine.on('connection_error', (err) => {
  const key = `${err.code}:${err.message}`;
  const now = Date.now();
  const prev = connErrSeen.get(key) || { at: 0, n: 0 };
  if (now - prev.at > 60000) { log(`transport refused (${prev.n + 1} so far): code ${err.code} ${err.message}`); connErrSeen.set(key, { at: now, n: prev.n + 1 }); }
  else connErrSeen.set(key, { at: prev.at, n: prev.n + 1 });
});

// ------------------------------------------------------------------ rooms
/** code -> { room, host, idleSince } */
const rooms = new Map();
const CODE_CHARS = 'BCDFGHJKLMNPQRSTVWXZ';     // consonants only: a code can never spell a word
const newCode = () => { for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]; if (!rooms.has(c)) return c; } };

function openRoom({ solo = false, practice = false } = {}) {
  const code = newCode();
  const room = createRoom({ code, seed: crypto.randomInt(2 ** 31), fast: FAST, solo, practice, test: TEST_AUTH, clock: () => Date.now() });
  const g = { room, host: null, idleSince: Date.now(), lobbySince: Date.now(), sockets: new Set(), dead: false, ip: null,
    uid: crypto.randomBytes(6).toString('hex'), users: new Map() /* pid -> { user, account } */ };
  g.host = createHost({ room, version: VERSION, send: (cid, ev, d) => io.to(cid).emit(ev, d), onEvent: (e) => { if (e.ev === 'matchOver') payout(g, e); } });
  rooms.set(code, g);
  log(`room ${code} opened (${rooms.size} open)`);
  return g;
}

/**
 * The crowns: one to every human on the winning team of a real match -- both teams on the pitch (bots
 * count), played out (not ended early by the host), not a draw -- who has an account or a guest cookie.
 * Paid once per player per match (the ledger key is unique to this room, match and player).
 */
function payout(g, e) {
  log(`room ${g.room.r.code} match over: ${e.score.join('-')}${e.mercy ? ' mercy' : ''}${e.ot ? ' OT' : ''}${e.early ? ' (ended early)' : ''}`);
  // One person, one crown: the same account (or guest) in two seats is paid once -- and not at all if it played
  // on BOTH sides (two tabs, one on each team, would otherwise win every match). A review found both.
  const sides = new Map();
  for (const s of e.humans) {
    const who = g.users.get(g.room.r.seats[s]?.pid);
    if (!who || !store) continue;
    const u = store.resolve(who.user);
    sides.set(u, (sides.get(u) || 0) | (1 << (s < 3 ? 0 : 1)));
  }
  const paid = new Set();
  for (const s of e.humans) {
    const pid = g.room.r.seats[s]?.pid;
    if (!pid) continue;
    const tell = (d) => { for (const cid of g.host.cidsOfPid(pid)) io.to(cid).emit('crown', d); };
    const mine = (s < 3 ? 0 : 1) === e.winner;
    if (!mine) continue;
    if (e.early) { tell({ gained: 0, why: 'early' }); continue; }
    if (!e.contested) { tell({ gained: 0, why: 'practice' }); continue; }
    const who = g.users.get(pid);
    if (!who || !store) { tell({ gained: 0, why: store ? 'nobody' : 'store' }); continue; }
    const u = store.resolve(who.user);
    if (sides.get(u) === 3) { tell({ gained: 0, why: 'both' }); continue; }
    if (paid.has(u)) { tell({ gained: 0, why: 'twice' }); continue; }
    paid.add(u);
    try {
      const m = store.payWin(who.user, `${g.uid}:${e.n}:${s}`, 'stadium');
      if (m) { tell({ gained: 1, crowns: m.crowns, wins: m.wins }); log(`crown -> ${who.user} (${m.crowns})`); }
    } catch (err) { log(`payout failed: ${err.stack}`); tell({ gained: 0, why: 'store' }); }
  }
}

/** Rooms one address may hold open at once (behind nginx the address is X-Real-IP). */
const ROOMS_PER_IP = 4;
const ipOf = (socket) => String(socket.handshake.headers['x-real-ip'] || socket.handshake.address || '?');
const openedBy = new Map();     // ip -> number of open rooms it opened

/** A handler that cannot take the process down: socket.io calls handlers on nextTick, so a throw would be fatal. */
const guard = (name, fn) => (...a) => { try { fn(...a); } catch (e) { log(`${name} handler threw: ${e.stack}`); } };

io.on('connection', (socket) => {
  let g = null;
  // Who this browser is: asked once its hello has got it a seat (the account check is a loopback round
  // trip to the login console, so a bare connection never causes one).
  let who = Promise.resolve(null);
  const wear = (gg) => who.then((u) => {
    if (!u || gg.dead || !store) return;
    const pid = gg.host.pidOf(socket.id), seat = gg.host.seatOf(socket.id);
    if (!pid) return;
    gg.users.set(pid, u);
    gg.room.setLook(seat, store.lookOf(u.user));
  });
  socket.on('hello', guard('hello', (d) => {
    if (g || !d || typeof d !== 'object') return;
    if (d.protocol !== PROTOCOL) { socket.emit('reload', { protocol: PROTOCOL }); return; }
    const want = typeof d.code === 'string' ? d.code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) : '';
    if (want) {
      g = rooms.get(want) || null;
      if (!g) { socket.emit('refused', { msg: `No room ${want} -- check the code, or host a new one` }); return; }
    } else {
      if (rooms.size >= MAX_ROOMS) { socket.emit('refused', { msg: 'The stadium is full right now -- try again in a minute' }); return; }
      const ip = ipOf(socket);
      if ((openedBy.get(ip) || 0) >= ROOMS_PER_IP) { socket.emit('refused', { msg: 'You already have several rooms open -- close one first' }); return; }
      g = openRoom({ solo: d.solo === true, practice: d.solo === true && d.practice === true });
      g.ip = ip;
      openedBy.set(ip, (openedBy.get(ip) || 0) + 1);
    }
    if (g.dead) { socket.emit('refused', { msg: 'That room has closed' }); g = null; return; }
    if (!g.host.hello(socket.id, { token: d.token, name: d.name })) { g = null; return; }
    socket.join(socket.id);
    g.sockets.add(socket.id);
    who = whoIs(socket.handshake.headers.cookie || '', ipOf(socket)).catch(() => null);
    wear(g);
  }));
  // The locker changed: put on what the store says this browser now wears (never what it claims).
  socket.on('look', guard('look', () => { if (g && !g.dead) wear(g); }));
  socket.on('cmd', guard('cmd', (d) => { if (g && !g.dead) g.host.message(socket.id, 'cmd', d); }));
  socket.on('in', guard('in', (d) => { if (g && !g.dead) g.host.message(socket.id, 'in', d); }));
  socket.on('pi', guard('pi', (t) => { if (typeof t === 'number') socket.emit('po', t); }));
  socket.on('disconnect', guard('disconnect', (why) => {
    g?.sockets.delete(socket.id); g?.host.bye(socket.id);
    // A solo room (or the practice court) its player LEFT closes now: nobody else can join it, and kept for the
    // idle sweep it held one of the address's ROOMS_PER_IP -- a few Solo/Practice switches and you were refused.
    // (A dropped connection keeps it, to rejoin.)
    if (g && !g.dead && g.room.r.solo && why === 'client namespace disconnect' && !g.sockets.size) closeRoom(g);
  }));
});
// A last line of defence: log, never die, for anything that escapes the guards.
process.on('uncaughtException', (e) => log(`uncaught: ${e.stack}`));

// ------------------------------------------------------------------ the clock
// A drift-corrected 30 Hz: each tick is scheduled against the ideal time, and a late process
// catches up a few ticks rather than letting every room run slow.
const DT = 1 / 30;
let next = performance.now();
function tick() {
  const now = performance.now();
  let n = 0;
  while (now >= next && n < 4) {
    for (const g of rooms.values()) {
      if (g.dead) continue;
      try { g.host.tick(DT); } catch (e) { log(`room ${g.room.r.code} crashed: ${e.stack}`); closeRoom(g, 'Something went wrong in that room -- sorry! Start a new one.'); }
    }
    next += DT * 1000; n++;
  }
  if (now - next > 1000) next = now;     // a long stall: drop the backlog
  setTimeout(tick, Math.max(0, next - performance.now()));
}
tick();

/** Close a room: tell anyone still attached, drop it, and free its opener's slot. */
function closeRoom(g, why = null) {
  const code = g.room.r.code;
  g.dead = true;
  for (const sid of g.sockets) { if (why) io.to(sid).emit('refused', { msg: why }); io.sockets.sockets.get(sid)?.disconnect(true); }
  if (rooms.get(code) === g) rooms.delete(code);
  if (g.ip && openedBy.has(g.ip)) { const n = openedBy.get(g.ip) - 1; if (n > 0) openedBy.set(g.ip, n); else openedBy.delete(g.ip); g.ip = null; }
  log(`room ${code} closed (${rooms.size} open)`);
}
/** A room that sits in its lobby this long is closed even with people in it (it was a room-hoarding hole). */
const LOBBY_MAX = 45 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const g of [...rooms.values()]) {
    if (g.room.phase !== 'lobby') g.lobbySince = now;          // the lobby clock runs only while it sits in the lobby
    else if (now - g.lobbySince > LOBBY_MAX) { closeRoom(g, 'This lobby sat unused for a long time and was closed -- host a new one any time.'); continue; }
    if (g.host.clients > 0) { g.idleSince = now; continue; }
    const limit = g.room.phase === 'lobby' ? IDLE_CLOSE / 5 : IDLE_CLOSE;
    if (now - g.idleSince > limit) closeRoom(g);
  }
}, 15000);

server.listen(PORT, HOST, () => log(`jam ${VERSION} (protocol ${PROTOCOL}) on ${HOST}:${PORT}${STATIC ? ' + static' : ''}${FAST ? ' FAST' : ''}`));
