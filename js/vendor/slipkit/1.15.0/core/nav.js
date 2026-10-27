// Navigation: bake a walkable grid from the scene, then A* across it.
//
// 2.5D: each cell holds the TOP surface a straight-down ray finds (raycast.js,
// the same triangles the renderer draws). A cell is walkable if that surface is
// no steeper than the character's maxSlope and has headroom for its height.
// Two neighbours connect only if the step between them is within stepHeight --
// so a roof is an island, not a shortcut -- and walkable cells within the
// agent's radius of an obstacle are removed, so paths keep a body's width off
// walls. Interiors under a roof are not baked; that is the price of 2.5D.
//
// The promise tools/nav.mjs holds it to: the real character controller,
// steering at each waypoint in turn, walks every path it returns.

import { dropY, raycast } from './raycast.js';

export const NAV_FORMAT = 'slipstudio.nav';

export const NAV_DEFAULTS = { cell: 0.5, agentRadius: 0.35, agentHeight: 1.8, maxSlope: 45, stepHeight: 0.35 };

export function bakeNav(compiled, opts = {}) {
  const o = { ...NAV_DEFAULTS, ...opts };
  const B = opts.bounds || compiled.bounds;
  const w = Math.max(1, Math.ceil((B.max[0] - B.min[0]) / o.cell)), d = Math.max(1, Math.ceil((B.max[2] - B.min[2]) / o.cell));
  const origin = [B.min[0], B.min[2]];
  const heights = new Float32Array(w * d).fill(NaN);
  const open = new Uint8Array(w * d);
  const cosMax = Math.cos((o.maxSlope * Math.PI) / 180);
  const solid = (prim) => prim.physics.role !== 'none' && prim.physics.role !== 'dynamic' && (prim.render !== false || prim.collider);
  const top = B.max[1] + 5;
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
    const x = origin[0] + (i + 0.5) * o.cell, z = origin[1] + (j + 0.5) * o.cell;
    const g = dropY(compiled, x, z, { fromY: top, filter: solid });
    if (!g) continue;
    heights[i * d + j] = g.y;
    if (g.normal[1] < cosMax) continue;
    const up = raycast(compiled, [x, g.y + 0.05, z], [0, 1, 0], { maxT: o.agentHeight, filter: solid });
    if (up) continue;
    open[i * d + j] = 1;
  }
  // Keep a body's radius off anything blocked: an obstacle is a cell that is
  // not open, or whose height jumps by more than a step from its neighbour.
  const r = Math.ceil(o.agentRadius / o.cell - 1e-9);
  const walk = open.slice();
  const blocked = (i, j) => i < 0 || j < 0 || i >= w || j >= d || !open[i * d + j];
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
    if (!open[i * d + j]) continue;
    const h = heights[i * d + j];
    outer: for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      if ((a * a + b * b) * o.cell * o.cell > (o.agentRadius + o.cell * 0.5) ** 2) continue;
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= w || jj >= d) continue;       // the edge of the baked area is not a wall
      if (blocked(ii, jj) || Math.abs(heights[ii * d + jj] - h) > o.stepHeight * (1 + Math.max(Math.abs(a), Math.abs(b)))) { walk[i * d + j] = 0; break outer; }
    }
  }
  return { format: NAV_FORMAT, version: 1, origin, cell: o.cell, w, d, heights, walk, opts: o };
}

export function cellOf(nav, x, z) {
  const i = Math.floor((x - nav.origin[0]) / nav.cell), j = Math.floor((z - nav.origin[1]) / nav.cell);
  return i >= 0 && j >= 0 && i < nav.w && j < nav.d ? [i, j] : null;
}
export const cellCentre = (nav, i, j) => [nav.origin[0] + (i + 0.5) * nav.cell, nav.heights[i * nav.d + j], nav.origin[1] + (j + 0.5) * nav.cell];

/** Can a walker step from cell (i, j) to its neighbour (i+a, j+b)? */
export function linked(nav, i, j, a, b) {
  const { w, d, walk, heights, opts } = nav;
  const ii = i + a, jj = j + b;
  if (ii < 0 || jj < 0 || ii >= w || jj >= d || !walk[ii * d + jj]) return false;
  if (Math.abs(heights[ii * d + jj] - heights[i * d + j]) > opts.stepHeight) return false;
  // A diagonal may not cut a corner.
  if (a && b && (!walk[(i + a) * d + j] || !walk[i * d + j + b])) return false;
  return true;
}

