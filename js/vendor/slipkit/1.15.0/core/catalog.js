// The parameter catalogue: every scene type's and asset generator's params,
// with default, range, step and options -- DERIVED from the normalizers, not
// written down a second time.
//
//   describeType('road')    describeGen('building')    describeObject()
//
// Each param is probed: a huge and a tiny number show the clamps, a
// half-step shows whether it rounds, a nonsense string shows whether a string
// is free text or one of a set (and the set is found among the kit's own
// exported lists, every member checked to survive normalizing). So the
// catalogue cannot drift from the code: change a clamp and the catalogue
// changes with it. tools/catalog.mjs checks every claim it makes.
//
// For an AI writing specs and ops: `node tools/scene.mjs --describe [type]`,
// `node tools/asset.mjs --describe [gen]`.

import { TYPES, normalizeObject, ROLES, ZONE_EVENTS } from './schema.js';
import { PRESETS } from './materials.js';
import { GENERATORS } from './assets/index.js';
import * as road from './road.js';
import * as scatter from './scatter.js';
import * as texgen from './texgen.js';
import * as props from './assets/props.js';
import * as structure from './assets/structure.js';
import * as vehicle from './assets/vehicle.js';
import * as character from './assets/character.js';
import * as nature from './assets/nature.js';
import * as lathe from './assets/lathe.js';
import * as extrude from './assets/extrude.js';
import * as sweep from './assets/sweep.js';
import * as animal from './assets/animal.js';
import { SLOTS, partKinds } from './assets/parts.js';
import * as terrain from './terrain.js';

const BIG = 1e9;
const NOPE = '__not_an_option__';

// Every list of strings the kit exports, and the keys of every table of
// presets: the candidates a closed string param's options are found among.
const POOL = (() => {
  const out = [ROLES, ZONE_EVENTS, Object.keys(PRESETS)];
  for (const M of [road, scatter, texgen, props, structure, vehicle, character, animal, nature, lathe, extrude, sweep, terrain]) {
    for (const v of Object.values(M)) {
      if (Array.isArray(v) && v.length > 1 && v.every((x) => typeof x === 'string')) out.push(v);
      else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const keys = Object.keys(v);
        if (keys.length > 1 && keys.every((k) => /^[\w-]+$/.test(k)) && Object.values(v).every((x) => x && typeof x === 'object')) out.push(keys);
      }
    }
  }
  return out;
})();

/**
 * More candidates from source text: every array literal of quoted words
 * (`['perlin', 'value', 'simplex']` inline in a normalizer). The node tools
 * pass the kit's own sources; each list is still only believed once every
 * member survives normalizing.
 */
const KEYWORDS = new Map();   // param key -> quoted words on source lines that set it (`profile: p.profile === 'square' ? 'square' : 'circle'`)
export function addSourcePool(text) {
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*(\w+):\s*(.*)$/);
    if (!m) continue;
    const words = [...m[2].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);
    if (!words.length) continue;
    if (!KEYWORDS.has(m[1])) KEYWORDS.set(m[1], new Set());
    for (const w of words) KEYWORDS.get(m[1]).add(w);
  }
  for (const m of String(text).matchAll(/\[\s*((?:'[\w-]+'\s*,\s*)+'[\w-]+')\s*\]/g)) {
    POOL.push([...m[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]));
  }
}

const clone = (o) => JSON.parse(JSON.stringify(o));
const merge = (a, b) => {
  const out = clone(a);
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? merge(out[k], v) : v;
  return out;
};
const isColour = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const get = (o, path) => path.reduce((a, k) => (a == null ? undefined : a[k]), o);
function withValue(path, v) {
  const root = {};
  let t = root;
  path.forEach((k, i) => { if (i === path.length - 1) t[k] = v; else t = t[k] = {}; });
  return root;
}

