#!/usr/bin/env node
// The bean physics, checked by PLAYING it: every check starts a bean at a
// spawn and touches nothing but the input struct -- no check sets a velocity
// or a position by hand (Skate Park's lesson: oracles that staged the skater
// never noticed there was no way to get going).
//
//   node tools/physics_check.mjs            unit checks + the pilot plays every course (12 seeds)
//   node tools/physics_check.mjs --quick    4 seeds
//
// Then the CONTROL: the same pilot on a copy of each course with the first gap
// after checkpoint 1 widened by 6 m (past jump + dive range). It must fail to
// get past that gap on every seed, or "the pilot finishes" proves nothing.

import { compileCourse } from '../js/shared/course.js';
import { getCourse, COURSE_IDS } from '../js/shared/courses/index.js';
import candyDef from '../js/shared/courses/candy.js';
import { newBean, stepBean, cleanInput, pack, unpack, quantize } from '../js/shared/physics.js';
import { botInput, newBotMem } from '../js/shared/bots.js';
import { pose, velocityAt } from '../js/shared/geom.js';
import { rand, seedOf } from '../js/shared/rng.js';
import { PHYS, ST, BTN, EV, DT } from '../js/shared/rules.js';

const QUICK = process.argv.includes('--quick');
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log(`FAIL ${msg}`); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const C = getCourse('candy');
const IN = (x = 0, z = 0, b = 0) => cleanInput({ x, z, b });

function run(b, frames, inp, Cc = C) { for (let k = 0; k < frames; k++) stepBean(b, typeof inp === 'function' ? inp(k, b) : inp, Cc); return b; }

