// Vehicles: a parametric car, lofted from a handful of cross-sections.
//
// Stacking boxes gives you a van at best. A car's shape is a bonnet line, a
// windscreen rake and a shoulder that tapers to the bumpers, so the body is
// built as a LOFT: a list of stations along the car's length, each with a half
// width and a bottom and top height, and a quad strip between them. Eight
// stations is enough for a silhouette that reads as the right kind of car, and
// it costs a fraction of what the same shape costs in boxes.
//
// The greenhouse is a second loft standing on the first, so a windscreen rake
// and a fastback are two numbers rather than two special cases.
//
// Conventions, same as every other generator here:
//   * origin at the BOTTOM CENTRE, facing -Z (the same way `building` faces,
//     so a car and a house dropped into a scene agree about which way is front)
//   * base at y = 0, which for a car is the underside of the sill -- the
//     renderer lifts it by the ride height, because ride height belongs to the
//     game's physics and not to the model
//   * WHEELS ARE NOT PART OF THE BODY. They steer and spin, so a game needs
//     them as their own meshes; `kind: 'wheel'` is a separate asset
//   * trim stands PROUD of what it decorates, never flush, and a different
//     amount each so no two parts ever share a face plane
//
// Pure module: no DOM, no three.js.

import { meshBuilder, boxInto } from './mesh.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);

/** Proud standoffs. Each is a different distance so no two trims share a plane. */
const T = { sill: 0.011, arch: 0.014, bumper: 0.017, lamp: 0.021, glass: 0.008, badge: 0.024 };

export const VEHICLE_KINDS = ['hatch', 'coupe', 'muscle', 'super', 'van', 'pickup', 'police', 'taxi', 'wheel'];

/**
 * Station lists, as fractions: [z, halfWidth, yBottom, yTop].
 *
 * z runs -0.5 (nose) to +0.5 (tail), y and halfWidth are fractions of the
 * body's height and width. A kind is a PRESET of these plus its details, not a
 * branch in the builder.
 */
const LOWER = {
  coupe: [
    [-0.500, 0.34, 0.20, 0.44],
    [-0.430, 0.44, 0.13, 0.50],
    [-0.300, 0.50, 0.11, 0.55],
    [-0.090, 0.50, 0.11, 0.60],
    [0.080, 0.50, 0.11, 0.60],
    [0.290, 0.50, 0.11, 0.57],
    [0.430, 0.45, 0.14, 0.51],
    [0.500, 0.35, 0.21, 0.45],
  ],
  hatch: [
    [-0.500, 0.36, 0.22, 0.48],
    [-0.420, 0.45, 0.15, 0.54],
    [-0.300, 0.50, 0.13, 0.60],
    [-0.080, 0.50, 0.13, 0.64],
    [0.120, 0.50, 0.13, 0.64],
    [0.320, 0.50, 0.13, 0.63],
    [0.450, 0.47, 0.16, 0.60],
    [0.500, 0.40, 0.22, 0.55],
  ],
  muscle: [
    [-0.500, 0.36, 0.17, 0.44],
    [-0.440, 0.46, 0.11, 0.50],
    [-0.310, 0.50, 0.09, 0.54],
    [-0.070, 0.50, 0.09, 0.56],
    [0.110, 0.50, 0.09, 0.56],
    [0.320, 0.50, 0.09, 0.55],
    [0.450, 0.46, 0.12, 0.52],
    [0.500, 0.37, 0.18, 0.46],
  ],
  super: [
    [-0.500, 0.32, 0.14, 0.34],
    [-0.430, 0.44, 0.09, 0.40],
    [-0.300, 0.50, 0.07, 0.46],
    [-0.060, 0.50, 0.07, 0.54],
    [0.140, 0.50, 0.07, 0.56],
    [0.340, 0.49, 0.07, 0.54],
    [0.450, 0.44, 0.10, 0.50],
    [0.500, 0.34, 0.15, 0.42],
  ],
  van: [
    [-0.500, 0.38, 0.22, 0.52],
    [-0.430, 0.47, 0.16, 0.62],
    [-0.330, 0.50, 0.14, 0.80],
    [-0.120, 0.50, 0.14, 0.86],
    [0.150, 0.50, 0.14, 0.86],
    [0.380, 0.50, 0.14, 0.85],
    [0.470, 0.48, 0.17, 0.80],
    [0.500, 0.44, 0.22, 0.70],
  ],
  pickup: [
    [-0.500, 0.36, 0.24, 0.50],
    [-0.430, 0.46, 0.18, 0.56],
    [-0.310, 0.50, 0.16, 0.62],
    [-0.090, 0.50, 0.16, 0.66],
    [0.060, 0.50, 0.16, 0.60],
    [0.330, 0.50, 0.16, 0.58],
    [0.460, 0.48, 0.18, 0.56],
    [0.500, 0.42, 0.24, 0.52],
  ],
};

