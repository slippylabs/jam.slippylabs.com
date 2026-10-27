// The scene document: what the studio saves and a game loads.
//
//   { format: 'slipstudio.scene', version: 1, name, world: { size }, budget, objects: [...] }
//
// Every object:
//   id, name, type, parent (id or null),
//   position [x,y,z] metres, rotation [x,y,z] degrees (intrinsic XYZ),
//   params   -- per type, below. Sizes live HERE, never in a scale, because
//               a physics collider cannot be scaled and a scaled mesh with an
//               unscaled collider is exactly the drift this kit exists to stop.
//   material -- { preset, ...overrides }   (see materials.js)
//   physics  -- { role: static|dynamic|kinematic|none, friction, restitution, density }
//   visible, castShadow, receiveShadow, tags
//
// Every primitive's origin is the CENTRE of its bounding box.
//
// normalizeScene() fills defaults and clamps; validateScene() reports what it
// cannot fix. Both are pure. normalize is idempotent (tools/compile.mjs).

import { PRESETS } from './materials.js';
import { normalizeTerrain, TERRAIN_DEFAULTS } from './terrain.js';
import { SCATTER_KINDS } from './scatter.js';
import { normalizeAsset } from './assets/index.js';
import { normalizeRoad, ROAD_DEFAULTS } from './road.js';

export const FORMAT = 'slipstudio.scene';
export const VERSION = 1;

export const TYPES = {
  box:      { geometry: true,  params: { size: [1, 1, 1] } },
  sphere:   { geometry: true,  params: { radius: 0.5, segments: 32 } },
  cylinder: { geometry: true,  params: { radius: 0.5, height: 1, segments: 32 } },
  ramp:     { geometry: true,  params: { size: [2, 1, 3] } },           // rises toward +z
  stairs:   { geometry: true,  params: { width: 2, rise: 1.2, run: 2.4, steps: 6 } }, // climbs toward +z
  rail:     { geometry: true,  params: { length: 4, radius: 0.04, segments: 12 } },   // along x
  model:    { geometry: true,  params: { src: '', size: [1, 1, 1] } },
  terrain:  { geometry: true,  params: TERRAIN_DEFAULTS },                  // origin: footprint centre, height 0
  scatter:  { geometry: true,  params: { kind: 'tree', count: 80, minDist: 2.5, area: [40, 40], seed: 1, slopeMax: 32, heightMin: -1000, heightMax: 1000, scaleMin: 0.8, scaleMax: 1.3, collide: true, surface: 'auto', colorA: '#4f8a3a', colorB: '#6b4a2f' } },
  zone:     { geometry: false, params: { size: [4, 3, 4], event: 'checkpoint', label: '', once: false } },   // a sensor volume; never rendered in a game
  prefab:   { geometry: false, params: { prefab: '' } },                    // an instance of scene.prefabs[prefab]
  mesh:     { geometry: true,  params: { asset: '', collider: 'auto', clip: '' } },   // an instance of scene.assets[asset]; origin at its base
  road:     { geometry: true,  params: ROAD_DEFAULTS },                     // a road or path along points (local), draped on the ground; turns about Y only
  spawn:    { geometry: false, params: {} },
  group:    { geometry: false, params: {} },
};

export const ZONE_EVENTS = ['checkpoint', 'damage', 'heal', 'win', 'lose', 'spawn', 'music', 'custom'];

export const ROLES = ['static', 'dynamic', 'kinematic', 'none'];

export const WORLD_SIZE = 200;
export const WORLD_SIZES = [100, 200, 500, 1000, 2000, 4000];

const MIN = 0.001;

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec3 = (v, d) => (Array.isArray(v) && v.length === 3 ? v.map((x, i) => num(x, d[i])) : d.slice());
const pos = (v, d) => Math.max(MIN, num(v, d));
const int = (v, d, lo, hi) => Math.max(lo, Math.min(hi, Math.round(num(v, d))));

