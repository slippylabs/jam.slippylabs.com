// Physics: a thin wrapper over Rapier that builds the world FROM THE COMPILED
// PRIMITIVES -- the same objects kit/render/build.js makes meshes from -- so a
// collider is never a second, hand-maintained copy of the geometry.
//
// Rapier is passed in rather than imported, which keeps this module free of
// any path to a vendored file: a game passes its own copy, the node oracles
// pass theirs, and the purity check stays a grep.
//
//   const R = (await import('.../rapier.mjs')).default; await R.init();
//   const phys = createPhysics(R, compileScene(doc), normalizePhysics(cfg));
//   phys.step();
//
// Everything runs on a FIXED dt. Rapier is deterministic for identical inputs
// on one build, and verifyDeterminism() proves it for a given scene rather
// than assuming it.

import { normalizeFps } from './fps.js';
import { normalizeDrive } from './drive.js';
import { normalizeLoadout } from './weapons.js';

export const PHYSICS_FORMAT = 'slipstudio.physics';

export const DEFAULT_PHYSICS = {
  format: PHYSICS_FORMAT,
  version: 1,
  gravity: [0, -9.81, 0],
  dt: 1 / 60,
  solverIterations: 4,
  ccd: true,
  linearDamping: 0.0,
  angularDamping: 0.05,
  character: {
    radius: 0.35, height: 1.8,
    walkSpeed: 4.5, runSpeed: 8.0,
    jumpHeight: 1.2, gravityScale: 1.6,
    coyoteTime: 0.12, jumpBuffer: 0.12,
    airControl: 0.35,
    maxSlope: 45, stepHeight: 0.35, snapToGround: 0.3,
    pushBodies: true,
  },
  vehicle: {
    size: [1.8, 0.6, 4.0], density: 100,
    wheelRadius: 0.4, suspensionRest: 0.35, suspensionStiffness: 28, suspensionTravel: 0.3,
    frictionSlip: 2.0, engineForce: 700, brakeForce: 30, maxSteer: 32,
  },
};

const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizePhysics(cfg = {}) {
  const D = DEFAULT_PHYSICS, c = cfg.character || {}, v = cfg.vehicle || {};
  const g = Array.isArray(cfg.gravity) && cfg.gravity.length === 3 ? cfg.gravity.map((x, i) => num(x, D.gravity[i], -100, 100)) : D.gravity.slice();
  const out = {
    format: PHYSICS_FORMAT, version: 1, gravity: g,
    dt: num(cfg.dt, D.dt, 1 / 480, 1 / 20),
    solverIterations: Math.round(num(cfg.solverIterations, D.solverIterations, 1, 32)),
    ccd: typeof cfg.ccd === 'boolean' ? cfg.ccd : D.ccd,
    linearDamping: num(cfg.linearDamping, D.linearDamping, 0, 10),
    angularDamping: num(cfg.angularDamping, D.angularDamping, 0, 10),
    character: {}, vehicle: {},
  };
  const lim = {
    radius: [0.05, 3], height: [0.2, 10], walkSpeed: [0, 50], runSpeed: [0, 80], jumpHeight: [0, 20], gravityScale: [0.1, 5],
    coyoteTime: [0, 1], jumpBuffer: [0, 1], airControl: [0, 1], maxSlope: [0, 89], stepHeight: [0, 2], snapToGround: [0, 2],
  };
  for (const k of Object.keys(lim)) out.character[k] = num(c[k], D.character[k], ...lim[k]);
  out.character.height = Math.max(out.character.height, out.character.radius * 2 + 0.01);
  out.character.pushBodies = typeof c.pushBodies === 'boolean' ? c.pushBodies : true;
  const vlim = {
    density: [1, 5000], wheelRadius: [0.05, 3], suspensionRest: [0.01, 3], suspensionStiffness: [1, 200], suspensionTravel: [0.01, 3],
    frictionSlip: [0.01, 20], engineForce: [0, 10000], brakeForce: [0, 500], maxSteer: [0, 60],
  };
  for (const k of Object.keys(vlim)) out.vehicle[k] = num(v[k], D.vehicle[k], ...vlim[k]);
  out.vehicle.size = Array.isArray(v.size) && v.size.length === 3 ? v.size.map((x, i) => num(x, D.vehicle.size[i], 0.2, 20)) : D.vehicle.size.slice();
  // Play: the shooter's movement (kit/core/fps.js), the arcade car
  // (kit/core/drive.js) and the weapons (kit/core/weapons.js). Not Rapier's;
  // they ride along here so a project saves them and a game ships them.
  out.fps = normalizeFps(cfg.fps || {});
  out.drive = normalizeDrive(cfg.drive || {});
  out.loadout = normalizeLoadout(cfg.loadout);
  return out;
}