// ---- running
{
  const b = newBean(C, 0, 0);
  run(b, 30, IN(0, 1));
  check(near(b.vz, PHYS.run, 0.01) && b.g === 1, `run: full speed and grounded after 1 s (vz ${b.vz}, g ${b.g})`);
  const b2 = newBean(C, 0, 0);
  run(b2, 10, IN(0, 0));
  check(b2.g === 1 && near(b2.vx, 0, 1e-9) && near(b2.vz, 0, 1e-9), 'stand: no input, no drift');
}
// ---- jumping: apex, airtime, distance
{
  const b = newBean(C, 1, 0);
  run(b, 10, IN());
  let top = b.y, t = 0, left = false;
  const y0 = b.y;
  for (let k = 0; k < 60; k++) {
    stepBean(b, IN(0, 0, k < 2 ? BTN.JUMP : 0), C);
    top = Math.max(top, b.y);
    if (!b.g) { left = true; t += DT; } else if (left) break;
  }
  check(near(top - y0, 1.62, 0.08), `jump apex ${(top - y0).toFixed(3)} m (want ~1.62)`);
  check(near(t, 0.72, 0.07), `jump airtime ${t.toFixed(3)} s (want ~0.72)`);
}
function runningJump(dive) {
  const b = newBean(C, 1, 0);
  run(b, 30, IN(0, 1));
  const z0 = b.z;
  let k = 0, z1 = null, wasAir = false;
  for (; k < 90; k++) {
    let btn = k < 2 ? BTN.JUMP : 0;
    if (dive && k >= 8 && k < 10) btn |= BTN.DIVE;
    stepBean(b, IN(0, 1, btn), C);
    if (!b.g) wasAir = true;
    else if (wasAir) { z1 = b.z; break; }
  }
  return z1 === null ? null : z1 - z0;
}
{
  const d = runningJump(false), dd = runningJump(true);
  check(d !== null && d > 4.6 && d < 5.8, `running jump covers ${d?.toFixed(2)} m (want ~5.2)`);
  check(dd !== null && dd - d > 1.2, `a dive at the apex stretches the jump to ${dd?.toFixed(2)} m (+${(dd - d).toFixed(2)})`);
}
// ---- jump buffer and coyote time
{
  const b = newBean(C, 1, 0);
  run(b, 10, IN());
  run(b, 2, IN(0, 0, BTN.JUMP));
  run(b, 1, IN());
  let k = 0;
  while (!b.g && k < 60) { stepBean(b, IN(), C); k++; if (b.vy < 0 && b.y < 0.25 && !b.g) break; }
  stepBean(b, IN(0, 0, BTN.JUMP), C);    // pressed just before touching down
  let jumped = false;
  for (let j = 0; j < 8; j++) { stepBean(b, IN(), C); if (b.vy > 5) jumped = true; }
  check(jumped, 'jump buffer: a press just before landing jumps on landing');
}
{
  // Run off the side of the start pad (x = 13 is its edge), press jump a tick after leaving it.
  const b = newBean(C, 3, 0);
  let off = -1;
  for (let k = 0; k < 120; k++) { stepBean(b, IN(-1, 0), C); if (!b.g && b.st === ST.RUN && b.vy <= 0) { off = k; break; } }
  stepBean(b, IN(-1, 0, BTN.JUMP), C);
  check(off >= 0 && b.vy > 5, `coyote time: a jump just after running off the edge still jumps (vy ${b.vy})`);
}
// ---- falling out: poof, then the checkpoint
{
  const b = newBean(C, 2, 0);
  let poofAt = -1, back = -1;
  for (let k = 0; k < 300; k++) {
    b.ev = 0;
    stepBean(b, IN(-1, 0), C);
    if ((b.ev & EV.POOF) && poofAt < 0) poofAt = k;
    if (poofAt >= 0 && (b.ev & EV.SPAWN)) { back = k; break; }
  }
  const s = C.spawn(0, 2);
  check(poofAt > 0 && back > poofAt && near((back - poofAt) * DT, PHYS.poof, 0.07), `fall out -> poof -> back after ${((back - poofAt) * DT).toFixed(2)} s`);
  check(near(b.x, s.x, 1e-3) && near(b.z, s.z, 1e-3), 'respawn at the checkpoint grid');
}
// ---- jelly bounce: the finale's middle pad, from the last checkpoint, must put you on the finish tier
{
  const last = C.cps.length - 1;
  const pad = C.prims.filter((p) => p.mat === 'bounce' && Math.abs(p.rest.x) < 0.1).pop();
  const b = newBean(C, 1, 0);
  b.cp = last; b.st = ST.POOF; b.tt = PHYS.poof;     // the respawn path places it at the last checkpoint; only inputs from here
  stepBean(b, IN(), C);
  let peak = 0, boing = false;
  for (let k = 0; k < 150; k++) {
    b.ev = 0;
    stepBean(b, IN(0, 1), C);
    if (b.ev & EV.BOING) boing = true;
    if (boing) peak = Math.max(peak, b.vy);
    if (b.done) break;
  }
  check(boing && near(peak, pad.pow, 0.6), `jelly pad launches at ${peak.toFixed(2)} m/s (pow ${pad.pow})`);
  check(b.done === 1, 'running straight over the finale pad lands you on the finish tier and over the line');
}
// ---- carried by a spinning disc; knocked flat by a sweeper, and up again
{
  const disc = C.prims.find((p) => p.shape === 'cyl' && p.motion?.type === 'spin' && p.r > 4);
  const P = pose(disc, 10);
  const v = velocityAt(disc, P, 10, 1 / 60, P.c[0] + 3, P.c[1] + disc.hh, P.c[2], 99);
  check(near(Math.hypot(v[0], v[2]), Math.abs(disc.motion.w) * 3, 0.05), `a spinning disc's surface moves at w*r (${Math.hypot(v[0], v[2]).toFixed(3)})`);
}
{
  // Stand still in sweeper bowl A until the bar comes round.
  const b = newBean(C, 0, 0);
  for (let k = 0; k < 200 && b.z < 30; k++) stepBean(b, IN((-4 - b.x) * 0.3, 1), C);
  let hit = -1, up = -1;
  for (let k = 0; k < 30 * 12; k++) {
    b.ev = 0;
    stepBean(b, IN(), C);
    if ((b.ev & EV.HIT) && hit < 0) hit = k;
    if (hit >= 0 && b.st === ST.RUN && up < 0 && b.st !== ST.POOF) { up = k; break; }
  }
  check(hit >= 0, 'a bean standing in the sweeper bowl gets hit by the bar');
  check(up > hit && (up - hit) * DT < 3.5, `knocked flat, up again in ${((up - hit) * DT).toFixed(2)} s`);
}
// ---- determinism and the wire
{
  const seq = [];
  const o = { rs: seedOf(9) };
  for (let k = 0; k < 900; k++) seq.push(IN(rand(o) * 2 - 1, rand(o) * 1.4 - 0.2, rand(o) < 0.1 ? BTN.JUMP : rand(o) < 0.03 ? BTN.DIVE : 0));
  const a = newBean(C, 4, 0), b = newBean(C, 4, 0);
  for (const i of seq) stepBean(a, i, C);
  for (const i of seq) stepBean(b, i, C);
  check(JSON.stringify(pack(a)) === JSON.stringify(pack(b)), 'same inputs, same bean');
  // The prediction premise: a bean rebuilt from its wire record steps exactly like the original.
  const c = newBean(C, 4, 0);
  let same = true;
  for (const i of seq) {
    const r = unpack(JSON.parse(JSON.stringify(pack(c))));
    stepBean(c, i, C); stepBean(r, i, C);
    if (JSON.stringify(pack(c)) !== JSON.stringify(pack(r))) { same = false; break; }
  }
  check(same, 'a bean rebuilt from the wire steps identically (prediction replays exactly)');
  const q = quantize({ ...unpack(pack(a)) });
  check(JSON.stringify(pack(q)) === JSON.stringify(pack(a)), 'the state is already at wire precision');
}

