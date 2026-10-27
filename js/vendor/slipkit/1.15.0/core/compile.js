// compileScene: the ONE place a scene document becomes primitives.
//
// Each primitive carries a world transform (p, q), its params, a resolved
// material, its physics settings, and a collider SHAPE in its local frame.
// kit/render/build.js makes meshes from these; kit/core/physics.js makes
// colliders from these. Neither reads the document. That is the rule that
// keeps a mesh and its collider from drifting apart -- the bug this estate has
// shipped twice by keeping a second copy of the geometry.
//
// Shapes:
//   { kind: 'box', half: [hx,hy,hz] }
//   { kind: 'ball', r }
//   { kind: 'cylinder', r, halfH }            (axis = local Y)
//   { kind: 'hull', points: [[x,y,z], ...] }
//   { kind: 'compound', parts: [{ half, offset }] }   (boxes)

import { normalizeScene } from './schema.js';
import { resolveMaterial } from './materials.js';
import { stairsParts, rampHull } from './geom.js';
import { terrainHeights, normalizeTerrain } from './terrain.js';
import { placeScatter, instanceShape } from './scatter.js';
import { assetShape, assetGeometry, normalizeAsset } from './assets/index.js';
import { roadGeometry, roadStations, roadProfile, drapeRoad, roadLayers, gradeHeights, distanceToCentreline, roadColours, ROAD_LIFT, LAYER_STEP, KERB, GRADE_DROP } from './road.js';
import { dropY } from './raycast.js';
import { worldLine, meetingPoints, planJunction, inZone, levelOn, chordSag, KERB_LIP, FILLET_TUCK, CROSSWALK, BAR_PROUD as BAR_PROUD_ } from './junction.js';
import { qFromEulerDeg, composeTRS, qmul, qaxis, qrot, qconj, add, sub } from './vec.js';

// A rail is a Y-axis cylinder turned onto X. Folding the turn into the
// primitive's quaternion means mesh and collider both get it for free.
export const RAIL_TURN = qaxis([0, 0, 1], Math.PI / 2);

export function shapeFor(type, p) {
  switch (type) {
    case 'box': case 'model': return { kind: 'box', half: p.size.map((s) => s / 2) };
    case 'sphere': return { kind: 'ball', r: p.radius };
    case 'cylinder': return { kind: 'cylinder', r: p.radius, halfH: p.height / 2 };
    case 'rail': return { kind: 'cylinder', r: p.radius, halfH: p.length / 2 };
    case 'ramp': return { kind: 'hull', points: rampHull(p) };
    case 'stairs': return { kind: 'compound', parts: stairsParts(p) };
    case 'terrain': {
      const t = normalizeTerrain(p);
      const heights = terrainHeights(t);
      let mn = Infinity, mx = -Infinity;
      for (const v of heights) { if (v < mn) mn = v; if (v > mx) mx = v; }
      return { kind: 'heightfield', res: t.res, size: t.size, heights, minY: mn, maxY: mx };
    }
    default: return null;
  }
}

/** Local-frame corner points that bound a shape (for AABBs and shadow fitting). */
export function shapeCorners(shape) {
  const box = (h, o = [0, 0, 0]) => {
    const out = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push([o[0] + sx * h[0], o[1] + sy * h[1], o[2] + sz * h[2]]);
    return out;
  };
  switch (shape.kind) {
    case 'box': return box(shape.half);
    case 'ball': return box([shape.r, shape.r, shape.r]);
    case 'cylinder': return box([shape.r, shape.halfH, shape.r]);
    case 'hull': return shape.points;
    case 'compound': return shape.parts.flatMap((q) => box(q.half, q.offset));
    case 'trimesh': case 'hullpts': {
      const V = shape.vertices || shape.points.flat();
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < V.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], V[i + k]); hi[k] = Math.max(hi[k], V[i + k]); }
      return box(hi.map((v, k) => Math.max(1e-4, (v - lo[k]) / 2)), hi.map((v, k) => (v + lo[k]) / 2));
    }
    case 'heightfield': {
      const hx = shape.size[0] / 2, hz = shape.size[1] / 2, cy = (shape.minY + shape.maxY) / 2, hy = Math.max(1e-4, (shape.maxY - shape.minY) / 2);
      return box([hx, hy, hz], [0, cy, 0]);
    }
    default: return [];
  }
}