/**
 * Launch speed for an apex of exactly h under a velocity-first fixed step
 * (v -= g*dt; y += v*dt). The continuous sqrt(2gh) undershoots by about
 * v*dt/2 -- 4 cm on a 1.2 m jump at 60 Hz -- because the first step has
 * already lost g*dt before it moves. Adding g*dt/2 cancels that to second
 * order; tools/physics.mjs measures the apex against h.
 */
export function jumpVelocity(h, g, dt) {
  return h > 0 ? Math.sqrt(2 * g * h) + (g * dt) / 2 : 0;
}

const V = (a) => ({ x: a[0], y: a[1], z: a[2] });
const Q = (q) => ({ x: q[0], y: q[1], z: q[2], w: q[3] });

function colliderDescs(R, shape) {
  switch (shape.kind) {
    case 'box': return [R.ColliderDesc.cuboid(...shape.half)];
    case 'ball': return [R.ColliderDesc.ball(shape.r)];
    case 'cylinder': return [R.ColliderDesc.cylinder(shape.halfH, shape.r)];
    case 'hull': {
      const d = R.ColliderDesc.convexHull(new Float32Array(shape.points.flat()));
      if (!d) throw new Error('degenerate hull');
      return [d];
    }
    case 'compound':
      return shape.parts.map((part) => R.ColliderDesc.cuboid(...part.half).setTranslation(...(part.offset || [0, 0, 0])));
    case 'trimesh':
      return [R.ColliderDesc.trimesh(shape.vertices, shape.indices)];
    case 'heightfield':
      // Rapier's layout is terrain.js's layout (heights[ix * res + iz], grid
      // centred on the origin, the same cell diagonal) -- tools/terrain.mjs
      // re-measures that every run rather than trusting this comment.
      return [R.ColliderDesc.heightfield(shape.res - 1, shape.res - 1, shape.heights, { x: shape.size[0], y: 1, z: shape.size[1] })];
    default: return [];
  }
}

