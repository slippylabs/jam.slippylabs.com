// First-person movement: Quake's, in metres, with every constant a setting.
//
// This is Quake 3's bg_pmove.c / bg_slidemove.c (ground and air acceleration,
// friction, the four-bump clip-plane slide, step-up, the ground trace) with
// the QuakeWorld / Source AIR rule swapped in: in the air the wish speed is
// capped at airCap before it is compared with the velocity, but the
// acceleration is still scaled by the FULL wish speed. That one asymmetry is
// air-strafing. Bunnyhopping is the other half: a jump on the tick you land
// skips the ground friction, so the speed carries. On top, STRAFTAT's slide:
// crouch at speed and ground friction nearly vanishes for a second, with a
// boost on a cooldown.
//
// Ported from Slip Arena (js/engine/move.js), where it is played online; here
// the constants are a config (normalizeFps) with presets, so the Physics tab
// can tune them and a game can ship them. It runs on kit/core/trace.js's
// world and is PURE: no Math.random, no clock. tools/fps.mjs measures the
// feel -- jump apex, run speed, stopping distance, strafe-jump gain, step
// height, slope limit -- against the numbers in the config.
//
//   const M = normalizeFps({ preset: 'arena' });
//   const s = newMoveState(x, y, z, yaw);
//   each tick: pmove(s, { fwd, side, yaw, pitch, jump, crouch }, traceWorld, M, triggers);

import { MASK_PLAYER } from './trace.js';

export const FPS_FORMAT = 'slipstudio.fps';

// Quake's 32 units ~ 1 metre governs the arena numbers: 320 u/s run = 10 m/s,
// 800 u/s^2 gravity = 25 m/s^2.
const ARENA = {
  gravity: 25, runSpeed: 9.0, crouchScale: 0.4,
  accel: 10, airAccel: 12, airCap: 0.94, friction: 6, stopSpeed: 3.125,
  jumpHeight: 1.35, autoHop: true,
  stepHeight: 0.56, radius: 0.4, height: 1.8, crouchHeight: 1.2, eye: 1.62, crouchEye: 1.02,
  maxSlope: 45.6,
  slide: true, slideMinSpeed: 6.5, slideTime: 1.0, slideFriction: 0.35, slideBoost: 2.6, slideBoostMax: 14, slideCooldown: 1.6, slideEndSpeed: 3.5,
  teleSpeed: 12,
};

/**
 * Presets are complete configs. `arena` is Slip Arena's tuning; the others are
 * starting points with the same model and different numbers -- the point of
 * having the knobs.
 */
export const FPS_PRESETS = {
  arena: { name: 'Arena (Quake)', blurb: 'Fast, air-strafing, bunnyhops, a slide with a boost. Slip Arena\'s own numbers.', ...ARENA },
  tactical: {
    name: 'Tactical', blurb: 'Walk-speed gunfights: heavy, no air control to speak of, no slide, re-press to jump.',
    ...ARENA, gravity: 18, runSpeed: 5.4, accel: 8, airAccel: 0.6, airCap: 0.3, friction: 8, stopSpeed: 2.5,
    jumpHeight: 0.9, autoHop: false, slide: false, crouchScale: 0.45,
  },
  boomer: {
    name: 'Boomer shooter', blurb: 'Doom-fast ground speed, snappy stops, a modest hop and no slide.',
    ...ARENA, gravity: 30, runSpeed: 12, accel: 14, airAccel: 4, airCap: 1.2, friction: 8, jumpHeight: 1.1, slide: false,
  },
  moon: {
    name: 'Low gravity', blurb: 'The arena on the moon: long floaty jumps, slippery landings.',
    ...ARENA, gravity: 6, jumpHeight: 3.2, friction: 3, airAccel: 16,
  },
};

