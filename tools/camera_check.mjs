#!/usr/bin/env node
// The follow camera never ends up inside or behind the stadium (view/camcast.js): from beans all over both
// arenas, looking every way, the point the camera settles on is clear of every solid piece and on the bean's
// side of it. CONTROL: the v1.3.0 rule (only the outer-walls clamp) puts cameras behind the alcove wall.
//
//   node tools/camera_check.mjs

import { check, control, done } from './lib.mjs';
import { getArena, ARENA_IDS } from '../js/shared/arenas/index.js';
import { camReach } from '../js/view/camcast.js';
import { pose, contactSphere } from '../js/shared/geom.js';

console.log('camera_check');
const hit = {};
const inside = (C, x, y, z) => C.solid.some((p) => p.only !== 'ball' && !p.moving && contactSphere(p, pose(p, 0), x, y, z, 0.2, hit));
/** Is the straight line from the bean's eye to the camera clear (nothing between them)? */
function lineClear(C, a, b) {
  for (let k = 1; k < 40; k++) { const u = k / 40; if (inside(C, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u)) return false; }
  return true;
}
for (const id of ARENA_IDS) {
  const C = getArena(id);
  let bad = 0, n = 0, oldBad = 0;
  for (let x = -12; x <= 12; x += 3) for (let z = -25; z <= 25; z += 2.5) {
    const g = C.groundBelow(x, 8, z, 0);
    if (!g || g.y > 3) continue;
    const eye = [x, g.y + 1.3, z];
    if (inside(C, ...eye)) continue;
    for (let a = 0; a < 8; a++) {
      const yaw = (a / 8) * Math.PI * 2, d = 8.5, el = 0.32;
      const want = [eye[0] - Math.sin(yaw) * d * Math.cos(el), eye[1] + d * Math.sin(el) + 0.6, eye[2] - Math.cos(yaw) * d * Math.cos(el)];
      const u = camReach(C, eye, want);
      const cam = [eye[0] + (want[0] - eye[0]) * u, eye[1] + (want[1] - eye[1]) * u, eye[2] + (want[2] - eye[2]) * u];
      n++;
      if (inside(C, ...cam) || !lineClear(C, eye, cam)) bad++;
      // The old rule: pull in only until inside the outer walls.
      let dd = d;
      for (let i = 0; i < 6; i++) { const px = eye[0] - Math.sin(yaw) * dd * Math.cos(el), pz = eye[2] - Math.cos(yaw) * dd * Math.cos(el); if (Math.abs(px) <= C.bounds.x - 0.5 && Math.abs(pz) <= C.bounds.z - 0.5) break; dd *= 0.82; }
      const old = [eye[0] - Math.sin(yaw) * dd * Math.cos(el), eye[1] + dd * Math.sin(el) + 0.6, eye[2] - Math.cos(yaw) * dd * Math.cos(el)];
      if (inside(C, ...old) || !lineClear(C, eye, old)) oldBad++;
    }
  }
  check(bad === 0, `${C.name}: from ${n} spots and directions the camera is never inside or behind a wall`, `${bad}`);
  control(oldBad > 0, `${C.name}: the old outer-walls clamp (${oldBad} cameras behind walls)`);
}
done('camera_check');
