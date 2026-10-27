// Where the follow camera may sit: from the bean it looks over (`from`) toward where it would like to be
// (`to`), the furthest point a small sphere gets without touching the stadium -- the alcove's curved wall,
// the end walls, the stands' fronts, the backboard, a statue, the corner slopes. Before v1.3.1 the camera
// was only clamped to the outer walls, so it sat behind the alcove wall and looked through it (play test).
// Pure (geom.js only), so tools/camera_check.mjs runs it in node against the real arena.

import { pose, contactSphere } from '../shared/geom.js';

const hit = { nx: 0, ny: 0, nz: 0, pen: 0, px: 0, py: 0, pz: 0 };

/** The fraction (0..1) of the way from `from` to `to` the camera can go; `r` is its clearance. */
export function camReach(C, from, to, r = 0.35, t = 0) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const L = Math.hypot(dx, dy, dz);
  if (L < 1e-6) return 1;
  const steps = Math.ceil(L / 0.3);
  const zs = [from[2], to[2]];
  // Every solid piece near the segment, static or not, except the ball-only rim, plus the invisible glass and
  // roof (they mark where the stadium ends).
  const prims = C.near((zs[0] + zs[1]) / 2, Math.abs(zs[1] - zs[0]) / 2 + 2).filter((p) => p.only !== 'ball' && !p.moving);
  let ok = 0;
  for (let k = 1; k <= steps; k++) {
    const u = k / steps, x = from[0] + dx * u, y = from[1] + dy * u, z = from[2] + dz * u;
    let blocked = y < 0.15;
    // (Static pieces: their pose never changes, so it is worked out once.)
    for (const p of prims) { if (blocked) break; if (contactSphere(p, p.restPose || (p.restPose = pose(p, t)), x, y, z, r, hit)) blocked = true; }
    if (blocked) break;
    ok = u;
  }
  return ok;
}
