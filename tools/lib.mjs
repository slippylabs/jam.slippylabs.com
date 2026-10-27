// What the oracles share: a pass/fail tally, a bean driven by scripted input in an arena, and a room of bots.

import { newBean, stepBean, cleanInput, quantize } from '../js/shared/physics.js';
import { createRoom } from '../js/shared/room.js';
import { getArena } from '../js/shared/arenas/index.js';
import { compileArena } from '../js/shared/arena.js';
import { stadiumDef } from '../js/shared/arenas/stadium.js';
import { BTN, DT } from '../js/shared/rules.js';

export const A = getArena();
export { BTN, DT };

let fails = 0, passes = 0;
export function check(ok, msg, detail = '') {
  if (ok) { passes++; if (process.env.VERBOSE) console.log(`  ok   ${msg} ${detail}`); }
  else { fails++; console.log(`  FAIL ${msg} ${detail}`); }
  return ok;
}
/** A CONTROL: a deliberately broken variant the oracle must catch. */
export function control(caught, msg) { return check(caught, `CONTROL ${msg} (the check must catch it)`); }
export function done(name) {
  console.log(`${name}: ${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}

/** A fresh bean of team t standing at (x, z) facing f, in arena C (default the stadium). */
export function beanAt(x, z, { C = A, t = 0, f = 0, y = null } = {}) {
  const b = newBean(C, t, 0, 0);
  b.x = x; b.z = z; b.f = f;
  b.y = y ?? (C.groundBelow(x, 10, z, 0)?.y ?? 0) + 0.01;
  b.g = 0; b.ev = 0;
  return quantize(b);
}
/** Step bean b with input (x, z, buttons, aim) for n ticks; `each(b, k)` sees every tick. */
export function drive(b, n, inp = {}, C = A, each = null) {
  for (let k = 0; k < n; k++) {
    const i = typeof inp === 'function' ? inp(b, k) : inp;
    stepBean(b, cleanInput({ x: i.x || 0, z: i.z || 0, b: i.b || 0, a: i.a || 0 }), C);
    if (each) each(b, k);
  }
  return b;
}
/** The stadium with every piece passed through `edit(piece) -> piece | null` (for CONTROL variants). */
export function variant(edit) {
  const d = stadiumDef();
  d.pieces = d.pieces.map(edit).filter(Boolean);
  return compileArena(d);
}
/** A room with nobody in it but bots, already in its warm-up. */
export function botRoom(seed, { fast = true, test = false } = {}) {
  const room = createRoom({ seed, fast, test });
  room.join('h', 'H'); room.command(0, { c: 'start' }); room.leave(0);
  room.r.match.hadHuman = false;
  return room;
}
/** A room with one human (seat 0) and, unless bots: false, five bots. */
export function testRoom(seed = 1, { bots = true, fast = true } = {}) {
  const room = createRoom({ seed, fast, test: true });
  room.join('me', 'Me');
  if (!bots) room.command(0, { c: 'bots', on: false });
  return room;
}
