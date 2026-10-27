// Driving: Slipstream's arcade car, on any SlipStudio scene.
//
// A bicycle model with a friction circle: planar dynamics (position, yaw, yaw
// rate) plus a vertical channel that is snapped to the ground or ballistic.
// Not a simulator -- an arcade car that drifts when you ask it to, and one you
// can measure. Ported from race.slippylabs.com's js/engine/car.js, where six
// cars, a drift controller and a police chase were tuned against oracles; the
// handling code below is that code. What changed is the WORLD: Slipstream's
// roads are analytic surfaces, and here every question the car asks -- what is
// under this wheel, where would I land, what wall is in my way -- is a trace
// through kit/core/trace.js, so a car drives on terrain, roads, bridges,
// ramps and anything else a scene compiles to.
//
// The single line that makes a world driveable: project gravity onto the
// surface and you get acceleration down a slope, deceleration up one, and
// nothing on the flat, with no special cases.
//
// THE ONE RULE ABOUT STATE: `car.p` is the contact point under the middle of
// the wheelbase and carries no visual offset. Ride height, wheel radius and
// body roll are the renderer's business (carPose()).
//
// SIGNS: yaw = 0 faces +Z, and forward x up is SCREEN-RIGHT, which is -X.
// steer +1 turns toward screen-right. tools/drive.mjs asserts signed
// projections, never "did the value change".
//
// Pure: no DOM, no three.js, no Math.random.

import { MASK_PLAYER } from './trace.js';

export const DRIVE_FORMAT = 'slipstudio.drive';

// ---------------------------------------------------------------------------
// The handling constants (Slipstream's CAR block; its comments say why each
// number is what it is -- the ones that matter for tuning are kept here).
// ---------------------------------------------------------------------------

export const HANDLING = {
  /** Gravity. Real 9.81 reads as floating; arcade racers run 1.3-1.8x. */
  G: 14.0,
  /** Tyre friction, tuned against BRAKING DISTANCE (about 1.15 g on a mid car). */
  TYRE_MU: 0.72,
  /** Extra grip sideways: the friction circle is an ellipse. Arcade cornering without velcro braking. */
  CORNER_GRIP: 1.2,
  /** Slip angle at peak grip (8 degrees), and the tyre curve's stiffness at zero slip. */
  SLIP_ANGLE_PEAK: 0.14,
  TYRE_STIFF: 3.0,
  SLIP_FALLOFF: 0.55,
  /** The rear keeps more of its grip past the peak, so a slide can be held on the throttle. */
  SLIP_FALLOFF_REAR: 0.72,
  /** The handbrake: rear grip multiplier (the drift knob) and how hard it drags. */
  HANDBRAKE_GRIP: 0.50,
  HANDBRAKE_PULL: 0.40,
  DRAG: 0.60,
  DOWNFORCE: 0.34,
  ROLL_COEF: 0.016,
  /** Steering lock falls as 1/v: 33 degrees parked, 8 at 90 km/h. */
  STEER_LOCK: 0.58,
  STEER_LOCK_FAST: 0.05,
  STEER_FADE_V: 8.0,
  /** Input slew in full-input units per second: 0.15 s to full lock at every speed. */
  STEER_IN_RATE: 6.5,
  STEER_OUT_RATE: 10.0,
  /** Self-aligning steering: the fronts follow the REAR slip (the drift fix). */
  STEER_ALIGN: 0.92,
  STEER_ALIGN_DEAD: 0.06,
  STEER_ALIGN_MAX: 0.75,
  /** Hands-off straightening of a slide. */
  DRIFT_RECOVER: 14.0,
  /** The slide band, radians of body slip: below LO it is cornering, above HI a drift. */
  DRIFT_SLIDE_LO: 0.10,
  DRIFT_SLIDE_HI: 0.17,
  DRIFT_STEER_OUT: 3.0,
  DRIFT_ENGAGE_INPUT: 0.2,
  DRIFT_LIFT: 0.55,
  DRIFT_LIFT_GRIP: 0.5,
  /** Path rotation toward the nose in a slide: 0.6 turns the path ~1.5x a grip corner. */
  DRIFT_CARVE: 0.6,
  /** The drift hold: target body slip from a touch of wheel (MIN) to full lock (MAX). */
  DRIFT_ANGLE_MIN: 0.33,
  DRIFT_ANGLE_MAX: 0.55,
  DRIFT_HOLD_K: 24.0,
  DRIFT_HOLD_D: 4.0,
  DRIFT_REAR_GRIP: 0.62,
  SLIDE_DRAG: 0.02,
  /** Nitrous: thrust, the bar, how it refills. */
  NITRO_THRUST: 7200.0,
  NITRO_MAX: 3.0,
  NITRO_DRIFT_GAIN: 0.55,
  /** Gearbox shift points (fractions of the rev range). */
  SHIFT_UP: 0.94,
  SHIFT_DOWN: 0.52,
  SHIFT_TIME: 0.14,
  /** Walked probes through a step: 10 cm, 24 of them -- no tunnelling at 288 km/h. */
  PROBE: 0.10,
  PROBE_MAX: 24,
  REST_V: 0.20,
  WALL_RESTITUTION: 0.22,
  /** How far up a wheel climbs without it being a wall, and how far down it drops without leaving the ground. */
  STEP_UP: 0.45,
  STEP_DOWN: 0.35,
  /** A closing speed above this is a crash (a brief wreck); a landing harder than LAND_CRASH is too. */
  CRASH_V: 16,
  LAND_CRASH: 16,
};

// The tunable subset the Physics tab shows, with ranges.
export const HANDLING_LIMITS = {
  G: [2, 40], TYRE_MU: [0.1, 3], CORNER_GRIP: [0.5, 3], SLIP_ANGLE_PEAK: [0.03, 0.5], TYRE_STIFF: [1, 6],
  SLIP_FALLOFF: [0.1, 1], SLIP_FALLOFF_REAR: [0.1, 1], HANDBRAKE_GRIP: [0.05, 1], HANDBRAKE_PULL: [0, 1],
  DRAG: [0, 3], DOWNFORCE: [0, 2], ROLL_COEF: [0, 0.2], STEER_LOCK: [0.1, 1.2], STEER_LOCK_FAST: [0.01, 0.5],
  STEER_FADE_V: [1, 40], STEER_IN_RATE: [0.5, 30], STEER_OUT_RATE: [0.5, 30], STEER_ALIGN: [0, 1.5],
  DRIFT_RECOVER: [0, 60], DRIFT_ANGLE_MIN: [0.05, 1], DRIFT_ANGLE_MAX: [0.1, 1.3], DRIFT_HOLD_K: [0, 80],
  DRIFT_HOLD_D: [0, 20], DRIFT_REAR_GRIP: [0.1, 1], DRIFT_CARVE: [0, 3], SLIDE_DRAG: [0, 0.3],
  NITRO_THRUST: [0, 40000], NITRO_MAX: [0, 20], STEP_UP: [0.05, 1.5], CRASH_V: [2, 200], LAND_CRASH: [2, 200],
  WALL_RESTITUTION: [0, 1],
};