const LIMITS = {
  gravity: [0.5, 80], runSpeed: [0.5, 40], crouchScale: [0.1, 1], accel: [0.5, 40], airAccel: [0, 60], airCap: [0, 10],
  friction: [0, 20], stopSpeed: [0, 10], jumpHeight: [0, 10], stepHeight: [0, 1.5], radius: [0.1, 1.5], height: [0.5, 4],
  crouchHeight: [0.3, 4], eye: [0.2, 4], crouchEye: [0.1, 4], maxSlope: [5, 85],
  slideMinSpeed: [0, 40], slideTime: [0.05, 5], slideFriction: [0, 20], slideBoost: [0, 20], slideBoostMax: [0, 60],
  slideCooldown: [0, 10], slideEndSpeed: [0, 40], teleSpeed: [0, 60],
};
const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/** A complete, clamped config. `preset` picks the base; any field overrides it. */
export function normalizeFps(cfg = {}) {
  const preset = FPS_PRESETS[cfg.preset] ? cfg.preset : 'arena';
  const base = FPS_PRESETS[preset];
  const out = { format: FPS_FORMAT, preset, dt: num(cfg.dt, 1 / 60, 1 / 480, 1 / 20) };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) out[k] = num(cfg[k], base[k], lo, hi);
  for (const k of ['autoHop', 'slide']) out[k] = typeof cfg[k] === 'boolean' ? cfg[k] : base[k];
  // Dependent limits: a crouch is never taller than standing, an eye never above the head.
  out.crouchHeight = Math.min(out.crouchHeight, out.height);
  out.eye = Math.min(out.eye, out.height - 0.05);
  out.crouchEye = Math.min(out.crouchEye, out.crouchHeight - 0.05);
  out.slideBoostMax = Math.max(out.slideBoostMax, out.slideMinSpeed);
  // Derived, never stored twice: Q3's slide integrates gravity with the AVERAGE
  // velocity over a step (trapezoid), which is exact for constant gravity, so
  // the apex of a jump launched at sqrt(2gh) is h to rounding error.
  out.jumpV = Math.sqrt(2 * out.gravity * out.jumpHeight);
  out.minWalkNormal = Math.cos(out.maxSlope * Math.PI / 180);
  out.overclip = 1.001;
  return out;
}

/** Every field of a player's movement state, in one list (so a snapshot packs exactly this). */
export const MOVE_FIELDS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'pitch',
  'ground', 'crouch', 'crouchHeld', 'slideT', 'slideCd', 'jumpHeld',
  'padCd', 'teleCd', 'teleN', 'landV', 'gnx', 'gny', 'gnz',
];

export function newMoveState(x = 0, y = 0, z = 0, yaw = 0) {
  return {
    x, y, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0,
    ground: 0, crouch: 0, crouchHeld: 0, slideT: 0, slideCd: 0, jumpHeld: 0,
    padCd: 0, teleCd: 0, teleN: 0, landV: 0, gnx: 0, gny: 1, gnz: 0,
  };
}

export const cloneMove = (s) => { const o = {}; for (const k of MOVE_FIELDS) o[k] = s[k]; return o; };

/** Box extents relative to the feet. */
export function hullOf(s, M) {
  const h = s.crouch ? M.crouchHeight : M.height;
  return { mins: [-M.radius, 0, -M.radius], maxs: [M.radius, h, M.radius] };
}
export const eyeHeight = (s, M) => (s.crouch ? M.crouchEye : M.eye);

/** View vectors. yaw 0 looks down -Z (three.js's camera default); pitch up is +. */
export function viewForward(yaw, pitch = 0) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}
export const viewRight = (yaw) => [Math.cos(yaw), 0, -Math.sin(yaw)];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp1 = (v) => (typeof v === 'number' && v === v ? Math.max(-1, Math.min(1, v)) : 0);

function clipVelocity(v, n, overbounce) {
  let backoff = dot(v, n);
  backoff = backoff < 0 ? backoff * overbounce : backoff / overbounce;
  return [v[0] - n[0] * backoff, v[1] - n[1] * backoff, v[2] - n[2] * backoff];
}

/**
 * One tick. `cmd` = { fwd, side: -1..1, yaw, pitch, jump, crouch: bool }.
 * Axes are clamped here, so a hand-made command cannot outrun a stick.
 * Returns the state (mutated).
 */
