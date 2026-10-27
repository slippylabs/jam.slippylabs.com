// Camera rigs for games: follow, orbit, rail, top-down, side-scroller.
//
//   const rig = createCameraRig(cfg);
//   each frame: const { position, look, fov } = rig.update(target, dt, raycast);
//
// target = { p:[x,y,z], v:[vx,vy,vz], yaw }  (yaw: the way the player faces)
// raycast(origin, dir, maxT) -> { t } | null   -- any collision query; the
// kit's physics.castRay and raycast.js both fit. Used to pull the camera in
// front of a wall instead of through it.
//
// Smoothing is exponential with a HALF-LIFE, k = 1 - 2^(-dt / halfLife),
// which is exact for any step size: sixty 1/60 s steps and thirty 1/30 s steps
// land in the same place (tools/camera.mjs). The common `lerp(a, b, 0.1)` per
// frame is twice as stiff at 120 Hz as at 60.

export const CAMERA_FORMAT = 'slipstudio.camera';

export const CAMERA_DEFAULTS = {
  type: 'follow',            // follow | orbit | rail | topdown | side
  distance: 6, height: 2.5, lookHeight: 1.2, lookAhead: 0.35,
  posHalfLife: 0.12, lookHalfLife: 0.06,
  fov: 60, collide: true, margin: 0.3, minDistance: 1.2,
  orbitYaw: 45, orbitPitch: 25,
  rail: { points: [[-10, 4, -10], [0, 5, -12], [10, 4, -10]], lookAtTarget: true },
  topdownHeight: 18, sideOffset: 12,
};