export function createPhysics(R, compiled, cfgIn = {}) {
  const cfg = normalizePhysics(cfgIn);
  const world = new R.World(V(cfg.gravity));
  world.integrationParameters.dt = cfg.dt;
  world.integrationParameters.numSolverIterations = cfg.solverIterations;

  const entries = new Map();          // id -> { body, colliders, role }
  const byCollider = new Map();       // collider handle -> id
  let order = [];                     // ids of moving bodies, in creation order (the record layout)
  let spawnCount = 0;

  function addBody(id, role, p, q, shape, phys, ccd) {
    const desc = role === 'dynamic' ? R.RigidBodyDesc.dynamic()
      : role === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased()
        : R.RigidBodyDesc.fixed();
    desc.setTranslation(...p).setRotation(Q(q));
    if (role === 'dynamic') {
      desc.setLinearDamping(cfg.linearDamping).setAngularDamping(cfg.angularDamping);
      if (ccd) desc.setCcdEnabled(true);
    }
    const body = world.createRigidBody(desc);
    const colliders = colliderDescs(R, shape).map((cd) => {
      cd.setFriction(phys.friction).setRestitution(phys.restitution).setDensity(phys.density);
      const c = world.createCollider(cd, body);
      byCollider.set(c.handle, id);
      return c;
    });
    entries.set(id, { body, colliders, role, shape });
    if (role !== 'static') order.push(id);
    return body;
  }

  for (const prim of compiled.prims) {
    if (prim.physics.role === 'none' || !prim.shape) continue;
    addBody(prim.id, prim.physics.role, prim.p, prim.q, prim.shape, prim.physics, cfg.ccd);
  }

  // Rapier answers ray and shape queries from its broad phase, which is only
  // built by a step: before the first world.step() every castRay misses. A
  // zero-length step builds it without moving anything, so a query issued
  // before the simulation starts (placing a spawn, the mesh-match oracle) is
  // answered against the scene as authored.
  function primeQueries() {
    world.integrationParameters.dt = 0;
    world.step();
    world.integrationParameters.dt = cfg.dt;
  }
  primeQueries();

  const api = {
    R, world, cfg, entries,
    get order() { return order; },

    step() { world.step(); },

    /** Current {p, q} of every moving body. */
    transforms() {
      const out = new Map();
      for (const id of order) {
        const e = entries.get(id);
        if (!e) continue;
        const t = e.body.translation(), r = e.body.rotation();
        out.set(id, { p: [t.x, t.y, t.z], q: [r.x, r.y, r.z, r.w], enabled: e.body.isEnabled() });
      }
      return out;
    },

    /** A 32-bit FNV hash over the exact float bits of every moving body's state. */
    hash() {
      const f = new Float32Array(13);
      const u = new Uint32Array(f.buffer);
      let h = 0x811c9dc5;
      for (const id of order) {
        const b = entries.get(id)?.body;
        if (!b) continue;
        const t = b.translation(), r = b.rotation(), lv = b.linvel(), av = b.angvel();
        f.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w, lv.x, lv.y, lv.z, av.x, av.y, av.z]);
        for (let i = 0; i < 13; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193); }
      }
      return h >>> 0;
    },

    /** Drop a new dynamic body in at runtime (the sandbox's drop/throw). */
    spawn({ kind = 'box', size = 0.5, p = [0, 5, 0], q = [0, 0, 0, 1], v = [0, 0, 0], friction = 0.6, restitution = 0.3, density = 1 }) {
      const id = `spawn${++spawnCount}`;
      const shape = kind === 'ball' ? { kind: 'ball', r: size / 2 }
        : kind === 'cylinder' ? { kind: 'cylinder', r: size / 2, halfH: size / 2 }
          : { kind: 'box', half: [size / 2, size / 2, size / 2] };
      const body = addBody(id, 'dynamic', p, q, shape, { friction, restitution, density }, cfg.ccd);
      body.setLinvel(V(v), true);
      return { id, shape };
    },

    remove(id) {
      const e = entries.get(id);
      if (!e) return;
      for (const c of e.colliders) byCollider.delete(c.handle);
      world.removeRigidBody(e.body);
      entries.delete(id);
      order = order.filter((x) => x !== id);
    },

    /** First hit along a ray: { id, toi, point, normal } or null. */
    castRay(origin, dir, maxToi = 1000, exclude = null, keep = null) {
      const ray = new R.Ray(V(origin), V(dir));
      // keep(id) -> false skips a collider (e.g. scatter instances, which have no mesh of their own).
      const pred = keep ? (c) => keep(byCollider.get(c.handle) ?? null) : undefined;
      let hit = world.castRayAndGetNormal(ray, maxToi, true, undefined, undefined, exclude || undefined, undefined, pred);
      if (!hit && dir[0] === 0 && dir[2] === 0) {
        // Rapier 0.21 misses a heightfield entirely when a vertical ray passes
        // EXACTLY through one of its grid vertices -- and spawn points and
        // sample grids sit on round numbers, which is where terrain vertices
        // are. Retry once, 10 microns off the vertex.
        hit = world.castRayAndGetNormal(new R.Ray(V([origin[0] + 1e-5, origin[1], origin[2] + 1e-5]), V(dir)), maxToi, true, undefined, undefined, exclude || undefined, undefined, pred);
      }
      if (!hit) return null;
      const t = hit.timeOfImpact;
      return {
        id: byCollider.get(hit.collider.handle) ?? null,
        toi: t,
        point: [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t],
        normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      };
    },

    /** Height of the first surface straight down from (x, fromY, z), or null. */
    groundY(x, z, fromY = 1000) {
      const h = api.castRay([x, fromY, z], [0, -1, 0], fromY + 1000);
      return h ? h.point[1] : null;
    },

    // ---- recording: whole-state frames, so a scrubbed frame can be resumed --
    captureFrame() {
      const ids = order.slice();
      const data = new Float32Array(ids.length * 14);
      ids.forEach((id, k) => {
        const b = entries.get(id).body;
        const t = b.translation(), r = b.rotation(), lv = b.linvel(), av = b.angvel();
        data.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w, lv.x, lv.y, lv.z, av.x, av.y, av.z, b.isEnabled() ? 1 : 0], k * 14);
      });
      return { ids, data };
    },

    applyFrame(frame) {
      const present = new Set(frame.ids);
      frame.ids.forEach((id, k) => {
        const e = entries.get(id);
        if (!e) return;
        const d = frame.data.subarray(k * 14, k * 14 + 14);
        e.body.setEnabled(d[13] > 0.5);
        e.body.setTranslation({ x: d[0], y: d[1], z: d[2] }, true);
        e.body.setRotation({ x: d[3], y: d[4], z: d[5], w: d[6] }, true);
        if (e.role === 'dynamic') {
          e.body.setLinvel({ x: d[7], y: d[8], z: d[9] }, true);
          e.body.setAngvel({ x: d[10], y: d[11], z: d[12] }, true);
        }
      });
      // Bodies spawned after this frame did not exist yet.
      for (const id of order) if (!present.has(id)) entries.get(id)?.body.setEnabled(false);
    },

    createCharacter(spawn) { return createCharacter(api, spawn); },
    createVehicle(spawn) { return createVehicle(api, spawn); },

    free() { world.free(); },
  };
  return api;
}