export function pmove(s, cmd, world, M, triggers = null, dt = M.dt) {
  s.yaw = typeof cmd.yaw === 'number' ? cmd.yaw : s.yaw;
  s.pitch = Math.max(-1.55, Math.min(1.55, typeof cmd.pitch === 'number' ? cmd.pitch : s.pitch));
  s.landV = 0;
  if (s.padCd > 0) s.padCd = Math.max(0, s.padCd - dt);
  if (s.teleCd > 0) s.teleCd = Math.max(0, s.teleCd - dt);
  if (s.slideCd > 0) s.slideCd = Math.max(0, s.slideCd - dt);

  const crouchPressed = !!cmd.crouch && !s.crouchHeld;
  s.crouchHeld = cmd.crouch ? 1 : 0;
  updateCrouch(s, !!cmd.crouch, world, M);

  const pml = { groundPlane: false, normal: [0, 1, 0], walking: false };
  const wasGround = s.ground;
  groundTrace(s, world, pml, M);

  let fwd = clamp1(cmd.fwd), side = clamp1(cmd.side);
  const mag = Math.hypot(fwd, side);
  if (mag > 1) { fwd /= mag; side /= mag; }
  const F = viewForward(s.yaw, 0), R = viewRight(s.yaw);
  const wish = [F[0] * fwd + R[0] * side, 0, F[2] * fwd + R[2] * side];
  const wl = Math.hypot(wish[0], wish[2]);
  const wishdir = wl > 0 ? [wish[0] / wl, 0, wish[2] / wl] : [0, 0, 0];
  let wishspeed = Math.min(1, wl) * M.runSpeed;
  if (s.crouch && !(s.slideT > 0)) wishspeed *= M.crouchScale;

  // Slide start: crouch pressed on the ground at speed, or LANDING with crouch
  // held at speed (so a slide-hop chain works without re-pressing).
  const hs = Math.hypot(s.vx, s.vz);
  if (M.slide && pml.walking && cmd.crouch && !(s.slideT > 0) && hs >= M.slideMinSpeed && (crouchPressed || !wasGround)) {
    s.slideT = M.slideTime;
    if (s.slideCd <= 0) {
      const boosted = Math.min(M.slideBoostMax, hs + M.slideBoost);
      if (boosted > hs) { const k = boosted / hs; s.vx *= k; s.vz *= k; }
      s.slideCd = M.slideCooldown;
    }
  }

  // autoHop: a held jump fires again on the landing tick. Off, a jump must be
  // re-pressed (Quake 3's rule), which ends casual bunnyhopping.
  const wantJump = !!cmd.jump && (M.autoHop || !s.jumpHeld);
  if (pml.walking && wantJump && M.jumpHeight > 0) {
    s.vy = M.jumpV;
    s.ground = 0;
    s.slideT = 0;
    pml.walking = false;
    pml.groundPlane = false;
  }
  s.jumpHeld = cmd.jump ? 1 : 0;

  if (pml.walking) walkMove(s, world, pml, wishdir, wishspeed, dt, M);
  else airMove(s, world, pml, wishdir, wishspeed, dt, M);

  if (triggers) touchTriggers(s, triggers, M);
  groundTrace(s, world, pml, M);
  if (!pml.walking) s.slideT = 0;
  else if (s.slideT > 0) {
    s.slideT = Math.max(0, s.slideT - dt);
    if (!cmd.crouch || Math.hypot(s.vx, s.vz) < M.slideEndSpeed) s.slideT = 0;
  }
  return s;
}

function updateCrouch(s, want, world, M) {
  if (want) { s.crouch = 1; return; }
  if (!s.crouch) return;
  const p = [s.x, s.y, s.z];
  if (!world.trace(p, p, [-M.radius, 0, -M.radius], [M.radius, M.height, M.radius], MASK_PLAYER).startSolid) { s.crouch = 0; s.slideT = 0; }
}