const GEARS = {
  kart: [2.4, 1.6, 1.2, 0.95],
  economy: [3.45, 1.95, 1.28, 0.95, 0.76],
  sport: [3.20, 2.05, 1.48, 1.14, 0.92, 0.76],
  muscle: [2.85, 1.72, 1.24, 1.00, 0.78],
  race: [3.10, 2.15, 1.62, 1.29, 1.05, 0.88, 0.75],
  rally: [3.38, 2.10, 1.52, 1.18, 0.98, 0.84],
  truck: [4.10, 2.60, 1.70, 1.25, 1.00, 0.82],
};

/**
 * The cars: Slipstream's six, solved there for top speed (torque and final
 * drive came out of a bisection, not a guess), plus a kart and a pickup with
 * the same model. `izz` multiplies mass * wheelbase^2 / 12. `front`/`rear`
 * are axle distances from the centre of mass.
 */
export const DRIVE_CARS = {
  hatch: { name: 'Kestrel 1.6 (hatch)', mass: 1180, izz: 1.9, front: 1.02, rear: 1.48, track: 1.52, wheelR: 0.31, body: { l: 4.08, w: 1.72, h: 1.44 }, ride: 0.13, driven: 'f', grip: 1.00, brakeBias: 0.66, torque: 194, rpmPeak: 4400, rpmSpread: 3400, redline: 6600, idle: 850, gears: GEARS.economy, final: 5.73, nitro: 0.75, downforce: 1, paint: '#4f7fd6' },
  coupe: { name: 'Meridian GT (coupe)', mass: 1330, izz: 1.75, front: 1.28, rear: 1.32, track: 1.58, wheelR: 0.33, body: { l: 4.42, w: 1.82, h: 1.32 }, ride: 0.11, driven: 'r', grip: 1.12, brakeBias: 0.62, torque: 433, rpmPeak: 4900, rpmSpread: 3600, redline: 7200, idle: 800, gears: GEARS.sport, final: 4.81, nitro: 1.0, downforce: 1, paint: '#cf3b3b' },
  muscle: { name: 'Brute 428 (muscle)', mass: 1680, izz: 2.2, front: 1.52, rear: 1.18, track: 1.64, wheelR: 0.35, body: { l: 4.96, w: 1.94, h: 1.36 }, ride: 0.14, driven: 'r', grip: 0.94, brakeBias: 0.70, torque: 876, rpmPeak: 3600, rpmSpread: 3000, redline: 6000, idle: 750, gears: GEARS.muscle, final: 3.97, nitro: 1.2, downforce: 1, paint: '#e8a32a' },
  super: { name: 'Vantis R (super)', mass: 1440, izz: 1.55, front: 1.18, rear: 1.32, track: 1.68, wheelR: 0.35, body: { l: 4.54, w: 1.98, h: 1.20 }, ride: 0.09, driven: 'a', grip: 1.30, brakeBias: 0.64, torque: 703, rpmPeak: 6100, rpmSpread: 4200, redline: 8600, idle: 950, gears: GEARS.race, final: 4.77, nitro: 1.35, downforce: 1.6, paint: '#3ad6a8' },
  rally: { name: 'Tempest 4 (rally)', mass: 1310, izz: 1.62, front: 1.14, rear: 1.26, track: 1.60, wheelR: 0.33, body: { l: 4.26, w: 1.84, h: 1.42 }, ride: 0.14, driven: 'a', grip: 1.22, brakeBias: 0.60, torque: 390, rpmPeak: 4200, rpmSpread: 3600, redline: 6900, idle: 900, gears: GEARS.rally, final: 5.00, nitro: 1.1, downforce: 1.1, paint: '#d8dde4' },
  interceptor: { name: 'Sentinel Interceptor (police)', mass: 1790, izz: 1.85, front: 1.34, rear: 1.36, track: 1.66, wheelR: 0.34, body: { l: 5.04, w: 1.92, h: 1.48 }, ride: 0.15, driven: 'r', grip: 1.18, brakeBias: 0.60, torque: 509, rpmPeak: 4600, rpmSpread: 3800, redline: 6800, idle: 800, gears: GEARS.sport, final: 4.42, nitro: 1.1, downforce: 1, paint: '#f2f2f4' },
  kart: { name: 'Go-kart', mass: 160, izz: 1.4, front: 0.5, rear: 0.55, track: 1.1, wheelR: 0.14, body: { l: 1.8, w: 1.25, h: 0.6 }, ride: 0.04, driven: 'r', grip: 1.15, brakeBias: 0.45, torque: 34, rpmPeak: 7500, rpmSpread: 4500, redline: 11000, idle: 1800, gears: GEARS.kart, final: 4.2, nitro: 0.6, downforce: 1, paint: '#ffd23f' },
  pickup: { name: 'Haulmark (pickup)', mass: 2150, izz: 2.1, front: 1.55, rear: 1.75, track: 1.72, wheelR: 0.40, body: { l: 5.3, w: 2.0, h: 1.85 }, ride: 0.28, driven: 'a', grip: 0.92, brakeBias: 0.62, torque: 820, rpmPeak: 3200, rpmSpread: 3000, redline: 5600, idle: 700, gears: GEARS.truck, final: 3.9, nitro: 0.8, downforce: 1, paint: '#6b8f5a' },
};