/** Greenhouse: [z, halfWidth, yTop] -- it stands on the lower body's top line. */
const UPPER = {
  // Four stations: the base of the windscreen, the top of it, the top of the
  // backlight, and where the backlight meets the boot. The gap between the
  // first two IS the windscreen rake, and it is the single number that decides
  // whether a car reads as a car or as a box with a hat on: the first pass had
  // it at 0.13L and every kind looked like a delivery van.
  coupe: [[-0.215, 0.39, 0.60], [0.010, 0.44, 0.90], [0.175, 0.42, 0.90], [0.395, 0.37, 0.62]],
  hatch: [[-0.205, 0.41, 0.64], [-0.010, 0.45, 0.97], [0.230, 0.45, 0.97], [0.395, 0.40, 0.70]],
  muscle: [[-0.195, 0.41, 0.56], [0.030, 0.45, 0.85], [0.195, 0.44, 0.85], [0.400, 0.38, 0.58]],
  super: [[-0.170, 0.39, 0.56], [0.045, 0.44, 0.80], [0.185, 0.42, 0.80], [0.375, 0.35, 0.60]],
  van: [[-0.330, 0.44, 0.80], [-0.205, 0.48, 1.00], [0.350, 0.48, 1.00], [0.430, 0.45, 0.86]],
  pickup: [[-0.200, 0.41, 0.66], [0.010, 0.45, 0.96], [0.130, 0.44, 0.96], [0.245, 0.40, 0.70]],
};

/** Which shape and which extras each kind gets. */
const KIND = {
  hatch: { shape: 'hatch' },
  coupe: { shape: 'coupe' },
  muscle: { shape: 'muscle', bonnetScoop: true, stripe: true },
  super: { shape: 'super', spoiler: true, intakes: true },
  van: { shape: 'van' },
  pickup: { shape: 'pickup', bed: true },
  police: { shape: 'coupe', lightbar: true, pushBar: true, livery: true },
  taxi: { shape: 'hatch', roofSign: true, livery: true },
};

export function normalizeVehicle(p = {}) {
  const kind = VEHICLE_KINDS.includes(p.kind) ? p.kind : 'coupe';
  return {
    kind,
    length: num(p.length, kind === 'wheel' ? 0.66 : 4.4, 0.2, 14),
    width: num(p.width, kind === 'wheel' ? 0.26 : 1.85, 0.1, 4),
    height: num(p.height, kind === 'wheel' ? 0.66 : 1.34, 0.1, 5),
    wheelR: num(p.wheelR, 0.33, 0.08, 1.2),
    spokes: Math.round(num(p.spokes, 5, 3, 12)),
    seed: Math.round(num(p.seed, 1, 0, 2 ** 31)),
    paint: hex(p.paint, '#cf3b3b'),
    trim: hex(p.trim, '#2a2a2e'),
    glass: hex(p.glass, '#1d2a33'),
    tyre: hex(p.tyre, '#16171a'),
    rim: hex(p.rim, '#9aa0a8'),
    lamp: hex(p.lamp, '#ffeccc'),
    lampRear: hex(p.lampRear, '#d8241c'),
    accent: hex(p.accent, '#e8e8ec'),
  };
}

/**
 * A closed loft through `st` stations of [z, halfWidth, yBottom, yTop].
 *
 * Each station is a rectangle in the XY plane at that z; consecutive stations
 * are joined by four quad strips (left, right, top, bottom) and the two ends
 * are capped, so the result is a closed solid with no internal faces.
 */
function loftCentroid(st, L, W, H) {
  let y = 0, z = 0;
  for (const p of st) { y += ((p[2] + p[3]) / 2) * H; z += p[0] * L; }
  return [0, y / st.length, z / st.length];
}