function groundTrace(s, world, pml, M) {
  const { mins, maxs } = hullOf(s, M);
  const tr = world.trace([s.x, s.y, s.z], [s.x, s.y - 0.02, s.z], mins, maxs, MASK_PLAYER);
  const was = s.ground;
  pml.groundPlane = false; pml.walking = false;
  if (tr.allSolid) { unstick(s, world, M); s.ground = 0; return; }
  if (tr.fraction === 1) { s.ground = 0; return; }
  const n = tr.normal;
  // Moving away from the ground fast enough: the jump tick itself.
  if (s.vy > 0 && dot([s.vx, s.vy, s.vz], n) > 0.3) { s.ground = 0; return; }
  pml.groundPlane = true;
  pml.normal = n;
  if (n[1] < M.minWalkNormal) { s.ground = 0; return; }
  pml.walking = true;
  s.gnx = n[0]; s.gny = n[1]; s.gnz = n[2];
  if (!was) s.landV = -s.vy;
  s.ground = 1;
  if (s.vy < 0) s.vy = 0;
  // Snap onto the surface the trace found (a few mm): with the clip velocity
  // this keeps a walker glued to a slope instead of skipping down it.
  s.y = tr.end[1];
}

function unstick(s, world, M) {
  // Up first: a body exactly touching a floor counts as inside it, and the way
  // out of that is up, not sideways.
  const { mins, maxs } = hullOf(s, M);
  const up = [s.x, s.y + 0.04, s.z];
  if (!world.trace(up, up, mins, maxs, MASK_PLAYER).startSolid) { s.y = up[1]; return true; }
  for (const j of [1, 0, -1]) for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) {
    const p = [s.x + i * 0.04, s.y + j * 0.04, s.z + k * 0.04];
    if (!world.trace(p, p, mins, maxs, MASK_PLAYER).startSolid) { s.x = p[0]; s.y = p[1]; s.z = p[2]; return true; }
  }
  return false;
}

function friction(s, pml, dt, M) {
  const sliding = s.slideT > 0;
  const speed = pml.walking ? Math.hypot(s.vx, s.vz) : Math.hypot(s.vx, s.vy, s.vz);
  if (speed < 0.03) { s.vx = 0; s.vz = 0; return; }
  const fr = sliding ? M.slideFriction : M.friction;
  const control = sliding ? speed : Math.max(speed, M.stopSpeed);
  let newspeed = speed - control * fr * dt;
  if (newspeed < 0) newspeed = 0;
  const k = newspeed / speed;
  s.vx *= k; s.vz *= k;
  if (!pml.walking) s.vy *= k;
}

function accelerate(s, wishdir, wishspeed, accel, dt) {
  const cur = s.vx * wishdir[0] + s.vy * wishdir[1] + s.vz * wishdir[2];
  const add = wishspeed - cur;
  if (add <= 0) return;
  const acc = Math.min(accel * dt * wishspeed, add);
  s.vx += acc * wishdir[0]; s.vy += acc * wishdir[1]; s.vz += acc * wishdir[2];
}

/** The QuakeWorld air rule: compare against the CAPPED wish, scale by the full one. */
function airAccelerate(s, wishdir, wishspeed, dt, M) {
  const capped = Math.min(wishspeed, M.airCap);
  const cur = s.vx * wishdir[0] + s.vz * wishdir[2];
  const add = capped - cur;
  if (add <= 0) return;
  const acc = Math.min(M.airAccel * wishspeed * dt, add);
  s.vx += acc * wishdir[0]; s.vz += acc * wishdir[2];
}

function walkMove(s, world, pml, wishdir, wishspeed, dt, M) {
  friction(s, pml, dt, M);
  const n = pml.normal;
  if (s.slideT > 0) {
    // Sliding steers like the air (a strafe and a turn bend the line, nothing
    // pushes it faster), and a downhill slope pulls: gravity's component
    // along the plane, horizontal part g n.y (n.x, n.z).
    airAccelerate(s, wishdir, wishspeed, dt, M);
    s.vx += M.gravity * n[1] * n[0] * dt;
    s.vz += M.gravity * n[1] * n[2] * dt;
  } else {
    // Project the wish onto the ground plane so a slope does not slow a walk.
    let wd = clipVelocity(wishdir, n, M.overclip);
    const l = Math.hypot(wd[0], wd[1], wd[2]);
    wd = l > 0 ? [wd[0] / l, wd[1] / l, wd[2] / l] : wd;
    accelerate(s, wd, wishspeed, M.accel, dt);
  }
  // Slide along the ground plane without losing speed (Q3 keeps the length).
  const v = [s.vx, s.vy, s.vz];
  const speed = Math.hypot(v[0], v[1], v[2]);
  let c = clipVelocity(v, n, M.overclip);
  const cl = Math.hypot(c[0], c[1], c[2]);
  if (cl > 0) c = [c[0] / cl * speed, c[1] / cl * speed, c[2] / cl * speed];
  s.vx = c[0]; s.vy = c[1]; s.vz = c[2];
  if (!s.vx && !s.vz) return;
  stepSlideMove(s, world, pml, false, dt, M);
}

