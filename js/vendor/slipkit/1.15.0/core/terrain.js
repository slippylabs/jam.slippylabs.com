// Terrain: a heightfield grid, generated from noise, eroded, painted -- and
// laid out EXACTLY the way Rapier's heightfield collider reads it, so the mesh
// (geom.js) and the collider (physics.js) are the same surface.
//
// Measured, not assumed (tools/terrain.mjs re-measures it every run):
//   - heights[ix * res + iz]  -- x-major, z fastest
//   - the grid spans [-w/2, w/2] x [-d/2, d/2] around the object's origin
//   - each cell splits along the diagonal from (x0, z1) to (x1, z0)
// A mesh split along the other diagonal agrees at every grid point and is
// wrong everywhere in between, by up to half the height step of a cell.
//
// Terrain is the one primitive whose origin is NOT its bbox centre: it sits at
// the middle of the footprint, at height 0, and the ground rises from there.

import { fractal, warpedFractal, buildPermutation, supportsTiling } from './noise.js';
import { mulberry32 } from './rng.js';
import { parseHex, toHex } from './color.js';

export const TERRAIN_DEFAULTS = {
  size: [64, 64], res: 97, height: 12, seed: 7,
  noise: { type: 'perlin', mode: 'fbm', scale: 3, octaves: 5, lacunarity: 2, gain: 0.5, warp: 0, tile: false, floor: 0.0 },
  erosion: { thermal: 0, talus: 38, hydraulic: 0 },
  splat: { water: 0.08, sand: '#d8c690', grass: '#5f8f3e', rock: '#7d766c', snow: '#f1f4f7', rockSlope: 34, snowLine: 0.82 },
  data: null,          // painted heights: base64 of Uint16, 0..65535 -> 0..height
};

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizeTerrain(p = {}) {
  const D = TERRAIN_DEFAULTS, n = p.noise || {}, e = p.erosion || {}, s = p.splat || {};
  let res = Math.round(num(p.res, D.res, 9, 257));
  if (res % 2 === 0) res += 1;      // odd, so the centre is a vertex
  const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
  const out = {
    size: Array.isArray(p.size) && p.size.length === 2 ? p.size.map((v, i) => num(v, D.size[i], 2, 4000)) : D.size.slice(),
    res,
    height: num(p.height, D.height, 0.1, 1000),
    seed: Math.round(num(p.seed, D.seed, 0, 2 ** 31)),
    noise: {
      type: ['perlin', 'value', 'simplex', 'worley-f1', 'worley-f2f1'].includes(n.type) ? n.type : D.noise.type,
      mode: ['fbm', 'ridged', 'turbulence', 'none'].includes(n.mode) ? n.mode : D.noise.mode,
      scale: Math.round(num(n.scale, D.noise.scale, 1, 64)),
      octaves: Math.round(num(n.octaves, D.noise.octaves, 1, 10)),
      lacunarity: Math.round(num(n.lacunarity, D.noise.lacunarity, 2, 4)),   // integer, so tiling survives every octave
      gain: num(n.gain, D.noise.gain, 0.1, 0.9),
      warp: num(n.warp, D.noise.warp, 0, 4),
      tile: typeof n.tile === 'boolean' ? n.tile : false,
      floor: num(n.floor, D.noise.floor, 0, 0.9),
    },
    erosion: {
      thermal: Math.round(num(e.thermal, 0, 0, 200)),
      talus: num(e.talus, D.erosion.talus, 5, 80),
      hydraulic: Math.round(num(e.hydraulic, 0, 0, 200000)),
    },
    splat: {
      water: num(s.water, D.splat.water, 0, 1),
      sand: hex(s.sand, D.splat.sand), grass: hex(s.grass, D.splat.grass), rock: hex(s.rock, D.splat.rock), snow: hex(s.snow, D.splat.snow),
      rockSlope: num(s.rockSlope, D.splat.rockSlope, 5, 85), snowLine: num(s.snowLine, D.splat.snowLine, 0, 1.01),
    },
    data: typeof p.data === 'string' && p.data.length ? p.data : null,
  };
  if (out.noise.type === 'simplex') out.noise.tile = false;   // simplex cannot tile on a square lattice
  return out;
}