export function aabbOf(prim) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const c of shapeCorners(prim.shape)) {
    const w = add(prim.p, qrot(prim.q, c));
    for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], w[i]); hi[i] = Math.max(hi[i], w[i]); }
  }
  return { min: lo, max: hi };
}

/**
 * Replace every prefab instance's contents with a copy of the prefab's
 * objects, ids namespaced `<instance>/<child>`, parented under the instance
 * (which then behaves exactly like a group). Nested prefabs expand too, to a
 * depth of 4, and a prefab that contains itself stops there.
 */
export function expandPrefabs(doc) {
  const objects = doc.objects.slice();
  let frontier = objects.filter((o) => o.type === 'prefab');
  for (let depth = 0; depth < 4 && frontier.length; depth++) {
    const next = [];
    for (const inst of frontier) {
      const pf = doc.prefabs?.[inst.params.prefab];
      if (!pf) continue;
      for (const c of pf.objects) {
        const copy = { ...c, id: `${inst.id}/${c.id}`, name: `${inst.name} ${c.id}`, parent: c.parent ? `${inst.id}/${c.parent}` : inst.id, prefabOf: inst.id };
        objects.push(copy);
        if (c.type === 'prefab') next.push(copy);
      }
    }
    frontier = next;
  }
  return objects;
}

/**
 * Roads: measure the ground under each one (terrain first; otherwise the
 * solid surface just below where it was drawn), lift crossing roads onto
 * different layers, then build one static trimesh per road from the SAME
 * triangles the renderer draws.
 */
