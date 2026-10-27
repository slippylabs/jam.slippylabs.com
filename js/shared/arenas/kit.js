// Shorthand for authoring courses. Every helper returns a plain authored
// piece for geom.js compilePrim(); nothing here knows about physics.
//
// Coordinates: x across (screen-right is -x when looking down the course),
// y up, z down the course from the start (z = 0) to the finish.

const { atan2, hypot, cos, sin } = Math;

export const C = {
  pink: '#ff7eb6', hot: '#ff4f9a', mint: '#6ff0c4', lemon: '#ffe066', sky: '#7cc8ff', blue: '#4f8dff',
  lilac: '#c6a0ff', grape: '#8f5bff', cream: '#fff4fb', choco: '#8a5a44', orange: '#ff9f5a', red: '#ff4f6d',
  lime: '#b8f05a', teal: '#2ed6c4', white: '#ffffff',
};

/** A slab whose TOP is at `top`, centred on (x, z), w across and d along. */
export const plat = (x, top, z, w, d, o = {}) => { const h = o.h ?? 2; return { shape: 'box', x, y: top - h / 2, z, w, h, d, ...o }; };
/** A disc (upright cylinder) whose top is at `top`. */
export const disc = (x, top, z, r, o = {}) => { const h = o.h ?? 2; return { shape: 'cyl', x, y: top - h / 2, z, r, h, ...o }; };
export const post = (x, y, z, r, h, o = {}) => ({ shape: 'cyl', x, y, z, r, h, ...o });
export const box = (x, y, z, w, h, d, o = {}) => ({ shape: 'box', x, y, z, w, h, d, ...o });
export const ball = (x, y, z, r, o = {}) => ({ shape: 'sph', x, y, z, r, ...o });

/** A straight ramp from (z0, top0) up or down to (z1, top1), w wide: a pitched slab whose top face runs between them. */
export function ramp(x, z0, top0, z1, top1, w, o = {}) {
  // Either way round (Tumble only ever ran them toward +z: given z1 < z0 the slab came out upside down).
  if (z1 < z0) [z0, top0, z1, top1] = [z1, top1, z0, top0];
  const h = o.h ?? 1.5;
  const dz = z1 - z0, dy = top1 - top0;
  const L = hypot(dz, dy);
  const pitch = -atan2(dy, dz);
  // Centre of the top face, then down the face normal (0, cos p, sin p) by half the thickness.
  const tz = (z0 + z1) / 2, ty = (top0 + top1) / 2;
  return { shape: 'box', x, y: ty - cos(pitch) * h / 2, z: tz - sin(pitch) * h / 2, w, h, d: L, pitch, ...o };
}
/** The height of a ramp's top face at z (for placing things on it). */
export const rampTop = (z0, top0, z1, top1, z) => top0 + ((z - z0) / (z1 - z0)) * (top1 - top0);

/** Spin a piece about a vertical axis through (px, pz). */
export const spin = (piece, w, px = piece.x, pz = piece.z, ph = 0) => ({ ...piece, motion: { type: 'spin', w, px, pz, ph } });

/** A jelly pad sitting FLUSH in the floor (1 cm proud): a raised pad's edge stops a runner dead before it bounces them. */
export const pad = (x, top, z, pow = 15.5, o = {}) => box(x, top + 0.01 - 0.25, z, 3, 0.5, 3, { mat: 'bounce', pow, color: C.lime, ...o });

/**
 * A hopper the balls of a ramp drop out of (v1.7): a ghost bar `drop` above the lane where balls land at
 * (y, z), on two ghost legs. A ball's path starts INSIDE it, at [x, y + drop, z], so it wraps round out of
 * sight and is seen falling for a moment -- not popping into being on the ramp beside you at the top.
 */
export function hopper(w, y, z, r, drop, o = {}) {
  const hy = y + drop, foot = y - r - 0.5;
  return [
    box(0, hy + 0.2, z, w, 2 * r + 1.0, 2 * r + 0.8, { ghost: true, ...o }),
    ...[-1, 1].map((s) => post(s * (w / 2 + 0.4), (foot + hy) / 2, z, 0.35, hy - foot, { ghost: true, color: o.color2 ?? o.color })),
  ];
}

/** A hammer: a hazard head on a (ghost) arm, swinging across the course about a pivot `len` above the head. */
export function hammer(x, z, pivotY, len, { a = 1.1, w = 2, ph = 0, head = [3, 2.2, 2.2], color = C.red, color2 = C.white } = {}) {
  const motion = { type: 'swing', axis: 'z', a, w, ph, p: [x, pivotY, z] };
  return [
    box(x, pivotY - len, z, head[0], head[1], head[2], { mat: 'hazard', color, pattern: 'stripes', color2, motion }),
    box(x, pivotY - len / 2, z, 0.3, len, 0.3, { ghost: true, color: '#9aa7c7', motion }),
  ];
}

/** A small deterministic hash in [0, 1), for scattering phases. */
export const hash01 = (i) => { const v = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
