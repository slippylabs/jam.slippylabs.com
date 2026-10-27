// Drawing between fixed simulation steps.
//
// A fixed step and a display refresh do not divide into each other, so the
// number of steps that land between two drawn frames is not constant. Reading
// body transforms straight out of the simulation draws that: not a dropped
// frame, a frame that is a DUPLICATE of the one before it followed by one that
// moves several times as far. Modelled against a real clock, a 60 Hz step
// shows the same position on 58% of a 144 Hz panel's frames -- and a 30 Hz
// step shows it on half of an ordinary 60 Hz panel's.
//
// createLoop in ./loop.js already hands `render` the alpha for this. This is
// what to do with it: blend the transforms the physics produced for the last
// two steps, and hand the result to syncMeshes unchanged.
//
//     const loop = createLoop({ dt, step, render });
//     const blend = createTransformBlend();
//     // in step():   blend.capture(phys.transforms());   // BEFORE phys.step()
//     // in render():  syncMeshes(view.meshes, blend.at(phys.transforms(), alpha));
//
// Imports nothing, touches no DOM, so a node oracle drives it directly.

/** A body that moved further than this in one step was placed, not pushed. */
const DEFAULT_SNAP = 2;

/**
 * @param opts.snap world units; a step longer than this is drawn snapped,
 *        because blending a spawn or a scrub slides the body across the scene.
 *        Derive it from the scene if you can: a few times the fastest thing in
 *        it, times dt.
 */
export function createTransformBlend(opts = {}) {
  const snap2 = (opts.snap ?? DEFAULT_SNAP) ** 2;
  /** id -> the transform from before the most recent step. */
  const prev = new Map();
  /** Reused output, so a drawn frame allocates nothing. */
  const out = new Map();
  /** Per-id scratch for the blended transforms. PER INSTANCE: a module-level
      one would be shared between two blends and they would overwrite each
      other's bodies wherever the ids collide. */
  const reuse = new Map();
  let captured = false;

  return {
    /**
     * Remember where everything is, immediately BEFORE a step.
     *
     * Call it inside the accumulator loop, not once per frame: a frame that
     * steps the world twice must leave behind the state from before the SECOND
     * step, or the next frame blends across two steps of motion.
     */
    capture(transforms) {
      for (const [id, t] of transforms) {
        let s = prev.get(id);
        if (!s) { s = { p: [0, 0, 0], q: [0, 0, 0, 1], enabled: true }; prev.set(id, s); }
        s.p[0] = t.p[0]; s.p[1] = t.p[1]; s.p[2] = t.p[2];
        s.q[0] = t.q[0]; s.q[1] = t.q[1]; s.q[2] = t.q[2]; s.q[3] = t.q[3];
        s.enabled = t.enabled;
      }
      // A body that has gone (despawned, or scrubbed out of existence) must not
      // leave a pose behind for an id the scene reuses later.
      for (const id of prev.keys()) if (!transforms.has(id)) prev.delete(id);
      captured = true;
    },

    /** The transforms as they should be DRAWN at `alpha` through the step. */
    at(transforms, alpha) {
      const a = alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
      if (!captured || a >= 1) return transforms;
      out.clear();
      for (const [id, t] of transforms) {
        const s = prev.get(id);
        // New this step, or enabled/disabled across it: nothing to blend from.
        if (!s || s.enabled !== t.enabled) { out.set(id, t); continue; }
        const dx = t.p[0] - s.p[0], dy = t.p[1] - s.p[1], dz = t.p[2] - s.p[2];
        if (!(dx * dx + dy * dy + dz * dz <= snap2)) { out.set(id, t); continue; }
        let r = reuse.get(id);
        if (!r) { r = { p: [0, 0, 0], q: [0, 0, 0, 1], enabled: true }; reuse.set(id, r); }
        r.p[0] = s.p[0] + dx * a;
        r.p[1] = s.p[1] + dy * a;
        r.p[2] = s.p[2] + dz * a;
        nlerp(r.q, s.q, t.q, a);
        r.enabled = t.enabled;
        out.set(id, r);
      }
      return out;
    },

    /** Forget everything: after a reset, a scene change or a scrub. */
    reset() { prev.clear(); captured = false; },
  };
}

/**
 * Normalised lerp between two quaternions, with the short way round.
 *
 * nlerp, not slerp: one simulation step of rotation is a small angle, where
 * the two are indistinguishable, and slerp costs an acos and a pair of sines
 * per body per frame. The sign flip is NOT optional -- without it a body whose
 * quaternion crosses from q to -q (the same orientation, the other
 * representation) is drawn spinning the long way round between two steps.
 */
function nlerp(dst, a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
  const x = a[0] + (bx - a[0]) * t;
  const y = a[1] + (by - a[1]) * t;
  const z = a[2] + (bz - a[2]) * t;
  const w = a[3] + (bw - a[3]) * t;
  const l = Math.hypot(x, y, z, w) || 1;
  dst[0] = x / l; dst[1] = y / l; dst[2] = z / l; dst[3] = w / l;
}