/** Probe one param at `path` through `norm` (params -> normalized params), with `base` as the other params. */
function probe(norm, path, def, base = {}) {
  const run = (v) => { try { return get(norm(merge(base, withValue(path, v))), path); } catch { return undefined; } };
  const d = { key: path.join('.'), default: clone(def) };
  // A number -- or null standing for "automatic", when a number is accepted.
  const numeric = typeof def === 'number' || (def === null && typeof run(1.25) === 'number');
  if (numeric) {
    d.type = 'number';
    if (def === null) d.auto = true;
    const lo = run(-BIG), hi = run(BIG);
    if (typeof lo === 'number' && lo > -BIG) d.min = +lo.toPrecision(10);
    if (typeof hi === 'number' && hi < BIG) d.max = +hi.toPrecision(10);
    const a = d.min ?? (typeof def === 'number' ? def : 0), b = d.max ?? a + 10;
    const mid = Math.floor((a + b) / 2) + 0.5;
    const r = run(mid);
    if (typeof r === 'number' && Number.isInteger(r) && r !== mid) d.int = true;
    if (d.min !== undefined && d.min === d.max) d.locked = true;
    return d;
  }
  if (typeof def === 'boolean' || (def === null && run(true) === true && run(false) === false)) {
    d.type = 'bool';
    if (def === null) d.auto = true;
    if (run(true) !== true || run(false) !== false) d.locked = true;   // a parapet needs a flat roof
    return d;
  }
  if (def === null && run('#123456') === '#123456' && run(NOPE) !== NOPE) { d.type = 'colour'; d.auto = true; return d; }
  if (typeof def === 'string' || def === null) {
    if (isColour(def)) { d.type = 'colour'; return d; }
    const back = run(NOPE);
    if (back === NOPE) { d.type = 'text'; if (def === null) d.auto = true; return d; }
    d.type = 'enum';
    if (def === null) d.auto = true;
    // The largest exported list that holds the default and whose every member survives.
    let best = null;
    for (const list of POOL) {
      if (def !== null && !list.includes(def)) continue;
      if (list.every((x) => run(x) === x) && (!best || list.length > best.length)) best = list;
    }
    if (best) d.options = best.slice();
    else {
      // Words seen on the lines that set this key, each one tested on its own.
      const words = [...(KEYWORDS.get(path[path.length - 1]) || [])].filter((w) => run(w) === w);
      if (def !== null && !words.includes(def)) words.unshift(def);
      if (words.length >= 2) d.options = words;
      else { d.type = 'data'; d.note = 'a fixed format, normalized -- see the generator'; }
    }
    return d;
  }
  if (Array.isArray(def)) {
    if (def.length && def.every((x) => typeof x === 'number')) {
      d.type = `vec${def.length}`;
      const lo = run(def.map(() => -BIG)), hi = run(def.map(() => BIG));
      if (Array.isArray(lo) && lo.length === def.length && lo.every((x) => x > -BIG)) d.min = lo.map((x) => +x.toPrecision(10));
      if (Array.isArray(hi) && hi.length === def.length && hi.every((x) => x < BIG)) d.max = hi.map((x) => +x.toPrecision(10));
      return d;
    }
    d.type = 'list';
    d.items = def.length;
    if (def.length > 4) d.default = def.slice(0, 3).concat(['...']);
    return d;
  }
  d.type = 'object';
  return d;
}

/**
 * Describe every param of a normalizer, recursing one level into objects (a
 * palette). A param's limits can come from the others (a window's height from
 * the storey height minus the sill), so each is probed in several contexts:
 * the defaults, every other number at its max, every other at its min, and
 * each other number alone at its max and alone at its min. A range that moves
 * is reported at its widest and flagged `depends`, with `wideAt` the context
 * that reaches each end (so tools/catalog.mjs can check those ends too).
 */
export function describeParams(norm, seed = {}) {
  const defaults = norm(clone(seed));
  const paths = [];
  for (const [k, v] of Object.entries(defaults)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) {
      for (const [k2, v2] of Object.entries(v)) if (!(v2 && typeof v2 === 'object' && !Array.isArray(v2))) paths.push([[k, k2], v2]);
    } else paths.push([[k], v]);
  }
  const nums = paths.filter(([, v]) => typeof v === 'number');
  const contexts = (skip) => {
    const others = nums.filter(([p]) => p.join('.') !== skip);
    const all = (x) => others.reduce((o, [p]) => merge(o, withValue(p, x)), clone(seed));
    return [all(BIG), all(-BIG), ...others.flatMap(([p]) => [merge(seed, withValue(p, BIG)), merge(seed, withValue(p, -BIG))])];
  };
  return paths.map(([p, v]) => {
    const d = probe(norm, p, v, seed);
    if (d.type !== 'number' && d.type !== 'bool') return d;
    const key = p.join('.');
    if (d.type === 'bool') {
      if (d.locked && contexts(key).some((c) => !probe(norm, p, v, c).locked)) { d.locked = false; d.depends = true; }
      return d;
    }
    for (const c of contexts(key)) {
      const w = probe(norm, p, v, c);
      if (w.min !== undefined && d.min !== undefined && w.min < d.min - 1e-12) { d.min = w.min; d.depends = true; (d.wideAt ||= {}).min = c; }
      if (w.max !== undefined && d.max !== undefined && w.max > d.max + 1e-12) { d.max = w.max; d.depends = true; (d.wideAt ||= {}).max = c; }
    }
    d.locked = d.min !== undefined && d.min === d.max;
    if (!d.locked) delete d.locked;
    return d;
  });
}

