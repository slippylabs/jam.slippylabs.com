#!/usr/bin/env node
// The stadium, against itself:
//   * fair by construction: every piece has its mirror through the centre spot (half a turn round)
//   * what you see is what you hit: the meshes the game draws (view/primgeo.js), raycast from above,
//     meet the floor where the physics' groundBelow says, to 2 cm, all over the pitch
//   * every kickoff spot is clear: a bean there touches nothing but the floor
//   * no trap: a ball dropped anywhere in the stadium comes to rest within a bean's reach, never wedged
//     up in the air or behind something
// CONTROL: one piece nudged 0.5 m breaks the symmetry; a mesh nudged 0.3 m is caught by the raycast.
//
//   node tools/arena_check.mjs

import * as THREE from '../js/vendor/slipkit/1.15.0/render/three.js';
import { primGeometry, place } from '../js/view/primgeo.js';
import { check, control, done } from './lib.mjs';
import { getArena, ARENA_IDS } from '../js/shared/arenas/index.js';
import { pose, contactSphere } from '../js/shared/geom.js';
import { compileArena } from '../js/shared/arena.js';
import { stadiumDef } from '../js/shared/arenas/stadium.js';
import { newBall, placeBall, stepBall, BST } from '../js/shared/ball.js';
import { PHYS, EV, ST } from '../js/shared/rules.js';
import { newBean, stepBean, NO_INPUT } from '../js/shared/physics.js';
import { createRoom } from '../js/shared/room.js';

console.log('arena_check');
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const angle = (a) => { const t = ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); return t > Math.PI ? t - 2 * Math.PI : t; };

