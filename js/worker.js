// Solo play: the game server's room, run in this Worker for one local player
// and five bots. The same js/shared/room.js and host.js the server runs, so
// solo is not a separate game that can drift from the online one -- and it
// needs no network, so it plays even if the server is down.

import { createRoom } from './shared/room.js';
import { createHost } from './shared/host.js';

let host = null;
const DT = 1 / 30;

self.onmessage = (e) => {
  const { ev, d } = e.data || {};
  if (ev === 'hello') {
    if (host) return;
    const room = createRoom({ code: 'SOLO', seed: (Math.random() * 2 ** 31) >>> 0, fast: !!d.fast, practice: !!d.practice, clock: () => Date.now() });
    host = createHost({ room, send: (cid, ev2, d2) => self.postMessage({ ev: ev2, d: d2 }) });
    host.hello('me', { name: d.name });
    start();
    return;
  }
  host?.message('me', ev, d);
};

// A drift-corrected 30 Hz, like the server's. A hidden tab throttles timers, so a long gap is
// caught up a few ticks at a time rather than all at once.
function start() {
  let next = performance.now();
  const tick = () => {
    const now = performance.now();
    let n = 0;
    while (now >= next && n < 6) { host.tick(DT); next += DT * 1000; n++; }
    if (now - next > 1000) next = now;
    setTimeout(tick, Math.max(0, next - performance.now()));
  };
  tick();
}
