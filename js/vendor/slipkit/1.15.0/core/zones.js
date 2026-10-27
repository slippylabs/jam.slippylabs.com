// Zones: trigger volumes that report enter/exit events. Pure geometry, no
// physics engine: a capsule (the character) against an oriented box, so it
// works for anything with a position -- a player, an enemy, a thrown ball.
//
//   const zt = createZoneTracker(compiled.zones);
//   each step: for (const ev of zt.update([{ id: 'player', p: feet, radius, height }])) ...
//   ev = { type: 'enter'|'exit', zone, entity, event, label }
//
// A `once` zone fires its enter a single time and never again.

import { qrot, qconj, sub } from './vec.js';

/** Distance from a point (zone-local) to a box of half-extents h; 0 inside. */
function boxDistance(p, h) {
  const dx = Math.max(0, Math.abs(p[0]) - h[0]), dy = Math.max(0, Math.abs(p[1]) - h[1]), dz = Math.max(0, Math.abs(p[2]) - h[2]);
  return Math.hypot(dx, dy, dz);
}

/** Does a vertical capsule (feet p, radius, height) touch the zone? */
export function capsuleInZone(zone, p, radius = 0.35, height = 1.8) {
  const iq = qconj(zone.q);
  const segBottom = [p[0], p[1] + radius, p[2]], segTop = [p[0], p[1] + Math.max(radius, height - radius), p[2]];
  // Sample the axis finely: the distance to a box along a segment is convex,
  // so its minimum is bracketed; 9 samples then golden-section refine.
  const at = (u) => boxDistance(qrot(iq, sub([segBottom[0], segBottom[1] + (segTop[1] - segBottom[1]) * u, segBottom[2]], zone.p)), zone.half);
  let lo = 0, hi = 1;
  for (let k = 0; k < 40; k++) { const a = lo + (hi - lo) * 0.382, b = lo + (hi - lo) * 0.618; if (at(a) < at(b)) hi = b; else lo = a; }
  return Math.min(at(0), at(1), at((lo + hi) / 2)) <= radius;
}

export function createZoneTracker(zones) {
  const inside = new Map();     // zoneId -> Set(entityId)
  const fired = new Set();      // `${zone}|${entity}` for once-zones
  const log = [];
  return {
    update(entities, time = 0) {
      const events = [];
      for (const z of zones) {
        const set = inside.get(z.id) || new Set();
        for (const e of entities) {
          const now = capsuleInZone(z, e.p, e.radius, e.height);
          const was = set.has(e.id);
          if (now && !was) {
            set.add(e.id);
            const k = `${z.id}|${e.id}`;
            if (!(z.once && fired.has(k))) { fired.add(k); events.push({ type: 'enter', zone: z.id, name: z.name, entity: e.id, event: z.event, label: z.label, time }); }
          } else if (!now && was) {
            set.delete(e.id);
            if (!z.once) events.push({ type: 'exit', zone: z.id, name: z.name, entity: e.id, event: z.event, label: z.label, time });
          }
        }
        inside.set(z.id, set);
      }
      log.push(...events);
      return events;
    },
    get log() { return log; },
    isInside: (zoneId, entityId) => !!inside.get(zoneId)?.has(entityId),
    reset() { inside.clear(); fired.clear(); log.length = 0; },
  };
}