// Every arena: the stadium and Hammer Time (v1.3).
for (const ARENA of ARENA_IDS) {
const A = getArena(ARENA);
console.log(` ${A.name}`);
// ---- symmetry
function unmatched(C) {
  let bad = 0;
  for (const p of C.prims) {
    const r = p.rest;
    const q = C.prims.find((o) => o.shape === p.shape && near(o.rest.x, -r.x) && near(o.rest.z, -r.z) && near(o.rest.y, r.y)
      && near(o.hx ?? o.r, p.hx ?? p.r) && near(o.hy ?? o.hh ?? 0, p.hy ?? p.hh ?? 0) && near(o.hz ?? 0, p.hz ?? 0)
      && (p.shape !== 'box' || near(Math.abs(angle(o.rest.yaw - r.yaw - Math.PI)), 0, 1e-6) || near(Math.abs(angle(o.rest.yaw - r.yaw)), Math.PI, 1e-6))
      && near(o.rest.roll, r.roll) && near(o.rest.pitch, r.pitch) && o.mat === p.mat && (o.motion?.w ?? 0) === (p.motion?.w ?? 0));
    if (!q) bad++;
  }
  return bad;
}
check(unmatched(A) === 0, 'every piece has its mirror image through the centre spot', `${A.prims.length} pieces`);
check(A.hoops[0].z === -A.hoops[1].z && A.hoops[0].team !== A.hoops[1].team, 'the two hoops mirror each other');
{
  const d = stadiumDef(); const i = d.pieces.findIndex((p) => p.tag === 'dome');
  d.pieces[i] = { ...d.pieces[i], x: d.pieces[i].x + 0.5 };
  control(unmatched(compileArena(d)) > 0, 'one dome nudged 0.5 m');
}

// ---- meshes vs physics
function meshGap(C, nudge = 0) {
  const scene = new THREE.Scene();
  const meshes = [];
  for (const p of C.prims) {
    // (Hazards -- Hammer Time's hammer -- are not floor: groundBelow skips them by design.)
    if (p.hidden || p.ghost || p.only === 'ball' || p.mat === 'hazard') continue;
    const m = new THREE.Mesh(primGeometry(p, false), new THREE.MeshBasicMaterial());
    place(m, pose(p, 0));
    if (nudge && p.tag === 'walk') m.position.y += nudge;
    m.updateMatrixWorld(true);
    scene.add(m); meshes.push(m);
  }
  const ray = new THREE.Raycaster(); const down = new THREE.Vector3(0, -1, 0);
  let worst = 0;
  for (let x = -12.87; x <= 13; x += 0.5) for (let z = -26.37; z <= 26.5; z += 0.5) {   // (off the pieces' exact edges)
    ray.set(new THREE.Vector3(x, 15.5, z), down);
    const hit = ray.intersectObjects(meshes, false)[0];
    const g = C.groundBelow(x, 15.5, z, 0, 30);
    if (!hit || !g || g.prim.hidden) continue;       // (the statues' colliders are drawn by view/crowd.js)
    // A disc is drawn as a polygon: the sliver between it and the true circle is faceting, not a fault.
    const P = g.prim;
    if (P.shape === 'cyl') {
      const n = Math.max(16, Math.round(P.r * 10)), rr = Math.hypot(x - pose(P, 0).c[0], z - pose(P, 0).c[2]);
      if (rr > P.r * Math.cos(Math.PI / n) - 0.005) continue;
    }
    const e = Math.abs(hit.point.y - g.y) * Math.abs(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y);
    if (e > worst) { worst = e; meshGap.at = `${x},${z} mesh ${hit.point.y.toFixed(2)} physics ${g.y.toFixed(2)} (${g.prim.tag})`; }
  }
  return worst;
}
{
  // The bleachers rise from the grass to the 1.2 m terrace, never above it.
  let worst = 0;
  for (const x of [-11.9, -10.1, 10.1, 11.9]) for (let z = -20.5; z <= 20.5; z += 1) worst = Math.max(worst, A.groundBelow(x, 10, z, 0).y);
  check(worst <= 1.21, 'the bleachers never rise above the terrace', worst.toFixed(2));
}
const gap = meshGap(A);
check(gap < 0.02, 'the drawn stadium meets the floor where the physics does (raycast vs groundBelow)', `worst ${(gap * 100).toFixed(2)} cm at ${meshGap.at}`);
control(meshGap(A, 0.3) > 0.2, 'a walkway mesh drawn 0.3 m high');

// ---- kickoff spots
{
  const out = { nx: 0, ny: 0, nz: 0, pen: 0, px: 0, py: 0, pz: 0 };
  let bad = 0;
  for (const t of [0, 1]) for (let k = 0; k < 3; k++) {
    const s = A.kick(t, k);
    const g = A.groundBelow(s.x, 3, s.z, 0);
    for (const p of A.near(s.z, 2)) {
      if (g && p === g.prim) continue;
      for (const sy of [PHYS.R + 0.06, PHYS.H - PHYS.R]) if (contactSphere(p, pose(p, 0), s.x, (g?.y ?? 0) + sy, s.z, PHYS.R + 0.05, out)) bad++;
    }
    if (!g || Math.abs(g.y) > 0.01) bad++;
  }
  check(bad === 0, 'all six kickoff spots are on bare floor, clear of everything', bad);
}

// ---- traps
{
  let wedged = 0, high = 0, n = 0;
  const where = [];
  for (let x = -13; x <= 13; x += 1) for (let z = -26.5; z <= 26.5; z += 1) {
    const B = placeBall(newBall(), x, 12, z, 0, BST.LOOSE);
    B.vx = Math.sin(x * 7 + z) * 2; B.vz = Math.cos(x * 3 - z) * 2;
    for (let k = 0; k < 30 * 12; k++) stepBall(B, A);
    n++;
    const sp = Math.hypot(B.vx, B.vy, B.vz);
    // (Wedged = held up off the floor out of reach; one lodged at floor level in a corner is still grabbable.)
    if (sp < 0.25 && !B.g && B.y - (A.groundBelow(B.x, B.y, B.z, 0)?.y ?? 0) > 0.8) { wedged++; where.push(`${x},${z}->${B.x.toFixed(1)},${B.y.toFixed(1)},${B.z.toFixed(1)}`); }
    else if (sp < 0.25 && B.y - (A.groundBelow(B.x, B.y - 0.2, B.z, 0)?.y ?? 0) > 2.2) { high++; where.push(`high ${x},${z}->${B.x.toFixed(1)},${B.y.toFixed(1)},${B.z.toFixed(1)}`); }
  }
  check(wedged === 0, 'a ball dropped anywhere never wedges up in the air', `${wedged}/${n} ${where.slice(0, 3).join(' ')}`);
  check(high === 0, 'and never comes to rest out of reach', `${high}/${n} ${where.filter((w) => w.startsWith('high')).slice(0, 3).join(' ')}`);
}
}
// ---- Hammer Time's hammer: it knocks a bean standing in its path flat, and bats a ball; bot matches on it end.
{
  const H = getArena('hammers');
  const knocked = (C) => {
    const b = newBean(C, 0, 0, 0); Object.assign(b, { x: 3.6, y: 0.05, z: -14, f: 0, g: 0 });
    let hit = false;
    for (let k = 0; k < 30 * 7; k++) { stepBean(b, NO_INPUT, C); if (b.ev & EV.HIT) hit = true; b.ev = 0; }
    return hit;
  };
  check(knocked(H), 'Hammer Time: a bean standing in the hammer\'s path is knocked flat within a turn');
  const d = stadiumDef({ hammers: true }); d.pieces = d.pieces.map((p) => (p.tag === 'hammer' ? { ...p, motion: { ...p.motion, w: 0.2 } } : p));
  control(!knocked(compileArena(d)), 'a hammer turning too slowly to hurt');
  // A ball resting in the head's path is batted away (the arm sweeps above a ball on the grass: only the head is low).
  // (A quarter turn ahead of the head -- at t = 0 the head itself is at (4, -14).)
  const B = placeBall(newBall(), 0, 0.4, -18, 0, BST.LOOSE);
  let far = 0;
  for (let k = 0; k < 30 * 7; k++) { stepBall(B, H); far = Math.max(far, Math.hypot(B.x, B.z + 18)); }
  check(far > 3, 'and bats a ball out of its way', far.toFixed(1));
  // Bot matches there end, with baskets.
  let ends = 0, goals = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const room = createRoom({ seed, fast: true });
    room.join('h', 'H'); room.command(0, { c: 'arena', id: 'hammers' }); room.command(0, { c: 'start' }); room.leave(0); room.r.match.hadHuman = false;
    for (let t = 0; t < 30 * 600 && room.phase !== 'lobby'; t++) { room.step(); for (const e of room.drainEvents()) if (e.ev === 'goal') goals++; }
    if (room.phase === 'lobby' && room.r.results) ends++;
  }
  check(ends === 4 && goals >= 8, 'bot matches in Hammer Time all end, with baskets', `${ends}/4, ${goals} baskets`);
}
done('arena_check');
