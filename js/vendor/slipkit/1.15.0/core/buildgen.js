// Random buildings and streets: a district's worth of different buildings from
// one seed, instead of one building copied down the road.
//
//   randomBuilding({ district: 'town', seed: 4 })          -> building params
//   planStreet({ length: 40, district: 'oldtown', seed })   -> lots that fill 40 m exactly
//
// A district is weights, not code: which styles, which colour schemes, how
// tall and how wide. Every building still goes through the one assembler in
// assets/structure.js, so whatever this makes is a building any tool can edit.
//
// A street's lots are sized from the REAL geometry, not the params: a gabled
// roof's eaves and a plinth's skirt stand out past the walls, and two houses
// whose walls just touch have their roofs through each other. Each building is
// measured, and narrowed until its widest point fits its lot.

import { mulberry32 } from './rng.js';
import { buildingGeom, normalizeBuildingAsset, BUILDING_SCHEMES } from './assets/structure.js';
import { boundsOf } from './assets/mesh.js';

/** The districts. `styles` and `schemes` are weights; ranges are [lo, hi]. */
export const DISTRICTS = {
  village: { label: 'Village', styles: { cottage: 4, house: 3, hut: 1 }, schemes: { whitewash: 3, timber: 3, thatch: 2, stone: 2 }, floors: [1, 2], width: [5.5, 9], depth: [6, 9], chimney: 0.8, gap: [1.5, 4] },
  town: { label: 'Town', styles: { house: 3, townhouse: 3, shop: 2, cottage: 1 }, schemes: { brick: 3, whitewash: 2, painted: 2, terrace: 2, sandstone: 1 }, floors: [2, 3], width: [5, 9], depth: [8, 10], chimney: 0.5, gap: [0, 0] },
  oldtown: { label: 'Old town', styles: { townhouse: 4, shop: 2, house: 1, tower: 1 }, schemes: { timber: 3, sandstone: 2, pastel: 2, stone: 2 }, floors: [2, 4], width: [4.5, 7.5], depth: [8, 10], chimney: 0.6, gap: [0, 0] },
  downtown: { label: 'Downtown', styles: { office: 3, skyscraper: 2, shop: 2 }, schemes: { concrete: 3, glass: 3, brick: 1 }, floors: [3, 14], width: [10, 18], depth: [11, 16], chimney: 0, gap: [0, 1] },
  suburb: { label: 'Suburb', styles: { house: 5, cottage: 2 }, schemes: { whitewash: 2, pastel: 3, brick: 2, painted: 1 }, floors: [1, 2], width: [7, 10], depth: [8, 10], chimney: 0.5, gap: [4, 7] },
  industrial: { label: 'Industrial', styles: { warehouse: 5, office: 1 }, schemes: { concrete: 3, slum: 1, stone: 1 }, floors: [1, 2], width: [12, 22], depth: [12, 18], chimney: 0, gap: [2, 5] },
  slum: { label: 'Shanty', styles: { hut: 4, cottage: 1 }, schemes: { slum: 4, thatch: 1 }, floors: [1, 1], width: [3.5, 5.5], depth: [3.5, 5.5], chimney: 0.1, gap: [0.6, 2] },
  temple: { label: 'Temple quarter', styles: { church: 2, tower: 2, house: 1 }, schemes: { stone: 3, sandstone: 2, whitewash: 1 }, floors: [1, 3], width: [6, 12], depth: [8, 16], chimney: 0.2, gap: [2, 4] },
};
export const DISTRICT_KINDS = Object.keys(DISTRICTS);

const weighted = (rnd, w) => {
  const e = Object.entries(w), tot = e.reduce((s, [, v]) => s + v, 0);
  let x = rnd() * tot;
  for (const [k, v] of e) { x -= v; if (x < 0) return k; }
  return e[e.length - 1][0];
};
const r2 = (v) => Math.round(v * 100) / 100;
const between = (rnd, [lo, hi]) => lo + (hi - lo) * rnd();
const intBetween = (rnd, [lo, hi]) => lo + Math.floor(rnd() * (hi - lo + 1));