// ---------------------------------------------------------------------------
// Character controller: a kinematic capsule driven by Rapier's
// KinematicCharacterController, with the game-feel layer on top -- coyote
// time, jump buffering, air control -- as tunable numbers.
//
// Order matters and is the jump-tuner lesson: read input, integrate velocity,
// THEN move, and only clamp to the ground when falling (vy <= 0). Clamping
// after the impulse in the same step zeroes the jump before it happens.
// ---------------------------------------------------------------------------
// The controller keeps the capsule this far off every surface (Rapier's
// 'offset'); feet() subtracts it so a model stands ON the ground, not 2 cm above.
const OFFSET = 0.02;
const SPAWN_LIFT = 0.1;

export function createCharacter(phys, spawn = {}) {
  const { R, world, cfg } = phys;
  const c = cfg.character;
  const halfH = Math.max(0.01, c.height / 2 - c.radius);
  const start = spawn.p || [0, c.height / 2 + 0.05, 0];
  // Spawn a little ABOVE the surface and let it settle. A capsule placed
  // exactly touching the floor starts inside the controller's offset skin, and
  // from there Rapier's sweep lets it sink a few millimetres a frame, straight
  // through the ground (measured: 15 cm in two seconds). Dropped from 10 cm it
  // rests at the offset height, as it should.
  const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(start[0], start[1] + c.height / 2 + SPAWN_LIFT, start[2]));
  const collider = world.createCollider(R.ColliderDesc.capsule(halfH, c.radius), body);
  const ctl = world.createCharacterController(OFFSET);
  ctl.setUp({ x: 0, y: 1, z: 0 });
  ctl.setMaxSlopeClimbAngle(c.maxSlope * Math.PI / 180);
  ctl.setMinSlopeSlideAngle((c.maxSlope + 5) * Math.PI / 180);
  if (c.stepHeight > 0) ctl.enableAutostep(c.stepHeight, Math.max(0.05, c.radius * 0.5), true);
  ctl.setApplyImpulsesToDynamicBodies(!!c.pushBodies);
  ctl.setSlideEnabled(true);

  const g = Math.abs(cfg.gravity[1]) * c.gravityScale;
  const st = {
    v: [0, 0, 0], grounded: false,
    sinceGrounded: Infinity, sinceJumpPressed: Infinity, jumping: false,
    airApex: -Infinity, lastApex: null, jumps: 0,
    takeoffY: null, lastJumpHeight: null,   // apex above the feet at take-off, for a tuner to read back
  };

  function update(input, dt) {
    const speed = input.run ? c.runSpeed : c.walkSpeed;
    let ix = input.x || 0, iz = input.z || 0;
    const il = Math.hypot(ix, iz);
    if (il > 1) { ix /= il; iz /= il; }
    const tx = ix * speed, tz = iz * speed;
    if (st.grounded) { st.v[0] = tx; st.v[2] = tz; }
    else {
      const k = Math.min(1, c.airControl * dt * 10);
      st.v[0] += (tx - st.v[0]) * k;
      st.v[2] += (tz - st.v[2]) * k;
    }

    if (input.jumpPressed) st.sinceJumpPressed = 0;
    const canJump = st.sinceGrounded <= c.coyoteTime && !st.jumping;
    if (st.sinceJumpPressed <= c.jumpBuffer && canJump) {
      st.v[1] = jumpVelocity(c.jumpHeight, g, dt);
      st.jumping = true;
      st.takeoffY = body.translation().y - c.height / 2 - OFFSET;
      st.sinceJumpPressed = Infinity;
      st.jumps += 1;
    }
    st.v[1] -= g * dt;

    // Snap-to-ground only while walking on the ground. Rapier 0.21's snap,
    // left on, sinks a character that is STANDING STILL through a flat floor
    // (measured: 21 cm in four seconds; off, it holds at the offset height to
    // the millimetre) and it pulls down on the frame a jump starts, which cost
    // 5 cm of a 1.2 m jump. Walking downhill is the only time it is needed.
    const snap = c.snapToGround > 0 && st.grounded && st.v[1] <= 0 && Math.hypot(st.v[0], st.v[2]) > 0.01;
    if (snap) ctl.enableSnapToGround(c.snapToGround); else ctl.disableSnapToGround();

    const desired = { x: st.v[0] * dt, y: st.v[1] * dt, z: st.v[2] * dt };
    ctl.computeColliderMovement(collider, desired);
    const m = ctl.computedMovement();
    const t = body.translation();
    body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });

    st.grounded = ctl.computedGrounded();
    if (st.v[1] > 0 && m.y < desired.y * 0.5) st.v[1] = 0;   // bumped a ceiling
    if (st.grounded && st.v[1] <= 0) { st.v[1] = 0; st.jumping = false; st.sinceGrounded = 0; }
    else st.sinceGrounded += dt;
    st.sinceJumpPressed += dt;
    // Highest the feet got during the current airtime, and during the last
    // completed one -- the number a jump-height tuner wants to read back.
    const feet = t.y + m.y - c.height / 2 - OFFSET;
    if (!st.grounded) st.airApex = Math.max(st.airApex, feet);
    else if (st.airApex > -Infinity) {
      st.lastApex = st.airApex;
      if (st.takeoffY !== null) st.lastJumpHeight = st.airApex - st.takeoffY;
      st.airApex = -Infinity;
      st.takeoffY = null;
    }
  }

  return {
    body, collider, state: st, update,
    /** Position of the character's FEET (what a game places a model at). */
    feet() { const t = body.translation(); return [t.x, t.y - c.height / 2 - OFFSET, t.z]; },
    teleport(p) { body.setTranslation({ x: p[0], y: p[1] + c.height / 2 + SPAWN_LIFT, z: p[2] }, true); st.v = [0, 0, 0]; },
    remove() { world.removeRigidBody(body); },
  };
}