// ---- base64 of a Uint16 array, with no reliance on btoa/Buffer -------------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function encodeHeights(h, height) {
  const q = new Uint16Array(h.length);
  for (let i = 0; i < h.length; i++) q[i] = Math.round(Math.max(0, Math.min(1, h[i] / height)) * 65535);
  const bytes = new Uint8Array(q.buffer.slice(0));
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
    const n = (a << 16) | (b << 8) | c;
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return s;
}
export function decodeHeights(str, count, height) {
  const lut = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) lut[B64.charCodeAt(i)] = i;
  const bytes = new Uint8Array(count * 2);
  let o = 0;
  for (let i = 0; i + 3 < str.length + 1 && o < bytes.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (str[i + k] === '=' || str[i + k] === undefined ? 0 : lut[str.charCodeAt(i + k)]));
    const n = (v[0] << 18) | (v[1] << 12) | (v[2] << 6) | v[3];
    bytes[o++] = (n >> 16) & 255;
    if (o < bytes.length) bytes[o++] = (n >> 8) & 255;
    if (o < bytes.length) bytes[o++] = n & 255;
  }
  const q = new Uint16Array(bytes.buffer);
  const h = new Float64Array(count);
  for (let i = 0; i < count; i++) h[i] = (q[i] / 65535) * height;
  return h;
}

// ---- generation --------------------------------------------------------------

/** Raw noise heights in metres, Float64, [ix * res + iz]. */
export function noiseHeights(p) {
  const { res, height, seed, noise } = p;
  const perm = buildPermutation(seed);
  const tile = noise.tile && supportsTiling(noise.type);
  const opts = { perm, octaves: noise.octaves, lacunarity: noise.lacunarity, gain: noise.gain, period: tile ? noise.scale : 0, warp: noise.warp };
  const h = new Float64Array(res * res);
  for (let ix = 0; ix < res; ix++) {
    for (let iz = 0; iz < res; iz++) {
      const x = (ix / (res - 1)) * noise.scale, y = (iz / (res - 1)) * noise.scale;
      const n = noise.warp && !tile ? warpedFractal(noise.type, noise.mode, x, y, opts) : fractal(noise.type, noise.mode, x, y, opts);
      // [-1, 1] -> [0, 1], then the floor flattens everything below it (plains, lake beds).
      let u = (n + 1) / 2;
      u = noise.floor > 0 ? Math.max(0, (u - noise.floor) / (1 - noise.floor)) : u;
      h[ix * res + iz] = u * height;
    }
  }
  return h;
}

/** Neighbour indexing: clamped, or toroidal over the res-1 unique columns when tiling. */
function grid(res, tile) {
  const m = tile ? res - 1 : res;
  const at = tile ? (i, j) => ((i % m) + m) % m * res + ((j % m) + m) % m : (i, j) => i * res + j;
  const inside = tile ? () => true : (i, j) => i >= 0 && j >= 0 && i < res && j < res;
  return { m, at, inside };
}
function copySeam(h, res) {
  for (let i = 0; i < res; i++) { h[(res - 1) * res + i] = h[i]; h[i * res + res - 1] = h[i * res]; }
}

/**
 * Thermal erosion: wherever a slope exceeds the talus angle, material slides
 * to the lower neighbours. Moves height around; creates and destroys none --
 * the oracle checks the total to 1e-9.
 */
export function erodeThermal(h, res, cell, iterations, talusDeg, tile = false) {
  const { m, at, inside } = grid(res, tile);
  const T = Math.tan((talusDeg * Math.PI) / 180) * cell;
  const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const delta = new Float64Array(h.length);
  for (let it = 0; it < iterations; it++) {
    delta.fill(0);
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) {
      const k = at(i, j), hk = h[k];
      let total = 0, dmax = 0;
      const ds = [0, 0, 0, 0];
      for (let n = 0; n < 4; n++) {
        const a = i + N[n][0], b = j + N[n][1];
        if (!inside(a, b)) continue;
        const d = hk - h[at(a, b)];
        if (d > T) { ds[n] = d - T; total += d - T; if (d > dmax) dmax = d; }
      }
      if (total <= 0) continue;
      const move = 0.5 * (dmax - T);
      for (let n = 0; n < 4; n++) {
        if (!ds[n]) continue;
        const share = (move * ds[n]) / total;
        delta[k] -= share;
        delta[at(i + N[n][0], j + N[n][1])] += share;
      }
    }
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) { const k = at(i, j); h[k] += delta[k]; }
  }
  if (tile) copySeam(h, res);
  return h;
}