const CAR_LIMITS = {
  mass: [50, 20000], izz: [0.5, 5], front: [0.2, 4], rear: [0.2, 4], track: [0.5, 3.5], wheelR: [0.08, 1.2], ride: [0, 1],
  grip: [0.2, 3], brakeBias: [0, 1], torque: [5, 20000], rpmPeak: [500, 20000], rpmSpread: [200, 10000], redline: [1000, 25000],
  idle: [200, 5000], final: [0.5, 15], nitro: [0, 5], downforce: [0, 5],
};
const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/** A complete, clamped car spec: { preset, ...fields } with any field overriding the preset's. */
export function normalizeCar(c = {}) {
  const preset = DRIVE_CARS[c.preset] ? c.preset : 'coupe';
  const b = DRIVE_CARS[preset];
  const out = { preset, name: typeof c.name === 'string' && c.name ? c.name.slice(0, 60) : b.name };
  for (const [k, [lo, hi]] of Object.entries(CAR_LIMITS)) out[k] = num(c[k], b[k], lo, hi);
  out.driven = ['f', 'r', 'a'].includes(c.driven) ? c.driven : b.driven;
  const bd = c.body || {};
  out.body = { l: num(bd.l, b.body.l, 0.5, 20), w: num(bd.w, b.body.w, 0.4, 5), h: num(bd.h, b.body.h, 0.3, 6) };
  out.gears = Array.isArray(c.gears) && c.gears.length >= 1 && c.gears.length <= 10 && c.gears.every((g) => typeof g === 'number' && g > 0.1 && g < 10) ? c.gears.slice() : b.gears.slice();
  out.redline = Math.max(out.redline, out.idle + 500);
  out.rpmPeak = Math.min(out.rpmPeak, out.redline);
  out.paint = typeof c.paint === 'string' && /^#[0-9a-f]{6}$/i.test(c.paint) ? c.paint : b.paint;
  return out;
}

/** The whole drive config: { car, handling } with every handling constant present and clamped. */
export function normalizeDrive(cfg = {}) {
  const h = cfg.handling || {};
  const handling = { ...HANDLING };
  for (const [k, [lo, hi]] of Object.entries(HANDLING_LIMITS)) handling[k] = num(h[k], HANDLING[k], lo, hi);
  handling.DRIFT_ANGLE_MAX = Math.max(handling.DRIFT_ANGLE_MAX, handling.DRIFT_ANGLE_MIN);
  return { format: DRIVE_FORMAT, car: normalizeCar(cfg.car || {}), handling, dt: num(cfg.dt, 1 / 60, 1 / 480, 1 / 20) };
}

export const wheelbase = (c) => c.front + c.rear;

/** Peak engine torque at an rpm, as a fraction: a clipped parabola, with a clutch's floor below the peak. */
export function torqueFrac(c, rpm) {
  const t = (rpm - c.rpmPeak) / c.rpmSpread;
  const f = 1 - t * t;
  const floor = rpm < c.rpmPeak ? 0.55 : 0.12;
  return f < floor ? floor : f;
}

// ---------------------------------------------------------------------------
// Vectors ({x,y,z}, as Slipstream has them)
// ---------------------------------------------------------------------------

