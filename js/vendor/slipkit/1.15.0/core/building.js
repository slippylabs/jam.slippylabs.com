// Parametric buildings, made of ORDINARY scene objects -- boxes, ramps, stairs
// -- so the audit, the mesh/collider check and physics cover them with no
// special case. Output is a group and its children, in the group's frame:
// origin at ground level in the middle of the footprint, front door facing -Z.
//
// Every piece is laid out so no two faces share a plane facing the same way
// over any area (the audit's z-fight check runs on every generated building
// in tools/building.mjs), and the door is sized for the default character --
// which that oracle proves by walking one through it.

import { mulberry32 } from './rng.js';

export const BUILDING_DEFAULTS = {
  width: 8, depth: 9, floors: 2, floorHeight: 3, wall: 0.25,
  doorWidth: 1.4, doorHeight: 2.4, windowWidth: 1.1, windowHeight: 1.2, sill: 1.0, windowsPerSide: 2,
  roof: 'gable', roofHeight: 2.2, overhang: 0.35, stairs: true, foundation: 0.4, glass: true, seed: 1,
  palette: { wall: '#e6dccb', trim: '#8a6d52', roof: '#7a3b2e', floor: '#a0703f', base: '#8f8b83' },
};

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizeBuilding(p = {}) {
  const D = BUILDING_DEFAULTS, pal = p.palette || {};
  const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
  const out = {
    width: num(p.width, D.width, 3, 60), depth: num(p.depth, D.depth, 3, 60),
    floors: Math.round(num(p.floors, D.floors, 1, 12)), floorHeight: num(p.floorHeight, D.floorHeight, 2.4, 8),
    wall: num(p.wall, D.wall, 0.1, 1),
    doorWidth: num(p.doorWidth, D.doorWidth, 0.9, 4), doorHeight: num(p.doorHeight, D.doorHeight, 2, 6),
    windowWidth: num(p.windowWidth, D.windowWidth, 0.3, 4), windowHeight: num(p.windowHeight, D.windowHeight, 0.3, 4),
    sill: num(p.sill, D.sill, 0.2, 3), windowsPerSide: Math.round(num(p.windowsPerSide, D.windowsPerSide, 0, 12)),
    roof: ['gable', 'flat'].includes(p.roof) ? p.roof : D.roof, roofHeight: num(p.roofHeight, D.roofHeight, 0.3, 10),
    overhang: num(p.overhang, D.overhang, 0, 2), stairs: typeof p.stairs === 'boolean' ? p.stairs : D.stairs,
    foundation: num(p.foundation, D.foundation, 0.05, 10), glass: typeof p.glass === 'boolean' ? p.glass : D.glass,
    seed: Math.round(num(p.seed, D.seed, 0, 2 ** 31)),
    palette: { wall: hex(pal.wall, D.palette.wall), trim: hex(pal.trim, D.palette.trim), roof: hex(pal.roof, D.palette.roof), floor: hex(pal.floor, D.palette.floor), base: hex(pal.base, D.palette.base) },
  };
  // Keep openings inside their walls, and the door under the ceiling.
  out.doorHeight = Math.min(out.doorHeight, out.floorHeight - 0.3);
  out.windowHeight = Math.min(out.windowHeight, out.floorHeight - out.sill - 0.25);
  out.doorWidth = Math.min(out.doorWidth, out.width - 2 * out.wall - 0.6);
  return out;
}

/** The stair run that keeps every step at or under 20 cm rise and 28 cm tread. */
export function stairLayout(b) {
  const steps = Math.ceil(b.floorHeight / 0.2);
  return { steps, run: steps * 0.28, width: 1.2 };
}

/**
 * Split a wall of length L (along its own axis, from 0) and height H into
 * boxes around rectangular openings [{a, b, y0, y1}] (a..b along the wall).
 * Returns [{a, b, y0, y1}] solid pieces. Openings must not overlap.
 */
