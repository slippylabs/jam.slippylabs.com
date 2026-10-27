// Procedural textures: albedo, normal and roughness maps from a tiny spec.
//
//   { kind: noise|bricks|planks|tiles|grunge|grid, seed, repeat, colorA, colorB, bump }
//
// A material stores the spec, not the pixels, so a scene.json stays small and
// every game regenerates identical maps (deterministic from the seed). Every
// kind is PERIODIC on the unit square -- patterns by construction, noise via
// noise.js's exact tiling -- so the maps repeat with no seam. The normal map
// is central differences of the height map with WRAPPED neighbours; unwrapped
// edges are the classic seam that only shows once the texture repeats.

import { fractal, buildPermutation, worley2 } from './noise.js';
import { parseHex } from './color.js';

const hash2 = (x, y, s) => {
  let h = (Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(s, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
const sm = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/** Height (0..1) and a colour mix factor (0..1) for a pattern at (u, v) in [0,1)^2. */
function sampleKind(spec, perm, u, v) {
  const n = (period, scale = 1, oct = 4) => (fractal('perlin', 'fbm', u * period * scale, v * period * scale, { perm, octaves: oct, lacunarity: 2, gain: 0.5, period: period * scale }) + 1) / 2;
  switch (spec.kind) {
    case 'bricks': {
      const rows = 8, cols = 4, mortar = 0.06;
      const row = Math.floor(v * rows), off = row % 2 ? 0.5 : 0;
      const uu = (u * cols + off) % cols, col = Math.floor(uu);
      const fu = uu - col, fv = v * rows - row;
      // Distance to the nearest mortar line, measured in brick HEIGHTS both ways.
      const d = Math.min(Math.min(fu, 1 - fu) * rows / cols, Math.min(fv, 1 - fv));
      const brick = sm(mortar * 0.5, mortar, d);
      return { h: brick * (0.85 + 0.15 * n(8)), m: brick > 0 ? 0.15 + 0.7 * hash2(col, row, spec.seed) : 1 };
    }
    case 'planks': {
      const planks = 6, gap = 0.03;
      const k = Math.floor(u * planks), fu = u * planks - k;
      const board = sm(gap * 0.5, gap, Math.min(fu, 1 - fu));
      // Grain runs along V: stripes whose phase wanders with PERIODIC noise, so the map still tiles.
      const g = (Math.sin((v * 12 + n(4, 1, 3) * 3 + hash2(k, 0, spec.seed) * 10) * Math.PI * 2) + 1) / 2;
      return { h: board * (0.9 + 0.1 * g), m: board > 0 ? 0.3 * g + 0.5 * hash2(k, 1, spec.seed) : 1 };
    }
    case 'tiles': {
      const t = 6, grout = 0.05;
      const fu = (u * t) % 1, fv = (v * t) % 1;
      const tile = sm(grout * 0.5, grout, Math.min(fu, 1 - fu, fv, 1 - fv));
      return { h: tile * (0.95 + 0.05 * n(12)), m: tile ? 0.2 * hash2(Math.floor(u * t), Math.floor(v * t), spec.seed) : 1 };
    }
    case 'grunge': {
      const w = (worley2(u * 6, v * 6, perm, 6, false) + 1) / 2;
      const base = n(4, 1, 5);
      return { h: 0.6 * base + 0.4 * w, m: sm(0.45, 0.7, base * 0.7 + w * 0.3) };
    }
    case 'grid': {
      const cells = 8, line = 0.025;
      const fu = (u * cells) % 1, fv = (v * cells) % 1;
      const on = Math.min(fu, 1 - fu, fv, 1 - fv) < line ? 1 : 0;
      const major = (Math.min(u % 0.5, 0.5 - (u % 0.5), v % 0.5, 0.5 - (v % 0.5)) < line / cells * 2) ? 1 : 0;
      return { h: 1 - 0.3 * Math.max(on, major), m: Math.max(on * 0.6, major) };
    }
    default: {
      const h = n(4, 1, 5);
      return { h, m: h };
    }
  }
}

/**
 * Generate the maps. Returns { size, height: Float32Array, albedo, normal,
 * roughness: Uint8Array RGBA each }. `size` should be a power of two.
 */
export function generateTexture(specIn, size = 256) {
  const spec = { kind: 'noise', seed: 1, colorA: '#9c9a94', colorB: '#6d6a64', bump: 1, ...specIn };
  const perm = buildPermutation(spec.seed >>> 0);
  const H = new Float32Array(size * size), M = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const s = sampleKind(spec, perm, x / size, y / size);
    H[y * size + x] = s.h; M[y * size + x] = s.m;
  }
  const A = parseHex(spec.colorA), B = parseHex(spec.colorB);
  const albedo = new Uint8Array(size * size * 4), normal = new Uint8Array(size * size * 4), rough = new Uint8Array(size * size * 4);
  const at = (x, y) => H[((y + size) % size) * size + ((x + size) % size)];
  const strength = spec.bump * size / 64;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, o = i * 4, m = M[i];
    for (let c = 0; c < 3; c++) albedo[o + c] = Math.round((A[c] + (B[c] - A[c]) * m) * (0.85 + 0.15 * H[i]) * 255);
    albedo[o + 3] = 255;
    const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * strength, dy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * strength;
    const l = Math.hypot(dx, dy, 1);
    normal[o] = Math.round((-dx / l * 0.5 + 0.5) * 255);
    normal[o + 1] = Math.round((dy / l * 0.5 + 0.5) * 255);   // +V up in OpenGL convention: rows grow downward, so flip
    normal[o + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
    normal[o + 3] = 255;
    const r = Math.round((0.55 + 0.4 * (1 - H[i]) * 0.8 + 0.05 * m) * 255);
    rough[o] = rough[o + 1] = rough[o + 2] = Math.min(255, r); rough[o + 3] = 255;
  }
  return { size, height: H, albedo, normal, roughness: rough };
}

export const TEXTURE_KINDS = ['noise', 'bricks', 'planks', 'tiles', 'grunge', 'grid'];