// ---------------------------------------------------------------------------
// Vehicle: a dynamic chassis on Rapier's ray-cast vehicle controller. Forward
// is the chassis' local +Z, matching the scene's convention (ramps and stairs
// climb toward +Z).
// ---------------------------------------------------------------------------
export function createVehicle(phys, spawn = {}) {
  const { R, world, cfg } = phys;
  const v = cfg.vehicle;
  const [w, h, l] = v.size;
  const start = spawn.p || [0, 2, 0];
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic()
    .setTranslation(start[0], start[1] + h / 2 + v.wheelRadius + v.suspensionRest, start[2])
    .setRotation(Q(spawn.q || [0, 0, 0, 1]))
    .setCanSleep(false).setCcdEnabled(true));
  world.createCollider(R.ColliderDesc.cuboid(w / 2, h / 2, l / 2).setDensity(v.density).setFriction(0.3), body);
  const car = world.createVehicleController(body);
  car.indexUpAxis = 1;
  car.setIndexForwardAxis = 2;
  const wx = w / 2 - v.wheelRadius * 0.4, wz = l / 2 - v.wheelRadius * 1.1, wy = -h / 2;
  const wheels = [[-wx, wy, wz], [wx, wy, wz], [-wx, wy, -wz], [wx, wy, -wz]];  // FL FR RL RR
  wheels.forEach((p, i) => {
    car.addWheel(V(p), { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, v.suspensionRest, v.wheelRadius);
    car.setWheelSuspensionStiffness(i, v.suspensionStiffness);
    car.setWheelMaxSuspensionTravel(i, v.suspensionTravel);
    car.setWheelFrictionSlip(i, v.frictionSlip);
  });

  function update(input, dt) {
    const steer = -(input.x || 0) * v.maxSteer * Math.PI / 180;
    const throttle = input.z || 0;
    const brake = input.brake ? v.brakeForce : 0;
    for (let i = 0; i < 4; i++) {
      car.setWheelSteering(i, i < 2 ? steer : 0);
      car.setWheelEngineForce(i, i >= 2 ? throttle * v.engineForce : 0);
      car.setWheelBrake(i, brake);
    }
    car.updateVehicle(dt);
  }

  return {
    body, controller: car, wheels, update,
    speed() { return car.currentVehicleSpeed(); },
    wheelState(i) {
      return {
        connection: wheels[i], suspension: car.wheelSuspensionLength(i) ?? v.suspensionRest,
        steering: car.wheelSteering(i) ?? 0, rotation: car.wheelRotation(i) ?? 0,
        contact: car.wheelIsInContact(i), radius: v.wheelRadius,
      };
    },
    remove() { world.removeVehicleController(car); world.removeRigidBody(body); },
  };
}

/**
 * Build the same scene twice, run `steps` identical steps (with an optional
 * per-step `drive(phys, i)` hook applied to both), and compare exact state
 * hashes every step. Returns { ok, steps, mismatchAt, hash }.
 */
export function verifyDeterminism(R, compiled, cfg, steps = 300, drive = null) {
  const a = createPhysics(R, compiled, cfg), b = createPhysics(R, compiled, cfg);
  let mismatchAt = -1;
  try {
    for (let i = 0; i < steps; i++) {
      if (drive) { drive(a, i); drive(b, i); }
      a.step(); b.step();
      if (a.hash() !== b.hash()) { mismatchAt = i; break; }
    }
    return { ok: mismatchAt < 0, steps, mismatchAt, hash: a.hash() };
  } finally { a.free(); b.free(); }
}