function compileRoads(roads, prims, visibleOf, grow) {
  const base = { prims: prims.slice() };
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of base.prims) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p.aabb.min[i]); hi[i] = Math.max(hi[i], p.aabb.max[i]); }
  base.bounds = base.prims.length ? { min: lo, max: hi } : { min: [0, 0, 0], max: [0, 0, 0] };
  const solid = (p) => p.physics.role !== 'dynamic' && p.physics.role !== 'none' && p.instanceOf === undefined;
  const isTerrain = (p) => p.type === 'terrain';
  const hasTerrain = base.prims.some(isTerrain);
  const isRoad = (p) => p.type === 'road';
  const groundAt = (mode, lift) => (x, z, y) => {
    let g = null, soft = false;
    if (hasTerrain) {
      const t = dropY(base, x, z, { filter: isTerrain });
      if (t) { g = t.y; soft = true; }
    }
    if (g === null && mode !== 'terrain') {
      const h = dropY(base, x, z, { fromY: y + 1.5, filter: (p) => solid(p) && !isRoad(p) });
      if (h) g = h.y;
    }
    // Where it crosses a road laid before it, it rides one layer above THAT
    // road's top. Layers alone only separate two roads on flat ground: on a
    // slope each measures different ground, and their tops met by chance.
    const r = dropY(base, x, z, { fromY: 1e5, filter: isRoad });
    if (r) { const over = r.y + LAYER_STEP - lift; return { y: g === null ? over : Math.max(g, over), floor: g === null ? over : g, soft, over }; }
    return g === null ? null : { y: g, floor: g, soft };
  };
  // A road turns about Y only (schema.js), but a tilted parent group could
  // still tip it: keep the yaw and drop the rest.
  const yawOnly = (q) => { const f = qrot(q, [1, 0, 0]); return qaxis([0, 1, 0], Math.atan2(-f[2], f[0])); };
  const items = roads.map(({ o, w }) => {
    const q = yawOnly(w.q);
    const toWorld = (v) => add(w.p, qrot(q, v));
    const st = roadStations(o.params);
    const hw = o.params.width / 2 * 2;   // miters reach up to twice the half-width
    const lo2 = [Infinity, Infinity], hi2 = [-Infinity, -Infinity];
    for (const s of st) { const c = toWorld([s.x, 0, s.z]); lo2[0] = Math.min(lo2[0], c[0] - hw); lo2[1] = Math.min(lo2[1], c[2] - hw); hi2[0] = Math.max(hi2[0], c[0] + hw); hi2[1] = Math.max(hi2[1], c[2] + hw); }
    return { o, w, q, toWorld, box: { min: lo2, max: hi2 } };
  });
  const layers = roadLayers(items.map((it) => it.box));

  // Junctions, from footprints alone and BEFORE any road is draped: a road
  // crossing a street must sit on its carriageway, not on kerbs the junction
  // is about to remove. masks[a].get(b)[i][k]: profile point k of road a's
  // station i lies within road b's width (+50 cm). A later road set to bridge
  // what it crosses makes no junction.
  const masks = items.map(() => new Map());
  const geo = items.map((it) => {
    const st = roadStations(it.o.params), pr = roadProfile(it.o.params).pts;
    return { st, pr, iq: qconj(it.q), hw: it.o.params.width / 2 };
  });
  // Junction plans (kit/core/junction.js): where each pair meets, its kerb
  // corners, fillets and crossings -- in plan only; heights come after the
  // drape. A street's pavement also lies flat in a corner's zone, so the
  // rounded kerb piece can stand there.
  const lines = items.map((it) => worldLine(it.o.params, it.toWorld));
  const plans = new Map();
  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length; b++) {
      const A = items[a].box, B = items[b].box;
      if (A.min[0] > B.max[0] || B.min[0] > A.max[0] || A.min[1] > B.max[1] || B.min[1] > A.max[1]) continue;
      if (items[b].o.params.crossing === 'bridge') continue;
      const pa = items[a].o.params, pb = items[b].o.params;
      const meets = meetingPoints(lines[a], lines[b], pa.width / 2, pb.width / 2)
        .map((mp) => planJunction(mp, { params: pa, line: lines[a] }, { params: pb, line: lines[b] }));
      if (meets.length) plans.set(`${a},${b}`, meets);
      for (const [x, y] of [[a, b], [b, a]]) {
        const me = geo[x], other = geo[y], ow = items[y].w.p;
        const zones = meets.flatMap((j) => j.zones.filter((z) => z.road === (x === a ? 0 : 1)));
        let any = false;
        // The other road's box, grown by its corners' reach: anything outside
        // is neither in it nor in a corner zone (most points, so most work).
        const ob = items[y].box, zr = Math.max(0, ...zones.map((z) => z.reach)) + 2;
        const m = me.st.map((s) => me.pr.map((q) => {
          const wpt = items[x].toWorld([s.x + s.tz * q.u * s.m, 0, s.z - s.tx * q.u * s.m]);
          if (wpt[0] < ob.min[0] - zr || wpt[0] > ob.max[0] + zr || wpt[2] < ob.min[1] - zr || wpt[2] > ob.max[1] + zr) return 0;
          const l = qrot(other.iq, sub(wpt, ow));
          const hit = distanceToCentreline(other.st, items[y].o.params.closed, l[0], l[2]) <= other.hw + 0.5
            || (q.h > 0 && zones.some((z) => inZone(z, [wpt[0], wpt[2]])));
          if (hit) any = true;
          return hit ? 1 : 0;
        }));
        if (any) masks[x].set(y, m);
      }
    }
  }
  const combine = (x, skip = null) => {
    if (!masks[x].size) return null;
    const N = geo[x].st.length, K = geo[x].pr.length;
    const out = Array.from({ length: N }, () => new Array(K).fill(0));
    for (const [y, m] of masks[x]) if (!skip || !skip.has(y)) for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) if (m[i][k]) out[i][k] = 1;
    return out.some((r) => r.some(Boolean)) ? out : null;
  };

  const built = [];
  const makePrim = (o, w, q, drape, layer) => {
    const g = roadGeometry(o.params, drape);
    const role = o.physics.role === 'none' ? 'none' : 'static';
    const prim = {
      id: o.id, name: o.name, type: 'road', params: o.params, drape, layer, bridges: g.bridges,
      p: w.p, q,
      shape: role === 'none' ? { kind: 'compound', parts: [] } : { kind: 'trimesh', vertices: g.positions, indices: Uint32Array.from({ length: g.positions.length / 3 }, (_, i) => i) },
      material: resolveMaterial(o.material), physics: { ...o.physics, role },
      visible: visibleOf(o), castShadow: o.castShadow, receiveShadow: o.receiveShadow, tags: o.tags,
    };
    const B = g.bounds;
    prim.aabb = aabbOf({ ...prim, shape: { kind: 'compound', parts: [{ half: B.max.map((v, i) => Math.max(1e-4, (v - B.min[i]) / 2)), offset: B.min.map((v, i) => (v + B.max[i]) / 2) }] } });
    return prim;
  };
  items.forEach(({ o, w, q, toWorld }, k) => {
    const lift = ROAD_LIFT + LAYER_STEP * layers[k];
    const drape = drapeRoad(o.params, toWorld, groundAt(o.params.drape, lift), lift, layers[k]);
    const jm = combine(k);
    if (jm) drape.junction = jm;
    const prim = makePrim(o, w, q, drape, layers[k]);
    prims.push(prim);
    if (prim.physics.role !== 'none' && prim.visible) base.prims.push(prim);   // the next road can ride over this one
    built.push({ prim, toWorld, lift, k });
  });

  // A pair that overlapped on the map but did not MEET -- the later road
  // bridged the earlier one, or passed under it -- keeps its kerbs and
  // markings: no junction under an overpass. (Their levels never depended
  // on it, so only the geometry is rebuilt.)
  const notMet = items.map(() => new Set());
  for (let x = 0; x < items.length; x++) {
    for (const y of masks[x].keys()) {
      const later = Math.max(x, y), earlier = Math.min(x, y);
      const lm = masks[later].get(earlier), joins = built[later].prim.drape.joins;
      const met = lm && lm.some((row, i) => joins[i] && row.some(Boolean));
      if (!met) notMet[x].add(y);
    }
  }
  built.forEach((b, x) => {
    if (!notMet[x].size) return;
    const drape = { ...b.prim.drape };
    const jm = combine(x, notMet[x]);
    if (jm) drape.junction = jm; else delete drape.junction;
    const it = items[x];
    const prim = makePrim(it.o, it.w, it.q, drape, b.prim.layer);
    const pi = prims.indexOf(b.prim);
    prims[pi] = prim;
    grow(prim.aabb);
    b.prim = prim;
  });
  // Junction furniture, now that every road has its levels: kerb corners,
  // fillets and zebra crossings, built into the LATER road of each pair that
  // met (in its local frame), with heights read off both roads.
  const extras = items.map(() => []), pads = [], counts = items.map(() => new Map()), furniture = [];
  for (const [key, meets] of plans) {
    const [a, b] = key.split(',').map(Number);
    if (notMet[a].has(b)) continue;
    const A = built[a].prim, B = built[b].prim;
    // Where both roads are under a point: a kerb piece stands on the higher,
    // a fillet tucks under the lower.
    // Outside both, the level blends between them by how far each edge is,
    // so a fillet meets each road at that road's own level -- on a slope the
    // two can disagree by half a metre at a corner.
    const levelOf = (both) => (x, z) => {
      const la = levelOn(A, x, z), lb = levelOn(B, x, z);
      const ia = la.d <= A.params.width / 2 + 0.1, ib = lb.d <= B.params.width / 2 + 0.1;
      if (ia && ib) return both(la.y, lb.y);
      if (ia) return la.y;
      if (ib) return lb.y;
      // Continuous, always: a step in it (one rule inside a margin, another
      // outside) put a 75 cm jump between two points of one arc.
      const ea = la.d - A.params.width / 2, eb = lb.d - B.params.width / 2;
      return (la.y * eb + lb.y * ea) / (ea + eb);
    };
    const levelHi = levelOf(Math.max), levelLo = levelOf(Math.min);
    const iq = qconj(B.q);
    const toB = (x, y, z) => qrot(iq, [x - B.p[0], y - B.p[1], z - B.p[2]]);
    const flat = (P) => { const l = toB(P[0], 0, P[1]); return [l[0], l[2]]; };
    const ca = roadColours(A.params);
    let corners = 0, crossings = 0;
    for (const j of meets) {
      for (const c of j.corners) {
        const level = c.type === 'pavement' ? levelHi : levelLo;
        const ys = c.poly.map(([x, z]) => level(x, z));
        const yOff = -B.p[1];      // heights into B's frame (roads turn about Y only)
        if (c.type === 'pavement') {
          // Its top on the higher road, its foot below the lower: on a slope
          // the two disagree at a corner, and a piece standing on one alone
          // floats over the other.
          const lows = c.poly.map(([x, z]) => levelLo(x, z));
          extras[b].push({ kind: 'prism', poly: c.poly.map(flat), top: ys.map((y) => +(y + KERB + KERB_LIP + yOff).toFixed(4)), bottom: lows.map((y) => +(y - 0.1 + yOff).toFixed(4)), color: ca.edgeColor });
        } else {
          // A fillet only where the two roads agree at the corner (15 cm): on a
          // hillside they can be 75 cm apart there, and no thin apron can meet
          // both. That corner stays square, as every corner was before.
          if (Math.abs(levelOn(A, c.K[0], c.K[1]).y - levelOn(B, c.K[0], c.K[1]).y) > 0.15) continue;
          // Tucked under the road by 4 mm plus however far the road sags below its straight edges.
          const tuck = FILLET_TUCK + chordSag(c.poly, level);
          extras[b].push({ kind: 'prism', poly: c.poly.map(flat), top: ys.map((y) => +(y - tuck + yOff).toFixed(4)), bottom: ys.map((y) => +(y - 0.5 + yOff).toFixed(4)), color: ca.color });
          pads.push({ poly: c.poly, top: ys.map((y) => y - tuck), below: ROAD_LIFT + GRADE_DROP });
        }
        corners++;
      }
      for (const cw of j.crossings) {
        const R = cw.road === 0 ? A : B;
        for (const bar of cw.bars) {
          extras[b].push({ kind: 'bar', color: CROSSWALK, rings: bar.map(([p0, p1]) => {
            const y0 = levelOn(R, p0[0], p0[1]).y, y1 = levelOn(R, p1[0], p1[1]).y;
            return [toB(p0[0], y0 - 0.02, p0[1]), toB(p0[0], y0 + BAR_PROUD_, p0[1]), toB(p1[0], y1 + BAR_PROUD_, p1[1]), toB(p1[0], y1 - 0.02, p1[1])].map((v) => v.map((n) => +n.toFixed(4)));
          }) });
        }
        crossings++;
      }
    }
    for (const j of meets) for (const fu of j.furniture) furniture.push({ ...fu, owner: B, pair: [a, b] });
    counts[a].set(b, { corners, crossings, furniture: meets.reduce((n, j) => n + j.furniture.length, 0) });
    counts[b].set(a, counts[a].get(b));
  }
  extras.forEach((list, x) => {
    const b = built[x];
    b.prim.junctions = [...counts[x]].map(([y, c]) => ({ with: items[y].o.id, ...c }));
    if (!list.length) return;
    const it = items[x];
    const prim = makePrim(it.o, it.w, it.q, { ...b.prim.drape, extras: list }, b.prim.layer);
    prim.junctions = b.prim.junctions;
    prims[prims.indexOf(b.prim)] = prim;
    b.prim = prim;
  });
  for (const b of built) grow(b.prim.aabb);
  gradeTerrains(prims, built, pads);
  placeFurniture(prims, furniture, grow);
}