const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const addScaled = (a, b, s) => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
const lenXZ = (a) => Math.hypot(a.x, a.z);
const projectOntoPlane = (a, n) => addScaled(a, n, -dot(a, n));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
function angleWrap(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/** The car's modes. */
export const MODE = { DRIVE: 'drive', AIR: 'air', WRECK: 'wreck', IDLE: 'idle' };

/** Forward unit vector. yaw = 0 faces +Z; +yaw turns toward +X. */
export const forwardOf = (yaw) => ({ x: Math.sin(yaw), y: 0, z: Math.cos(yaw) });
/** SCREEN-right: forward x up. Seen from behind the car, +X is on the LEFT. */
export const rightOf = (yaw) => ({ x: -Math.cos(yaw), y: 0, z: Math.sin(yaw) });

/**
 * One input frame. Continuous axes are floats; discrete actions are MONOTONE
 * COUNTERS, never edges (a dropped edge is a nitro that never fires).
 */
export function makeInput() {
  return { steer: 0, throttle: 0, brake: 0, handbrake: false, nitroSeq: 0, gearUpSeq: 0, gearDownSeq: 0, resetSeq: 0, manual: false };
}

// ---------------------------------------------------------------------------
// The world: a trace world and a compiled scene's spawns
// ---------------------------------------------------------------------------

/** Grip of a surface by its material preset (1 = a good road). */
export const SURFACE_FRICTION = {
  asphalt: 1.0, concrete: 0.95, rubber: 1.05, wood: 0.85, metal: 0.8, chrome: 0.75, plastic: 0.8, brick: 0.9,
  terrain: 0.82, grass: 0.66, clay: 0.72, sand: 0.5, snow: 0.38, water: 0.3, glass: 0.6,
};
export const frictionOf = (surf) => SURFACE_FRICTION[surf] ?? 0.9;

const qrot = (q, v) => {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
};

/**
 * The world a car drives in. `tw` is createTraceWorld(compiled). Spawns are
 * the scene's spawn objects, facing their local +Z.
 */
export function createDriveWorld(tw, compiled = null, opts = {}) {
  const spawns = (opts.spawns || compiled?.spawns || []).map((s) => {
    if (s.x !== undefined) return s;
    const f = qrot(s.q || [0, 0, 0, 1], [0, 0, 1]);
    return { x: s.p[0], y: s.p[1], z: s.p[2], yaw: Math.atan2(f[0], f[2]) };
  });
  if (!spawns.length) spawns.push({ x: 0, y: 0, z: 0, yaw: 0 });
  return { tw, spawns, killY: opts.killY ?? tw.bounds.lo[1] - 30, pushes: [] };
}

/** The surface under (x, z), reachable from a car whose contact point is at y. */
function groundAt(W, H, x, z, y) {
  const g = W.tw.groundAt(x, z, y + H.STEP_UP, y - H.STEP_UP - 4, MASK_PLAYER);
  if (!g || g.normal[1] < 0.3) return null;
  return { y: g.y, n: { x: g.normal[0], y: g.normal[1], z: g.normal[2] }, friction: frictionOf(g.surf), surf: g.surf, id: g.id };
}

/** The highest surface below `ceil` (where a falling car lands). */
function landingAt(W, x, z, ceil) {
  const g = W.tw.groundAt(x, z, ceil, ceil - 200, MASK_PLAYER);
  if (!g || g.normal[1] < 0.3) return null;
  return { y: g.y, n: { x: g.normal[0], y: g.normal[1], z: g.normal[2] }, friction: frictionOf(g.surf), surf: g.surf, id: g.id };
}

/**
 * Sweep the body from `from` to `to`: three boxes along its axis (nose,
 * middle, tail), each as wide as the car, from STEP_UP above the contact point
 * to the roof -- so a kerb the wheels can climb is not a wall, and a wall is.
 * Returns the earliest hit whose face is a WALL (|n.y| < 0.5); floors and
 * ramps are the wheels' business.
 */
function sweepBody(W, H, car, spec, from, to) {
  const f = forwardOf(car.yaw);
  const half = spec.body.w / 2, reach = Math.max(0, spec.body.l / 2 - half);
  const mins = [-half, H.STEP_UP + 0.05, -half], maxs = [half, Math.max(H.STEP_UP + 0.15, spec.body.h), half];
  let best = null;
  for (const o of reach > 0 ? [reach, 0, -reach] : [0]) {
    const s = [from.x + f.x * o, from.y, from.z + f.z * o], e = [to.x + f.x * o, to.y, to.z + f.z * o];
    const tr = W.tw.trace(s, e, mins, maxs, MASK_PLAYER);
    if (tr.startSolid || tr.fraction >= 1 || !tr.normal || Math.abs(tr.normal[1]) >= 0.5) continue;
    if (!best || tr.fraction < best.fraction) best = tr;
  }
  return best;
}

// ---------------------------------------------------------------------------
// The car
// ---------------------------------------------------------------------------

export function makeCar(cfg, spawn = { x: 0, y: 0, z: 0, yaw: 0 }) {
  const D = cfg.format === DRIVE_FORMAT ? cfg : normalizeDrive(cfg);
  const spec = D.car;
  return {
    D, spec,
    p: v3(spawn.x, spawn.y || 0, spawn.z), v: v3(0, 0, 0), yaw: spawn.yaw || 0, yawRate: 0,
    n: v3(0, 1, 0), surf: null, friction: 1,
    gear: 0, rpm: spec.idle, shiftT: 0, steerAngle: 0, steerIn: 0,
    pitch: 0, roll: 0, wheelY: [0, 1, 2, 3].map(() => spawn.y || 0), wheelSpin: 0,
    mode: MODE.DRIVE, modeT: 0,
    slipAngle: 0, drifting: false, driftHold: false, driftT: 0, driftScore: 0,
    nitro: spec.nitro * D.handling.NITRO_MAX, nitroOn: false, nitroT: 0,
    damage: 0, airT: 0, lastImpact: 0, lastALong: 0,
    lastNitroSeq: 0, lastGearUpSeq: 0, lastGearDownSeq: 0, lastResetSeq: 0, resetCool: 0,
    tick: 0, distance: 0, airborneTotal: 0, wrecks: 0, resetTo: null,
    hitThisTick: new Set(),
  };
}

/** Normalised tyre force for a slip: stiff near zero, flat at the peak, bleeding to `floor` over 3x the peak. */
export function tyreCurve(H, slip, peak, floor = H.SLIP_FALLOFF) {
  const s = Math.abs(slip);
  if (s <= peak) return 1 - (1 - s / peak) ** H.TYRE_STIFF;
  return 1 - (1 - floor) * Math.min(1, (s - peak) / (peak * 3));
}

function smooth01(lo, hi, x) {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Steering lock at this speed: reciprocal, because the angle a corner needs falls as 1/v. */
export function steerLockAt(H, speed) {
  return Math.max(H.STEER_LOCK_FAST, H.STEER_LOCK / (1 + Math.max(0, speed) / H.STEER_FADE_V));
}

export function rpmFor(spec, gear, vf) {
  const ratio = spec.gears[gear] * spec.final;
  return Math.max(spec.idle, (Math.abs(vf) / spec.wheelR) * ratio * (60 / (Math.PI * 2)));
}

/** Tractive force at the driven wheels (N), before the friction circle. A real rev limiter: nothing at the redline. */
export function tractiveForce(spec, gear, rpm, throttle) {
  if (rpm >= spec.redline) return 0;
  return (spec.torque * torqueFrac(spec, rpm) * spec.gears[gear] * spec.final * 0.92) / spec.wheelR * throttle;
}

const axleGrip = (car, H, load, surfaceFriction) => load * H.G * H.TYRE_MU * car.spec.grip * surfaceFriction;

/** Local (lateral, longitudinal) wheel offsets, FL FR RL RR. */
export function wheelOffsets(spec) {
  const t = spec.track / 2;
  return [[-t, spec.front], [t, spec.front], [-t, -spec.rear], [t, -spec.rear]];
}

function wheelProbes(W, car) {
  const f = forwardOf(car.yaw), r = rightOf(car.yaw);
  return wheelOffsets(car.spec).map(([lx, lz]) => groundAt(W, car.D.handling, car.p.x + f.x * lz + r.x * lx, car.p.z + f.z * lz + r.z * lx, car.p.y));
}

function attitudeFrom(car, probes) {
  const spec = car.spec;
  const h = probes.map((g) => (g ? g.y : car.p.y - 0.32));
  car.wheelY = h;
  const front = (h[0] + h[1]) / 2, rear = (h[2] + h[3]) / 2;
  const left = (h[0] + h[2]) / 2, right = (h[1] + h[3]) / 2;
  car.pitch = Math.atan2(front - rear, wheelbase(spec));
  car.roll = Math.atan2(right - left, spec.track);
}

function stepGround(W, car, inp, dt) {
  const spec = car.spec, H = car.D.handling;
  const f = forwardOf(car.yaw), r = rightOf(car.yaw);

  const probes = wheelProbes(W, car);
  const touching = probes.filter(Boolean);
  attitudeFrom(car, probes);
  const here = groundAt(W, H, car.p.x, car.p.z, car.p.y);
  if (!here || touching.length === 0) return toAir(car);
  car.n = here.n;
  car.surf = here.surf;
  car.friction = touching.reduce((s, g) => s + g.friction, 0) / touching.length;

  let vf = dot(car.v, f);
  let vr = dot(car.v, r);
  const speed = Math.hypot(vf, vr);

  // The slide factor: one stateless number, 0 when cornering, 1 in a drift.
  const beta = Math.atan2(vr, Math.max(Math.abs(vf), 1));
  const slide = inp.handbrake ? 0 : smooth01(H.DRIFT_SLIDE_LO, H.DRIFT_SLIDE_HI, Math.abs(beta)) * clamp((vf - 6) / 4, 0, 1);

  // Steering input, slewed; never slow a REVERSAL.
  const want = clamp(inp.steer, -1, 1);
  const growing = Math.abs(want) > Math.abs(car.steerIn) && want * car.steerIn >= 0;
  const releasing = !growing && want * car.steerIn >= 0;
  const outRate = releasing ? H.STEER_OUT_RATE + (H.DRIFT_STEER_OUT - H.STEER_OUT_RATE) * slide : H.STEER_OUT_RATE;
  const slew = (growing ? H.STEER_IN_RATE : outRate) * dt;
  car.steerIn = clamp(car.steerIn + clamp(want - car.steerIn, -slew, slew), -1, 1);
  const lock = steerLockAt(H, Math.abs(vf));
  // Self-alignment to the REAR axle's slip (not the front's, which carries the kinematic steer).
  let align = 0;
  if (vf > 2) {
    const slipR = Math.atan2(vr - car.yawRate * spec.rear, vf);
    const past = Math.max(0, Math.abs(slipR) - H.STEER_ALIGN_DEAD);
    align = Math.sign(slipR) * Math.min(H.STEER_ALIGN_MAX, past * H.STEER_ALIGN) * Math.min(1, (vf - 2) / 4);
  }
  car.steerAngle = car.steerIn * lock + align;

  // Gearbox.
  if (inp.gearUpSeq > car.lastGearUpSeq) {
    car.lastGearUpSeq = inp.gearUpSeq;
    if (inp.manual && car.gear < spec.gears.length - 1) { car.gear += 1; car.shiftT = H.SHIFT_TIME; }
  }
  if (inp.gearDownSeq > car.lastGearDownSeq) {
    car.lastGearDownSeq = inp.gearDownSeq;
    if (inp.manual && car.gear > 0) { car.gear -= 1; car.shiftT = H.SHIFT_TIME; }
  }
  car.rpm = rpmFor(spec, car.gear, vf);
  if (car.shiftT > 0) car.shiftT = Math.max(0, car.shiftT - dt);
  else if (!inp.manual) {
    if (car.rpm >= spec.redline * H.SHIFT_UP && car.gear < spec.gears.length - 1) { car.gear += 1; car.shiftT = H.SHIFT_TIME; }
    else if (car.rpm <= spec.redline * H.SHIFT_DOWN && car.gear > 0 && rpmFor(spec, car.gear - 1, vf) < spec.redline * H.SHIFT_UP) { car.gear -= 1; car.shiftT = H.SHIFT_TIME; }
  }

  // Nitro.
  if (inp.nitroSeq > car.lastNitroSeq) {
    car.lastNitroSeq = inp.nitroSeq;
    if (car.nitro > 0.25) { car.nitroOn = true; car.nitroT = 0.9; }
  }
  if (car.nitroOn) {
    car.nitro = Math.max(0, car.nitro - dt);
    car.nitroT -= dt;
    if (car.nitro <= 0 || car.nitroT <= 0) car.nitroOn = false;
  }

  // Loads: static split, longitudinal transfer, downforce.
  const wb = wheelbase(spec), m = spec.mass;
  const staticFront = m * spec.rear / wb, staticRear = m * spec.front / wb;
  const transfer = clamp((car.lastALong * m * (spec.body.h * 0.42)) / (wb * H.G), -staticFront * 0.6, staticRear * 0.6);
  const downforce = 1 + (spec.downforce * H.DOWNFORCE * speed * speed) / (m * H.G);
  const loadF = Math.max(m * 0.05, staticFront - transfer) * downforce;
  const loadR = Math.max(m * 0.05, staticRear + transfer) * downforce;

  // The drift hold, and the rear letting go when you ask it to.
  const gripF = axleGrip(car, H, loadF, car.friction);
  const into = clamp(-Math.sign(beta) * car.steerIn, 0, 1);
  const engage = smooth01(0, H.DRIFT_ENGAGE_INPUT, into);
  const sustain = H.DRIFT_LIFT + (1 - H.DRIFT_LIFT) * clamp(inp.throttle, 0, 1);
  const target = (H.DRIFT_ANGLE_MIN + (H.DRIFT_ANGLE_MAX - H.DRIFT_ANGLE_MIN) * into) * engage * sustain;
  car.driftHold = slide > 0.5 && engage > 0.5;
  const loosen = slide * engage * (1 - clamp(inp.brake, 0, 1))
    * (H.DRIFT_LIFT_GRIP + (1 - H.DRIFT_LIFT_GRIP) * clamp(inp.throttle, 0, 1));
  const gripR = axleGrip(car, H, loadR, car.friction)
    * (inp.handbrake ? H.HANDBRAKE_GRIP : 1 + (H.DRIFT_REAR_GRIP - 1) * loosen);

  // Slip angles (bicycle model), then lateral forces, capped at the tyre's slip velocity.
  const vfs = Math.max(Math.abs(vf), 1.2) * (vf < 0 ? -1 : 1);
  const saF = Math.atan2(vr + car.yawRate * spec.front, Math.abs(vfs)) - car.steerAngle * Math.sign(vfs || 1);
  const saR = Math.atan2(vr - car.yawRate * spec.rear, Math.abs(vfs));
  car.slipAngle = saR;
  const latF = gripF * H.CORNER_GRIP, latR = gripR * H.CORNER_GRIP;
  let fyF = -Math.sign(saF) * tyreCurve(H, saF, H.SLIP_ANGLE_PEAK) * latF;
  let fyR = -Math.sign(saR) * tyreCurve(H, saR, H.SLIP_ANGLE_PEAK, H.SLIP_FALLOFF_REAR) * latR;
  const vAbs = Math.abs(vf);
  const capF = (m * spec.rear / wb) * vAbs * Math.abs(Math.tan(clamp(saF, -1.4, 1.4))) / dt;
  const capR = (m * spec.front / wb) * vAbs * Math.abs(Math.tan(clamp(saR, -1.4, 1.4))) / dt;
  fyF = clamp(fyF, -capF, capF);
  fyR = clamp(fyR, -capR, capR);

  // Drive and brakes.
  const drive = car.shiftT > 0 ? 0 : tractiveForce(spec, car.gear, car.rpm, clamp(inp.throttle, 0, 1));
  const brake = clamp(inp.brake, 0, 1);
  const brakeMax = (gripF + gripR) * 1.05;
  let fxF = 0, fxR = 0;
  const drv = inp.handbrake ? 0 : drive;
  if (spec.driven === 'f') fxF += drv;
  else if (spec.driven === 'r') fxR += drv;
  else { fxF += drv * 0.4; fxR += drv * 0.6; }
  if (inp.brake > 0.5 && vf < 0.8) {
    // Brake held at a standstill: reverse.
    const rev = tractiveForce(spec, 0, spec.idle * 1.4, brake) * 0.32;
    if (spec.driven === 'f') fxF -= rev; else fxR -= rev;
  } else {
    const bf = -Math.sign(vf || 1) * brake * brakeMax;
    fxF += bf * spec.brakeBias;
    fxR += bf * (1 - spec.brakeBias);
  }
  if (inp.handbrake) fxR += -Math.sign(vf || 1) * gripR * H.HANDBRAKE_PULL;

  // The friction ellipse, per axle.
  const circle = (fx, fy, grip, lat) => {
    const mag = Math.hypot(fx / grip, fy / lat);
    if (mag <= 1 || mag < 1e-9) return [fx, fy];
    return [fx / mag, fy / mag];
  };
  [fxF, fyF] = circle(fxF, fyF, gripF, latF);
  [fxR, fyR] = circle(fxR, fyR, gripR, latR);

  // Yaw. Screen-right is -X, so the rate is SUBTRACTED.
  const izz = m * wb * wb * spec.izz / 12;
  const moment = spec.front * fyF * Math.cos(car.steerAngle) - spec.rear * fyR;
  const damp = -car.yawRate * izz * (1.6 + speed * 0.02);
  car.yawRate += ((moment + damp) / izz) * dt;
  car.yaw = angleWrap(car.yaw - car.yawRate * dt);

  // Translation in the car's frame.
  const drag = H.DRAG * speed;
  const roll = H.ROLL_COEF * m * H.G * car.friction;
  let axf = (fxF * Math.cos(car.steerAngle) + fxR) / m;
  let axr = (fyF * Math.cos(car.steerAngle) + fyR) / m;
  axf -= (drag * vf + roll * Math.sign(vf || 0)) / m;
  axr -= (drag * vr * 0.6) / m;
  if (vf > 0) axf -= H.SLIDE_DRAG * Math.abs(vr);
  if (car.nitroOn) axf += H.NITRO_THRUST / m;

  // One PD both holds a drift and straightens one.
  if (slide > 0) {
    const err = Math.sign(beta) * (Math.abs(beta) - target);
    const v2 = Math.max(vf * vf + vr * vr, 1);
    const rate = ((axr - car.yawRate * vf) * vf - vr * axf) / v2;
    const kp = H.DRIFT_RECOVER + (H.DRIFT_HOLD_K - H.DRIFT_RECOVER) * engage;
    car.yawRate += slide * (err * kp + rate * H.DRIFT_HOLD_D) * dt;
  }

  vf += axf * dt;
  vr += axr * dt;
  car.lastALong = axf;

  // The carve: in a slide the path turns toward the nose.
  if (slide > 0 && vf > 0) {
    const ang = Math.atan2(vr, vf);
    const turn = Math.min(Math.abs(ang), H.DRIFT_CARVE * slide * Math.abs(Math.sin(ang)) * dt);
    const mag = Math.hypot(vf, vr), na = ang - Math.sign(ang) * turn;
    vf = mag * Math.cos(na);
    vr = mag * Math.sin(na);
  }

  let v = addScaled(scale(f, vf), r, vr);
  v.y = 0;
  // THE line: gravity projected onto the surface.
  v = addScaled(v, projectOntoPlane(v3(0, -H.G, 0), car.n), dt);
  if (lenXZ(v) < H.REST_V && inp.throttle < 0.02 && inp.brake < 0.02 && Math.abs(vf) < H.REST_V) {
    v.x = 0; v.z = 0; car.yawRate *= 0.5;
  }
  car.v = v;
  car.wheelSpin += (vf / spec.wheelR) * dt;

  car.drifting = lenXZ(car.v) > 8 && Math.abs(car.slipAngle) > 0.22;
  if (car.drifting) {
    car.driftT += dt;
    car.driftScore += lenXZ(car.v) * Math.abs(Math.sin(car.slipAngle)) * dt;
    car.nitro = Math.min(spec.nitro * H.NITRO_MAX, car.nitro + H.NITRO_DRIFT_GAIN * dt);
  } else car.driftT = 0;

  if (car.debug) car.dbg = { vf, vr, speed, saF, saR, fxF, fxR, fyF, fyR, gripF, gripR, latF, latR, loadF, loadR, drive, downforce, aLat: (fyF * Math.cos(car.steerAngle) + fyR) / m, axf, axr };
  return advance(W, car, dt);
}

/** Walk the step in probes: walls, step-ups and drop-offs found where they are, not where the step ends. */
function advance(W, car, dt) {
  const H = car.D.handling;
  const step = Math.hypot(car.v.x, car.v.z) * dt;
  const probes = Math.min(H.PROBE_MAX, Math.max(1, Math.ceil(step / H.PROBE)));
  const sub = dt / probes;
  let ev = null;
  for (let i = 0; i < probes; i++) {
    const from = { x: car.p.x, y: car.p.y, z: car.p.z };
    const next = { x: car.p.x + car.v.x * sub, y: car.p.y, z: car.p.z + car.v.z * sub };
    const hit = resolveWalls(W, car, from, next);
    if (hit && !ev) ev = hit;
    const g = groundAt(W, H, next.x, next.z, car.p.y);
    if (!g) { car.p = next; return toAir(car) || ev || 'air'; }
    const dy = g.y - car.p.y;
    if (dy > H.STEP_UP) {
      car.v.x *= 0.35; car.v.z *= 0.35;
      if (!ev) ev = 'scrape';
      break;
    }
    car.p = next;
    if (dy < -H.STEP_DOWN || (dy < -0.12 && Math.hypot(car.v.x, car.v.z) > 6)) {
      car.v.y = 0;
      return toAir(car) || ev || 'air';
    }
    car.p.y = g.y;
    car.n = g.n;
    car.surf = g.surf;
  }
  car.distance += step;
  return ev;
}

/**
 * A wall between from and to: the velocity loses its closing part (a little
 * comes back), the car stops at the wall and keeps its slide along it. A
 * dynamic body is SHOVED instead: W.pushes gets { id, dv } for the caller's
 * physics engine, and the car loses half its closing speed.
 */
function resolveWalls(W, car, from, to) {
  const H = car.D.handling;
  const tr = sweepBody(W, H, car, car.spec, from, to);
  if (!tr) return null;
  const nl = Math.hypot(tr.normal[0], tr.normal[2]);
  const nx = tr.normal[0] / nl, nz = tr.normal[2] / nl;
  const vn = car.v.x * nx + car.v.z * nz;
  const closing = Math.max(0, -vn);
  const dx = to.x - from.x, dz = to.z - from.z;
  const f = tr.fraction;
  if (tr.dynamic && tr.id != null) {
    to.x = from.x + dx * f; to.z = from.z + dz * f;
    // Once per body per tick: the body only moves when the caller's physics
    // steps, so the step's later probes meet it again where it was -- and
    // halving the speed at each of them stopped a 15 m/s car dead on a crate.
    if (car.hitThisTick.has(tr.id)) return null;
    car.hitThisTick.add(tr.id);
    W.pushes.push({ id: tr.id, dv: [-nx * closing * 1.2, 0.15 * closing, -nz * closing * 1.2], mass: car.spec.mass });
    if (vn < 0) { car.v.x -= nx * vn * 0.5; car.v.z -= nz * vn * 0.5; }
    return closing > 2 ? 'bump' : null;
  }
  if (vn < 0) {
    car.v.x -= nx * vn * (1 + H.WALL_RESTITUTION);
    car.v.z -= nz * vn * (1 + H.WALL_RESTITUTION);
  }
  // Stop at the wall, then slide the rest of the step along it (if that is clear).
  const rest = 1 - f, rd = dx * rest * 1, rz = dz * rest;
  const along = rd * -nz + rz * nx;
  const at = { x: from.x + dx * f, y: from.y, z: from.z + dz * f };
  const slid = { x: at.x + -nz * along, y: at.y, z: at.z + nx * along };
  const again = sweepBody(W, H, car, car.spec, at, slid);
  const g = again ? again.fraction : 1;
  to.x = at.x + (slid.x - at.x) * g;
  to.z = at.z + (slid.z - at.z) * g;
  car.damage = Math.min(1, car.damage + closing * 0.004);
  car.lastImpact = closing;
  if (closing > H.CRASH_V) {
    car.mode = MODE.WRECK; car.modeT = 0; car.wrecks += 1;
    car.v.x *= 0.2; car.v.z *= 0.2; car.yawRate *= 0.3;
    return 'crash';
  }
  return closing > 0.5 ? 'scrape' : null;
}

function toAir(car) {
  if (car.mode === MODE.AIR) return null;
  car.mode = MODE.AIR;
  car.modeT = 0;
  car.airT = 0;
  return 'air';
}

function stepAir(W, car, inp, dt) {
  const H = car.D.handling;
  car.airT += dt;
  car.airborneTotal += dt;
  car.v.y -= H.G * dt;
  car.yawRate += clamp(inp.steer, -1, 1) * -1.1 * dt;
  car.yaw = angleWrap(car.yaw - car.yawRate * dt);
  car.yawRate *= Math.pow(0.55, dt);
  car.pitch += (Math.atan2(car.v.y, Math.max(4, lenXZ(car.v))) * 0.6 - car.pitch) * (1 - Math.pow(0.02, dt));
  car.roll *= Math.pow(0.1, dt);
  const step = Math.hypot(car.v.x, car.v.y, car.v.z) * dt;
  const probes = Math.min(H.PROBE_MAX, Math.max(1, Math.ceil(step / H.PROBE)));
  const sub = dt / probes;
  let ev = null;
  for (let i = 0; i < probes; i++) {
    const from = { x: car.p.x, y: car.p.y, z: car.p.z };
    const next = { x: car.p.x + car.v.x * sub, y: car.p.y + car.v.y * sub, z: car.p.z + car.v.z * sub };
    const hit = resolveWalls(W, car, from, next);
    if (hit && !ev) ev = hit;
    const ceil = Math.max(next.y, car.p.y) + H.STEP_UP;
    const g = landingAt(W, next.x, next.z, ceil);
    car.p = next;
    if (g && next.y <= g.y + 1e-4) return land(car, g) || ev;
    if (car.p.y < W.killY) return 'void';
  }
  return ev;
}

function land(car, g) {
  const H = car.D.handling;
  car.p.y = g.y;
  car.n = g.n;
  car.surf = g.surf;
  car.friction = g.friction;
  const impact = -car.v.y;
  car.v.y = 0;
  car.v = projectOntoPlane(car.v, car.n);
  car.mode = MODE.DRIVE;
  car.modeT = 0;
  const flat = Math.abs(car.roll) < 0.55 && Math.abs(car.pitch) < 0.7;
  if (impact > H.LAND_CRASH || !flat) {
    car.damage = Math.min(1, car.damage + impact * 0.01);
    car.mode = MODE.WRECK; car.wrecks += 1;
    car.v.x *= 0.45; car.v.z *= 0.45;
    return 'crash';
  }
  car.damage = Math.min(1, car.damage + Math.max(0, impact - 6) * 0.004);
  return 'land';
}

/** One tick. Returns an event string or null: air, land, scrape, bump, crash, recover, reset, respawn. */
export function stepCar(W, car, inp, dt = car.D.dt) {
  car.tick += 1;
  car.hitThisTick.clear();
  car.modeT += dt;
  let ev = null;
  car.resetCool = Math.max(0, car.resetCool - dt);
  if (inp.resetSeq > car.lastResetSeq) {
    car.lastResetSeq = inp.resetSeq;
    if (car.resetCool <= 0) { car.resetCool = 1.5; respawn(W, car, car.resetTo); return 'reset'; }
  }
  switch (car.mode) {
    case MODE.DRIVE: ev = stepGround(W, car, inp, dt); break;
    case MODE.AIR: ev = stepAir(W, car, inp, dt); break;
    case MODE.WRECK: {
      const coast = makeInput();
      coast.brake = 0.35;
      ev = stepGround(W, car, coast, dt);
      if (car.modeT > 0.7 && car.mode === MODE.WRECK) { car.mode = MODE.DRIVE; car.modeT = 0; ev = ev || 'recover'; }
      break;
    }
    case MODE.IDLE: {
      ev = stepGround(W, car, makeInput(), dt);
      car.v.x = 0; car.v.z = 0; car.yawRate = 0;
      car.mode = MODE.IDLE;
      break;
    }
    default: throw new Error('stepCar: unknown mode ' + car.mode);
  }
  if (car.p.y < W.killY || ev === 'void') { respawn(W, car); return 'respawn'; }
  return ev;
}

/** Back on the nearest spawn (or `at`), upright and stopped. */
export function respawn(W, car, at = null) {
  let sp = at;
  if (!sp) {
    let bd = Infinity;
    for (const s of W.spawns) { const d = (s.x - car.p.x) ** 2 + (s.z - car.p.z) ** 2; if (d < bd) { bd = d; sp = s; } }
  }
  car.p = v3(sp.x, sp.y || 0, sp.z);
  car.v = v3(0, 0, 0);
  car.yaw = sp.yaw || 0;
  car.yawRate = 0; car.gear = 0; car.steerAngle = 0; car.steerIn = 0; car.driftHold = false;
  car.pitch = 0; car.roll = 0; car.mode = MODE.DRIVE; car.modeT = 0; car.lastALong = 0;
  const g = landingAt(W, car.p.x, car.p.z, car.p.y + 3);
  if (g) { car.p.y = g.y; car.n = g.n; car.surf = g.surf; car.friction = g.friction; }
  return car;
}

/** Road speed, m/s. */
export const speedOf = (car) => Math.hypot(car.v.x, car.v.z);

/**
 * Where to draw it: the body's origin (bottom centre, at ride height), its
 * yaw/pitch/roll, and each wheel's centre (local), steer and spin. A studio
 * car model faces -Z, so a renderer turns it by yaw + PI.
 */
export function carPose(car) {
  const s = car.spec;
  const wy = car.wheelY;
  return {
    p: [car.p.x, car.p.y + s.ride, car.p.z], yaw: car.yaw, pitch: car.pitch, roll: car.roll,
    wheels: wheelOffsets(s).map(([lx, lz], i) => ({
      local: [lx, s.wheelR - s.ride + clamp((wy[i] ?? car.p.y) - car.p.y, -0.25, 0.25), lz],
      steer: i < 2 ? car.steerAngle : 0, spin: car.wheelSpin, r: s.wheelR,
    })),
  };
}

/** Run `steps` of one held input; the oracles and replays drive the thing the game runs. */
export function play(W, car, inp, steps, dt = car.D.dt) {
  const out = [];
  for (let i = 0; i < steps; i++) { const e = stepCar(W, car, inp, dt); if (e) out.push({ tick: car.tick, e }); }
  return out;
}

// ---------------------------------------------------------------------------
// Races: gates from a scene's zones, an autopilot, and a lap driven by it
// ---------------------------------------------------------------------------

/**
 * The course in a compiled scene: checkpoint zones are the gates, in order of
 * their label (a number) and then their name; a win zone is the finish line.
 * With no win zone, the first gate is the start/finish and the rest follow it.
 * Returns { gates, finish, order } -- `order` is what a lap passes through,
 * finish last.
 */
export function raceGates(compiled) {
  const zones = compiled.zones || [];
  const key = (z) => { const n = parseFloat(z.label); return Number.isFinite(n) ? n : Infinity; };
  const gates = zones.filter((z) => z.event === 'checkpoint').sort((a, b) => key(a) - key(b) || String(a.name ?? a.id).localeCompare(String(b.name ?? b.id)));
  const win = zones.find((z) => z.event === 'win') || null;
  const finish = win || gates[0] || null;
  const order = win ? [...gates, win] : [...gates.slice(1), ...(gates[0] ? [gates[0]] : [])];
  return { gates, finish, order };
}

/**
 * Steer for a point: the input a driver gives to head at `target` ([x,y,z])
 * and arrive at about `cruise` m/s, slowing for a turn in proportion to how
 * far off the nose it is. Steering sign: +1 is screen-right, which DECREASES
 * yaw (rightOf is -X at yaw 0) -- so the error is negated.
 */
export function autopilot(car, target, { cruise = 26, gain = 2.2, next = null } = {}) {
  const inp = makeInput();
  const want = Math.atan2(target[0] - car.p.x, target[2] - car.p.z);
  const err = angleWrap(want - car.yaw);
  inp.steer = clamp(-err * gain, -1, 1);
  const v = speedOf(car);
  // Brake for the turn AFTER this point too: within 30 m, the angle to `next`
  // counts in proportion to how close we are (a muscle car arriving at a
  // corner gate at 90 km/h needed a 40 m U-turn on the far side).
  let bend = Math.abs(err);
  if (next) {
    const d = Math.hypot(target[0] - car.p.x, target[2] - car.p.z);
    if (d < 30) bend = Math.max(bend, Math.abs(angleWrap(Math.atan2(next[0] - car.p.x, next[2] - car.p.z) - car.yaw)) * (1 - d / 30));
  }
  const vt = cruise * (1 - Math.min(0.75, bend / 1.1));
  inp.throttle = v < vt ? 1 : 0.15;
  inp.brake = v > vt + 4 ? 1 : 0;
  return inp;
}

/**
 * Where to aim for a gate. A gate is a slab: from afar, aim at a point ON its
 * plane, level with the car's own offset along it but held inside its span,
 * so the line crosses the gate wherever the car comes from; in the last 8 m,
 * aim 10 m PAST it, so a car that cannot turn tightly drives through instead
 * of circling. Each simpler rule failed a car on the Race circuit: the centre
 * alone left the kart orbiting 5 m from a finish line it never crossed, and
 * past-the-gate from 40 m out at an angle crossed gate 1's plane 11 m wide of
 * it (the muscle car).
 */
export function gateAim(car, zone) {
  const h = zone.half, q = zone.q || [0, 0, 0, 1];
  const thinX = h[0] <= h[2];
  const n = qrot(q, thinX ? [1, 0, 0] : [0, 0, 1]);
  const m = qrot(q, thinX ? [0, 0, 1] : [1, 0, 0]);
  const span = Math.max(0, (thinX ? h[2] : h[0]) - 1.5);
  const dx = zone.p[0] - car.p.x, dz = zone.p[2] - car.p.z;
  const along = dx * n[0] + dz * n[2];
  const lat = clamp(-(dx * m[0] + dz * m[2]), -span, span) * 0.8;
  const k = Math.abs(along) > 8 ? 0 : (along >= 0 ? 10 : -10);
  return [zone.p[0] + n[0] * k + m[0] * lat, zone.p[1], zone.p[2] + n[2] * k + m[2] * lat];
}

/**
 * Drive one lap of `course` (raceGates) with the autopilot and report it:
 * { finished, time, passed, stuckAt }. What a pre-flight runs to say a track
 * can be driven in order -- and what a browser test watches the game do.
 */
export function simulateLap(W, D, course, { maxTime = 240, dt = 1 / 60, zoneTracker } = {}) {
  const car = makeCar(D, W.spawns[0]);
  const order = course.order;
  if (!order.length) return { finished: false, time: 0, passed: 0, stuckAt: null, why: 'no gates and no finish' };
  const zt = zoneTracker(order);
  let next = 0, t = 0, lastProgress = 0, best = Infinity;
  while (t < maxTime) {
    const z = order[next];
    const inp = autopilot(car, gateAim(car, z), { next: order[next + 1]?.p || null });
    stepCar(W, car, inp, dt);
    t += dt;
    for (const ev of zt.update([{ id: 'car', p: [car.p.x, car.p.y, car.p.z], radius: Math.max(0.8, car.spec.body.w / 2), height: car.spec.body.h }], t)) {
      if (ev.type === 'enter' && ev.zone === order[next].id) {
        next += 1; lastProgress = t; best = Infinity;
        if (next >= order.length) return { finished: true, time: t, passed: next, stuckAt: null };
      }
    }
    // Stuck: 20 s without getting any closer to the gate it is after (a long
    // U-turn after an overshot gate takes 12).
    const d = Math.hypot(z.p[0] - car.p.x, z.p[2] - car.p.z);
    if (d < best - 0.5) { best = d; lastProgress = t; }
    if (t - lastProgress > 20) return { finished: false, time: t, passed: next, stuckAt: [car.p.x, car.p.y, car.p.z], why: `stuck short of ${order[next].id}` };
  }
  return { finished: false, time: t, passed: next, stuckAt: [car.p.x, car.p.y, car.p.z], why: 'out of time' };
}
