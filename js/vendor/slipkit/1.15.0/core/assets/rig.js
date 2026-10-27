// Rig helpers shared by every skinned generator (character, animal): sample a
// clip, pose a skeleton, skin a point, and the two-bone leg IK. Pure.
//
// A skeleton is { bones: [{ name, parent, pos, world }] } with parents listed
// before children; a clip's tracks name bones by NAME, so these work for any
// bone set -- character.js's 17, animal.js's 19, or whatever comes next.

import { qmul, qrot, add, qnorm } from '../vec.js';

/**
 * Two-bone IK in the leg's sagittal (y, z) plane. Given the vector from hip to
 * ankle target (dz forward, dy up), returns the thigh pitch and the knee bend
 * (rotations about +X; +X pitch swings a hanging limb BACKWARD) with the knee
 * bending forward like a knee should. `dir = -1` bends it BACKWARD instead (a
 * four-legged animal's front leg: the elbow points back).
 */
export function legIK(dz, dy, a, b, dir = 1) {
  if (dir < 0) { const r = legIK(-dz, dy, a, b); return { thigh: -r.thigh, knee: -r.knee }; }
  const d = Math.min(Math.hypot(dz, dy), a + b - 1e-6);
  const target = Math.atan2(-dz, -dy);                  // pitch that points a straight leg at the target
  const alpha = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
  const kneeInterior = Math.acos(Math.max(-1, Math.min(1, (a * a + b * b - d * d) / (2 * a * b))));
  return { thigh: target - alpha, knee: Math.PI - kneeInterior };
}

export function sampleTrack(tr, t) {
  const T = tr.times, n = T.length, w = tr.path === 'position' ? 3 : 4;
  if (t <= T[0]) return tr.values.slice(0, w);
  if (t >= T[n - 1]) return tr.values.slice((n - 1) * w, n * w);
  let i = 0;
  while (i < n - 2 && t > T[i + 1]) i++;
  const u = (t - T[i]) / (T[i + 1] - T[i]);
  const a = tr.values.slice(i * w, i * w + w), b = tr.values.slice((i + 1) * w, (i + 2) * w);
  if (w === 3) return a.map((v, k) => v + (b[k] - v) * u);
  // Quaternion slerp, the short way -- what three's QuaternionKeyframeTrack does.
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb = dot < 0 ? b.map((v) => -v) : b;
  dot = Math.abs(dot);
  if (dot > 0.9995) return qnorm(a.map((v, k) => v + (bb[k] - v) * u));
  const th = Math.acos(dot), s = Math.sin(th);
  return a.map((v, k) => (v * Math.sin((1 - u) * th) + bb[k] * Math.sin(u * th)) / s);
}

/** World transforms of every bone at time t of a clip (clip time loops if the clip does). */
export function poseAt(skeleton, clip, t) {
  const tt = clip ? (clip.loop ? ((t % clip.duration) + clip.duration) % clip.duration : Math.min(t, clip.duration)) : 0;
  const local = skeleton.bones.map((b) => ({ p: b.pos.slice(), q: [0, 0, 0, 1] }));
  if (clip) {
    const index = new Map(skeleton.bones.map((b, i) => [b.name, i]));
    for (const tr of clip.tracks) {
      const i = index.get(tr.bone);
      if (i === undefined) continue;
      const v = sampleTrack(tr, tt);
      if (tr.path === 'position') local[i].p = v; else local[i].q = v;
    }
  }
  const world = [];
  skeleton.bones.forEach((b, i) => {
    if (b.parent < 0) world[i] = { p: local[i].p, q: local[i].q };
    else { const P = world[b.parent]; world[i] = { p: add(P.p, qrot(P.q, local[i].p)), q: qnorm(qmul(P.q, local[i].q)) }; }
  });
  return world;
}

/** Skin one bind-pose vertex rigidly to `bone`: world = pose * (v - restJoint). */
export function skinPoint(skeleton, pose, bone, v) {
  const rest = skeleton.bones[bone].world, P = pose[bone];
  return add(P.p, qrot(P.q, [v[0] - rest[0], v[1] - rest[1], v[2] - rest[2]]));
}

/** A gait's ankle target relative to its hip's rest position, at phase ph (0..1). */
export function ankleAt(ph, g, restDrop) {
  const D = g.speed * g.duration * g.stance;               // how far the foot travels back during stance
  if (ph < g.stance) {
    const u = ph / g.stance;
    return { z: D / 2 - D * u, y: restDrop, planted: true };
  }
  const u = (ph - g.stance) / (1 - g.stance), e = u * u * (3 - 2 * u);
  return { z: -D / 2 + D * e, y: restDrop + g.lift * Math.sin(Math.PI * u), planted: false };
}

/** Collect keyframes per bone: `put(bone, q)` appends; `tracks(times)` returns rotation tracks. */
export function keyer() {
  const m = new Map();
  return {
    put(bone, q) { if (!m.has(bone)) m.set(bone, []); m.get(bone).push(...q); },
    tracks(times) { return [...m.entries()].map(([bone, values]) => ({ bone, path: 'rotation', times, values })); },
  };
}
