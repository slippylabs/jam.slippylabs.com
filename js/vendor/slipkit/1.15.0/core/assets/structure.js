// Buildings: a whole building as ONE asset -- walls with real openings, glazed
// windows, a roof with a choice of shapes, and the trim that makes a street
// read as a street.
//
// This is the ASSET building: a single geometry, origin at the bottom centre,
// FRONT FACING -Z, that a game instances down a street, scatters, LODs,
// exports to GLB, and collides as a trimesh -- so a player walks in through
// the door and stops at the back wall. core/building.js is the other one: the
// same kind of shape emitted as ORDINARY SCENE OBJECTS, for the one building
// you want to light, furnish and edit piece by piece.
//
// Assembly rule (tools/assets.mjs's selfZFight): no two faces may share a
// plane facing the SAME way over any area. Faces that meet BACK TO BACK are
// fine, which is the whole layout strategy here -- front and back pieces span
// the full width and the side pieces fit BETWEEN them, so every joint is two
// faces looking away from each other -- and it is why all trim stands PROUD
// of the surface it decorates rather than flush with it.

import { meshBuilder, boxInto } from './mesh.js';
import { wallPieces } from '../building.js';
import { mulberry32 } from '../rng.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const int = (v, d, lo, hi) => Math.round(num(v, d, lo, hi));
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);

export const BUILDING_STYLES = ['house', 'cottage', 'townhouse', 'shop', 'office', 'tower', 'warehouse', 'church', 'skyscraper', 'hut'];
export const ROOF_KINDS = ['gable', 'hip', 'flat', 'shed', 'pyramid'];
export const WINDOW_KINDS = ['punched', 'ribbon', 'none'];
export const SIDES = ['front', 'back', 'left', 'right'];

/**
 * Colour schemes: a whole palette by name, for a street that reads as a street
 * without picking seven colours per house. A scheme is only a palette -- apply
 * it with `{ ...params, palette: BUILDING_SCHEMES.brick }`.
 */
export const BUILDING_SCHEMES = {
  whitewash: { wall: '#ece6da', trim: '#3f4a52', roof: '#5a4a42', door: '#2e5a7a', glass: '#8fb4c8', base: '#8f8b83', accent: '#c8a050' },
  brick: { wall: '#9c4a36', trim: '#e8e2d4', roof: '#4a4f55', door: '#2a3a2e', glass: '#7fa8bf', base: '#6f6a62', accent: '#d8c8a8' },
  timber: { wall: '#efe4cc', trim: '#4a3220', roof: '#6a4a32', door: '#5a3a24', glass: '#8fa8b0', base: '#7d7468', accent: '#a45a44' },
  sandstone: { wall: '#d8b98a', trim: '#f0e2c4', roof: '#8a5a3a', door: '#5a3a24', glass: '#86a8b8', base: '#a08a6a', accent: '#3a6a8a' },
  terrace: { wall: '#b8d0c8', trim: '#f4f0e8', roof: '#4a5058', door: '#b83a3a', glass: '#7fa8bf', base: '#7a7a76', accent: '#e8c050' },
  pastel: { wall: '#f0c8b8', trim: '#fbf6ee', roof: '#6a7a8a', door: '#4a7a6a', glass: '#9cc0d0', base: '#8a847c', accent: '#e89a5a' },
  stone: { wall: '#9d978c', trim: '#7e786d', roof: '#48525c', door: '#4a3524', glass: '#4a5f6b', base: '#7d776c', accent: '#8a6a3a' },
  concrete: { wall: '#a8acb0', trim: '#d0d4d8', roof: '#40454b', door: '#2a3038', glass: '#5f8fa8', base: '#6b7076', accent: '#e8a030' },
  glass: { wall: '#5e6a76', trim: '#b8c2ca', roof: '#30363c', door: '#1e242a', glass: '#4e8fb8', base: '#50565c', accent: '#8fd0e8' },
  thatch: { wall: '#e0d0b0', trim: '#6e5a3a', roof: '#b89a5a', door: '#4a6f52', glass: '#9cbcca', base: '#7d7a72', accent: '#b8442e' },
  painted: { wall: '#e8c860', trim: '#fbf6ee', roof: '#7a3b2e', door: '#2e4a7a', glass: '#8fb4c8', base: '#8f8b83', accent: '#3a7a5a' },
  slum: { wall: '#8a7a64', trim: '#5a5048', roof: '#6a6a66', door: '#4a3a2a', glass: '#6a7a7a', base: '#5f5a52', accent: '#a0522d' },
};

const BAND_H = 0.07;      // half height of a stringcourse
const T = 0.008;          // how proud trim stands of the surface it sits on