export function wallPieces(L, H, openings) {
  const ops = openings.filter((o) => o.b > o.a && o.y1 > o.y0).sort((x, y) => x.a - y.a);
  const out = [];
  let cur = 0;
  for (const o of ops) {
    if (o.a > cur + 1e-6) out.push({ a: cur, b: o.a, y0: 0, y1: H });
    if (o.y0 > 1e-6) out.push({ a: o.a, b: o.b, y0: 0, y1: o.y0 });
    if (o.y1 < H - 1e-6) out.push({ a: o.a, b: o.b, y0: o.y1, y1: H });
    cur = o.b;
  }
  if (cur < L - 1e-6) out.push({ a: cur, b: L, y0: 0, y1: H });
  return out;
}

/** Evenly spaced window openings on a wall of length L, skipping a [ka, kb] keep-out (the door). */
function windowOpenings(b, L, count, keep = null) {
  const out = [];
  if (!count) return out;
  const gap = L / (count + 1);
  for (let i = 1; i <= count; i++) {
    const c = gap * i;
    const a = c - b.windowWidth / 2, bb = c + b.windowWidth / 2;
    if (a < b.wall + 0.15 || bb > L - b.wall - 0.15) continue;
    if (keep && bb > keep[0] - 0.3 && a < keep[1] + 0.3) continue;
    out.push({ a, b: bb, y0: b.sill, y1: b.sill + b.windowHeight });
  }
  return out;
}

/**
 * The objects of one building. `gid` is the group's id; child ids are
 * `${gid}_<part>`. The group itself carries `at` (position) and `yaw`.
 */