/**
 * Hydraulic erosion by droplets (the Mei/Lague model, radius 1). Each droplet
 * rolls downhill, picks up sediment where it speeds up and drops it where it
 * slows; whatever it still carries when it stops or leaves is deposited where
 * it last was. So soil is moved, never lost: mass is conserved, and checked.
 */
export function erodeHydraulic(h, res, cell, droplets, seed, tile = false) {
  if (!droplets) return h;
  const rnd = mulberry32(seed ^ 0x51ed270b);
  const { m, at } = grid(res, tile);
  const INERTIA = 0.05, CAPACITY = 4, MIN_CAP = 0.01, ERODE = 0.3, DEPOSIT = 0.3, EVAP = 0.01, GRAV = 4, LIFE = 48;
  const lim = tile ? Infinity : res - 1;
  const heightGrad = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy;
    const a = h[at(ix, iy)], b = h[at(ix + 1, iy)], c = h[at(ix, iy + 1)], d = h[at(ix + 1, iy + 1)];
    return { h: a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v, gx: (b - a) * (1 - v) + (d - c) * v, gy: (c - a) * (1 - u) + (d - b) * u };
  };
  const addAt = (x, y, amt) => {
    const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy;
    h[at(ix, iy)] += amt * (1 - u) * (1 - v); h[at(ix + 1, iy)] += amt * u * (1 - v);
    h[at(ix, iy + 1)] += amt * (1 - u) * v; h[at(ix + 1, iy + 1)] += amt * u * v;
  };
  for (let n = 0; n < droplets; n++) {
    let x = rnd() * (m - 1.001), y = rnd() * (m - 1.001);
    let dx = 0, dy = 0, speed = 1, water = 1, sed = 0;
    for (let life = 0; life < LIFE; life++) {
      const g = heightGrad(x, y);
      dx = dx * INERTIA - g.gx * (1 - INERTIA);
      dy = dy * INERTIA - g.gy * (1 - INERTIA);
      const len = Math.hypot(dx, dy);
      if (len < 1e-12) break;
      dx /= len; dy /= len;
      const nx = x + dx, ny = y + dy;
      if (!tile && (nx < 0 || ny < 0 || nx >= lim - 0.001 || ny >= lim - 0.001)) break;
      const dh = heightGrad(nx, ny).h - g.h;
      const cap = Math.max(-dh * speed * water * CAPACITY, MIN_CAP * cell);
      if (sed > cap || dh > 0) {
        const drop = dh > 0 ? Math.min(dh, sed) : (sed - cap) * DEPOSIT;
        sed -= drop; addAt(x, y, drop);
      } else {
        const take = Math.min((cap - sed) * ERODE, -dh);
        sed += take; addAt(x, y, -take);
      }
      speed = Math.sqrt(Math.max(0, speed * speed + dh * GRAV));
      water *= 1 - EVAP;
      x = nx; y = ny;
      if (tile) { x = ((x % m) + m) % m; y = ((y % m) + m) % m; if (x > m - 1.001) x -= 1; if (y > m - 1.001) y -= 1; }
    }
    if (sed) addAt(x, y, sed);        // what it still carries stays on the map
  }
  if (tile) copySeam(h, res);
  return h;
}

const cache = new Map();
/**
 * The final heights of a terrain (Float32Array, Rapier's layout), cached by
 * params. Painted `data` wins over generation; otherwise noise -> thermal ->
 * hydraulic, all deterministic from the seed.
 */