/**
 * How far OUT from a facade each proud piece keeps its own back face -- a
 * different distance each, which is the point.
 *
 * "Trim stands proud, never flush" is only half the rule. A sill and a
 * stringcourse that both project from the facade and both stop exactly ON it
 * have their hidden back faces in one plane facing one way, and so do an
 * awning and a shopfront lintel, and a balcony slab and the band beneath it.
 *
 * Burying them INSIDE the wall instead is worse, not better: a wall with
 * openings in it is a set of pieces, and the end face of the pier beside a
 * window lives in the wall's thickness, facing along the wall -- so a balcony
 * rail sunk 6 cm into the wall found it, on every narrow building whose
 * balcony happened to be as wide as its glazing. Standing each piece off by a
 * millimetre or two keeps every face of it outside the wall entirely, where
 * the only thing it can meet is the facade, back to back.
 */
const STANDOFF = { trim: 0.001, band: 0.002, sign: 0.003, awning: 0.004, balcony: 0.005 };

/**
 * How far a piece standing ON the flat roof sinks into the slab. Down is safe
 * where along a wall is not: the slab is one box with no faces inside it, and
 * a foot resting exactly on top of it would share that top plane with every
 * other foot up there.
 */
const SINK = { parapet: 0.03, unit: 0.02, steeple: 0.05, chimney: 0.03 };

/**
 * The styles. Each is a complete parameter set -- a preset, not a code path:
 * every building goes through the same assembler below, so a house with
 * `roof: 'flat'` and a skyscraper with `roof: 'gable'` are both buildable.
 */
export const BUILDING_PRESETS = {
  house: {
    style: 'house', width: 8, depth: 9, floors: 2, floorHeight: 2.8, roof: 'gable', roofHeight: 2.2, overhang: 0.4,
    windowsPerSide: 2, chimney: true, steps: true,
    palette: { wall: '#e8dcc6', trim: '#f2ece0', roof: '#7a3b2e', door: '#5a3a24', glass: '#8fb4c8', base: '#8f8b83', accent: '#d8a02a' },
  },
  cottage: {
    style: 'cottage', width: 6.5, depth: 7, floors: 1, floorHeight: 2.6, roof: 'hip', roofHeight: 2.4, overhang: 0.55,
    windowsPerSide: 2, windowWidth: 0.95, chimney: true, steps: true, foundation: 0.22,
    palette: { wall: '#f0e6d2', trim: '#6e5a3a', roof: '#8a6a3a', door: '#4a6f52', glass: '#9cbcca', base: '#7d7a72', accent: '#b8442e' },
  },
  townhouse: {
    style: 'townhouse', width: 5.5, depth: 9, floors: 3, floorHeight: 2.9, roof: 'flat', roofHeight: 0.3, overhang: 0.2,
    parapet: true, band: true, balcony: true, windowsPerSide: 2, windowWidth: 0.95, windowHeight: 1.5, steps: true,
    palette: { wall: '#a8563f', trim: '#e8e2d4', roof: '#4a4f55', door: '#2e3f52', glass: '#7fa8bf', base: '#6f6a62', accent: '#d8c8a8' },
  },
  shop: {
    style: 'shop', width: 7.5, depth: 8, floors: 2, floorHeight: 3.2, roof: 'flat', roofHeight: 0.3, overhang: 0.25,
    parapet: true, band: true, shopfront: true, awning: true, sign: true, doorOpen: true, windowsPerSide: 2, windowHeight: 1.4,
    palette: { wall: '#d9c6a5', trim: '#f4efe4', roof: '#4a4f55', door: '#3a4a5a', glass: '#86b0c4', base: '#77736b', accent: '#2e7a5f' },
  },
  office: {
    style: 'office', width: 13, depth: 12, floors: 5, floorHeight: 3.4, roof: 'flat', roofHeight: 0.35, overhang: 0.2,
    parapet: true, band: true, windows: 'ribbon', windowHeight: 1.9, sill: 0.9, rooftop: 3, doorWidth: 2.2, doorHeight: 2.8,
    palette: { wall: '#bfc4c9', trim: '#e2e6ea', roof: '#40454b', door: '#2a3038', glass: '#5f8fa8', base: '#6b7076', accent: '#3a6fb0' },
  },
  tower: {
    style: 'tower', width: 5, depth: 5, floors: 5, floorHeight: 3, roof: 'pyramid', roofHeight: 2.6, overhang: 0.35,
    windowsPerSide: 1, windowWidth: 0.7, windowHeight: 1.4, band: true, foundation: 0.45,
    palette: { wall: '#9d978c', trim: '#7e786d', roof: '#48525c', door: '#4a3524', glass: '#4a5f6b', base: '#7d776c', accent: '#8a6a3a' },
  },
  warehouse: {
    style: 'warehouse', width: 16, depth: 12, floors: 1, floorHeight: 6.2, roof: 'shed', roofHeight: 1.8, overhang: 0.45,
    windowsPerSide: 3, windowWidth: 1.6, windowHeight: 1.1, sill: 4.2, doorWidth: 3.6, doorHeight: 4.4, rooftop: 2, foundation: 0.18,
    palette: { wall: '#9aa4ac', trim: '#6e767c', roof: '#5a6068', door: '#3f4a52', glass: '#6b8a9a', base: '#6b7076', accent: '#d8a02a' },
  },
  church: {
    style: 'church', width: 9, depth: 16, floors: 1, floorHeight: 7, roof: 'gable', roofHeight: 3.4, overhang: 0.5,
    windowsPerSide: 4, windowWidth: 0.85, windowHeight: 2.6, sill: 2.4, doorWidth: 1.8, doorHeight: 3.2, doorOpen: true, steeple: true, steps: true, foundation: 0.4,
    palette: { wall: '#ddd6c6', trim: '#b8ae9c', roof: '#5a4a6a', door: '#5a3a24', glass: '#7a6aa8', base: '#8f8b83', accent: '#d8c060' },
  },
  skyscraper: {
    style: 'skyscraper', width: 14, depth: 14, floors: 12, floorHeight: 3.6, roof: 'flat', roofHeight: 0.4, overhang: 0.15,
    parapet: true, windows: 'ribbon', windowHeight: 2.4, sill: 0.8, rooftop: 4, doorWidth: 2.6, doorHeight: 3.2, foundation: 0.2,
    palette: { wall: '#7e868e', trim: '#aab2b8', roof: '#3a4046', door: '#232a32', glass: '#4e7f9c', base: '#5f6469', accent: '#8fa8b8' },
  },
  hut: {
    style: 'hut', width: 4, depth: 4, floors: 1, floorHeight: 2.3, roof: 'pyramid', roofHeight: 1.9, overhang: 0.6,
    windowsPerSide: 1, windowWidth: 0.7, windowHeight: 0.7, sill: 1.2, doorWidth: 1, doorHeight: 1.9, wall: 0.2, foundation: 0.16,
    palette: { wall: '#c9a06a', trim: '#8a6a44', roof: '#8a7a4a', door: '#6b4a2a', glass: '#7d8f7a', base: '#7d7468', accent: '#a45a44' },
  },
};

