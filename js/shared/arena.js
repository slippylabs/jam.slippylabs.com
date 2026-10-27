// An arena: the authored pieces compiled into prims (js/shared/geom.js), the
// two hoops, and the kickoff spots. compileArena() is the ONE place an arena
// becomes geometry; physics, the ball, the bots and the renderer all read its
// output. (Tumble Rush's course.js, with the checkpoints and path taken out.)
//
// Coordinates: x across, y up, z along the pitch. Team 0 (Pink) defends the
// hoop at -z and attacks +z; team 1 (Blue) the mirror image.

import { compilePrim, pose, rayDown } from './geom.js';

const { abs, PI } = Math;

export function compileArena(def) {
  const prims = def.pieces.map((a, i) => compilePrim(a, i));
  const solid = prims.filter((p) => !p.ghost);
  const sorted = (list) => list.slice().sort((a, b) => a.zMin - b.zMin);
  const forBean = sorted(solid.filter((p) => p.only !== 'ball'));
  const forBall = sorted(solid.filter((p) => p.only !== 'bean'));
  const nearIn = (list) => (z, pad = 2) => {
    const out = [];
    for (const p of list) {
      if (p.zMin - pad > z) break;
      if (p.zMax + pad >= z) out.push(p);
    }
    return out;
  };
  const c = {
    id: def.id, name: def.name, blurb: def.blurb || '', theme: def.theme || {},
    prims, solid, deco: def.deco || [],
    floor: def.floor ?? -6,
    bounds: def.bounds,                                    // { x, z, y }: the inside of the walls and roof
    hoops: def.hoops.map((h, k) => ({ k, ...h })),         // { x, y, z, r, team } -- team = who DEFENDS it
    winds: [],
  };
  /** The prims a bean collides with whose z-extent comes within `pad` of z. */
  c.near = nearIn(forBean);
  /** ...and the ones the ball does (the rim, not the bean-only bits). */
  c.nearBall = nearIn(forBall);
  c.windAt = () => null;
  /** The hoop team `t` shoots at. */
  c.target = (t) => c.hoops.find((h) => h.team !== t);
  /** The hoop team `t` defends. */
  c.own = (t) => c.hoops.find((h) => h.team === t);
  /** Kickoff spot k (0..2) for team t: mirrored through the centre spot, facing it. */
  c.kick = (t, k) => {
    const q = def.kick[k % def.kick.length];
    const s = t === 0 ? 1 : -1;
    return { x: q[0] * s, y: q[1] ?? 0.05, z: q[2] * s, f: t === 0 ? 0 : PI };
  };
  /** Below this a bean is out of the arena (it should never get there: there are walls). */
  c.killY = () => c.floor;
  /** The highest walkable surface straight below (x,y,z) at time t: { y, prim } or null. */
  c.groundBelow = (x, y, z, t, maxD = 40) => {
    let best = Infinity, hit = null;
    for (const p of c.near(z, 0.5)) {
      if (p.mat === 'hazard') continue;
      const d = rayDown(p, pose(p, t), x, y, z);
      if (d < best && d <= maxD) { best = d; hit = p; }
    }
    return hit ? { y: y - best, prim: hit } : null;
  };
  /**
   * This arena plus some pieces that come and go (thrown Bounce Pads, v1.1): the same queries, with them
   * in. The room and the browser both build it from the same pad list, so prediction bounces off them too.
   */
  c.with = (extra) => {
    if (!extra.length) return c;
    const o = Object.create(c);
    const add = (base) => (z, pad = 2) => base(z, pad).concat(extra.filter((p) => p.zMax + pad >= z && p.zMin - pad <= z));
    o.near = add(c.near); o.nearBall = add(c.nearBall);
    o.groundBelow = (x, y, z, t, maxD = 40) => {
      let best = c.groundBelow(x, y, z, t, maxD);
      for (const p of extra) {
        const d = rayDown(p, pose(p, t), x, y, z);
        if (d <= maxD && (!best || y - d > best.y)) best = { y: y - d, prim: p };
      }
      return best;
    };
    return o;
  };
  /** Is (x, z) inside the walls (with a margin)? */
  c.inside = (x, z, m = 0) => abs(x) <= c.bounds.x - m && abs(z) <= c.bounds.z - m;
  return c;
}
