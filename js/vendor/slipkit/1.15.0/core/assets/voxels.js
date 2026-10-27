// Voxels: a coloured grid, greedy-meshed -- props, characters, pickups and
// buildings in the block style, painted in the studio's voxel editor.
//
//   params: { size: [X, Y, Z] (cells, <= 48), voxel (metres per cell),
//             palette: ['#hex', ...] (index 1..n; 0 is empty), rle: 'n:v,n:v,...' }
//
// Cells are stored run-length encoded in x-fastest, then z, then y order, so a
// 32^3 model with big solid regions is a few hundred bytes of scene JSON.
//
// Greedy meshing: for each of the six face directions and each slice, the
// exposed faces form a 2D mask of colours; rectangles of one colour are grown
// greedily and emitted as single quads. That turns a naive 6 faces per cube
// into a handful per flat region. Its colliders come from a SEPARATE greedy
// merge in 3D (colour ignored) into boxes that tile the filled cells exactly,
// so a voxel prop is exact AND dynamic-safe in physics.
//
// Greedy quads meet with T-junctions, so edges do not pair; tools/voxels.mjs
// checks volume (= filled cells) and area (= exposed unit faces) exactly
// instead, plus that the collider boxes cover every filled cell exactly once.

import { meshBuilder, lin } from './mesh.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export const MAX_VOXEL = 48;

export function encodeRLE(cells) {
  const out = [];
  let run = 1;
  for (let i = 1; i <= cells.length; i++) {
    if (i < cells.length && cells[i] === cells[i - 1]) run++;
    else { out.push(`${run}:${cells[i - 1]}`); run = 1; }
  }
  return out.join(',');
}
export function decodeRLE(rle, count) {
  const cells = new Uint8Array(count);
  if (typeof rle !== 'string' || !rle) return cells;
  let o = 0;
  for (const tok of rle.split(',')) {
    const [n, v] = tok.split(':').map((x) => parseInt(x, 10));
    if (!(n > 0) || !(v >= 0)) continue;
    cells.fill(Math.min(255, v), o, Math.min(count, o + n));
    o += n;
    if (o >= count) break;
  }
  return cells;
}

export function normalizeVoxels(p = {}) {
  const size = Array.isArray(p.size) && p.size.length === 3 ? p.size.map((v) => Math.round(num(v, 8, 1, MAX_VOXEL))) : [8, 8, 8];
  const palette = (Array.isArray(p.palette) ? p.palette : []).filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 64);
  if (!palette.length) palette.push('#c8a060', '#7a5a3a', '#5fa347', '#4a4f55', '#d8433a', '#f2c84a', '#3a6fb0', '#eeeeee');
  const count = size[0] * size[1] * size[2];
  let cells = p.cells && p.cells.length === count ? Uint8Array.from(p.cells) : decodeRLE(p.rle, count);
  for (let i = 0; i < count; i++) if (cells[i] > palette.length) cells[i] = 0;
  return { size, voxel: num(p.voxel, 0.1, 0.005, 5), palette, rle: encodeRLE(cells), cells };
}

export const idx = (size, x, y, z) => x + size[0] * (z + size[2] * y);

/** The mesh: greedy quads, per colour, origin at the bottom centre. */
export function voxelGeom(params) {
  const p = normalizeVoxels(params);
  const { size, voxel: v, cells, palette } = p;
  const [X, Y, Z] = size;
  const ox = -X / 2, oz = -Z / 2;
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z ? 0 : cells[idx(size, x, y, z)]);
  const b = meshBuilder();
  const dims = [X, Y, Z];
  const P = (c) => [(c[0] + ox) * v, c[1] * v, (c[2] + oz) * v];
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, w = (d + 2) % 3;
    for (const sgn of [1, -1]) {
      for (let s = 0; s < dims[d]; s++) {
        // mask[u][w] = colour of the face on the +/-d side of cell s, if exposed.
        const mask = new Int32Array(dims[u] * dims[w]);
        const c = [0, 0, 0];
        for (let j = 0; j < dims[w]; j++) for (let i = 0; i < dims[u]; i++) {
          c[d] = s; c[u] = i; c[w] = j;
          const here = at(c[0], c[1], c[2]);
          const n = [c[0], c[1], c[2]]; n[d] += sgn;
          mask[i + j * dims[u]] = here && !at(n[0], n[1], n[2]) ? here : 0;
        }
        for (let j = 0; j < dims[w]; j++) for (let i = 0; i < dims[u];) {
          const col = mask[i + j * dims[u]];
          if (!col) { i++; continue; }
          let wdt = 1;
          while (i + wdt < dims[u] && mask[i + wdt + j * dims[u]] === col) wdt++;
          let h = 1;
          grow: while (j + h < dims[w]) {
            for (let k = 0; k < wdt; k++) if (mask[i + k + (j + h) * dims[u]] !== col) break grow;
            h++;
          }
          for (let jj = 0; jj < h; jj++) for (let k = 0; k < wdt; k++) mask[i + k + (j + jj) * dims[u]] = 0;
          const plane = sgn > 0 ? s + 1 : s;
          const q = (a, bb) => { const r = [0, 0, 0]; r[d] = plane; r[u] = a; r[w] = bb; return P(r); };
          const c00 = q(i, j), c10 = q(i + wdt, j), c11 = q(i + wdt, j + h), c01 = q(i, j + h);
          b.color(lin(palette[col - 1]));
          // (u, w, d) is a right-handed cycle, so c00->c10->c11 winds about +d.
          if (sgn > 0) b.quad(c00, c10, c11, c01); else b.quad(c00, c01, c11, c10);
          i += wdt;
        }
      }
    }
  }
  b.endPart([0, (Y * v) / 2, 0]);
  const g = b.done({ solid: true });
  g.colliderBoxes = voxelBoxes(p);
  return g;
}