// Prop specs are the same few for every junction: normalize once.
const propSpecs = new Map();
const propSpec = (kind) => {
  if (!propSpecs.has(kind)) propSpecs.set(kind, normalizeAsset({ name: kind, gen: 'prop', params: { kind } }));
  return propSpecs.get(kind);
};

/**
 * Junction signals and signs (planned by junction.js), stood on whatever is
 * under them once the ground is graded: a street's pavement or a road's
 * verge. Each is a static prop with its own collider, owned by the later
 * road of its junction (selecting one selects that road), sunk 3 cm so a
 * pole on a slope never shows daylight under its foot.
 */
function placeFurniture(prims, list, grow) {
  if (!list.length) return;
  const ground = { prims: prims.slice() };
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of ground.prims) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p.aabb.min[i]); hi[i] = Math.max(hi[i], p.aabb.max[i]); }
  ground.bounds = { min: lo, max: hi };
  const under = (p) => p.instanceOf === undefined && p.physics.role !== 'dynamic' && p.physics.role !== 'none' && p.type !== 'scatter';
  const n = new Map();
  for (const f of list) {
    const g = dropY(ground, f.at[0], f.at[1], { filter: under });
    if (!g) continue;
    // Signs face +Z, a light's lenses -Z, a street sign's upper blade runs along +X.
    const [dx, dz] = f.face;
    const yaw = f.kind === 'trafficLight' ? Math.atan2(-dx, -dz) : f.kind === 'streetSign' ? Math.atan2(-dz, dx) : Math.atan2(dx, dz);
    const spec = propSpec(f.kind);
    const owner = f.owner;
    const k = (n.get(owner.id) || 0) + 1;
    n.set(owner.id, k);
    const prim = {
      id: `${owner.id}/${f.kind}-${k}`, name: `${owner.name} ${f.kind} ${k}`, type: 'mesh', params: { asset: f.kind, collider: 'auto', clip: '' },
      asset: spec, p: [f.at[0], g.y - 0.03, f.at[1]], q: qaxis([0, 1, 0], yaw),
      shape: assetShape(spec, 'auto', 'static'), material: resolveMaterial({ preset: 'terrain' }),
      physics: { role: 'static', friction: 0.7, restitution: 0.1, density: 1 },
      visible: owner.visible, castShadow: true, receiveShadow: true, tags: ['junction'], owner: owner.id, furniture: f.kind,
    };
    const Bd = assetGeometry(spec).bounds;
    prim.aabb = aabbOf({ ...prim, shape: { kind: 'compound', parts: [{ half: Bd.max.map((v, i) => Math.max(1e-4, (v - Bd.min[i]) / 2)), offset: Bd.min.map((v, i) => (v + Bd.max[i]) / 2) }] } });
    grow(prim.aabb);
    prims.push(prim);
  }
}