// ---- the replay premise on every course, through belts, wind and drop tiles: the pilot runs it, and at
// every tick a bean rebuilt from its wire record must step exactly like the original
for (const id of COURSE_IDS) {
  const Cc = getCourse(id);
  const o = { rs: seedOf(77) }, rnd = () => rand(o);
  const b = newBean(Cc, 2, 0), mem = newBotMem(rnd);
  mem.skill = 0.97;
  let same = true, k = 0, maxZ = 0;
  for (; k < 30 * 200 && !b.done; k++) {
    const i = cleanInput(botInput(b, Cc, mem, rnd));
    const r = unpack(JSON.parse(JSON.stringify(pack(b))));
    stepBean(b, i, Cc); stepBean(r, i, Cc);
    maxZ = Math.max(maxZ, b.z);
    if (JSON.stringify(pack(b)) !== JSON.stringify(pack(r))) { same = false; break; }
  }
  check(same && maxZ > Cc.length * 0.6, `${id}: a bean rebuilt from the wire steps identically all the way down the course (${k} ticks, to z ${maxZ.toFixed(0)})`);
}

// ---- the bean clock keeps time: five minutes of ticks are five minutes (rounding it once lost 0.3 s)
{
  const b = newBean(C, 0, 0);
  for (let k = 0; k < 9000; k++) stepBean(b, IN(), C);
  check(Math.abs(b.bt - 300) < 1e-6, `bean clock after 9000 ticks: ${b.bt} (want 300)`);
}

// ---- the pilot plays every course, and the control must fail
function pilot(Cc, seed, limit = 420) {
  const o = { rs: seedOf(seed) };
  const rnd = () => rand(o);
  const b = newBean(Cc, seed % 12, 0);
  const mem = newBotMem(rnd);
  mem.skill = 0.97;
  let maxCp = 0;
  for (let k = 0; k < limit * 30; k++) {
    stepBean(b, cleanInput(botInput(b, Cc, mem, rnd)), Cc);
    if (!Number.isFinite(b.x + b.y + b.z)) return { done: false, nan: true, cp: maxCp };
    maxCp = Math.max(maxCp, b.cp);
    if (b.done) return { done: true, t: k * DT, cp: maxCp };
  }
  return { done: false, cp: maxCp };
}
const SEEDS = QUICK ? 4 : 12;
for (const id of COURSE_IDS) {
  const Cc = getCourse(id);
  const res = [];
  for (let s = 1; s <= SEEDS; s++) res.push(pilot(Cc, s));
  const done = res.filter((r) => r.done);
  const times = done.map((r) => r.t).sort((a, b) => a - b);
  console.log(`${id}: pilot finished ${done.length}/${SEEDS}, times ${times.map((t) => t.toFixed(0)).join(' ')}`);
  check(!res.some((r) => r.nan), `${id}: no NaN`);
  check(done.length >= Math.ceil(SEEDS * 0.75), `${id}: the pilot finishes at least 3 runs in 4 (${done.length}/${SEEDS})`);
  check(times.length && times[Math.floor(times.length / 2)] > 60, `${id}: the median run is longer than a minute -- a long race (${times[Math.floor(times.length / 2)]?.toFixed(0)} s)`);
}
{
  // CONTROL: candy with the gap after checkpoint 1 widened by 6 m.
  const SHIFT = 6, AT = 83;
  const sh = (z) => (z > AT ? z + SHIFT : z);
  const def = structuredClone({ ...candyDef, pieces: candyDef.pieces.map((p) => { const q = { ...p, z: sh(p.z) }; if (p.motion?.pz !== undefined) q.motion = { ...p.motion, pz: sh(p.motion.pz) }; if (p.motion?.p) q.motion = { ...p.motion, p: [p.motion.p[0], p.motion.p[1], sh(p.motion.p[2])] }; if (p.motion?.pts) q.motion = { ...p.motion, pts: p.motion.pts.map((v) => [v[0], v[1], sh(v[2])]) }; return q; }) });
  def.cps = candyDef.cps.map((c) => ({ ...c, z: sh(c.z), gate: c.gate !== undefined ? sh(c.gate) : undefined }));
  def.path = candyDef.path.map((n) => [n[0], sh(n[1]), ...n.slice(2)]);
  def.finish = { ...candyDef.finish, z: sh(candyDef.finish.z) };
  def.deco = [];
  const Cc = compileCourse(def);
  const res = [];
  for (let s = 1; s <= SEEDS; s++) res.push(pilot(Cc, s, 120));
  const past = res.filter((r) => r.cp >= 2).length;
  console.log(`control (gap after CP1 widened ${SHIFT} m): ${past}/${SEEDS} runs got past it`);
  check(past === 0, `CONTROL: no run may clear a gap wider than jump + dive (${past} did)`);
}

console.log(`${fails ? 'FAILED' : 'ok'}: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