function loftInto(b, st, L, W, H) {
  const ring = (s) => {
    const z = s[0] * L, hw = s[1] * W, y0 = s[2] * H, y1 = s[3] * H;
    // Corners counter-clockwise seen from -Z (the front of the car).
    return [[-hw, y0, z], [hw, y0, z], [hw, y1, z], [-hw, y1, z]];
  };
  const rings = st.map(ring);
  // a[k] -> a[k2] -> c[k2] -> c[k], NOT a[k] -> c[k] -> c[k2] -> a[k2].
  //
  // The second order is the one that reads naturally and it winds every strip
  // CLOCKWISE seen from outside, so all 56 body triangles faced inwards. On
  // screen it looks perfect, because a two-sided material flips the normal for
  // a back-facing fragment -- the car is still lit, still shaded, still a car.
  // tools/asset.mjs counts them, which is the only reason this was ever found.
  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i], c = rings[i + 1];
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      b.quad(a[k], a[k2], c[k2], c[k]);
    }
  }
  // Caps. Reversed at the nose so both face outward.
  const f = rings[0], r = rings[rings.length - 1];
  b.quad(f[3], f[2], f[1], f[0]);
  b.quad(r[0], r[1], r[2], r[3]);
}

/**
 * A proud shoulder crease along each flank.
 *
 * This replaced a lofted wheel-arch eyebrow -- a rectangular tube following a
 * half circle, 168 triangles across four arches, with four separate windings to
 * get right and 56 of them inverted. A crease gives the flank the same relief
 * for twelve triangles and cannot be wound backwards, because boxInto does it.
 * The wheels themselves are what read as arches on a car this size.
 */
function creaseInto(b, side, W, H, L, y, from, to, t) {
  // Centred so the INNER face sits proud of the flank by `t`, not flush with
  // it. Flush shares a plane with the body's widest lofted stations over a
  // couple of square metres, which is exactly the flicker the kit's assembly
  // rule exists to prevent -- and it was there on all nine kinds.
  boxInto(b, [t / 2, H * 0.022, (to - from) / 2],
    [side * (W * 0.5 + t * 1.5), y, (from + to) / 2]);
}

/**
 * A road wheel: tyre, rim and spokes. Origin bottom centre, axis along X.
 *
 * The tyre and the rim are built as their own CLOSED SOLIDS and merged in, so
 * the audit checks each by ray parity rather than against a centroid. That
 * matters for the tyre specifically: its bore faces point toward the axle,
 * which is correct for a solid with a hole through it and which a
 * centroid-based test always reads as inward-facing. All 28 bore triangles were
 * reported as backwards until the parts were flagged.
 */
function wheelGeom(p) {
  const R = p.wheelR, w = p.width / 2, n = 14, cy = R;
  const ri = R * 0.62;

  const tyre = meshBuilder().color(p.tyre);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    const P = (a, x) => [x, cy + Math.sin(a) * R, Math.cos(a) * R];
    const Q = (a, x, r) => [x, cy + Math.sin(a) * r, Math.cos(a) * r];
    tyre.quad(P(a0, -w), P(a0, w), P(a1, w), P(a1, -w));                       // tread
    tyre.quad(Q(a0, w, R), Q(a0, w, ri), Q(a1, w, ri), Q(a1, w, R));           // outer wall
    tyre.quad(Q(a0, -w, ri), Q(a0, -w, R), Q(a1, -w, R), Q(a1, -w, ri));       // inner wall
    tyre.quad(Q(a0, w, ri), Q(a0, -w, ri), Q(a1, -w, ri), Q(a1, w, ri));       // bore
  }
  tyre.endPart([0, cy, 0]);

  const rr = R * 0.585, dx = w * 0.72;
  const rim = meshBuilder().color(p.rim);
  const hubO = [dx, cy, 0], hubI = [-dx, cy, 0];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    const O = (a, r) => [dx, cy + Math.sin(a) * r, Math.cos(a) * r];
    const I = (a, r) => [-dx, cy + Math.sin(a) * r, Math.cos(a) * r];
    rim.tri(hubO, O(a1, rr), O(a0, rr));
    rim.tri(hubI, I(a0, rr), I(a1, rr));
    rim.quad(O(a0, rr), O(a1, rr), I(a1, rr), I(a0, rr));
  }
  rim.endPart([0, cy, 0]);

  const b = meshBuilder();
  b.merge(tyre.done({ solid: true }));
  b.merge(rim.done({ solid: true }));
  b.color(p.trim);
  for (let k = 0; k < p.spokes; k++) {
    const a = (k / p.spokes) * Math.PI * 2;
    boxInto(b, [0.006, rr * 0.30, rr * 0.09],
      [dx + 0.006, cy + Math.sin(a) * rr * 0.55, Math.cos(a) * rr * 0.55]);
  }
  return b.done({ solid: false });
}