export function generateBuilding(params, { gid = 'bldg', name = 'Building', at = [0, 0, 0], yaw = 0 } = {}) {
  const b = normalizeBuilding(params);
  const { width: W, depth: D, wall: t, floorHeight: FH, floors: F, palette: pal } = b;
  const objs = [{ id: gid, name, type: 'group', position: at.slice(), rotation: [0, yaw, 0], params: {} }];
  let n = 0;
  const add = (type, part, position, params, material, extra = {}) =>
    objs.push({ id: `${gid}_${part}${n++}`, name: `${name} ${part}`, type, parent: gid, position, params, material, ...extra });
  const box = (part, c, size, mat, extra) => add('box', part, c, { size }, mat, extra);
  const wallMat = { preset: 'plaster', color: pal.wall };

  // Foundation: 5 cm proud of the ground and 5 cm wider than the walls. Flush
  // with the ground, its top face and the ground's share a plane over the whole
  // interior -- the audit caught exactly that flickering floor. Flush with the
  // walls, its sides would do the same to theirs.
  const FOUND_UP = 0.05, FOUND_OUT = 0.05;
  box('foundation', [0, (FOUND_UP - b.foundation) / 2, 0], [W + 2 * FOUND_OUT, b.foundation + FOUND_UP, D + 2 * FOUND_OUT], { preset: 'concrete', color: pal.base });

  const stair = stairLayout(b);
  const hasStairs = b.stairs && F > 1 && D - 2 * t > stair.run + 1.2 && W - 2 * t > stair.width + 1.4;
  const stairX = W / 2 - t - stair.width / 2;
  const stairZ0 = -D / 2 + t + 0.6;                        // the flight starts here and climbs toward +Z

  for (let f = 0; f < F; f++) {
    const y = f * FH;
    // Front (-Z) and back (+Z) walls span the full width; the side walls fit between them.
    const frontOpen = windowOpenings(b, W, b.windowsPerSide + (f === 0 ? 1 : 0), f === 0 ? [W / 2 - b.doorWidth / 2, W / 2 + b.doorWidth / 2] : null);
    if (f === 0) frontOpen.push({ a: W / 2 - b.doorWidth / 2, b: W / 2 + b.doorWidth / 2, y0: 0, y1: b.doorHeight });
    const walls = [
      { part: 'front', L: W, open: frontOpen, place: (a, bb) => [-W / 2 + (a + bb) / 2, -D / 2 + t / 2], size: (len) => [len, t] },
      { part: 'back', L: W, open: windowOpenings(b, W, b.windowsPerSide), place: (a, bb) => [-W / 2 + (a + bb) / 2, D / 2 - t / 2], size: (len) => [len, t] },
      { part: 'left', L: D - 2 * t, open: windowOpenings(b, D - 2 * t, b.windowsPerSide), place: (a, bb) => [-W / 2 + t / 2, -D / 2 + t + (a + bb) / 2], size: (len) => [t, len] },
      // The stair wall keeps its windows clear of the flight.
      { part: 'right', L: D - 2 * t, open: hasStairs ? [] : windowOpenings(b, D - 2 * t, b.windowsPerSide), place: (a, bb) => [W / 2 - t / 2, -D / 2 + t + (a + bb) / 2], size: (len) => [t, len] },
    ];
    for (const w of walls) {
      for (const pc of wallPieces(w.L, FH, w.open)) {
        const [cx, cz] = w.place(pc.a, pc.b);
        const [sx, sz] = w.size(pc.b - pc.a);
        box(w.part, [cx, y + (pc.y0 + pc.y1) / 2, cz], [sx, pc.y1 - pc.y0, sz], wallMat);
      }
      if (b.glass) {
        for (const o of w.open) {
          if (o.y0 === 0) continue;                          // the door has no glass
          const [cx, cz] = w.place(o.a, o.b);
          const [sx, sz] = w.size(o.b - o.a);
          box('glass', [cx, y + (o.y0 + o.y1) / 2, cz], [sx === t ? 0.03 : sx, o.y1 - o.y0, sz === t ? 0.03 : sz], { preset: 'glass' }, { castShadow: false });
        }
      }
    }
    // The floor above this storey (not over the top one), with a hole over the stairs.
    if (f < F - 1) {
      const top = y + FH, th = 0.2;
      const x0 = -W / 2 + t, x1 = W / 2 - t, z0 = -D / 2 + t, z1 = D / 2 - t;
      const slab = (ax, bx, az, bz) => { if (bx - ax > 1e-3 && bz - az > 1e-3) box('floor', [(ax + bx) / 2, top - th / 2, (az + bz) / 2], [bx - ax, th, bz - az], { preset: 'wood', color: pal.floor }); };
      if (hasStairs) {
        const hx0 = stairX - stair.width / 2, hz1 = stairZ0 + stair.run;
        slab(x0, hx0, z0, z1);              // everything left of the hole
        slab(hx0, x1, hz1, z1);             // behind the hole
        slab(hx0, x1, z0, stairZ0);         // in front of it
      } else slab(x0, x1, z0, z1);
      if (hasStairs) add('stairs', 'stairs', [stairX, y + FH / 2, stairZ0 + stair.run / 2], { width: stair.width, rise: FH, run: stair.run, steps: stair.steps }, { preset: 'concrete', color: pal.base });
    }
  }

  // Roof.
  const topY = F * FH, o = b.overhang;
  if (b.roof === 'flat') {
    box('roof', [0, topY + 0.15, 0], [W + 2 * o, 0.3, D + 2 * o], { preset: 'roof', color: pal.roof });
  } else {
    // Two wedges meeting at a ridge along X; their vertical backs touch at z = 0.
    const h = b.roofHeight, half = D / 2 + o;
    add('ramp', 'roof', [0, topY + h / 2, -half / 2], { size: [W + 2 * o, h, half] }, { preset: 'roof', color: pal.roof });
    add('ramp', 'roof', [0, topY + h / 2, half / 2], { size: [W + 2 * o, h, half] }, { preset: 'roof', color: pal.roof }, { rotation: [0, 180, 0] });
  }
  return objs;
}

/** A few seeded variations, for a street. */
export function randomBuilding(seed) {
  const r = mulberry32(seed);
  const walls = ['#e6dccb', '#d9c6a5', '#c9d3d8', '#e8d0c0', '#bfae9a', '#a45a44'];
  const roofs = ['#7a3b2e', '#4a4f55', '#6e5a3a', '#355a4a'];
  return normalizeBuilding({
    width: 6 + Math.floor(r() * 6), depth: 8 + Math.floor(r() * 5), floors: 1 + Math.floor(r() * 3),
    roof: r() < 0.7 ? 'gable' : 'flat', windowsPerSide: 1 + Math.floor(r() * 3), seed,
    palette: { wall: walls[Math.floor(r() * walls.length)], roof: roofs[Math.floor(r() * roofs.length)] },
  });
}