export const BUILDING_DEFAULTS = {
  style: 'house', width: 8, depth: 9, floors: 2, floorHeight: 2.8, wall: 0.25, foundation: 0.3,
  roof: 'gable', roofHeight: 2.2, overhang: 0.4, parapet: false,
  door: true, doorOpen: false, doorWidth: 1.4, doorHeight: 2.3,
  windows: 'punched', windowsPerSide: 2, windowWidth: 1.05, windowHeight: 1.3, sill: 1,
  shopfront: false, awning: false, sign: false, band: false, chimney: false, steeple: false,
  steps: false, balcony: false, rooftop: 0, floorSlabs: true, seed: 1,
  // Per-side overrides: `{ back: { windows: 'none' }, left: { door: true, count: 1 } }`.
  // A side not named, or a key a side does not set, follows the building.
  palette: { wall: '#e8dcc6', trim: '#f2ece0', roof: '#7a3b2e', door: '#5a3a24', glass: '#8fb4c8', base: '#8f8b83', accent: '#d8a02a' },
};

export function normalizeBuildingAsset(p = {}) {
  // A style names a preset; anything the caller also passes overrides it, so
  // `{ style: 'shop', floors: 4 }` is a four-storey shop and not a new style.
  const style = BUILDING_STYLES.includes(p.style) ? p.style : BUILDING_DEFAULTS.style;
  const D = { ...BUILDING_DEFAULTS, ...(BUILDING_PRESETS[style] || {}) };
  const pal = { ...D.palette, ...(p.palette || {}) };
  const o = {
    style,
    width: num(p.width, D.width, 2.5, 60), depth: num(p.depth, D.depth, 2.5, 60),
    floors: int(p.floors, D.floors, 1, 24), floorHeight: num(p.floorHeight, D.floorHeight, 2, 9),
    wall: num(p.wall, D.wall, 0.1, 1.2), foundation: num(p.foundation, D.foundation, 0.05, 2),
    roof: ROOF_KINDS.includes(p.roof) ? p.roof : D.roof,
    roofHeight: num(p.roofHeight, D.roofHeight, 0.1, 12), overhang: num(p.overhang, D.overhang, 0, 2),
    parapet: bool(p.parapet, D.parapet),
    door: bool(p.door, D.door), doorOpen: bool(p.doorOpen, D.doorOpen), doorWidth: num(p.doorWidth, D.doorWidth, 0.8, 6), doorHeight: num(p.doorHeight, D.doorHeight, 1.6, 7),
    windows: WINDOW_KINDS.includes(p.windows) ? p.windows : D.windows,
    windowsPerSide: int(p.windowsPerSide, D.windowsPerSide, 0, 10),
    windowWidth: num(p.windowWidth, D.windowWidth, 0.3, 6), windowHeight: num(p.windowHeight, D.windowHeight, 0.3, 4),
    sill: num(p.sill, D.sill, 0.3, 6),
    shopfront: bool(p.shopfront, D.shopfront), awning: bool(p.awning, D.awning), sign: bool(p.sign, D.sign),
    band: bool(p.band, D.band), chimney: bool(p.chimney, D.chimney), steeple: bool(p.steeple, D.steeple),
    steps: bool(p.steps, D.steps), balcony: bool(p.balcony, D.balcony),
    rooftop: int(p.rooftop, D.rooftop, 0, 6), floorSlabs: bool(p.floorSlabs, D.floorSlabs),
    seed: int(p.seed, D.seed, 0, 2 ** 31),
    palette: { wall: hex(pal.wall, BUILDING_DEFAULTS.palette.wall), trim: hex(pal.trim, BUILDING_DEFAULTS.palette.trim), roof: hex(pal.roof, BUILDING_DEFAULTS.palette.roof), door: hex(pal.door, BUILDING_DEFAULTS.palette.door), glass: hex(pal.glass, BUILDING_DEFAULTS.palette.glass), base: hex(pal.base, BUILDING_DEFAULTS.palette.base), accent: hex(pal.accent, BUILDING_DEFAULTS.palette.accent) },
  };
  // Keep every opening inside the wall it is cut from: a door taller than the
  // storey, or a window that runs past the ceiling, splits into wall pieces of
  // negative height and the shell springs a leak.
  o.doorWidth = Math.min(o.doorWidth, o.width - 2 * o.wall - 0.7, o.depth - 2 * o.wall - 0.4);
  o.doorHeight = Math.min(o.doorHeight, o.floorHeight - 0.35);
  o.sill = Math.min(o.sill, o.floorHeight - 0.65);
  o.windowHeight = Math.min(o.windowHeight, o.floorHeight - o.sill - 0.3);
  o.windowWidth = Math.min(o.windowWidth, Math.min(o.width, o.depth) - 2 * o.wall - 0.6);
  // A parapet is a wall around a FLAT roof; on a slope there is nothing to stand on.
  if (o.roof !== 'flat') o.parapet = false;
  if (o.roof !== 'flat') o.rooftop = 0;
  // Sides: kept only where they say something, so a building that never had
  // them normalizes to exactly what it did before they existed.
  const sides = {};
  for (const k of SIDES) {
    const q = p.sides?.[k];
    if (!q || typeof q !== 'object') continue;
    const s = {};
    if (WINDOW_KINDS.includes(q.windows)) s.windows = q.windows;
    if (typeof q.count === 'number' && Number.isFinite(q.count)) s.count = int(q.count, 0, 0, 10);
    // The front door is `door`; a side's door is an extra one (a back door, a side entrance).
    if (k !== 'front' && typeof q.door === 'boolean') s.door = q.door;
    if (Object.keys(s).length) sides[k] = s;
  }
  if (Object.keys(sides).length) o.sides = sides;
  return o;
}