function normParams(type, p = {}) {
  const d = TYPES[type].params;
  switch (type) {
    case 'box':
    case 'ramp':
      return { size: vec3(p.size, d.size).map((x) => Math.max(MIN, x)) };
    case 'sphere':
      return { radius: pos(p.radius, d.radius), segments: int(p.segments, d.segments, 6, 96) };
    case 'cylinder':
      return { radius: pos(p.radius, d.radius), height: pos(p.height, d.height), segments: int(p.segments, d.segments, 3, 96) };
    case 'stairs':
      return { width: pos(p.width, d.width), rise: pos(p.rise, d.rise), run: pos(p.run, d.run), steps: int(p.steps, d.steps, 1, 64) };
    case 'rail':
      return { length: pos(p.length, d.length), radius: pos(p.radius, d.radius), segments: int(p.segments, d.segments, 3, 64) };
    case 'model':
      return { src: typeof p.src === 'string' ? p.src : '', size: vec3(p.size, d.size).map((x) => Math.max(MIN, x)) };
    case 'terrain':
      return normalizeTerrain(p);
    case 'road':
      return normalizeRoad(p);
    case 'scatter': {
      const hex = (v, dd) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : dd);
      const smin = Math.max(0.05, num(p.scaleMin, d.scaleMin));
      return {
        kind: SCATTER_KINDS.includes(p.kind) || (typeof p.kind === 'string' && /^asset:[\w-]{1,60}$/.test(p.kind)) ? p.kind : d.kind,
        count: int(p.count, d.count, 0, 5000),
        minDist: Math.max(0.1, num(p.minDist, d.minDist)),
        area: Array.isArray(p.area) && p.area.length === 2 ? p.area.map((v, i) => Math.max(0.5, num(v, d.area[i]))) : d.area.slice(),
        seed: int(p.seed, d.seed, 0, 2 ** 31),
        slopeMax: Math.max(0, Math.min(90, num(p.slopeMax, d.slopeMax))),
        heightMin: num(p.heightMin, d.heightMin), heightMax: num(p.heightMax, d.heightMax),
        scaleMin: smin, scaleMax: Math.max(smin, num(p.scaleMax, d.scaleMax)),
        collide: typeof p.collide === 'boolean' ? p.collide : d.collide,
        surface: ['auto', 'terrain', 'any'].includes(p.surface) ? p.surface : 'auto',
        colorA: hex(p.colorA, d.colorA), colorB: hex(p.colorB, d.colorB),
      };
    }
    case 'zone':
      return {
        size: vec3(p.size, d.size).map((x) => Math.max(0.05, x)),
        event: ZONE_EVENTS.includes(p.event) ? p.event : d.event,
        label: typeof p.label === 'string' ? p.label.slice(0, 60) : '',
        once: typeof p.once === 'boolean' ? p.once : false,
      };
    case 'prefab':
      return { prefab: typeof p.prefab === 'string' ? p.prefab.slice(0, 80) : '' };
    case 'mesh':
      return {
        asset: typeof p.asset === 'string' ? p.asset.slice(0, 80) : '',
        collider: ['auto', 'trimesh', 'hull', 'box', 'none'].includes(p.collider) ? p.collider : 'auto',
        clip: typeof p.clip === 'string' ? p.clip.slice(0, 20) : '',
      };
    default:
      return {};
  }
}

function normMaterial(m = {}, type) {
  const fallback = type === 'spawn' ? 'marker' : type === 'terrain' || type === 'mesh' || type === 'road' ? 'terrain' : 'concrete';
  const out = { preset: PRESETS[m.preset] ? m.preset : fallback };
  for (const k of ['color', 'emissive']) if (typeof m[k] === 'string') out[k] = m[k];
  for (const k of ['roughness', 'metalness', 'opacity']) if (typeof m[k] === 'number') out[k] = Math.max(0, Math.min(1, m[k]));
  if (typeof m.emissiveIntensity === 'number') out.emissiveIntensity = Math.max(0, Math.min(50, m.emissiveIntensity));
  if (typeof m.flat === 'boolean') out.flat = m.flat;
  if (m.kind === 'standard' || m.kind === 'toon' || m.kind === 'basic') out.kind = m.kind;
  if (m.texture && typeof m.texture === 'object') out.texture = normalizeTextureRef(m.texture);
  if (typeof m.shader === 'string' && m.shader) out.shader = m.shader.slice(0, 40);
  return out;
}

/** A procedural texture reference on a material: { kind, seed, scale, colors } -- see texgen.js. */
function normalizeTextureRef(t) {
  const kinds = ['noise', 'bricks', 'planks', 'tiles', 'grunge', 'grid'];
  const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
  return {
    kind: kinds.includes(t.kind) ? t.kind : 'noise',
    seed: Math.round(num(t.seed, 1)) >>> 0,
    repeat: Math.max(0.05, Math.min(100, num(t.repeat, 1))),
    colorA: hex(t.colorA, '#9c9a94'), colorB: hex(t.colorB, '#6d6a64'),
    bump: Math.max(0, Math.min(4, num(t.bump, 1))),
  };
}

function normPhysics(ph = {}, type) {
  const fallback = TYPES[type]?.geometry ? 'static' : 'none';
  // Terrain and scatter never move; a zone is a sensor, handled by zones.js.
  if (type === 'terrain' || type === 'scatter' || type === 'road') ph = { ...ph, role: ph.role === 'none' ? 'none' : 'static' };
  if (type === 'zone' || type === 'prefab') ph = { ...ph, role: 'none' };
  return {
    role: ROLES.includes(ph.role) ? ph.role : fallback,
    friction: Math.max(0, Math.min(4, num(ph.friction, 0.7))),
    restitution: Math.max(0, Math.min(1, num(ph.restitution, 0.1))),
    density: Math.max(0.001, Math.min(100, num(ph.density, 1))),
  };
}