/** Nudge a hex colour's lightness by up to +-amt, so two brick houses are two bricks. */
function vary(hex, rnd, amt = 0.07) {
  const f = 1 + (rnd() * 2 - 1) * amt;
  const c = [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * One random building's params. `style` / `scheme` / `width` / `floors` pin
 * those choices; everything else is drawn from the district.
 */
export function randomBuilding({ district = 'town', seed = 1, style = null, scheme = null, width = null, floors = null } = {}) {
  const D = DISTRICTS[district] || DISTRICTS.town;
  const rnd = mulberry32(((seed >>> 0) * 2654435761 + 977) >>> 0);
  const st = style || weighted(rnd, D.styles);
  const sc = scheme && BUILDING_SCHEMES[scheme] ? scheme : weighted(rnd, D.schemes);
  const base = normalizeBuildingAsset({ style: st });
  const pal = Object.fromEntries(Object.entries(BUILDING_SCHEMES[sc]).map(([k, v]) => [k, k === 'glass' ? v : vary(v, rnd)]));
  const p = {
    style: st,
    width: r2(width ?? between(rnd, D.width)),
    depth: r2(between(rnd, D.depth)),
    floors: floors ?? Math.max(1, Math.min(st === 'skyscraper' ? 24 : 8, intBetween(rnd, D.floors) + (st === 'skyscraper' ? 4 : 0))),
    palette: pal,
    seed: Math.floor(rnd() * 1e6),
  };
  // A few choices that read from across the street, each only where it makes sense.
  if (base.roof !== 'flat' && rnd() < 0.35) p.roof = rnd() < 0.5 ? 'hip' : 'gable';
  if (base.roof !== 'flat') p.roofHeight = r2(base.roofHeight * (0.8 + rnd() * 0.5));
  if (D.chimney && base.roof !== 'flat') p.chimney = rnd() < D.chimney;
  if (base.windows === 'punched') p.windowsPerSide = Math.max(1, Math.round(base.windowsPerSide + (rnd() - 0.5) * 2));
  if (st === 'townhouse' || st === 'house') p.band = rnd() < 0.4;
  if (st === 'townhouse') p.balcony = rnd() < 0.5;
  if (st === 'shop') p.awning = rnd() < 0.8;
  p.doorOpen = !!base.doorOpen;
  // The back gets fewer windows than the front, now and then -- the side you
  // do not see from the street is where builders saved money.
  if (rnd() < 0.3 && base.windows === 'punched') p.sides = { back: { count: Math.max(0, (p.windowsPerSide ?? base.windowsPerSide) - 1) } };
  return p;
}

/** The x-extent and the front's protrusion of a building, from its real geometry. */
export function footprintOf(params) {
  const p = normalizeBuildingAsset(params);
  const B = boundsOf(buildingGeom(p));
  return { width: B.max[0] - B.min[0], minX: B.min[0], maxX: B.max[0], front: -p.depth / 2, minZ: B.min[2], maxZ: B.max[2], depth: p.depth };
}

/**
 * A row of buildings along a line `length` metres long: lots that fill it
 * exactly, each building narrowed until its widest point (eaves, plinth,
 * parapet) fits inside its lot. Coordinates are street-local: x along the
 * street from 0 to length, the fronts' WALLS on z = 0, buildings behind
 * (+z), facing -z.
 *
 *   returns { lots: [{ params, x0, x1, centre: [x, z], width }], length }
 */
export function planStreet({ length, district = 'town', seed = 1, gap = null, setback = 0 } = {}) {
  if (!(length > 2.5)) throw new Error('a street needs to be longer than 2.5 m');
  const D = DISTRICTS[district] || DISTRICTS.town;
  const rnd = mulberry32(((seed >>> 0) * 2246822519 + 31) >>> 0);
  const g = gap ?? between(rnd, D.gap);
  // Pick lot widths until the street is full, then share the remainder out.
  const want = [];
  let used = 0;
  for (let i = 0; i < 200; i++) {
    const w = between(rnd, D.width) + 0.6;
    if (want.length && used + g + w > length + w * 0.35) break;
    want.push(w); used += (want.length > 1 ? g : 0) + w;
    if (used >= length) break;
  }
  const lotTotal = length - g * (want.length - 1);
  if (lotTotal <= 0) throw new Error(`a ${length} m street cannot hold ${want.length} buildings ${g} m apart`);
  const scale = lotTotal / want.reduce((s, w) => s + w, 0);
  const widths = want.map((w) => w * scale);
  const lots = [];
  let x = 0;
  for (let i = 0; i < widths.length; i++) {
    const lw = widths[i];
    const params = randomBuilding({ district, seed: Math.floor(rnd() * 1e9) });
    // Narrow it until it fits: start from the lot, subtract what sticks out.
    let w = Math.max(2.5, lw - 0.2);
    params.width = r2(w);
    for (let k = 0; k < 6; k++) {
      const fp = footprintOf(params);
      if (fp.width <= lw - 0.005) break;
      w = Math.max(2.5, w - (fp.width - lw) - 0.01);
      params.width = r2(w - 0.005);
    }
    // Still too wide at the narrowest wall: it is the eaves, so take them in.
    for (let k = 0; k < 4 && footprintOf(params).width > lw - 0.005; k++) {
      const q = normalizeBuildingAsset(params);
      params.overhang = r2(Math.max(0, q.overhang - (footprintOf(params).width - lw) / 2 - 0.01));
    }
    const p = normalizeBuildingAsset(params);
    lots.push({ params, x0: x, x1: x + lw, width: lw, centre: [x + lw / 2, setback + p.depth / 2], depth: p.depth });
    x += lw + g;
  }
  return { lots, length, gap: g };
}
