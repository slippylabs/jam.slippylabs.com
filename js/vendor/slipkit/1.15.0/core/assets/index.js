// The asset registry: a spec -> geometry, cached; plus the collider it gets.
//
//   spec = { name, gen, params }   gen is one of GENERATORS' keys
//
// Every generator returns geom-style triangles with origin at the BOTTOM
// CENTRE of the asset (so it stands on whatever it is placed on). A scene's
// `mesh` objects point at `scene.assets[id]`; compile.js turns that into a
// prim whose mesh AND collider are this one geometry.

import { latheGeom, normalizeLathe, LATHE_PRESETS } from './lathe.js';
import { extrudeGeom, normalizeExtrude, EXTRUDE_PRESETS } from './extrude.js';
import { sweepGeom, normalizeSweep, SWEEP_PRESETS } from './sweep.js';
import { voxelGeom, normalizeVoxels, VOXEL_PRESETS } from './voxels.js';
import { treeGeom, normalizeTree, rockGeom, normalizeRock, crystalGeom, normalizeCrystal } from './nature.js';
import { propGeom, normalizeProp, PROP_KINDS } from './props.js';
import { characterGeom, normalizeCharacter } from './character.js';
import { buildingGeom, normalizeBuildingAsset, BUILDING_PRESETS } from './structure.js';
import { vehicleGeom, normalizeVehicle, VEHICLE_PRESETS } from './vehicle.js';
import { animalGeom, normalizeAnimal, ANIMAL_PRESETS } from './animal.js';
import { boundsOf } from './mesh.js';

export const GENERATORS = {
  lathe: { label: 'Lathe', icon: '\u{1F3FA}', make: latheGeom, norm: normalizeLathe, presets: LATHE_PRESETS },
  extrude: { label: 'Extrude', icon: '⭐', make: extrudeGeom, norm: normalizeExtrude, presets: EXTRUDE_PRESETS },
  sweep: { label: 'Sweep', icon: '〰', make: sweepGeom, norm: normalizeSweep, presets: SWEEP_PRESETS },
  voxels: { label: 'Voxels', icon: '\u{1F9CA}', make: voxelGeom, norm: (p) => { const n = normalizeVoxels(p); delete n.cells; return n; }, presets: VOXEL_PRESETS },
  tree: { label: 'Tree', icon: '\u{1F333}', make: treeGeom, norm: normalizeTree, presets: { oak: { species: 'oak' }, pine: { species: 'pine' }, birch: { species: 'birch' }, palm: { species: 'palm' }, dead: { species: 'dead' } } },
  rock: { label: 'Rock', icon: '\u{1FAA8}', make: rockGeom, norm: normalizeRock, presets: { boulder: { size: 1.2 }, pebble: { size: 0.3, roughness: 0.2 }, slab: { size: 1.6, flatness: 0.4 } } },
  crystal: { label: 'Crystal', icon: '\u{1F48E}', make: crystalGeom, norm: normalizeCrystal, presets: { blue: {}, amethyst: { color: '#b86bff', color2: '#7a3ad8' }, ember: { color: '#ff8a3a', color2: '#ffd24a' } } },
  prop: { label: 'Props', icon: '\u{1FA91}', make: propGeom, norm: normalizeProp, presets: Object.fromEntries(PROP_KINDS.map((k) => [k, { kind: k }])) },
  building: { label: 'Building', icon: '\u{1F3E0}', make: buildingGeom, norm: normalizeBuildingAsset, presets: BUILDING_PRESETS },
  vehicle: { label: 'Vehicle', icon: '\u{1F697}', make: vehicleGeom, norm: normalizeVehicle, presets: VEHICLE_PRESETS },
  animal: { label: 'Animal', icon: '\u{1F415}', make: animalGeom, norm: normalizeAnimal, presets: Object.fromEntries(Object.keys(ANIMAL_PRESETS).map((k) => [k, { kind: k }])) },
  character: { label: 'Character', icon: '\u{1F9CD}', make: characterGeom, norm: normalizeCharacter, presets: { villager: {}, knight: { palette: { shirt: '#9aa0a8', pants: '#4a4f55', hair: '#1a1410' } }, kid: { height: 1.2, head: 1.35, palette: { shirt: '#e8674a' } } } },
};