export function normalizeObject(o, i = 0) {
  const type = TYPES[o?.type] ? o.type : 'box';
  return {
    id: typeof o?.id === 'string' && o.id ? o.id : `obj${i + 1}`,
    name: typeof o?.name === 'string' && o.name ? o.name.slice(0, 80) : `${type} ${i + 1}`,
    type,
    parent: typeof o?.parent === 'string' && o.parent ? o.parent : null,
    position: vec3(o?.position, [0, 0, 0]),
    // A road's cross-section stays level: it turns about Y and nothing else.
    rotation: type === 'road' ? [0, vec3(o?.rotation, [0, 0, 0])[1], 0] : vec3(o?.rotation, [0, 0, 0]),
    params: normParams(type, o?.params),
    material: normMaterial(o?.material, type),
    physics: normPhysics(o?.physics, type),
    visible: o?.visible !== false,
    castShadow: o?.castShadow !== false,
    receiveShadow: o?.receiveShadow !== false,
    tags: Array.isArray(o?.tags) ? o.tags.filter((t) => typeof t === 'string').slice(0, 16) : [],
  };
}

export function normalizeScene(doc = {}) {
  const objects = (Array.isArray(doc.objects) ? doc.objects : []).map(normalizeObject);
  // Duplicate ids are repaired, not merely reported: an id is how the renderer
  // and the physics world find the same object, and two of them sharing one
  // means one of the pair silently has no collider.
  const seen = new Set();
  for (const o of objects) {
    let id = o.id, n = 2;
    while (seen.has(id)) id = `${o.id}_${n++}`;
    o.id = id;
    seen.add(id);
  }
  for (const o of objects) if (o.parent && !seen.has(o.parent)) o.parent = null;
  return {
    format: FORMAT,
    version: VERSION,
    name: typeof doc.name === 'string' && doc.name ? doc.name.slice(0, 80) : 'Untitled scene',
    prefabs: normalizePrefabs(doc.prefabs),
    shaders: normalizeShaders(doc.shaders),
    assets: normalizeAssets(doc.assets),
    // The space being built in, metres square: the studio's grid covers it
    // and its size sliders reach it. A game may ignore it.
    world: { size: int(doc.world?.size, WORLD_SIZE, 50, 4000) },
    budget: {
      triangles: int(doc.budget?.triangles, 150000, 1000, 10000000),
      drawCalls: int(doc.budget?.drawCalls, 300, 10, 100000),
    },
    objects,
  };
}

/**
 * Prefabs: { id: { name, objects: [...] } }, the objects in the prefab's own
 * frame. Kept inside the scene so a scene.json is self-contained for a game.
 */
export function normalizePrefabs(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const [id, pf] of Object.entries(p).slice(0, 200)) {
    if (!/^[\w-]{1,60}$/.test(id) || !pf || !Array.isArray(pf.objects)) continue;
    const inner = normalizeScene({ objects: pf.objects });
    out[id] = { name: typeof pf.name === 'string' && pf.name ? pf.name.slice(0, 60) : id, objects: inner.objects };
  }
  return out;
}

/**
 * Custom shader snippets: { id: { name, vertex, fragment } }. Each is GLSL
 * spliced into a MeshStandardMaterial by kit/render/shaders.js at two hooks:
 * `vertex` runs after `transformed` is set (move vertices), `fragment` runs
 * after lighting with `outgoingLight` in scope (recolour). Uniforms available:
 * uTime, uParam (0..1), and vUv / vWorldPos.
 */
export function normalizeShaders(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const [id, sh] of Object.entries(p).slice(0, 50)) {
    if (!/^[\w-]{1,40}$/.test(id) || !sh) continue;
    out[id] = {
      name: typeof sh.name === 'string' ? sh.name.slice(0, 60) : id,
      vertex: typeof sh.vertex === 'string' ? sh.vertex.slice(0, 8000) : '',
      fragment: typeof sh.fragment === 'string' ? sh.fragment.slice(0, 8000) : '',
      param: typeof sh.param === 'number' && Number.isFinite(sh.param) ? Math.max(0, Math.min(1, sh.param)) : 0.5,
    };
  }
  return out;
}

/** Generated assets: { id: { name, gen, params } } -- see kit/core/assets. */
export function normalizeAssets(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const [id, a] of Object.entries(p).slice(0, 500)) {
    if (!/^[\w-]{1,60}$/.test(id) || !a) continue;
    out[id] = normalizeAsset(a);
  }
  return out;
}

/** Problems normalize cannot fix: parent cycles. Returns [{id, msg}]. */
export function validateScene(doc) {
  const errs = [];
  if (doc.format !== FORMAT) errs.push({ id: null, msg: `format is ${doc.format}, expected ${FORMAT}` });
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  for (const o of doc.objects) {
    const chain = new Set([o.id]);
    let p = o.parent;
    while (p) {
      if (chain.has(p)) { errs.push({ id: o.id, msg: 'parent cycle' }); break; }
      chain.add(p);
      p = byId.get(p)?.parent || null;
    }
  }
  return errs;
}

let counter = 0;
/** A fresh id that does not collide with anything in `doc`. */
export function newId(doc, type = 'obj') {
  const ids = new Set(doc.objects.map((o) => o.id));
  let id;
  do { id = `${type}_${(Date.now() % 1e6).toString(36)}${(counter++).toString(36)}`; } while (ids.has(id));
  return id;
}