function airMove(s, world, pml, wishdir, wishspeed, dt, M) {
  if (pml.groundPlane) {
    // On a slope too steep to stand on, the part of the wish that pushes INTO
    // the slope goes. With the air rule that part, clipped against the slope,
    // came out as UPHILL speed faster than gravity took it away, and a player
    // could walk up a 50 degree wall. Along the slope (surfing) is kept.
    const n = pml.normal, hl = Math.hypot(n[0], n[2]);
    if (hl > 1e-6) {
      const nx = n[0] / hl, nz = n[2] / hl;
      const into = wishdir[0] * nx + wishdir[2] * nz;
      if (into < 0) wishdir = [wishdir[0] - nx * into, 0, wishdir[2] - nz * into];
    }
  }
  airAccelerate(s, wishdir, wishspeed, dt, M);
  if (pml.groundPlane) {
    const c = clipVelocity([s.vx, s.vy, s.vz], pml.normal, M.overclip);
    s.vx = c[0]; s.vy = c[1]; s.vz = c[2];
  }
  stepSlideMove(s, world, pml, true, dt, M);
}

/** Q3 PM_SlideMove: up to four bumps, the velocity clipped to every plane hit. */
function slideMove(s, world, pml, gravity, dt, M) {
  const { mins, maxs } = hullOf(s, M);
  let vel = [s.vx, s.vy, s.vz];
  let endVel = vel.slice();
  if (gravity) {
    endVel[1] -= M.gravity * dt;
    vel[1] = (vel[1] + endVel[1]) * 0.5;
    if (pml.groundPlane) vel = clipVelocity(vel, pml.normal, M.overclip);
  }
  let timeLeft = dt;
  const planes = [];
  if (pml.groundPlane) planes.push(pml.normal);
  const vl = Math.hypot(vel[0], vel[1], vel[2]);
  planes.push(vl > 0 ? [vel[0] / vl, vel[1] / vl, vel[2] / vl] : [0, 0, 0]);
  let bump = 0;
  let pos = [s.x, s.y, s.z];
  for (bump = 0; bump < 4; bump++) {
    const end = [pos[0] + vel[0] * timeLeft, pos[1] + vel[1] * timeLeft, pos[2] + vel[2] * timeLeft];
    const tr = world.trace(pos, end, mins, maxs, MASK_PLAYER);
    if (tr.allSolid) {
      vel[1] = 0;
      s.vx = vel[0]; s.vy = vel[1]; s.vz = vel[2];
      return true;
    }
    if (tr.fraction > 0) pos = tr.end;
    if (tr.fraction === 1) break;
    timeLeft -= timeLeft * tr.fraction;
    if (planes.length >= 5) { vel = [0, 0, 0]; break; }
    const n = tr.normal;
    let same = false;
    for (const p of planes) {
      if (dot(n, p) > 0.99) { vel = [vel[0] + n[0] * 0.03, vel[1] + n[1] * 0.03, vel[2] + n[2] * 0.03]; same = true; break; }
    }
    if (same) continue;
    planes.push(n);
    let done = false;
    for (let i = 0; i < planes.length && !done; i++) {
      if (dot(vel, planes[i]) >= 0.003) continue;
      let clipV = clipVelocity(vel, planes[i], M.overclip);
      let endClip = clipVelocity(endVel, planes[i], M.overclip);
      for (let j = 0; j < planes.length; j++) {
        if (j === i) continue;
        if (dot(clipV, planes[j]) >= 0.003) continue;
        clipV = clipVelocity(clipV, planes[j], M.overclip);
        endClip = clipVelocity(endClip, planes[j], M.overclip);
        if (dot(clipV, planes[i]) >= 0) continue;
        // Into two planes at once: slide along their crease.
        let dir = [
          planes[i][1] * planes[j][2] - planes[i][2] * planes[j][1],
          planes[i][2] * planes[j][0] - planes[i][0] * planes[j][2],
          planes[i][0] * planes[j][1] - planes[i][1] * planes[j][0],
        ];
        const dl = Math.hypot(dir[0], dir[1], dir[2]);
        if (dl > 0) dir = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
        let d = dot(dir, vel);
        clipV = [dir[0] * d, dir[1] * d, dir[2] * d];
        d = dot(dir, endVel);
        endClip = [dir[0] * d, dir[1] * d, dir[2] * d];
        for (let k = 0; k < planes.length; k++) {
          if (k === i || k === j) continue;
          if (dot(clipV, planes[k]) >= 0.003) continue;
          // Three planes: a corner. Stop dead.
          s.x = pos[0]; s.y = pos[1]; s.z = pos[2];
          s.vx = 0; s.vy = 0; s.vz = 0;
          return true;
        }
      }
      vel = clipV; endVel = endClip; done = true;
    }
  }
  if (gravity) vel = endVel;
  s.x = pos[0]; s.y = pos[1]; s.z = pos[2];
  s.vx = vel[0]; s.vy = vel[1]; s.vz = vel[2];
  return bump !== 0;
}