/**
 * Cut and fill every upright terrain to the roads graded across it (see
 * road.js gradeHeights). The terrain prim is REPLACED, not edited: its
 * heights come from the terrain cache, and anything that looked at the old
 * prim (a raycast's geometry cache) must not see the change. The raw terrain
 * in the document is untouched -- move the road and the ground comes back.
 */
function gradeTerrains(prims, built, pads = []) {
  const grading = built.filter((b) => b.prim.drape.graded?.some(Boolean));
  if (!grading.length && !pads.length) return;
  prims.forEach((T, ti) => {
    if (T.type !== 'terrain' || qrot(T.q, [0, 1, 0])[1] < 0.999) return;
    const toLocal = (w) => qrot(qconj(T.q), sub(w, T.p));
    const roads = grading.map(({ prim, toWorld, lift }) => {
      const st = roadStations(prim.params), d = prim.drape;
      return {
        hw: prim.params.width / 2, lift, closed: prim.params.closed,
        pts: st.map((s, i) => { const l = toLocal(toWorld([s.x, 0, s.z])); return { x: l[0], z: l[2], m: s.m, top: prim.p[1] + d.top[i] - T.p[1], bank: d.bank[i], graded: d.graded[i] }; }),
      };
    });
    const local = pads.map((pad) => ({
      top: pad.top.map((y) => y - T.p[1]), below: pad.below,
      poly: pad.poly.map(([x, z]) => { const l = toLocal([x, 0, z]); return [l[0], l[2]]; }),
    }));
    const h = gradeHeights(T.shape.heights, T.params, roads, local);
    if (!h) return;
    let mn = Infinity, mx = -Infinity, hash = 0;
    for (let i = 0; i < h.length; i++) { if (h[i] < mn) mn = h[i]; if (h[i] > mx) mx = h[i]; hash = (Math.imul(hash, 31) + Math.round(h[i] * 1000)) | 0; }
    const g = { ...T, shape: { ...T.shape, heights: h, minY: mn, maxY: mx }, gradedHeights: h, gradeKey: hash };
    g.aabb = aabbOf(g);
    prims[ti] = g;
  });
}

