// ENGINE: shared with tumble.slippylabs.com -- keep diffs back-portable.
//
// A room behind a transport: who is connected to which seat, the reconnect
// token that gives a dropped player their seat back, and what to send after
// each tick. The server (one host per room code) and the solo Worker (one
// host, one local client) both run this, so the two can never drift.
// (Star Scramble's host.js, by way of Tumble Rush: per-seat match snapshots.)
//
//   const host = createHost({ room, send: (cid, ev, data) => ... });
//   host.hello(cid, { token, name })   on connect
//   host.message(cid, ev, data)        'cmd' (lobby) and 'in' (match input)
//   host.bye(cid)                      on disconnect
//   host.tick(dt)                      the room's clock; at 30 Hz
//   onEvent(e)                         (optional) sees every room event before it goes out -- the server pays
//                                      the winner's crown from 'matchOver' (v1.2)

import { PROTOCOL } from './rules.js';

/** A lobby seat whose connection drops is held this long: a blip is not a goodbye. */
export const LOBBY_GRACE = 12;
/** A player's seat is held longer: their bean waits in the match for them. */
export const PLAY_GRACE = 60;
const BOARD_EVERY = 3;   // ticks: at most 10 board views a second
const SNAP_EVERY = 2;    // ticks: 15 match snapshots a second

const randomId = (n = 16) => {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};

export function createHost({ room, send, version = '', onEvent = null }) {
  /** cid -> { pid } (the seat is looked up by pid: a lobby team switch moves it) */
  const clients = new Map();
  /** token -> { pid } -- outlives a connection */
  const tokens = new Map();
  /** pid -> seconds left before a dropped seat is given up */
  const grace = new Map();
  let ticks = 0, sentVer = 0, lastPhase = '';

  const seatOfPid = (pid) => (pid ? room.r.seats.findIndex((x) => x.pid === pid) : -1);
  const seatOf = (cid) => seatOfPid(clients.get(cid)?.pid);
  const broadcast = (ev, d) => { for (const cid of clients.keys()) send(cid, ev, d); };
  const tokenOf = (pid) => { for (const [t, v] of tokens) if (v.pid === pid) return t; return null; };

  function hello(cid, { token, name } = {}) {
    let t = typeof token === 'string' && tokens.has(token) ? token : null;
    let seat;
    if (t) {
      const rec = tokens.get(t);
      if (seatOfPid(rec.pid) >= 0) {
        seat = seatOfPid(rec.pid);
        for (const [c, v] of clients) if (v.pid === rec.pid && c !== cid) { clients.delete(c); send(c, 'replaced', {}); }
        room.setConnected(seat, true);
        room.rejoin(seat);
        grace.delete(rec.pid);
      } else { tokens.delete(t); t = null; }
    }
    if (!t) {
      const pid = randomId(6);
      seat = room.join(pid, name);
      if (typeof seat === 'string') { send(cid, 'refused', { msg: seat }); return false; }
      t = randomId(16);
      tokens.set(t, { pid });
    }
    clients.set(cid, { pid: tokens.get(t).pid });
    send(cid, 'you', { seat, token: t, code: room.r.code, protocol: PROTOCOL, version });
    send(cid, 'b', room.board());
    return true;
  }

  function message(cid, ev, d) {
    const s = seatOf(cid);
    if (s < 0) return;
    if (ev === 'cmd') {
      const err = room.command(s, d);
      if (err) send(cid, 'err', { msg: err, t: d?.t });
    } else if (ev === 'in') {
      // A batch of [seq, x, z, buttons, aim yaw] samples, oldest first.
      if (!Array.isArray(d)) return;
      for (const it of d.slice(-12)) if (Array.isArray(it)) room.input(s, { x: it[1], z: it[2], b: it[3], a: it[4] }, it[0]);
    }
  }

  function bye(cid) {
    const c = clients.get(cid);
    if (!c) return;
    clients.delete(cid);
    if ([...clients.values()].some((v) => v.pid === c.pid)) return;   // another tab still holds the seat
    grace.set(c.pid, room.phase === 'lobby' ? LOBBY_GRACE : PLAY_GRACE);
    room.setConnected(seatOfPid(c.pid), false);
  }

  function tick(dt) {
    room.step(dt);
    for (const [pid, left] of grace) {
      const nl = left - dt;
      if (nl > 0) { grace.set(pid, nl); continue; }
      grace.delete(pid);
      const s = room.r.seats.findIndex((x) => x.pid === pid);
      if (s >= 0 && !room.r.seats[s].connected) room.leave(s);
    }
    for (const e of room.drainEvents()) {
      if (onEvent) onEvent(e);
      if (e.ev === 'moved') {
        // A lobby team switch: the same player, a new seat.
        for (const [cid, v] of clients) if (v.pid === e.to) send(cid, 'you', { seat: e.seat, token: tokenOf(e.to), code: room.r.code, protocol: PROTOCOL, version });
      } else if (e.to) {
        for (const [cid, v] of clients) if (v.pid === e.to) { send(cid, e.ev, e); clients.delete(cid); }
        for (const [t, v] of tokens) if (v.pid === e.to) tokens.delete(t);
      } else broadcast('e', e);
    }
    ticks++;
    const phase = room.phase;
    if (room.ver !== sentVer && (ticks % BOARD_EVERY === 0 || phase !== lastPhase)) {
      sentVer = room.ver; lastPhase = phase;
      broadcast('b', room.board());
    }
    if (room.live && ticks % SNAP_EVERY === 0) {
      for (const [cid, v] of clients) send(cid, 's', room.snap(seatOfPid(v.pid)));
      room.clearEvents();
    }
  }

  return {
    hello, message, bye, tick, seatOf,
    pidOf: (cid) => clients.get(cid)?.pid ?? null,
    cidsOfPid: (pid) => [...clients].filter(([, v]) => v.pid === pid).map(([c]) => c),
    get clients() { return clients.size; },
    get humans() { return room.r.seats.filter((x) => x.kind === 'human' && x.connected).length; },
  };
}
