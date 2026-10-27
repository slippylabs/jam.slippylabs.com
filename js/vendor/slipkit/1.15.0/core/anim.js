// Keyframe animation of scene objects -- a pure function of time.
//
//   clip  = { id, name, duration, loop: 'loop'|'once'|'pingpong',
//             tracks: [{ target, keys: [{ t, p:[x,y,z], r:[x,y,z] deg, ease }] }] }
//
// Keys hold the object's LOCAL position and rotation, exactly the fields the
// scene stores, so a key captured from the inspector means what it says. The
// ease on a key shapes the segment ARRIVING at it; curves are easing-lab's,
// ported verbatim (easing.js). Rotation interpolates by quaternion slerp, not
// by Euler angles, so a 170 -> -170 degree turn goes the short way.
//
// sampleClip(clip, t) depends on t alone: there is no state to accumulate, so
// playback is frame-rate independent by construction (tools/anim.mjs checks).

import { ease, EASING_NAMES } from './easing.js';
import { qFromEulerDeg } from './vec.js';

export const ANIM_FORMAT = 'slipstudio.animation';
const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const v3 = (v) => (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v.slice() : null);

export function normalizeClip(c = {}, i = 0) {
  const tracks = (Array.isArray(c.tracks) ? c.tracks : []).map((tr) => ({
    target: typeof tr.target === 'string' ? tr.target : '',
    keys: (Array.isArray(tr.keys) ? tr.keys : [])
      .map((k) => ({ t: num(k.t, 0, 0, 3600), p: v3(k.p), r: v3(k.r), ease: EASING_NAMES.includes(k.ease) ? k.ease : 'easeInOutSine' }))
      .sort((a, b) => a.t - b.t),
  })).filter((tr) => tr.target && tr.keys.length);
  const last = Math.max(0, ...tracks.flatMap((tr) => tr.keys.map((k) => k.t)));
  return {
    id: typeof c.id === 'string' && c.id ? c.id : `clip${i + 1}`,
    name: typeof c.name === 'string' && c.name ? c.name.slice(0, 60) : `Clip ${i + 1}`,
    duration: Math.max(num(c.duration, last, 0.01, 3600), last, 0.01),
    loop: ['loop', 'once', 'pingpong'].includes(c.loop) ? c.loop : 'loop',
    autoplay: c.autoplay !== false,
    tracks,
  };
}

export function normalizeAnimations(doc = {}) {
  const clips = (Array.isArray(doc.clips) ? doc.clips : []).map(normalizeClip);
  return { format: ANIM_FORMAT, version: 1, clips };
}

/** Clip-local time for a global time t, honouring the loop mode. */
export function clipTime(clip, t) {
  const d = clip.duration;
  if (t <= 0) return 0;
  if (clip.loop === 'once') return Math.min(t, d);
  if (clip.loop === 'pingpong') { const m = t % (2 * d); return m <= d ? m : 2 * d - m; }
  const m = t % d;
  return m === 0 && t > 0 ? d : m;
}

function slerp(a, b, u) {
  let [bx, by, bz, bw] = b;
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }   // the short way round
  if (cos > 0.9995) {
    const q = [a[0] + (bx - a[0]) * u, a[1] + (by - a[1]) * u, a[2] + (bz - a[2]) * u, a[3] + (bw - a[3]) * u];
    const l = Math.hypot(...q);
    return q.map((x) => x / l);
  }
  const th = Math.acos(cos), s = Math.sin(th);
  const wa = Math.sin((1 - u) * th) / s, wb = Math.sin(u * th) / s;
  return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}

/**
 * One track at clip time ct -> { p, q } (either may be null if no key sets it).
 * Keys that omit p or r hold the previous value for that channel.
 */
export function sampleTrack(track, ct) {
  const ks = track.keys;
  const channel = (get) => {
    const keyed = ks.filter((k) => get(k));
    if (!keyed.length) return null;
    if (ct <= keyed[0].t) return { a: get(keyed[0]), b: get(keyed[0]), u: 0 };
    for (let i = 0; i < keyed.length - 1; i++) {
      const k0 = keyed[i], k1 = keyed[i + 1];
      if (ct <= k1.t) {
        const span = k1.t - k0.t;
        const u = span > 0 ? ease(k1.ease)((ct - k0.t) / span) : 1;
        return { a: get(k0), b: get(k1), u };
      }
    }
    const lastK = keyed[keyed.length - 1];
    return { a: get(lastK), b: get(lastK), u: 0 };
  };
  const pc = channel((k) => k.p), rc = channel((k) => k.r);
  const p = pc ? pc.a.map((v, i) => v + (pc.b[i] - v) * pc.u) : null;
  const q = rc ? slerp(qFromEulerDeg(rc.a), qFromEulerDeg(rc.b), rc.u) : null;
  return { p, q };
}

/** Every animated object at global time t: Map target -> { p, q } (local). */
export function sampleClip(clip, t) {
  const ct = clipTime(clip, t);
  const out = new Map();
  for (const tr of clip.tracks) out.set(tr.target, sampleTrack(tr, ct));
  return out;
}

/** All autoplaying clips at time t, later clips winning on a shared target. */
export function sampleAll(anims, t) {
  const out = new Map();
  for (const c of anims.clips) if (c.autoplay) for (const [k, v] of sampleClip(c, t)) out.set(k, v);
  return out;
}

/** The ids every clip animates -- these must be kinematic in physics. */
export const animatedTargets = (anims) => new Set(anims.clips.flatMap((c) => c.tracks.map((tr) => tr.target)));