export function compileScene(input) {
  const doc = normalizeScene(input);   // idempotent and cheap, so always
  doc.objects = expandPrefabs(doc);
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  const world = new Map();

  // World transforms, memoised, parents first. A cycle (validateScene reports
  // it) is cut at the object that closes it rather than recursing forever.
  function worldOf(o, stack = new Set()) {
    if (world.has(o.id)) return world.get(o.id);
    const local = { p: o.position.slice(), q: qFromEulerDeg(o.rotation) };
    let w = local;
    const parent = o.parent ? byId.get(o.parent) : null;
    if (parent && !stack.has(parent.id)) {
      stack.add(o.id);
      w = composeTRS(worldOf(parent, stack), local);
    }
    world.set(o.id, w);
    return w;
  }

  // Visibility inherits: hiding a group hides its children.
  function visibleOf(o, depth = 0) {
    if (!o.visible) return false;
    const parent = o.parent ? byId.get(o.parent) : null;
    return parent && depth < 64 ? visibleOf(parent, depth + 1) : true;
  }

  const prims = [], spawns = [], zones = [], scatters = [], roads = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const grow = (a) => { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], a.min[i]); hi[i] = Math.max(hi[i], a.max[i]); } };
  for (const o of doc.objects) {
    const w = worldOf(o);
    if (o.type === 'spawn') { spawns.push({ id: o.id, name: o.name, p: w.p, q: w.q }); continue; }
    if (o.type === 'zone') {
      zones.push({ id: o.id, name: o.name, p: w.p, q: w.q, half: o.params.size.map((v) => v / 2), event: o.params.event, label: o.params.label, once: o.params.once, tags: o.tags });
      continue;
    }
    if (o.type === 'scatter') { scatters.push({ o, w }); continue; }
    if (o.type === 'road') { roads.push({ o, w }); continue; }
    if (o.type === 'mesh') {
      const spec = doc.assets?.[o.params.asset];
      if (!spec) continue;
      const mode = o.params.collider;
      const shape = mode === 'none' ? null : assetShape(spec, mode, o.physics.role);
      const prim = {
        id: o.id, name: o.name, type: 'mesh', params: o.params, asset: spec, p: w.p, q: w.q,
        shape: shape ? (shape.kind === 'hull' ? { kind: 'hull', points: shape.points } : shape) : { kind: 'compound', parts: [] },
        material: resolveMaterial(o.material), physics: { ...o.physics, role: mode === 'none' ? 'none' : (shape?.kind === 'trimesh' && o.physics.role === 'dynamic' ? 'static' : o.physics.role) },
        visible: visibleOf(o), castShadow: o.castShadow, receiveShadow: o.receiveShadow, tags: o.tags,
      };
      // The AABB comes from the geometry itself (shape corners can be empty for collider:none).
      const g = assetGeometry(spec), B = g.bounds;
      prim.aabb = aabbOf({ ...prim, shape: { kind: 'compound', parts: [{ half: B.max.map((v, i) => Math.max(1e-4, (v - B.min[i]) / 2)), offset: B.min.map((v, i) => (v + B.max[i]) / 2) }] } });
      grow(prim.aabb);
      prims.push(prim);
      continue;
    }
    const shape = shapeFor(o.type, o.params);
    if (!shape) continue;
    const q = o.type === 'rail' ? qmul(w.q, RAIL_TURN) : w.q;
    const prim = {
      id: o.id, name: o.name, type: o.type, params: o.params,
      p: w.p, q, shape,
      material: resolveMaterial(o.material),
      physics: { ...o.physics },
      visible: visibleOf(o),
      castShadow: o.castShadow, receiveShadow: o.receiveShadow,
      tags: o.tags,
    };
    prim.aabb = aabbOf(prim);
    grow(prim.aabb);
    prims.push(prim);
  }

  // Roads after everything solid (they drape onto it), before scatter (which
  // keeps off them). See road.js.
  if (roads.length) compileRoads(roads, prims, visibleOf, grow);

  const bounds = prims.length ? { min: lo, max: hi } : { min: [-1, 0, -1], max: [1, 1, 1] };

  // Scatter last: it drops its instances onto everything compiled above. The
  // instances render instanced (one draw per part); those that collide become
  // ordinary collider prims flagged render:false, so physics and the audit see
  // them and the renderer does not draw them twice.
  const instances = {};
  for (const { o, w } of scatters) {
    const list = placeScatter({ prims, bounds }, w, o.params, o.id);
    instances[o.id] = list;
    const prim = {
      id: o.id, name: o.name, type: 'scatter', params: o.params, p: w.p, q: w.q, shape: null,
      material: resolveMaterial(o.material), physics: { ...o.physics, role: 'none' },
      visible: visibleOf(o), castShadow: o.castShadow, receiveShadow: o.receiveShadow, tags: o.tags,
      instances: list,
      assetSpec: o.params.kind.startsWith('asset:') ? doc.assets?.[o.params.kind.slice(6)] || null : null,
    };
    let a = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const it of list) for (let i = 0; i < 3; i++) { a.min[i] = Math.min(a.min[i], it.p[i] - 1.5 * it.s); a.max[i] = Math.max(a.max[i], it.p[i] + (i === 1 ? 4.5 : 1.5) * it.s); }
    if (!list.length) a = { min: w.p.slice(), max: w.p.slice() };
    prim.aabb = a;
    prims.push(prim);
    if (o.params.collide && o.physics.role !== 'none') {
      list.forEach((it, k) => {
        let sh = instanceShape(o.params.kind, it.s);
        // An asset scattered: a box of its bounds, scaled, standing on its base.
        if (!sh && prim.assetSpec) {
          const B = assetGeometry(prim.assetSpec).bounds;
          const h = B.max.map((v, i) => Math.max(1e-3, ((v - B.min[i]) / 2) * it.s));
          sh = { shape: { kind: 'box', half: h }, offset: [((B.min[0] + B.max[0]) / 2) * it.s, h[1], ((B.min[2] + B.max[2]) / 2) * it.s] };
        }
        if (!sh) return;
        const cp = {
          id: `${o.id}#${k}`, name: `${o.name} #${k}`, type: 'instance', params: {}, instanceOf: o.id,
          p: [it.p[0] + sh.offset[0], it.p[1] + sh.offset[1], it.p[2] + sh.offset[2]], q: [0, 0, 0, 1],
          shape: sh.shape, material: prim.material, physics: { ...o.physics, role: 'static' },
          visible: false, render: false, collider: true, castShadow: false, receiveShadow: false, tags: [],
        };
        cp.aabb = aabbOf(cp);
        prims.push(cp);
      });
    }
  }
  // worlds: every object's world transform, groups and spawns included -- what
  // an editor needs to turn a dragged world position back into a local one.
  // For a rail this is the object's own frame, without the turn onto X.
  for (const o of doc.objects) worldOf(o);
  return { name: doc.name, budget: doc.budget, prims, spawns, zones, instances, bounds, worlds: world, prefabs: doc.prefabs, shaders: doc.shaders, assets: doc.assets };
}