/** Q3 PM_StepSlideMove: if the slide was blocked, try it again from a step up. */
function stepSlideMove(s, world, pml, gravity, dt, M) {
  const startO = [s.x, s.y, s.z], startV = [s.vx, s.vy, s.vz];
  if (!slideMove(s, world, pml, gravity, dt, M)) return;
  const { mins, maxs } = hullOf(s, M);
  let tr = world.trace(startO, [startO[0], startO[1] - M.stepHeight, startO[2]], mins, maxs, MASK_PLAYER);
  // Never step up while still moving up (a jump into a ledge is not a stair).
  if (s.vy > 0 && (tr.fraction === 1 || tr.normal[1] < 0.7)) return;
  const downO = [s.x, s.y, s.z], downV = [s.vx, s.vy, s.vz];
  tr = world.trace(startO, [startO[0], startO[1] + M.stepHeight, startO[2]], mins, maxs, MASK_PLAYER);
  if (tr.allSolid) return;
  const stepSize = tr.end[1] - startO[1];
  s.x = tr.end[0]; s.y = tr.end[1]; s.z = tr.end[2];
  s.vx = startV[0]; s.vy = startV[1]; s.vz = startV[2];
  slideMove(s, world, pml, gravity, dt, M);
  const p = [s.x, s.y, s.z];
  tr = world.trace(p, [p[0], p[1] - stepSize, p[2]], mins, maxs, MASK_PLAYER);
  if (!tr.allSolid) { s.x = tr.end[0]; s.y = tr.end[1]; s.z = tr.end[2]; }
  if (tr.fraction < 1) {
    const c = clipVelocity([s.vx, s.vy, s.vz], tr.normal, M.overclip);
    s.vx = c[0]; s.vy = c[1]; s.vz = c[2];
  }
  // The stepped attempt went no farther than the plain one (it rose and hit a
  // ceiling, say): keep the plain one. Compared in the horizontal plane.
  const dStep = (s.x - startO[0]) ** 2 + (s.z - startO[2]) ** 2;
  const dDown = (downO[0] - startO[0]) ** 2 + (downO[2] - startO[2]) ** 2;
  if (dStep < dDown - 1e-9) {
    s.x = downO[0]; s.y = downO[1]; s.z = downO[2];
    s.vx = downV[0]; s.vy = downV[1]; s.vz = downV[2];
  }
}

/**
 * Jump pads and teleporters. They live in movement, not in a game, because a
 * client predicts its own path through them.
 *   pad:      { kind: 'pad', lo, hi, v: [vx,vy,vz] }
 *   teleport: { kind: 'tele', lo, hi, to: [x,y,z], yaw }
 */