export function vehicleGeom(params) {
  const p = normalizeVehicle(params);
  if (p.kind === 'wheel') return wheelGeom(p);

  const k = KIND[p.kind];
  const L = p.length, W = p.width, H = p.height;
  const lower = LOWER[k.shape], upper = UPPER[k.shape];
  const b = meshBuilder();

  // -- body.
  //
  // Built in its own builder and merged as a SOLID, so the audit checks it by
  // ray parity. A loft is a closed solid and it is long and thin, which is
  // exactly where a centroid test misreads: the van's roof-underside quads sit
  // 1.4m from the greenhouse's centre along z, so the small z component of a
  // correct downward normal outweighed the y component and four correct faces
  // read as backwards.
  const bodyB = meshBuilder().color(p.paint);
  loftInto(bodyB, lower, L, W, H);
  bodyB.endPart(loftCentroid(lower, L, W, H));
  b.merge(bodyB.done({ solid: true }));

  // -- greenhouse. Sits on the lower body's top line at each station, so the
  //    windscreen meets the bonnet instead of hovering over it.
  const topAt = (zf) => {
    for (let i = 0; i < lower.length - 1; i++) {
      const a = lower[i], c = lower[i + 1];
      if (zf >= a[0] && zf <= c[0]) {
        const t = (zf - a[0]) / (c[0] - a[0]);
        return a[3] + (c[3] - a[3]) * t;
      }
    }
    return lower[lower.length - 1][3];
  };
  // Clamped so the ring can never invert. A greenhouse station whose roof line
  // sits BELOW the body top at that z (which the van's rearmost station did, by
  // 9mm) makes yBottom > yTop, the ring turns inside out and the whole strip
  // faces inwards. A preset is data, and data should not be able to do that.
  const cabin = upper.map((s) => [
    s[0], s[1], Math.min(topAt(s[0]) - 0.002, s[2] - 0.012), s[2],
  ]);
  const cabinB = meshBuilder().color(p.glass);
  loftInto(cabinB, cabin, L, W, H);
  cabinB.endPart(loftCentroid(cabin, L, W, H));
  b.merge(cabinB.done({ solid: true }));

  // -- roof panel, proud of the glass so the two never share a plane
  b.color(p.paint);
  const rf = upper[1][0] * L, rr2 = upper[2][0] * L;
  const rw = Math.min(upper[1][1], upper[2][1]) * W;
  const ry = Math.max(upper[1][2], upper[2][2]) * H;
  boxInto(b, [rw * 0.97, 0.012, (rr2 - rf) / 2], [0, ry + T.glass, (rf + rr2) / 2]);

  // -- sills, one each side, standing proud of the lofted flank
  b.color(p.trim);
  const sillY = lower[3][2] * H;
  for (const side of [-1, 1]) {
    boxInto(b, [0.009, H * 0.035, L * 0.30],
      [side * (W * 0.5 + T.sill), sillY + H * 0.035, L * 0.02]);
  }

  // -- shoulder crease, one each side
  b.color(p.trim);
  const axF = lower[2][0] * L, axR = lower[5][0] * L;
  for (const side of [-1, 1]) {
    creaseInto(b, side, W, H, L, topAt(0.05) * H - H * 0.13, axF, axR, T.arch);
  }
  b.endPart([0, H * 0.3, 0]);

  // -- bumpers
  b.color(p.trim);
  const noseZ = lower[0][0] * L, tailZ = lower[lower.length - 1][0] * L;
  boxInto(b, [W * 0.33, H * 0.055, 0.018], [0, lower[0][2] * H + H * 0.06, noseZ - T.bumper]);
  boxInto(b, [W * 0.33, H * 0.055, 0.018], [0, lower[7][2] * H + H * 0.06, tailZ + T.bumper]);

  // -- lamps
  b.color(p.lamp);
  for (const side of [-1, 1]) {
    boxInto(b, [W * 0.09, H * 0.035, 0.020],
      [side * W * 0.20, lower[0][3] * H - H * 0.055, noseZ - T.lamp]);
  }
  b.endPart([0, H * 0.4, noseZ]);
  b.color(p.lampRear);
  for (const side of [-1, 1]) {
    boxInto(b, [W * 0.09, H * 0.035, 0.020],
      [side * W * 0.21, lower[7][3] * H - H * 0.06, tailZ + T.lamp]);
  }
  b.endPart([0, H * 0.4, tailZ]);

  // -- mirrors
  b.color(p.trim);
  for (const side of [-1, 1]) {
    boxInto(b, [0.055, 0.030, 0.016],
      [side * (W * 0.5 + 0.055), topAt(upper[0][0]) * H + H * 0.02, upper[0][0] * L + 0.05]);
  }

  // -- per-kind extras, each a preset rather than a mode
  if (k.stripe) {
    b.color(p.accent);
    boxInto(b, [W * 0.11, 0.010, L * 0.34], [0, topAt(-0.20) * H + T.badge, -L * 0.14]);
  }
  if (k.bonnetScoop) {
    b.color(p.trim);
    boxInto(b, [W * 0.13, H * 0.035, L * 0.06], [0, topAt(-0.22) * H + H * 0.03, -L * 0.22]);
  }
  if (k.intakes) {
    b.color(p.glass);
    for (const side of [-1, 1]) {
      boxInto(b, [0.011, H * 0.05, L * 0.05],
        [side * (W * 0.5 + 0.020), lower[4][3] * H - H * 0.10, L * 0.20]);
    }
  }
  if (k.spoiler) {
    b.color(p.trim);
    boxInto(b, [W * 0.40, 0.014, L * 0.035], [0, lower[6][3] * H + H * 0.20, L * 0.40]);
    for (const side of [-1, 1]) {
      boxInto(b, [0.016, H * 0.10, L * 0.02],
        [side * W * 0.34, lower[6][3] * H + H * 0.10, L * 0.40]);
    }
  }
  if (k.bed) {
    b.color(p.trim);
    for (const side of [-1, 1]) {
      boxInto(b, [0.016, H * 0.10, L * 0.16],
        [side * (W * 0.47), lower[5][3] * H + H * 0.10, L * 0.24]);
    }
    // A touch lower than the sides, so the tail panel and the side rails do
    // not share a top plane where they meet.
    // Standing a few millimetres higher than the side rails: matching their
    // half-height alone was not enough, because the CENTRE moved with it and
    // the bottom plane stayed put. Three parts sharing one plane is three parts
    // flickering against each other.
    boxInto(b, [W * 0.47, H * 0.092, 0.016],
      [0, lower[5][3] * H + H * 0.100, L * 0.40]);
  }
  if (k.lightbar) {
    b.color(p.trim);
    boxInto(b, [W * 0.36, 0.030, 0.070], [0, ry + 0.042, (rf + rr2) / 2]);
    // Offset so neither lens shares the bar's top or bottom plane: at
    // y + 0.046 with a half-height of 0.034 both bottoms landed on the bar's
    // own bottom face, and a light bar that flickers is a poor advertisement.
    b.color('#2a6bff');
    boxInto(b, [W * 0.15, 0.030, 0.055], [-W * 0.19, ry + 0.050, (rf + rr2) / 2]);
    b.color('#ff2a3a');
    boxInto(b, [W * 0.15, 0.030, 0.055], [W * 0.19, ry + 0.050, (rf + rr2) / 2]);
    b.endPart([0, ry, (rf + rr2) / 2]);
  }
  if (k.pushBar) {
    b.color(p.trim);
    // The bar is 0.315 of the width, not 0.30: at 0.30 its side faces landed on
    // the same planes as the lamp surrounds. The uprights sit a little lower
    // than the bumper they cross, for the same reason.
    boxInto(b, [W * 0.315, H * 0.13, 0.020], [0, lower[0][2] * H + H * 0.17, noseZ - 0.048]);
    for (const side of [-1, 1]) {
      boxInto(b, [0.018, H * 0.050, 0.026],
        [side * W * 0.24, lower[0][2] * H + H * 0.048, noseZ - 0.048]);
    }
  }
  if (k.roofSign) {
    b.color('#f2c21a');
    boxInto(b, [W * 0.14, 0.055, 0.075], [0, ry + 0.067, (rf + rr2) / 2 - L * 0.02]);
    b.endPart([0, ry, 0]);
  }
  if (k.livery) {
    b.color(p.accent);
    for (const side of [-1, 1]) {
      // Clear of the shoulder crease in BOTH planes: at T.badge its inner face
      // landed on the crease's inner face and the two flickered against each
      // other down the whole flank -- 0.18 square metres of it.
      boxInto(b, [0.010, H * 0.075, L * 0.17],
        [side * (W * 0.5 + T.badge + 0.012), topAt(0.02) * H - H * 0.16, L * 0.04]);
    }
  }

  return b.done({ solid: false });
}

/** Starters, for js/data/assets.js and the Assets tab. */
export const VEHICLE_PRESETS = Object.fromEntries(
  VEHICLE_KINDS.map((k) => [k, { kind: k }]),
);
