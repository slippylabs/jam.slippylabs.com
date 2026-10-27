// Small vector / quaternion maths on plain arrays. No three.js, no DOM.
//
// Arrays rather than classes so everything here serialises straight into the
// scene JSON and compares with ===-free numeric checks in the node oracles.
// Quaternions are [x, y, z, w], the same order three.js and Rapier use.

export const DEG = Math.PI / 180;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export function norm(a) {
  const l = len(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

export const QI = () => [0, 0, 0, 1];

/** Hamilton product: the rotation b followed by a (q = a * b). */
export function qmul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function qnorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function qaxis(axis, angle) {
  const [x, y, z] = norm(axis);
  const s = Math.sin(angle / 2);
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}

/**
 * Euler angles in DEGREES, intrinsic XYZ -- the same convention as three's
 * default Euler order, so a rotation typed into the studio inspector means
 * the same thing to a game that sets mesh.rotation from it.
 */
export function qFromEulerDeg(e) {
  const x = e[0] * DEG / 2, y = e[1] * DEG / 2, z = e[2] * DEG / 2;
  const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z);
  const s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

/** Inverse of qFromEulerDeg (XYZ order), via the rotation matrix. */
export function eulerDegFromQ(q) {
  const m = mat3FromQ(q);
  const m13 = m[2], m23 = m[5], m33 = m[8], m12 = m[1], m11 = m[0], m32 = m[7], m22 = m[4];
  const y = Math.asin(Math.max(-1, Math.min(1, m13)));
  let x, z;
  if (Math.abs(m13) < 0.9999999) {
    x = Math.atan2(-m23, m33);
    z = Math.atan2(-m12, m11);
  } else {
    x = Math.atan2(m32, m22);
    z = 0;
  }
  return [x / DEG, y / DEG, z / DEG];
}

/** Row-major 3x3 rotation matrix. */
export function mat3FromQ(q) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    1 - (yy + zz), xy - wz, xz + wy,
    xy + wz, 1 - (xx + zz), yz - wx,
    xz - wy, yz + wx, 1 - (xx + yy),
  ];
}

export function qrot(q, v) {
  const m = mat3FromQ(q);
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];

/** Compose a child's local transform under a parent's world transform. */
export function composeTRS(parent, local) {
  return {
    p: add(parent.p, qrot(parent.q, local.p)),
    q: qnorm(qmul(parent.q, local.q)),
  };
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** The local transform, under `parent`, of something whose world transform is `world`. */
export function worldToLocal(parent, world) {
  const iq = qconj(parent.q);
  return { p: qrot(iq, sub(world.p, parent.p)), q: qnorm(qmul(iq, world.q)) };
}