export function touchTriggers(s, triggers, M) {
  const { mins, maxs } = hullOf(s, M);
  for (const t of triggers) {
    if (s.x + maxs[0] < t.lo[0] || s.x + mins[0] > t.hi[0]) continue;
    if (s.y + maxs[1] < t.lo[1] || s.y + mins[1] > t.hi[1]) continue;
    if (s.z + maxs[2] < t.lo[2] || s.z + mins[2] > t.hi[2]) continue;
    if (t.kind === 'pad' && s.padCd <= 0) {
      s.vx = t.v[0]; s.vy = t.v[1]; s.vz = t.v[2];
      s.ground = 0; s.slideT = 0;
      s.padCd = 0.3;
    } else if (t.kind === 'tele' && s.teleCd <= 0) {
      // A centimetre up: feet exactly on a floor count as inside it.
      s.x = t.to[0]; s.y = t.to[1] + 0.01; s.z = t.to[2];
      s.yaw = t.yaw;
      const f = viewForward(t.yaw, 0);
      s.vx = f[0] * M.teleSpeed; s.vy = 0; s.vz = f[2] * M.teleSpeed;
      s.teleCd = 0.5;
      s.teleN = (s.teleN + 1) % 1000;
      s.slideT = 0;
    }
  }
}

/**
 * The launch velocity that carries a body from `from` to land on `to` with an
 * apex `apex` metres above the higher of the two (Quake's trigger_push maths).
 */
export function padVelocity(from, to, apex, g) {
  const top = Math.max(from[1], to[1]) + apex;
  const up = Math.sqrt(2 * g * (top - from[1]));
  const tUp = up / g, tDown = Math.sqrt(2 * (top - to[1]) / g);
  const t = tUp + tDown;
  return [(to[0] - from[0]) / t, up, (to[2] - from[2]) / t];
}

const qrot = (q, v) => {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
};
/** Yaw (0 looks down -Z) a zone's rotation faces: +Z is a zone's local forward in the studio. */
export const yawOfQ = (q) => { const f = qrot(q, [0, 0, 1]); return Math.atan2(-f[0], -f[2]); };

const tagVal = (tags, key) => {
  const t = (tags || []).find((x) => x === key || x.startsWith(key + ':'));
  return t === undefined ? undefined : t.slice(key.length + 1);
};

/**
 * Jump pads and teleporters from a compiled scene's zones, by tag (Slip
 * Arena's map convention):
 *   pad:<name>  + a zone tagged padto:<name>   a pad that lands you on padto's floor
 *                 (apex:<metres> sets the arc's height above the higher end, default 2)
 *   tele:<name> + a zone tagged dest:<name>    a teleporter; you leave facing dest's +Z
 * Returns { triggers, problems } -- a pad with no target is a problem, not a crash.
 */
export function triggersFromZones(compiled, M) {
  const zones = compiled.zones || [];
  const byTag = new Map();
  for (const z of zones) for (const t of z.tags || []) byTag.set(t, z);
  const box = (z) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const r = qrot(z.q, [sx * z.half[0], sy * z.half[1], sz * z.half[2]]);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], z.p[k] + r[k]); hi[k] = Math.max(hi[k], z.p[k] + r[k]); }
    }
    return { lo, hi };
  };
  const foot = (z) => [z.p[0], z.p[1] - z.half[1], z.p[2]];
  const triggers = [], problems = [];
  for (const z of zones) {
    const pad = tagVal(z.tags, 'pad');
    if (pad) {
      const to = byTag.get(`padto:${pad}`);
      if (!to) problems.push(`pad ${z.id}: no zone tagged padto:${pad}`);
      else {
        const apex = Number(tagVal(z.tags, 'apex')) || 2;
        triggers.push({ kind: 'pad', id: z.id, ...box(z), from: foot(z), to: foot(to), v: padVelocity(foot(z), foot(to), apex, M.gravity) });
      }
    }
    const tele = tagVal(z.tags, 'tele');
    if (tele) {
      const d = byTag.get(`dest:${tele}`);
      if (!d) problems.push(`teleporter ${z.id}: no zone tagged dest:${tele}`);
      else triggers.push({ kind: 'tele', id: z.id, ...box(z), at: foot(z), to: foot(d), yaw: yawOfQ(d.q) });
    }
  }
  return { triggers, problems };
}