// ------------------------------------------------------------------ solids
/**
 * A prism: a convex polygon in (z, y), extruded along x from -hx to +hx and
 * offset by `off`. The winding is fixed here rather than trusted, so a caller
 * may list the cross-section either way round.
 */
function prismInto(b, hx, poly, off = [0, 0, 0]) {
  let P = poly.map(([z, y]) => [z, y]);
  let a2 = 0;
  for (let i = 0; i < P.length; i++) { const q = P[(i + 1) % P.length]; a2 += P[i][0] * q[1] - q[0] * P[i][1]; }
  if (a2 < 0) P = P.reverse();                        // CCW in (z, y); such a ring's normal is -x
  const V = (sx, [z, y]) => [off[0] + sx * hx, off[1] + y, off[2] + z];
  for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length];
    b.quad(V(-1, p), V(1, p), V(1, q), V(-1, q));     // side wall, facing out of the ring
  }
  for (let i = 1; i < P.length - 1; i++) {
    b.tri(V(-1, P[0]), V(-1, P[i]), V(-1, P[i + 1])); // -x cap
    b.tri(V(1, P[0]), V(1, P[i + 1]), V(1, P[i]));    // +x cap
  }
  let cz = 0, cy = 0;
  for (const [z, y] of P) { cz += z / P.length; cy += y / P.length; }
  b.endPart([off[0], off[1] + cy, off[2] + cz]);
  return b;
}

/**
 * A hipped roof over a 2hx by 2hz footprint at height y0, rising `h` to a
 * ridge of half length `ridge` along x, centred on (cx, cz).
 *
 * ridge = 0 is a pyramid, and then the two trapezoid slopes collapse to
 * triangles -- emitted as triangles, because a quad with two coincident
 * corners is a degenerate triangle that nothing can see and everything
 * downstream still has to carry.
 */
function hipInto(b, hx, hz, y0, h, ridge, cx = 0, cz = 0) {
  const r = Math.max(0, Math.min(hx, ridge));
  const P = (x, y, z) => [cx + x, y, cz + z];
  const bl = P(-hx, y0, -hz), br = P(hx, y0, -hz), tl = P(-hx, y0, hz), tr = P(hx, y0, hz);
  const rl = P(-r, y0 + h, 0), rr = P(r, y0 + h, 0);
  b.quad(bl, br, tr, tl);                             // underside, facing -y
  if (r > 1e-6) { b.quad(bl, rl, rr, br); b.quad(tr, rr, rl, tl); } else { b.tri(bl, rl, br); b.tri(tr, rr, tl); }
  b.tri(bl, tl, rl);                                  // -x hip
  b.tri(tr, br, rr);                                  // +x hip
  b.endPart(P(0, y0 + h / 4, 0));
  return b;
}