const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizeCamera(c = {}) {
  const D = CAMERA_DEFAULTS;
  const pts = Array.isArray(c.rail?.points) ? c.rail.points.filter((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) : null;
  return {
    format: CAMERA_FORMAT, version: 1,
    type: ['follow', 'orbit', 'rail', 'topdown', 'side'].includes(c.type) ? c.type : D.type,
    distance: num(c.distance, D.distance, 0.5, 200), height: num(c.height, D.height, -50, 200),
    lookHeight: num(c.lookHeight, D.lookHeight, -10, 20), lookAhead: num(c.lookAhead, D.lookAhead, 0, 5),
    posHalfLife: num(c.posHalfLife, D.posHalfLife, 0, 5), lookHalfLife: num(c.lookHalfLife, D.lookHalfLife, 0, 5),
    fov: num(c.fov, D.fov, 10, 120), collide: typeof c.collide === 'boolean' ? c.collide : D.collide,
    margin: num(c.margin, D.margin, 0, 5), minDistance: num(c.minDistance, D.minDistance, 0.1, 50),
    orbitYaw: num(c.orbitYaw, D.orbitYaw, -360, 360), orbitPitch: num(c.orbitPitch, D.orbitPitch, -89, 89),
    rail: { points: pts && pts.length >= 2 ? pts : D.rail.points.map((p) => p.slice()), lookAtTarget: c.rail?.lookAtTarget !== false },
    topdownHeight: num(c.topdownHeight, D.topdownHeight, 2, 500), sideOffset: num(c.sideOffset, D.sideOffset, 1, 500),
  };
}

/** Frame-rate-independent smoothing factor for a half-life. */
export const smoothK = (dt, halfLife) => (halfLife <= 0 ? 1 : 1 - Math.pow(2, -dt / halfLife));

/** Catmull-Rom through points (clamped ends), u in [0, 1] over the whole rail. */
export function railPoint(points, u) {
  const n = points.length - 1;
  const f = Math.max(0, Math.min(1, u)) * n;
  const i = Math.min(n - 1, Math.floor(f)), t = f - i;
  const P = (k) => points[Math.max(0, Math.min(n, k))];
  const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
  return [0, 1, 2].map((k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t * t * t));
}

/** The rail parameter nearest a point (dense search, then refine). */
export function railNearest(points, p, samples = 200) {
  let best = 0, bd = Infinity;
  for (let s = 0; s <= samples; s++) {
    const q = railPoint(points, s / samples);
    const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
    if (d < bd) { bd = d; best = s / samples; }
  }
  let lo = Math.max(0, best - 1 / samples), hi = Math.min(1, best + 1 / samples);
  for (let k = 0; k < 30; k++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
    const da = railPoint(points, a).reduce((s, v, i) => s + (v - p[i]) ** 2, 0), db = railPoint(points, b).reduce((s, v, i) => s + (v - p[i]) ** 2, 0);
    if (da < db) hi = b; else lo = a;
  }
  return (lo + hi) / 2;
}

/** Where the camera WANTS to be for a target, before smoothing and collision. */
export function desiredPose(cfg, target) {
  const tp = target.p, v = target.v || [0, 0, 0];
  const look = [tp[0] + v[0] * cfg.lookAhead, tp[1] + cfg.lookHeight, tp[2] + v[2] * cfg.lookAhead];
  switch (cfg.type) {
    case 'orbit': {
      const y = (cfg.orbitYaw * Math.PI) / 180, pch = (cfg.orbitPitch * Math.PI) / 180;
      return { position: [look[0] - Math.sin(y) * Math.cos(pch) * cfg.distance, look[1] + Math.sin(pch) * cfg.distance, look[2] - Math.cos(y) * Math.cos(pch) * cfg.distance], look };
    }
    case 'rail': {
      const u = railNearest(cfg.rail.points, tp);
      return { position: railPoint(cfg.rail.points, u), look: cfg.rail.lookAtTarget ? look : railPoint(cfg.rail.points, Math.min(1, u + 0.05)) };
    }
    case 'topdown': return { position: [look[0], look[1] + cfg.topdownHeight, look[2] - 0.01], look };
    case 'side': return { position: [look[0], look[1] + cfg.height * 0.3, look[2] - cfg.sideOffset], look };
    default: {
      const y = target.yaw || 0;          // behind the player
      return { position: [tp[0] - Math.sin(y) * cfg.distance, tp[1] + cfg.height, tp[2] - Math.cos(y) * cfg.distance], look };
    }
  }
}

/**
 * Pull `position` toward `look` so the segment between them is clear. Casts
 * from the look point outward; a hit closer than the camera moves the camera
 * to just in front of it (never nearer than minDistance unless the hit is).
 */
export function collidePose(cfg, look, position, raycast) {
  if (!cfg.collide || !raycast) return position;
  const d = [position[0] - look[0], position[1] - look[1], position[2] - look[2]];
  const len = Math.hypot(...d);
  if (len < 1e-6) return position;
  const dir = d.map((x) => x / len);
  const hit = raycast(look, dir, len + cfg.margin);
  if (!hit || hit.t >= len + cfg.margin) return position;
  const t = Math.max(Math.min(cfg.minDistance, hit.t * 0.9), hit.t - cfg.margin);
  return [look[0] + dir[0] * t, look[1] + dir[1] * t, look[2] + dir[2] * t];
}

export function createCameraRig(cfgIn = {}) {
  const cfg = normalizeCamera(cfgIn);
  let pos = null, look = null;
  return {
    cfg,
    reset(target) { const d = desiredPose(cfg, target); pos = d.position.slice(); look = d.look.slice(); },
    update(target, dt, raycast) {
      const d = desiredPose(cfg, target);
      if (!pos) { pos = d.position.slice(); look = d.look.slice(); }
      const kp = smoothK(dt, cfg.posHalfLife), kl = smoothK(dt, cfg.lookHalfLife);
      for (let i = 0; i < 3; i++) { pos[i] += (d.position[i] - pos[i]) * kp; look[i] += (d.look[i] - look[i]) * kl; }
      // Collision acts on the smoothed pose, every frame, unsmoothed: a camera
      // that eases OUT of a wall has already been inside it for a few frames.
      const safe = collidePose(cfg, look, pos, raycast);
      return { position: safe, look: look.slice(), fov: cfg.fov };
    },
    get state() { return { pos, look }; },
  };
}
