// Bean Jam's game server: room codes, sockets and a 30 Hz clock around
// js/shared/room.js -- the very file the solo Worker runs, through the same
// js/shared/host.js -- so a game online and a game solo are one engine.
// (Tumble Rush's server, without the crown store until v1.2.)
//
//   node server/server.mjs                         127.0.0.1:8045, socket.io only (nginx serves the files)
//   JAM_STATIC=1 PORT=18045 node server/server.mjs  also serves the repo, for a local play test
//   JAM_FAST=1                                      every room on the fast clock (tests only)
//   JAM_TEST=1                                      LOCAL TESTS ONLY: the test commands (testGive, testScore,
//                                                   testClock, testPlace) work in every room
//
// Rooms live in memory: a restart ends every game in progress.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { createRoom } from '../js/shared/room.js';
import { createHost } from '../js/shared/host.js';
import { PROTOCOL } from '../js/shared/rules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8045;
const HOST = process.env.HOST || '127.0.0.1';
const STATIC = process.env.JAM_STATIC === '1';
const FAST = process.env.JAM_FAST === '1';
const TEST = process.env.JAM_TEST === '1';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/package.json'), 'utf8')).version;
const log = (...a) => console.log(new Date().toISOString(), ...a);
if (TEST) log('JAM_TEST is on: test commands work in every room. Local testing only.');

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

function openRoom({ solo = false } = {}) {
  const code = newCode();
  const room = createRoom({ code, seed: crypto.randomInt(2 ** 31), fast: FAST, solo, test: TEST });
  const g = { room, host: null, idleSince: Date.now(), lobbySince: Date.now(), sockets: new Set(), dead: false, ip: null };
  // onEvent: v1.2's crowns are paid from 'matchOver' here.
  g.host = createHost({ room, version: VERSION, send: (cid, ev, d) => io.to(cid).emit(ev, d), onEvent: (e) => { if (e.ev === 'matchOver') log(`room ${code} match over: ${e.score.join('-')}${e.mercy ? ' mercy' : ''}${e.ot ? ' OT' : ''}`); } });
  rooms.set(code, g);
  log(`room ${code} opened (${rooms.size} open)`);
  return g;
}

/** Rooms one address may hold open at once (behind nginx the address is X-Real-IP). */
const ROOMS_PER_IP = 4;
const ipOf = (socket) => String(socket.handshake.headers['x-real-ip'] || socket.handshake.address || '?');
const openedBy = new Map();     // ip -> number of open rooms it opened

/** A handler that cannot take the process down: socket.io calls handlers on nextTick, so a throw would be fatal. */
const guard = (name, fn) => (...a) => { try { fn(...a); } catch (e) { log(`${name} handler threw: ${e.stack}`); } };

io.on('connection', (socket) => {
  let g = null;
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
      g = openRoom({ solo: d.solo === true });
      g.ip = ip;
      openedBy.set(ip, (openedBy.get(ip) || 0) + 1);
    }
    if (g.dead) { socket.emit('refused', { msg: 'That room has closed' }); g = null; return; }
    if (!g.host.hello(socket.id, { token: d.token, name: d.name })) { g = null; return; }
    socket.join(socket.id);
    g.sockets.add(socket.id);
  }));
  socket.on('cmd', guard('cmd', (d) => { if (g && !g.dead) g.host.message(socket.id, 'cmd', d); }));
  socket.on('in', guard('in', (d) => { if (g && !g.dead) g.host.message(socket.id, 'in', d); }));
  socket.on('pi', guard('pi', (t) => { if (typeof t === 'number') socket.emit('po', t); }));
  socket.on('disconnect', guard('disconnect', () => { g?.sockets.delete(socket.id); g?.host.bye(socket.id); }));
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