/** Filled cells as few boxes: grow along x, then z, then y. Colour is ignored. */
export function voxelBoxes(params) {
  const p = params.cells ? params : normalizeVoxels(params);
  const { size, voxel: v, cells } = p;
  const [X, Y, Z] = size;
  const used = new Uint8Array(cells.length);
  const free = (x, y, z) => cells[idx(size, x, y, z)] && !used[idx(size, x, y, z)];
  const boxes = [];
  for (let y = 0; y < Y; y++) for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) {
    if (!free(x, y, z)) continue;
    let dx = 1; while (x + dx < X && free(x + dx, y, z)) dx++;
    let dz = 1;
    zgrow: while (z + dz < Z) { for (let k = 0; k < dx; k++) if (!free(x + k, y, z + dz)) break zgrow; dz++; }
    let dy = 1;
    ygrow: while (y + dy < Y) { for (let a = 0; a < dx; a++) for (let c = 0; c < dz; c++) if (!free(x + a, y + dy, z + c)) break ygrow; dy++; }
    for (let a = 0; a < dx; a++) for (let bb = 0; bb < dy; bb++) for (let c = 0; c < dz; c++) used[idx(size, x + a, y + bb, z + c)] = 1;
    boxes.push({
      cells: [x, y, z, dx, dy, dz],
      half: [(dx * v) / 2, (dy * v) / 2, (dz * v) / 2],
      offset: [(x + dx / 2 - X / 2) * v, (y + dy / 2) * v, (z + dz / 2 - Z / 2) * v],
    });
  }
  return boxes;
}

/** Build a model from a function f(x, y, z) -> palette index (0 = empty). */
export function voxelsFrom(size, fn, extra = {}) {
  const cells = new Uint8Array(size[0] * size[1] * size[2]);
  for (let y = 0; y < size[1]; y++) for (let z = 0; z < size[2]; z++) for (let x = 0; x < size[0]; x++) cells[idx(size, x, y, z)] = fn(x, y, z) || 0;
  return { size, rle: encodeRLE(cells), ...extra };
}

export const VOXEL_PRESETS = {
  chest: voxelsFrom([10, 8, 7], (x, y, z) => {
    const edge = x === 0 || x === 9 || z === 0 || z === 6;
    if (y < 5) return edge || y === 0 ? 2 : 1;
    if (y < 7) return (x === 4 || x === 5) && z === 0 && y === 5 ? 6 : 1;
    return x > 0 && x < 9 && z > 0 && z < 6 ? 2 : 0;
  }, { voxel: 0.08, palette: ['#a0703f', '#6b4a2a', '#5fa347', '#4a4f55', '#d8433a', '#f2c84a'] }),
  mushroomHouse: voxelsFrom([12, 14, 12], (x, y, z) => {
    const dx = x - 5.5, dz = z - 5.5, r = Math.hypot(dx, dz);
    if (y < 7) return r < 3.4 ? (y < 3 && Math.abs(dx) < 1 && dz < -2.4 ? 0 : 1) : 0;
    const cap = 6 - (y - 7) * 0.9;
    if (r < cap) return ((x * 7 + z * 3 + y * 5) % 11 === 0) ? 3 : 2;
    return 0;
  }, { voxel: 0.15, palette: ['#efe6d6', '#c8342a', '#ffffff'] }),
  heroBlock: voxelsFrom([8, 16, 4], (x, y, z) => {
    if (y < 6) return (x < 3 || x > 4) ? 3 : 0;           // legs
    if (y < 11) return 2;                                  // body
    if (y === 11) return 0 < x && x < 7 ? 1 : 0;           // neck
    if (y < 16) return x > 1 && x < 6 ? ((y === 13 && (x === 2 || x === 5) && z === 0) ? 4 : 1) : 0;
    return 0;
  }, { voxel: 0.11, palette: ['#e8b890', '#3a6fb0', '#3a3f45', '#101418'] }),
  tree: voxelsFrom([9, 14, 9], (x, y, z) => {
    const dx = x - 4, dz = z - 4;
    if (y < 7) return dx === 0 && dz === 0 ? 1 : 0;
    const r = 4.2 - Math.abs(y - 10) * 0.8;
    return Math.hypot(dx, dz) < r ? 2 : 0;
  }, { voxel: 0.25, palette: ['#6b4a2a', '#4f8a3a'] }),
  coin: voxelsFrom([9, 9, 2], (x, y) => (Math.hypot(x - 4, y - 4) < 4.4 ? (Math.hypot(x - 4, y - 4) < 2.5 ? 2 : 1) : 0), { voxel: 0.05, palette: ['#f2c84a', '#d8a02a'] }),
};