// ------------------------------------------------------------------ openings
/**
 * Evenly spaced window openings on a wall of length L, skipping a [ka, kb]
 * keep-out.
 *
 * The width is clamped to the SPACING, not just to the wall: five 2 m windows
 * on a 9.7 m wall are 1.95 m apart, so they overlap, and wallPieces -- which
 * takes its openings as disjoint -- then cut the same wall away twice and left
 * two panes of glass sharing 4 cm of the same plane.
 */
function windowRow(p, L, count, y0, h, keep = null) {
  const out = [];
  if (!count || p.windowWidth <= 0) return out;
  const gap = L / (count + 1);
  const ww = Math.min(p.windowWidth, gap - 0.25);
  if (ww < 0.2) return out;
  for (let i = 1; i <= count; i++) {
    const c = gap * i, a = c - ww / 2, bb = c + ww / 2;
    if (a < p.wall + 0.2 || bb > L - p.wall - 0.2) continue;
    if (keep && bb > keep[0] - 0.35 && a < keep[1] + 0.35) continue;
    out.push({ a, b: bb, y0, y1: y0 + h, glass: true });
  }
  return out;
}

// ------------------------------------------------------------------ assembler
export function buildingGeom(params) {
  const p = normalizeBuildingAsset(params);
  const rnd = mulberry32((p.seed * 2654435761) >>> 0);
  const { width: W, depth: D, wall: t, floorHeight: FH, floors: F, palette: C } = p;
  const b = meshBuilder();
  const box = (h, c, col) => { b.color(col); boxInto(b, h, c); };
  // Regions: which piece of the building each triangle belongs to, so an
  // editor can tell a click on the roof from one on a window. Labels only --
  // the geometry is exactly what it was without them.
  const regions = [];
  let label = null, rs = 0;
  const region = (lab) => {
    if (label && b.triangles > rs) regions.push({ ...label, start: rs, count: b.triangles - rs });
    label = lab; rs = b.triangles;
  };
  const y0 = p.foundation;                            // the walls stand on the plinth
  const topY = y0 + F * FH;
  const PO = 0.05;                                    // how far the plinth stands out past the walls

  // The plinth. Proud of the walls all round and of the ground below, so
  // neither its top nor its sides ever share a plane with what it carries.
  region({ part: 'plinth' });
  box([W / 2 + PO, p.foundation / 2, D / 2 + PO], [0, p.foundation / 2, 0], C.base);

  const doorA = W / 2 - p.doorWidth / 2, doorB = W / 2 + p.doorWidth / 2;    // front wall, wall-local
  const side = (k) => p.sides?.[k] || {};

  for (let f = 0; f < F; f++) {
    const yb = y0 + f * FH, ground = f === 0;
    let front = [], back = [], left = [], right = [];
    const sideL = D - 2 * t;
    const doorOn = { front: p.door, back: !!side('back').door, left: !!side('left').door, right: !!side('right').door };
    const sideLen = { front: W, back: W, left: sideL, right: sideL };
    // A side door is the front door's width, centred, clamped to its wall.
    const doorSpan = (k) => { if (k === 'front') return [doorA, doorB]; const L = sideLen[k], dw = Math.min(p.doorWidth, L - 1.2); return [L / 2 - dw / 2, L / 2 + dw / 2]; };
    const sideDoor = (k) => k !== 'front' && ground && doorOn[k] && doorSpan(k)[1] - doorSpan(k)[0] >= 0.7;
    const layout = (k) => {
      const kind = side(k).windows || p.windows, L = sideLen[k];
      const hasDoor = k === 'front' ? ground && p.door : sideDoor(k);
      const [dA, dB] = doorSpan(k);
      if (kind === 'ribbon') {
        // A ribbon would run straight through an entrance, so on the ground
        // floor it stops short of the door on each side instead.
        if (!hasDoor) return L > 1.6 ? [{ a: 0.4, b: L - 0.4, y0: p.sill, y1: p.sill + p.windowHeight, glass: true }] : [];
        const out = [];
        if (dA - 0.4 > 1.4) out.push({ a: 0.4, b: dA - 0.4, y0: p.sill, y1: p.sill + p.windowHeight, glass: true });
        if (L - 0.4 - dB - 0.4 > 1) out.push({ a: dB + 0.4, b: L - 0.4, y0: p.sill, y1: p.sill + p.windowHeight, glass: true });
        return out;
      }
      if (kind === 'punched') {
        // A wall with a door is laid out for ONE MORE window than the others,
        // because the door takes the middle slot: that extra is only right
        // when there is a door to take it.
        const n = side(k).count ?? p.windowsPerSide;
        return windowRow(p, L, hasDoor ? n + 1 : n, p.sill, p.windowHeight, hasDoor ? [dA, dB] : null);
      }
      return [];
    };
    front = layout('front'); back = layout('back'); left = layout('left'); right = layout('right');

    // A shop's ground floor swaps punched windows for plate glass either side
    // of the door, from a low kickplate up to the fascia.
    if (ground && p.shopfront) {
      const gy0 = 0.35, gy1 = Math.min(FH - 0.5, p.doorHeight + 0.25);
      front = [];
      const pane = (a, bb) => { if (bb - a > 0.5) front.push({ a, b: bb, y0: gy0, y1: gy1, glass: true }); };
      if (p.door) { pane(t + 0.25, doorA - 0.35); pane(doorB + 0.35, W - t - 0.25); } else pane(t + 0.25, W - t - 0.25);
    }

    if (ground && p.door) front.push({ a: doorA, b: doorB, y0: 0, y1: p.doorHeight, door: true });
    for (const [k, list] of [['back', back], ['left', left], ['right', right]]) {
      if (sideDoor(k)) { const [dA, dB] = doorSpan(k); list.push({ a: dA, b: dB, y0: 0, y1: p.doorHeight, door: true }); }
    }

    // Front and back walls span the full width; the side walls fit BETWEEN
    // them. Every joint is then two faces looking away from each other.
    const walls = [
      { name: 'front', yaw: 0, swing: -100, open: front, L: W, axis: 0, sgn: -1, at: (a, bb) => [-W / 2 + (a + bb) / 2, -D / 2 + t / 2] },
      { name: 'back', yaw: 0, swing: 100, open: back, L: W, axis: 0, sgn: 1, at: (a, bb) => [-W / 2 + (a + bb) / 2, D / 2 - t / 2] },
      { name: 'left', yaw: -90, swing: 100, open: left, L: sideL, axis: 2, sgn: -1, at: (a, bb) => [-W / 2 + t / 2, -D / 2 + t + (a + bb) / 2] },
      { name: 'right', yaw: -90, swing: -100, open: right, L: sideL, axis: 2, sgn: 1, at: (a, bb) => [W / 2 - t / 2, -D / 2 + t + (a + bb) / 2] },
    ];
    for (const w of walls) {
      // `axis` is the wall's LENGTH axis; the wall is t thick along the other one.
      const thickAxis = w.axis === 0 ? 2 : 0;
      const half = (len) => { const h = [0, 0, 0]; h[w.axis] = len / 2; h[thickAxis] = t / 2; h[1] = 0; return h; };
      region({ part: 'wall', side: w.name, floor: f });
      for (const pc of wallPieces(w.L, FH, w.open)) {
        const [cx, cz] = w.at(pc.a, pc.b), h = half(pc.b - pc.a);
        h[1] = (pc.y1 - pc.y0) / 2;
        box(h, [cx, yb + (pc.y0 + pc.y1) / 2, cz], C.wall);
      }
      for (const o of w.open) {
        region({ part: o.door ? 'door' : 'window', side: w.name, floor: f });
        const [cx, cz] = w.at(o.a, o.b);
        const cy = yb + (o.y0 + o.y1) / 2, hy = (o.y1 - o.y0) / 2;
        const fill = half(o.b - o.a);
        fill[1] = hy;
        fill[thickAxis] = 0.02;
        if (o.door) {
          // The leaf and its handle, built as one piece hinged on the LEFT edge
          // of the opening and 3 cm into the reveal (flush with the facade, its
          // face and the wall's would be one plane facing one way).
          //
          // `doorOpen` swings it 100 degrees inward -- not 90, which would lay
          // it flat against the inner wall, in that wall's plane -- and that is
          // what makes the building walk-in: its collider is these triangles,
          // so a shut door seals the shell as surely as a wall does.
          // The leaf keeps a threshold gap below and a 15 mm gap above. Filling
          // the reveal exactly, its underside and the underside of the wall
          // beside it are one plane facing one way -- invisible while the door
          // is shut and 84 cm² of flicker the moment it swings open over it.
          // Each wall's leaf has its own clearances: open, a back door and a
          // front door can swing into the same patch of a shallow room, and two
          // leaves of one height there have their tops in one plane.
          const hw = (o.b - o.a) / 2, ht = 0.025;
          const [trim, lift] = { front: [0.02, 0.005], back: [0.03, 0], left: [0.035, -0.0025], right: [0.04, -0.005] }[w.name];
          const lf = meshBuilder();
          lf.color(C.door); boxInto(lf, [hw, hy - trim, ht], [hw, lift, 0]);
          lf.color(C.accent); boxInto(lf, [0.05, 0.05, ht + 0.03], [2 * hw - 0.16, -hy * 0.3, 0]);
          const hinge = [cx, cy, cz];
          hinge[w.axis] -= hw;
          hinge[thickAxis] += w.sgn * (t / 2 - 0.05);
          // The leaf is built along +X; `yaw` turns it to lie along its wall
          // and `swing` opens it INWARD (the front wall's outward normal is
          // -Z, so its inward swing is a negative yaw; each wall has its own).
          b.merge(lf.done(), { p: hinge, e: [0, w.yaw + (p.doorOpen ? w.swing : 0), 0] });
        } else if (o.glass) {
          box(fill, [cx, cy, cz], C.glass);
          // ...and the sill and lintel, standing proud of the facade and a
          // little wider than the hole, which is what makes an opening read as
          // a window and not a hole with glass behind it.
          const pr = 0.05, so = STANDOFF.trim, trimH = 0.05, wide = p.windows === 'ribbon' ? 0.04 : 0.06;
          for (const s of [-1, 1]) {
            const th = [0, 0, 0];
            th[w.axis] = (o.b - o.a) / 2 + wide; th[1] = trimH; th[thickAxis] = (pr - so) / 2;
            const tc = [cx, cy + s * (hy + trimH), cz];
            tc[thickAxis] += w.sgn * (t / 2 + (pr + so) / 2);
            box(th, tc, C.trim);
          }
        }
      }
    }

    // The slab that is this storey's ceiling (never over the top one).
    if (p.floorSlabs && f < F - 1) {
      region({ part: 'slab', floor: f });
      const th = 0.18;
      box([W / 2 - t, th / 2, D / 2 - t], [0, yb + FH - th / 2, 0], C.base);
    }

    // Stringcourse: a band right round the building at each floor line, laid
    // out like the walls are so its four corners never overlap top face on top
    // face -- which is exactly what a ring of four equal boxes does.
    if (p.band && f > 0) {
      region({ part: 'band', floor: f });
      const bo = 0.07, bh = BAND_H, so = STANDOFF.band, bt = (bo - so) / 2, bc = (bo + so) / 2;
      for (const s of [-1, 1]) box([W / 2 + bo, bh, bt], [0, yb, s * (D / 2 + bc)], C.trim);
      for (const s of [-1, 1]) box([bt, bh, D / 2 + so], [s * (W / 2 + bc), yb, 0], C.trim);
    }

    // A balcony on the front of each upper storey: slab, then a rail whose
    // front piece spans the slab and whose two sides fit between.
    if (p.balcony && f > 0) {
      region({ part: 'balcony', side: 'front', floor: f });
      const bw = Math.min(W / 2 - 0.4, 1.6), bd = 0.85, st = 0.1, rh = 0.5, rt = 0.05;
      // It sits ON the band when there is one: level with it, the slab's
      // underside and the band's top would be one plane facing one way.
      const by = yb + (p.band ? BAND_H : 0), zOut = -D / 2 - bd, so = STANDOFF.balcony;
      box([bw, st / 2, (bd - so) / 2], [0, by + st / 2, -D / 2 - (bd + so) / 2], C.trim);
      box([bw, rh / 2, rt / 2], [0, by + st + rh / 2, zOut + rt / 2], C.accent);
      for (const s of [-1, 1]) box([rt / 2, rh / 2, (bd - rt - so) / 2], [s * (bw - rt / 2), by + st + rh / 2, zOut + rt + (bd - rt - so) / 2], C.accent);
    }
  }

  // --------------------------------------------------------------- roof
  const o = p.overhang, rhx = W / 2 + o, rhz = D / 2 + o;
  let roofTop = topY + p.roofHeight;                  // the highest flat surface, for what sits on it
  region({ part: 'roof' });
  if (p.roof === 'flat') {
    box([rhx, p.roofHeight / 2, rhz], [0, topY + p.roofHeight / 2, 0], C.roof);
    if (p.parapet) {
      region({ part: 'parapet' });
      // The parapet stands PROUD of the slab. Flush, its outer faces and the
      // slab's would be one plane facing one way -- the flicker on every
      // hand-built rooftop.
      const ph = 0.55 + SINK.parapet, pt = 0.12, px = rhx + T, pz = rhz + T, py = roofTop - SINK.parapet;
      for (const s of [-1, 1]) box([px, ph / 2, pt / 2], [0, py + ph / 2, s * (pz - pt / 2)], C.trim);
      for (const s of [-1, 1]) box([pt / 2, ph / 2, pz - pt], [s * (px - pt / 2), py + ph / 2, 0], C.trim);
    }
    // Rooftop plant: one unit per lane across the roof, so two can never
    // overlap and share their sunk feet. A roof with no room for the lanes
    // asked for gets FEWER units -- squeezing them in instead put four boxes
    // through each other on a 2.5 m frontage.
    const lanes = Math.min(p.rooftop, Math.max(0, Math.floor((W - 1.6) / 0.6)));
    const lane = lanes ? (W - 1.6) / lanes : 0;
    region({ part: 'rooftop' });
    for (let k = 0; k < lanes; k++) {
      const hw = Math.min(0.25 + rnd() * 0.25, lane / 2 - 0.12);
      const ud = Math.min(0.2 + rnd() * 0.3, Math.max(0.12, (D - 1.6) / 2));
      const uh = 0.4 + rnd() * 0.6, uy = roofTop - SINK.unit;
      const ux = -W / 2 + 0.8 + lane * (k + 0.5), uz = (rnd() - 0.5) * Math.max(0, D - 2 * ud - 1.6);
      box([hw, (uh + SINK.unit) / 2, ud], [ux, uy + (uh + SINK.unit) / 2, uz], C.trim);
      box([hw * 0.8, 0.04, ud * 0.8], [ux, roofTop + uh + 0.04, uz], C.accent);
    }
  } else if (p.roof === 'hip' || p.roof === 'pyramid') {
    b.color(C.roof);
    hipInto(b, rhx, rhz, topY, p.roofHeight, p.roof === 'pyramid' ? 0 : Math.max(0, rhx - rhz));
  } else if (p.roof === 'shed') {
    b.color(C.roof);
    prismInto(b, rhx, [[-rhz, 0], [rhz, 0], [rhz, p.roofHeight]], [0, topY, 0]);
  } else {
    b.color(C.roof);
    prismInto(b, rhx, [[-rhz, 0], [rhz, 0], [0, p.roofHeight]], [0, topY, 0]);
  }

  // Chimney: a stack with a cap proud of it, off to one side of the ridge.
  if (p.chimney) {
    region({ part: 'chimney' });
    const cw = 0.35, cx = W * 0.26, cz = -D * 0.12;
    // A sloped roof's underside is one big plane at the wall head facing DOWN,
    // and a stack standing on it has its own foot in that plane facing down
    // too: 0.49 m² of flicker exactly the size of the chimney. It starts
    // inside the top storey instead, where its foot is buried in solid wall.
    const base = p.roof === 'flat' ? roofTop - SINK.chimney : topY - 0.6;
    const h = (p.roof === 'flat' ? 0.9 + SINK.chimney : p.roofHeight + 1.3);
    box([cw, h / 2, cw], [cx, base + h / 2, cz], C.base);
    box([cw + 0.06, 0.06, cw + 0.06], [cx, base + h + 0.06, cz], C.trim);
  }

  // A steeple over the entrance: shaft, belfry panels, spire, finial.
  if (p.steeple) {
    region({ part: 'steeple' });
    const sw = Math.min(W * 0.22, 1.5), sh = FH * 0.85 + p.roofHeight;
    const sz = -D / 2 + sw + 0.8, base = p.roof === 'flat' ? roofTop - SINK.steeple : topY - 0.4;
    box([sw, sh / 2, sw], [0, base + sh / 2, sz], C.wall);
    // The belfry openings are dark panels standing PROUD of the shaft, not
    // holes: a hole would need the shaft hollow, and nothing ever sees inside.
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const h = [dx ? T : sw * 0.5, sh * 0.16, dz ? T : sw * 0.5];
      box(h, [dx * (sw + T), base + sh * 0.76, sz + dz * (sw + T)], C.door);
    }
    const spire = sw * 2.4;
    b.color(C.roof);
    hipInto(b, sw + 0.1, sw + 0.1, base + sh, spire, 0, 0, sz);
    box([0.05, 0.22, 0.05], [0, base + sh + spire + 0.22, sz], C.accent);
    roofTop = Math.max(roofTop, base + sh + spire);
  }

  // The shopfront's awning and, above it, the fascia -- ordered in height so
  // the two can never meet in one plane whatever the door height is.
  let frontY = y0 + p.doorHeight;
  if (p.awning) {
    // It has to CLEAR the doorway it shelters. Hung by eye a quarter of a metre
    // above the door head, its outer edge -- the lowest part, a metre out over
    // the pavement -- came down to 1.88 m and stopped the character controller
    // dead on the top step. Nothing in a render shows that; the walk-in test
    // does. So: the underside at the wall sits above the door head, and the
    // outer edge stays above head height.
    region({ part: 'awning' });
    const aw = 1.15, drop = 0.42, th = 0.12;
    const ay = Math.min(topY - 0.15, Math.max(2.25 + drop + th, frontY + 0.05 + th));
    b.color(C.accent);
    const az = -D / 2 - STANDOFF.awning;
    prismInto(b, W / 2 - 0.3, [[az, ay], [-D / 2 - aw, ay - drop], [-D / 2 - aw, ay - drop - th], [az, ay - th]]);
    frontY = ay;
  }
  if (p.sign) {
    region({ part: 'sign' });
    const sy = Math.min(y0 + F * FH - 0.4, frontY + 0.55);
    box([W / 2 - 0.35, 0.28, (0.1 - STANDOFF.sign) / 2], [0, sy, -D / 2 - (0.1 + STANDOFF.sign) / 2], C.accent);
  }

  // Entry steps, meeting the plinth face on.
  if (p.steps && p.door && p.foundation > 0.1) {
    region({ part: 'steps' });
    const sx = p.doorWidth / 2 + 0.28, n = Math.max(1, Math.round(p.foundation / 0.17)), run = 0.32;
    for (let k = 0; k < n; k++) {
      const h = (p.foundation * (k + 1)) / n, zOut = -D / 2 - PO - (n - k) * run;
      box([sx, h / 2, run / 2], [0, h / 2, zOut + run / 2], C.base);
    }
  }

  region(null);
  const g = b.done();
  g.regions = regions;
  return g;
}

/** The region a triangle index belongs to (null if none -- never, for a building). */
export function regionOf(g, tri) {
  for (const r of g.regions || []) if (tri >= r.start && tri < r.start + r.count) return r;
  return null;
}