export function terrainHeights(params) {
  const p = normalizeTerrain(params);
  const key = JSON.stringify(p);
  if (cache.has(key)) return cache.get(key);
  let h;
  if (p.data) h = decodeHeights(p.data, p.res * p.res, p.height);
  else {
    h = noiseHeights(p);
    const cell = p.size[0] / (p.res - 1);
    const tile = p.noise.tile && supportsTiling(p.noise.type);
    if (p.erosion.thermal) erodeThermal(h, p.res, cell, p.erosion.thermal, p.erosion.talus, tile);
    if (p.erosion.hydraulic) erodeHydraulic(h, p.res, 1, p.erosion.hydraulic, p.seed, tile);
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, h[i]);
  }
  const out = Float32Array.from(h);
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  cache.set(key, out);
  return out;
}

/** Height in the terrain's local frame, on the SAME triangles Rapier uses. */
export function terrainHeightAt(h, res, size, x, z) {
  const fx = ((x + size[0] / 2) / size[0]) * (res - 1), fz = ((z + size[1] / 2) / size[1]) * (res - 1);
  if (fx < 0 || fz < 0 || fx > res - 1 || fz > res - 1) return null;
  const ix = Math.min(res - 2, Math.floor(fx)), iz = Math.min(res - 2, Math.floor(fz));
  const u = fx - ix, v = fz - iz;
  const h00 = h[ix * res + iz], h01 = h[ix * res + iz + 1], h10 = h[(ix + 1) * res + iz], h11 = h[(ix + 1) * res + iz + 1];
  // Split along (x0, z1)-(x1, z0): u + v < 1 is the triangle holding corner 00.
  return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

/** Paint: raise/lower/flatten/smooth within a radius (metres), in place. Returns the new heights. */
export function paintHeights(heights, params, { x, z, radius, strength, mode = 'raise', target = null }) {
  const p = normalizeTerrain(params);
  const { res, size } = p;
  const h = Float64Array.from(heights);
  const cx = ((x + size[0] / 2) / size[0]) * (res - 1), cz = ((z + size[1] / 2) / size[1]) * (res - 1);
  const rx = (radius / size[0]) * (res - 1), rz = (radius / size[1]) * (res - 1);
  const ref = target ?? terrainHeightAt(heights, res, size, x, z) ?? 0;
  const src = Float64Array.from(heights);
  for (let ix = Math.max(0, Math.floor(cx - rx)); ix <= Math.min(res - 1, Math.ceil(cx + rx)); ix++) {
    for (let iz = Math.max(0, Math.floor(cz - rz)); iz <= Math.min(res - 1, Math.ceil(cz + rz)); iz++) {
      const d = Math.hypot((ix - cx) / rx, (iz - cz) / rz);
      if (d > 1) continue;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * d);      // smooth falloff
      const k = ix * res + iz;
      if (mode === 'raise') h[k] += strength * w;
      else if (mode === 'lower') h[k] -= strength * w;
      else if (mode === 'flatten') h[k] += (ref - h[k]) * Math.min(1, w * strength);
      else if (mode === 'smooth') {
        let s = 0, n = 0;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const i2 = ix + a, j2 = iz + b;
          if (i2 >= 0 && j2 >= 0 && i2 < res && j2 < res) { s += src[i2 * res + j2]; n++; }
        }
        h[k] += (s / n - h[k]) * Math.min(1, w * strength);
      }
      h[k] = Math.max(0, Math.min(p.height, h[k]));
    }
  }
  return Float32Array.from(h);
}

/** Vertex colour for a terrain vertex from its height fraction and slope (degrees). */
export function splatColour(splat, frac, slopeDeg) {
  const c = (hex) => parseHex(hex);
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const sm = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  let col = mix(c(splat.sand), c(splat.grass), sm(splat.water, splat.water + 0.06, frac));
  col = mix(col, c(splat.snow), sm(splat.snowLine - 0.04, splat.snowLine + 0.04, frac));
  col = mix(col, c(splat.rock), sm(splat.rockSlope - 6, splat.rockSlope + 6, slopeDeg));
  return col;
}

export const splatHex = (splat, frac, slope) => toHex(splatColour(splat, frac, slope));
