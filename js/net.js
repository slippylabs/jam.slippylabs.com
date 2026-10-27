// The two ways to reach a room, behind one interface:
//
//   const t = connectOnline({ code, name, on, solo })   socket.io to the game server (code '' hosts a new room;
//                                                  solo: a room only you can be in, with bots -- where solo crowns are won)
//   const t = connectSolo({ name, on, fast })     the same room engine in a Web Worker, no network at all (offline)
//   t.send('cmd', {...});  t.send('in', [...]);  t.close();
//
// Both deliver the same events to `on(ev, data)`: 'you', 'b' (board), 's' (match snapshot), 'e' (event), 'err',
// 'refused', 'kicked', 'net' (connection state), 'reload' (protocol mismatch).
//
// Online uses a PLAIN io(): polling first, then the upgrade to a WebSocket, so a player on a network that
// blocks WebSockets (a VPN, an antivirus web shield, work Wi-Fi) still plays.

import { PROTOCOL } from './shared/rules.js';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: a reconnect is a new player */ } },
};
export { store };

const tokenKey = (code) => `jam.tok.${code}`;

export function connectOnline({ code = '', name = '', on, solo = false, practice = false }) {
  if (!window.io) throw new Error('socket.io did not load');
  const socket = window.io({ path: '/socket.io' });
  const st = { code, up: false, rtt: 0, kind: 'online' };
  const fire = (ev, d) => { try { on(ev, d); } catch (e) { console.error(e); } };
  socket.on('connect', () => {
    st.up = true;
    fire('net', { up: true });
    socket.emit('hello', { code: st.code, token: st.code ? store.get(tokenKey(st.code)) : null, name, protocol: PROTOCOL, solo: solo && !st.code, practice: practice && !st.code });
  });
  // A failed connect is the network, never a reason to forget your seat: say so and keep retrying.
  socket.on('connect_error', (e) => fire('net', { up: false, why: e?.message || 'unreachable' }));
  socket.on('disconnect', (why) => { st.up = false; fire('net', { up: false, why }); });
  socket.on('you', (d) => { st.code = d.code; store.set(tokenKey(d.code), d.token); fire('you', d); });
  for (const ev of ['b', 's', 'e', 'err', 'refused', 'kicked', 'replaced', 'reload', 'crown']) socket.on(ev, (d) => fire(ev, d));
  socket.on('po', (t) => { const r = performance.now() - t; st.rtt = st.rtt ? st.rtt * 0.8 + r * 0.2 : r; });
  const ping = setInterval(() => { if (st.up) socket.emit('pi', performance.now()); }, 2000);
  return {
    st,
    send(ev, d) { if (st.up) socket.emit(ev, d ?? {}); },
    close() { clearInterval(ping); socket.close(); },
  };
}

export function connectSolo({ name = '', on, fast = false, practice = false }) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const st = { code: 'SOLO', up: true, rtt: 0, kind: 'solo' };
  worker.onmessage = (e) => { try { on(e.data.ev, e.data.d); } catch (err) { console.error(err); } };
  worker.onerror = (e) => { console.error('solo worker', e.message); on('refused', { msg: `The solo game could not start (${e.message || 'worker error'})` }); };
  worker.postMessage({ ev: 'hello', d: { name, fast, practice } });
  queueMicrotask(() => on('net', { up: true }));
  return {
    st,
    send(ev, d) { worker.postMessage({ ev, d: d ?? {} }); },
    close() { worker.terminate(); },
  };
}