const typeNorm = (type) => (p) => normalizeObject({ type, params: p }).params;

/** A scene object type: { type, geometry, params: [...] }. */
export function describeType(type) {
  if (!TYPES[type]) return null;
  return { type, geometry: TYPES[type].geometry, params: describeParams(typeNorm(type)) };
}

/** An asset generator: { gen, label, presets, params: [...] }. A preset seeds the defaults (a style changes them). */
export function describeGen(gen, preset = null) {
  const G = GENERATORS[gen];
  if (!G) return null;
  const seed = preset && G.presets?.[preset] ? G.presets[preset] : {};
  let params = describeParams(G.norm, seed);
  // Params that are maps of optional entries, spelled out: a character's
  // parts by slot, a building's per-side overrides. (Each is probed like any
  // other: an option is listed only if the normalizer keeps it.)
  if (gen === 'character') {
    params = params.flatMap((d) => (d.key !== 'parts' ? [d] : SLOTS.map((slot) => {
      const opts = partKinds(slot).filter((k) => G.norm({ parts: { [slot]: k } }).parts[slot] === k);
      return { key: `parts.${slot}`, type: 'enum', default: null, optional: true, options: opts, note: 'over the costume; none takes the costume\'s off' };
    })));
  }
  if (gen === 'building') {
    for (const side of structure.SIDES) {
      const n = (q) => G.norm({ ...seed, sides: { [side]: q } }).sides?.[side] || {};
      params.push({ key: `sides.${side}.windows`, type: 'enum', default: null, optional: true, options: structure.WINDOW_KINDS.filter((k) => n({ windows: k }).windows === k), note: 'this side only' });
      params.push({ key: `sides.${side}.count`, type: 'number', default: null, optional: true, min: n({ count: -BIG }).count, max: n({ count: BIG }).count, int: true, note: 'windows per floor on this side' });
      if (side !== 'front') params.push({ key: `sides.${side}.door`, type: 'bool', default: null, optional: true, note: 'an extra door in this wall' });
    }
  }
  return { gen, label: G.label, presets: Object.keys(G.presets || {}), params };
}

/** What every object has, whatever its type: transform, material, physics. */
export function describeObject() {
  const n = (o) => normalizeObject({ type: 'box', ...o });
  const mat = describeParams((m) => n({ material: m }).material, { preset: 'concrete' });
  const phys = describeParams((ph) => n({ physics: ph }).physics);
  return {
    fields: [
      { key: 'id', type: 'text', note: 'unique; scene.mjs picks <type>_<n>' },
      { key: 'name', type: 'text' },
      { key: 'parent', type: 'text', note: 'an id, or null' },
      { key: 'position', type: 'vec3', note: 'metres, in the parent frame; origin = the centre of the box (an asset: its base)' },
      { key: 'rotation', type: 'vec3', note: 'degrees, intrinsic XYZ; a road turns about Y only' },
    ],
    material: mat.map((m) => (m.key === 'preset' ? { ...m, type: 'enum', options: Object.keys(PRESETS) } : m)),
    physics: phys,
  };
}

export const TYPE_NAMES = Object.keys(TYPES);
export const GEN_NAMES = Object.keys(GENERATORS);

/** One param as a line of text. */
export function paramLine(p, label = '') {
  const fmt = (v) => (Array.isArray(v) ? `[${v.join(', ')}]` : JSON.stringify(v));
  const bits = [];
  if (p.type === 'number') {
    if (p.locked) bits.push(`held at ${p.min} by other params (another style or roof frees it)`);
    else if (p.min !== undefined && p.max !== undefined) bits.push(`${p.min}..${p.max}`);
    else if (p.min !== undefined) bits.push(`>= ${p.min}`);
    else if (p.max !== undefined) bits.push(`<= ${p.max}`);
    if (p.int) bits.push('whole');
  } else if (p.type.startsWith('vec')) {
    if (p.min) bits.push(`each >= ${Math.min(...p.min)}`);
    if (p.max) bits.push(`each <= ${Math.max(...p.max)}`);
  } else if (p.type === 'enum') bits.push(p.options ? p.options.join(' | ') : 'one of a fixed set');
  else if (p.type === 'list') bits.push(`${p.items} items by default`);
  else if (p.type === 'data') bits.push(p.note);
  if (p.type === 'bool' && p.locked) bits.push('held by other params');
  if (p.depends) bits.push('range depends on other params');
  if (p.auto) bits.push('null = automatic');
  if (p.optional) bits.push('optional: leave it out for the default');
  return `  ${p.key.padEnd(18)} ${p.type.padEnd(7)} default ${fmt(p.default).slice(0, 48).padEnd(14)} ${bits.join('; ')}${label ? `  -- ${label}` : ''}`;
}
