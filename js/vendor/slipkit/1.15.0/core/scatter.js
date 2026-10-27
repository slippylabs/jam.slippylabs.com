// Scatter: seeded placement of trees, rocks, bushes, grass and crates onto
// whatever is below -- terrain, ramps, roofs.
//
// Poisson-disc sampling (Bridson) gives even spacing with no two instances
// closer than minDist, which is what separates a forest from a grid or from
// clumps. Each candidate is dropped onto the scene with raycast.dropY, so an
// instance sits on the surface the player sees, then filtered by slope and
// height. Everything is deterministic from the seed.

import { mulberry32 } from './rng.js';
import { dropY, raycast } from './raycast.js';
import { qaxis, qmul, qrot, add } from './vec.js';

export const SCATTER_KINDS = ['tree', 'pine', 'rock', 'bush', 'grass', 'crate'];

/** Bridson's algorithm in a w x d rectangle centred on the origin. */
export function poissonDisc(w, d, minDist, maxCount, rnd, tries = 24) {
  const cell = minDist / Math.SQRT2;
  const gw = Math.ceil(w / cell), gd = Math.ceil(d / cell);
  const grid = new Int32Array(gw * gd).fill(-1);
  const pts = [], active = [];
  const put = (x, z) => {
    pts.push([x, z]); active.push(pts.length - 1);
    grid[Math.floor((z + d / 2) / cell) * gw + Math.floor((x + w / 2) / cell)] = pts.length - 1;
  };
  put((rnd() - 0.5) * w, (rnd() - 0.5) * d);
  while (active.length && pts.length < maxCount) {
    const ai = Math.floor(rnd() * active.length);
    const [px, pz] = pts[active[ai]];
    let placed = false;
    for (let k = 0; k < tries; k++) {
      const a = rnd() * Math.PI * 2, r = minDist * (1 + rnd());
      const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
      if (x < -w / 2 || x >= w / 2 || z < -d / 2 || z >= d / 2) continue;
      const gx = Math.floor((x + w / 2) / cell), gz = Math.floor((z + d / 2) / cell);
      let ok = true;
      for (let i = Math.max(0, gx - 2); i <= Math.min(gw - 1, gx + 2) && ok; i++) {
        for (let j = Math.max(0, gz - 2); j <= Math.min(gd - 1, gz + 2) && ok; j++) {
          const q = grid[j * gw + i];
          if (q >= 0 && Math.hypot(pts[q][0] - x, pts[q][1] - z) < minDist) ok = false;
        }
      }
      if (ok) { put(x, z); placed = true; break; }
    }
    if (!placed) active.splice(ai, 1);
  }
  return pts;
}

/**
 * Instances for a scatter object: [{ p, q, s }] in world space.
 * `world` is the scatter object's world transform; its area is in its local XZ.
 */
export function placeScatter(compiled, world, params, selfId) {
  const rnd = mulberry32((params.seed * 2654435761) >>> 0);
  const pts = poissonDisc(params.area[0], params.area[1], params.minDist, params.count * 3, rnd);
  const cosMax = Math.cos((params.slopeMax * Math.PI) / 180);
  const out = [];
  const filter = (prim) => prim.instanceOf === undefined && prim.id !== selfId && prim.physics.role !== 'dynamic';
  // Terrain only (the default when there is terrain) rejects a point whose
  // first surface is anything else -- a roof, a crate -- rather than looking
  // past it. Without this, the open world grew bushes on its roofs.
  const typeOf = new Map(compiled.prims.map((p) => [p.id, p.type]));
  const hasTerrain = compiled.prims.some((p) => p.type === 'terrain');
  const terrainOnly = params.surface === 'terrain' || (params.surface !== 'any' && hasTerrain);
  // Keep off roads, with room for a trunk beside the kerb (grass may grow to
  // the edge). Judged on the road's real footprint -- rays onto its own
  // triangles at the point and on a ring around it -- because the outside of
  // a mitred bend reaches further than half the width from the centreline.
  const clear = { tree: 0.8, pine: 0.8, rock: 0.8, crate: 0.8, bush: 0.3, grass: 0 }[params.kind] ?? 0.6;
  const roads = compiled.prims.filter((p) => p.type === 'road');
  const ring = [[0, 0], ...Array.from({ length: clear > 0 ? 8 : 0 }, (_, k) => [Math.cos((k * Math.PI) / 4) * clear, Math.sin((k * Math.PI) / 4) * clear])];
  const nearRoad = (x, z) => roads.some((r) => {
    const A = r.aabb;
    if (x < A.min[0] - clear || x > A.max[0] + clear || z < A.min[2] - clear || z > A.max[2] + clear) return false;
    return ring.some(([dx, dz]) => raycast(compiled, [x + dx, A.max[1] + 1, z + dz], [0, -1, 0], { filter: (p) => p === r }));
  });
  for (const [lx, lz] of pts) {
    if (out.length >= params.count) break;
    const wp = add(world.p, qrot(world.q, [lx, 0, lz]));
    const g = dropY(compiled, wp[0], wp[2], { filter });
    if (!g) continue;
    if (terrainOnly && typeOf.get(g.id) !== 'terrain') continue;
    if (typeOf.get(g.id) === 'road' || (roads.length && nearRoad(wp[0], wp[2]))) continue;
    if (g.normal[1] < cosMax) continue;
    const rel = g.y - world.p[1];
    if (rel < params.heightMin || rel > params.heightMax) continue;
    const yaw = rnd() * Math.PI * 2;
    const s = params.scaleMin + rnd() * (params.scaleMax - params.scaleMin);
    // Grass and bushes lean with the ground; trees grow straight up.
    let q = qaxis([0, 1, 0], yaw);
    if (params.kind === 'grass' || params.kind === 'bush' || params.kind === 'rock') {
      const n = g.normal, up = [0, 1, 0];
      const axis = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
      const ang = Math.acos(Math.max(-1, Math.min(1, n[1])));
      if (ang > 1e-4) q = qmul(qaxis(axis, ang), q);
    }
    // Sink a little so the base never floats over a slope.
    const sink = params.kind === 'rock' ? 0.15 * s : params.kind === 'crate' ? 0 : 0.05 * s;
    out.push({ p: [wp[0], g.y - sink, wp[2]], q, s, ground: g.y, on: g.id });
  }
  return out;
}

/** The collider for one instance, or null. Trees collide at the trunk only. */
export function instanceShape(kind, s) {
  switch (kind) {
    case 'tree': return { shape: { kind: 'cylinder', r: 0.14 * s, halfH: 0.8 * s }, offset: [0, 0.8 * s, 0] };
    case 'pine': return { shape: { kind: 'cylinder', r: 0.16 * s, halfH: 1.0 * s }, offset: [0, 1.0 * s, 0] };
    case 'rock': return { shape: { kind: 'ball', r: 0.5 * s }, offset: [0, 0.35 * s, 0] };
    case 'crate': return { shape: { kind: 'box', half: [0.5 * s, 0.5 * s, 0.5 * s] }, offset: [0, 0.5 * s, 0] };
    default: return null;    // grass and bushes: walk through them
  }
}