export function normalizeAsset(a = {}) {
  const gen = GENERATORS[a.gen] ? a.gen : 'lathe';
  return {
    name: typeof a.name === 'string' && a.name ? a.name.slice(0, 60) : GENERATORS[gen].label,
    gen,
    params: GENERATORS[gen].norm(a.params || {}),
  };
}

/**
 * Stand it on y = 0. Generators aim for it, but a tilted crystal, a sweep's
 * tube round its path or a lid's curve can dip below (or float above) by a
 * few centimetres -- and a placed asset then sinks into, or hovers over, the
 * ground. Characters are exact already and carry a skeleton, so they are left be.
 */
function groundIt(g) {
  if (g.skin) return;
  const P = g.positions;
  let lo = Infinity;
  for (let i = 1; i < P.length; i += 3) lo = Math.min(lo, P[i]);
  if (!Number.isFinite(lo) || Math.abs(lo) < 1e-9) return;
  for (let i = 1; i < P.length; i += 3) P[i] -= lo;
  for (const pt of g.parts) if (pt.centroid) pt.centroid = [pt.centroid[0], pt.centroid[1] - lo, pt.centroid[2]];
  if (g.colliderBoxes) g.colliderBoxes = g.colliderBoxes.map((b) => ({ ...b, offset: [b.offset[0], b.offset[1] - lo, b.offset[2]] }));
}

const cache = new Map();
/** The geometry of an asset spec (cached; do not mutate the result). */
export function assetGeometry(spec) {
  const a = normalizeAsset(spec);
  const key = a.gen + JSON.stringify(a.params);
  let g = cache.get(key);
  if (!g) {
    g = GENERATORS[a.gen].make(a.params);
    groundIt(g);
    g.bounds = boundsOf(g);
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    cache.set(key, g);
  }
  return g;
}

/**
 * The collider shape for an asset, in its local frame.
 *   auto    -> static: exact trimesh (or voxel boxes); dynamic: convex hull (or voxel boxes)
 *   trimesh -> exact triangles (static and kinematic only -- Rapier cannot simulate a dynamic trimesh well)
 *   hull    -> convex hull of the vertices
 *   box     -> the bounding box
 */
export function assetShape(spec, mode = 'auto', role = 'static') {
  const g = assetGeometry(spec);
  const B = g.bounds;
  const box = { kind: 'box', half: B.max.map((v, i) => Math.max(1e-3, (v - B.min[i]) / 2)), center: B.min.map((v, i) => (v + B.max[i]) / 2) };
  if (mode === 'box' || g.skin) return { kind: 'compound', parts: [{ half: box.half, offset: box.center }] };
  if (g.colliderBoxes && (mode === 'auto' || mode === 'trimesh')) return { kind: 'compound', parts: g.colliderBoxes.map((b) => ({ half: b.half, offset: b.offset })) };
  if (mode === 'hull' || (mode === 'auto' && role === 'dynamic')) {
    // Unique vertices (the hull only needs the points).
    const seen = new Set(), pts = [];
    const P = g.positions;
    for (let i = 0; i < P.length; i += 3) { const k = `${P[i].toFixed(4)},${P[i + 1].toFixed(4)},${P[i + 2].toFixed(4)}`; if (!seen.has(k)) { seen.add(k); pts.push([P[i], P[i + 1], P[i + 2]]); } }
    return { kind: 'hull', points: pts };
  }
  const n = g.positions.length / 3;
  return { kind: 'trimesh', vertices: g.positions, indices: Uint32Array.from({ length: n }, (_, i) => i) };
}

export { boundsOf };