/** Nearest walkable cell to a point (spiral search). */
export function nearestWalkable(nav, x, z, maxRing = 12) {
  const c = cellOf(nav, x, z) || [Math.max(0, Math.min(nav.w - 1, Math.floor((x - nav.origin[0]) / nav.cell))), Math.max(0, Math.min(nav.d - 1, Math.floor((z - nav.origin[1]) / nav.cell)))];
  for (let ring = 0; ring <= maxRing; ring++) {
    let best = null, bd = Infinity;
    for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) {
      if (Math.max(Math.abs(a), Math.abs(b)) !== ring) continue;
      const i = c[0] + a, j = c[1] + b;
      if (i < 0 || j < 0 || i >= nav.w || j >= nav.d || !nav.walk[i * nav.d + j]) continue;
      const dd = a * a + b * b;
      if (dd < bd) { bd = dd; best = [i, j]; }
    }
    if (best) return best;
  }
  return null;
}

/** A* (8-connected, octile heuristic). Returns { cells, points } or null. */
export function findPath(nav, from, to) {
  const s = nearestWalkable(nav, from[0], from[2] ?? from[1]), g = nearestWalkable(nav, to[0], to[2] ?? to[1]);
  if (!s || !g) return null;
  const { w, d } = nav;
  const key = (i, j) => i * d + j;
  const gs = new Float64Array(w * d).fill(Infinity), came = new Int32Array(w * d).fill(-1), closed = new Uint8Array(w * d);
  const hfn = (i, j) => { const dx = Math.abs(i - g[0]), dz = Math.abs(j - g[1]); return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz); };
  // Binary heap on f.
  const heap = [];
  const push = (k, f) => { heap.push([f, k]); let n = heap.length - 1; while (n) { const p = (n - 1) >> 1; if (heap[p][0] <= heap[n][0]) break; [heap[p], heap[n]] = [heap[n], heap[p]]; n = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let n = 0; for (;;) { const l = 2 * n + 1, r = l + 1; let m = n; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === n) break; [heap[m], heap[n]] = [heap[n], heap[m]]; n = m; } } return top; };
  gs[key(...s)] = 0; push(key(...s), hfn(...s));
  while (heap.length) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    const i = Math.floor(k / d), j = k % d;
    if (i === g[0] && j === g[1]) break;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      if (!a && !b) continue;
      if (!linked(nav, i, j, a, b)) continue;
      const nk = key(i + a, j + b);
      const ng = gs[k] + (a && b ? Math.SQRT2 : 1);
      if (ng < gs[nk]) { gs[nk] = ng; came[nk] = k; push(nk, ng + hfn(i + a, j + b)); }
    }
  }
  const gk = key(...g);
  if (!closed[gk]) return null;
  const cells = [];
  for (let k = gk; k !== -1; k = came[k]) cells.push([Math.floor(k / d), k % d]);
  cells.reverse();
  return { cells, points: smoothPath(nav, cells), length: gs[gk] * nav.cell };
}

/** Straight-line walkability between two cells (a supercover walk of the grid). */
export function clearLine(nav, a, b) {
  const [x0, z0] = a, [x1, z1] = b;
  const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)) * 3;
  let prev = a;
  for (let s = 1; s <= n; s++) {
    const t = s / n;
    const c = [Math.round(x0 + (x1 - x0) * t), Math.round(z0 + (z1 - z0) * t)];
    if (c[0] === prev[0] && c[1] === prev[1]) continue;
    const da = c[0] - prev[0], db = c[1] - prev[1];
    if (Math.abs(da) > 1 || Math.abs(db) > 1 || !linked(nav, prev[0], prev[1], da, db)) return false;
    prev = c;
  }
  return true;
}

/** Drop every waypoint that the one before can see past. */
export function smoothPath(nav, cells) {
  if (cells.length < 3) return cells.map(([i, j]) => cellCentre(nav, i, j));
  const out = [cells[0]];
  let anchor = 0;
  for (let k = 2; k < cells.length; k++) {
    if (!clearLine(nav, cells[anchor], cells[k])) { out.push(cells[k - 1]); anchor = k - 1; }
  }
  out.push(cells[cells.length - 1]);
  return out.map(([i, j]) => cellCentre(nav, i, j));
}

/** A compact JSON form (walk as a string of 0/1 runs is overkill; base16 of bytes is fine at these sizes). */
export function navToJSON(nav) {
  return { format: NAV_FORMAT, version: 1, origin: nav.origin, cell: nav.cell, w: nav.w, d: nav.d, opts: nav.opts,
    walk: Array.from(nav.walk).join(''), heights: Array.from(nav.heights, (h) => (Number.isNaN(h) ? null : +h.toFixed(3))) };
}
export function navFromJSON(j) {
  return { ...j, walk: Uint8Array.from(j.walk, (c) => +c), heights: Float32Array.from(j.heights, (h) => (h === null ? NaN : h)) };
}
