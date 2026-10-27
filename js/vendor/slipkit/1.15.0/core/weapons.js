// Weapons: hitscan, pellets, beams, melee, projectiles that fall, bounce and
// explode, splash with line of sight, knockback (rocket jumps), headshots,
// damage falloff, magazines, reloads and recoil -- as DATA, so a weapon is a
// spec you tune, not code you write.
//
// The combat model is Slip Arena's (js/engine/game.js), lifted out of its
// match: here a "target" is anything with a box and hit points (a player, a
// dummy, an enemy), a shooter is anything with an eye, and the world is a
// kit/core/trace.js trace world. Dynamic bodies in that world (the Physics
// tab's crates) are struck and shoved: the combat emits a `push` event with a
// velocity change and the caller hands it to its physics engine.
//
// PURE and deterministic: spread comes from a hash of (shooter, shot, pellet),
// never Math.random, so the same shot scatters the same way everywhere and a
// test can replay it. tools/weapons.mjs measures every claim below.
//
//   const W = normalizeWeapon({ preset: 'rocket' });
//   const combat = createCombat({ world });
//   combat.targets.push({ id: 'dummy', lo, hi, hp: 100 });
//   const gun = createGun(W);
//   each tick: const n = gunTick(gun, dt, { held, pressSeq, reloadSeq });
//              for (k < n) combat.fire({ id: 'me', move }, W, { eye, dir, shot: gun.shots });
//              combat.step(dt);  ->  combat.drain() events

import { MASK_SHOT } from './trace.js';

export const WEAPON_FORMAT = 'slipstudio.weapon';
export const WEAPON_KINDS = ['hitscan', 'projectile', 'beam', 'melee'];

/**
 * Every field, with what it means. Times in seconds, distances in metres,
 * angles in radians, speeds in m/s.
 */
export const WEAPON_DEFAULTS = {
  name: 'Gun', kind: 'hitscan', model: '',
  auto: true,          // held trigger keeps firing; false = one shot per press
  rate: 0.4,           // seconds between shots
  damage: 16,          // per hit (per pellet; per tick for a beam)
  pellets: 1,
  spread: 0,           // cone half-angle
  range: 200,
  falloff: 1,          // damage multiplier at full range (1 = none), linear from 0
  headMult: 1,         // multiplier for a hit in a target's head band
  pierce: false,       // a hitscan that goes through every target in line
  knock: 16,           // knockback per hit, in damage points (Quake's units)
  push: 1,             // multiplier on the shove given to a physics body
  speed: 30,           // projectile launch speed
  gravity: 0,          // projectile gravity, as a multiple of the world's
  bounce: 0,           // projectile energy kept on a bounce (0 = it explodes on contact)
  fuse: 0,             // seconds until a projectile goes off by itself (0 = never)
  splash: 0,           // damage at the blast's centre, linear to 0 at radius
  radius: 0,           // blast radius
  mag: 0,              // rounds per magazine (0 = no magazine)
  reload: 1.5,         // seconds to reload a magazine
  reserve: 0,          // spare rounds (0 = endless)
  recoil: 0,           // view kick per shot (pitch)
  recoilRecover: 6,    // view kick recovered per second
};

const LIMITS = {
  rate: [0.016, 10], damage: [0, 1000], pellets: [1, 64], spread: [0, 0.6], range: [0.5, 2000], falloff: [0, 1],
  headMult: [1, 10], knock: [0, 1000], push: [0, 50], speed: [1, 400], gravity: [0, 10], bounce: [0, 0.95], fuse: [0, 30],
  splash: [0, 1000], radius: [0, 30], mag: [0, 500], reload: [0, 10], reserve: [0, 9999], recoil: [0, 0.5], recoilRecover: [0, 60],
};

const A = (o) => ({ ...WEAPON_DEFAULTS, ...o });
/**
 * The arena's nine (Quake 3's numbers at 32 units = 1 m), then six with the
 * same model and different numbers: a magazine, recoil, headshots, a falling
 * arrow.
 */
export const WEAPON_PRESETS = {
  crowbar: A({ name: 'Crowbar', kind: 'melee', model: 'combatCrowbar', rate: 0.4, damage: 50, range: 1.7, knock: 40 }),
  magnum: A({ name: 'Magnum', model: 'magnumPistol', rate: 0.4, damage: 16, spread: 0.014, range: 200, knock: 16 }),
  shotgun: A({ name: 'Super Shotgun', model: 'superShotgun', rate: 1.0, damage: 9, pellets: 14, spread: 0.075, range: 60, knock: 7 }),
  minigun: A({ name: 'Minigun', model: 'minigun', rate: 0.075, damage: 7, spread: 0.03, range: 200, knock: 5 }),
  grenade: A({ name: 'Grenade Launcher', kind: 'projectile', model: 'grenadeLauncher', rate: 0.8, damage: 100, splash: 100, radius: 3.6, speed: 22, gravity: 1, bounce: 0.55, fuse: 2.5, knock: 100 }),
  rocket: A({ name: 'Rocket Launcher', kind: 'projectile', model: 'rocketLauncher', rate: 0.8, damage: 100, splash: 100, radius: 3.75, speed: 28, knock: 100 }),
  lightning: A({ name: 'Lightning Gun', kind: 'beam', model: 'lightningGun', rate: 0.05, damage: 7, range: 24, knock: 4 }),
  plasma: A({ name: 'Plasma Rifle', kind: 'projectile', model: 'plasmaRifle', rate: 0.1, damage: 20, splash: 15, radius: 0.8, speed: 60, knock: 20 }),
  railgun: A({ name: 'Railgun', model: 'railgun', rate: 1.5, damage: 100, range: 300, knock: 80, pierce: true }),
  pistol: A({ name: 'Pistol', model: 'magnumPistol', auto: false, rate: 0.15, damage: 25, spread: 0.008, range: 80, falloff: 0.6, headMult: 2, knock: 6, mag: 12, reload: 1.2, recoil: 0.025 }),
  rifle: A({ name: 'Assault Rifle', model: 'plasmaRifle', rate: 0.1, damage: 22, spread: 0.012, range: 150, falloff: 0.7, headMult: 2.5, knock: 5, mag: 30, reload: 2.2, reserve: 120, recoil: 0.018, recoilRecover: 5 }),
  smg: A({ name: 'SMG', model: 'plasmaRifle', rate: 0.065, damage: 14, spread: 0.035, range: 60, falloff: 0.5, headMult: 1.5, knock: 4, mag: 40, reload: 1.8, recoil: 0.01, recoilRecover: 8 }),
  sniper: A({ name: 'Sniper Rifle', model: 'railgun', auto: false, rate: 1.3, damage: 90, range: 600, headMult: 3, knock: 30, mag: 5, reload: 3, reserve: 20, recoil: 0.09, recoilRecover: 3 }),
  pump: A({ name: 'Pump Shotgun', model: 'superShotgun', auto: false, rate: 0.9, damage: 12, pellets: 9, spread: 0.06, range: 40, falloff: 0.3, knock: 10, mag: 6, reload: 2.6, recoil: 0.07 }),
  bow: A({ name: 'Bow', kind: 'projectile', model: 'battleBow', auto: false, rate: 0.9, damage: 60, headMult: 2, speed: 45, gravity: 0.4, knock: 25 }),
};

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/** The loadout a new project starts with: one of each kind of thing a weapon can do. */
export const DEFAULT_LOADOUT = ['magnum', 'shotgun', 'rifle', 'rocket', 'grenade', 'railgun', 'sniper', 'lightning', 'bow'];

/** A loadout: up to nine weapons (number keys 1-9), each normalised. */
export function normalizeLoadout(list) {
  const src = Array.isArray(list) && list.length ? list.slice(0, 9) : DEFAULT_LOADOUT.map((preset) => ({ preset }));
  return src.map((w) => normalizeWeapon(typeof w === 'string' ? { preset: w } : w));
}

/** A complete, clamped weapon. `preset` picks the base; any field overrides it. */
export function normalizeWeapon(w = {}) {
  const preset = WEAPON_PRESETS[w.preset] ? w.preset : null;
  const base = preset ? WEAPON_PRESETS[preset] : WEAPON_DEFAULTS;
  const out = { format: WEAPON_FORMAT, preset, id: typeof w.id === 'string' && w.id ? w.id.slice(0, 40) : (preset || 'gun') };
  out.name = typeof w.name === 'string' && w.name ? w.name.slice(0, 40) : base.name;
  out.kind = WEAPON_KINDS.includes(w.kind) ? w.kind : base.kind;
  out.model = typeof w.model === 'string' ? w.model.slice(0, 60) : base.model;
  for (const k of ['auto', 'pierce']) out[k] = typeof w[k] === 'boolean' ? w[k] : base[k];
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) out[k] = num(w[k], base[k], lo, hi);
  out.pellets = Math.round(out.pellets);
  out.mag = Math.round(out.mag);
  out.reserve = Math.round(out.reserve);
  // A melee swing is short and straight; a projectile has no range limit of its own.
  if (out.kind === 'melee') { out.range = Math.min(out.range, 4); out.spread = 0; out.pellets = 1; }
  return out;
}

/** A hash in [0,1) of a few integers: the same shot, the same pellets, on every machine. */
export function hash01(a, b, c) {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const strHash = (s) => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h | 0; };

/**
 * Pellet k of shot `shot` by shooter `id` inside a cone of half-angle `spread`
 * (exactly: the disc's radius is tan(spread)), uniform over the disc (sqrt of
 * the radius sample, or the pellets bunch in the middle).
 */
export function spreadDir(dir, spread, id, shot, k) {
  if (!spread) return dir.slice();
  const sid = typeof id === 'number' ? id : strHash(id);
  const a = hash01(sid, shot, k * 2 + 1) * Math.PI * 2;
  const r = Math.tan(spread) * Math.sqrt(hash01(sid, shot, k * 2 + 2));
  const up = Math.abs(dir[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  let u = [dir[1] * up[2] - dir[2] * up[1], dir[2] * up[0] - dir[0] * up[2], dir[0] * up[1] - dir[1] * up[0]];
  const ul = Math.hypot(u[0], u[1], u[2]); u = u.map((v) => v / ul);
  const v = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
  const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
  const d = [dir[0] + u[0] * ca + v[0] * sa, dir[1] + u[1] * ca + v[1] * sa, dir[2] + u[2] * ca + v[2] * sa];
  const l = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / l, d[1] / l, d[2] / l];
}

/** Ray vs AABB: entry distance, or Infinity. A ray starting inside enters at 0. */
export function rayBox(o, d, lo, hi, maxT) {
  let t0 = 0, t1 = maxT;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < lo[k] || o[k] > hi[k]) return Infinity; continue; }
    let a = (lo[k] - o[k]) / d[k], b = (hi[k] - o[k]) / d[k];
    if (a > b) { const t = a; a = b; b = t; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return Infinity;
  }
  return t0;
}

// ---------------------------------------------------------------------------
// The gun: fire rate, trigger discipline, magazine, reload, recoil
// ---------------------------------------------------------------------------

export function createGun(w) {
  return { w, time: 0, nextFire: 0, mag: w.mag, reserve: w.reserve, reloadT: 0, kick: 0, shots: 0, lastPress: 0, lastReload: 0, dry: 0 };
}

/**
 * One tick of a gun. `input` = { held: bool, pressSeq, reloadSeq } -- presses
 * are COUNTERS, never edges (a missed sample must not eat a semi-auto shot).
 * Returns how many shots fire this tick (0 or 1; the rate is at least one tick).
 * Updates g.kick, the view kick the caller adds to its pitch.
 */
export function gunTick(g, dt, input = {}) {
  const w = g.w;
  g.time = Math.round((g.time + dt) * 1e9) / 1e9;
  g.kick = Math.max(0, g.kick - w.recoilRecover * dt);
  const pressed = (input.pressSeq || 0) > g.lastPress;
  g.lastPress = Math.max(g.lastPress, input.pressSeq || 0);
  const wantReload = (input.reloadSeq || 0) > g.lastReload;
  g.lastReload = Math.max(g.lastReload, input.reloadSeq || 0);
  if (g.reloadT > 0) {
    g.reloadT = Math.max(0, g.reloadT - dt);
    if (g.reloadT === 0) finishReload(g);
    return 0;
  }
  const canReload = w.mag > 0 && g.mag < w.mag && (w.reserve === 0 || g.reserve > 0);
  if (wantReload && canReload) { g.reloadT = w.reload; return 0; }
  const fire = w.auto ? !!input.held || pressed : pressed;
  if (!fire || g.time < g.nextFire - 1e-9) return 0;
  if (w.mag > 0 && g.mag <= 0) {
    // Empty: reload by itself if it can, else a dry click.
    if (canReload) g.reloadT = w.reload;
    else g.dry += 1;
    return 0;
  }
  // The rate is kept exactly while the trigger is held: the next shot is due
  // one interval after the LAST DUE time, not after this tick, or a 0.1 s gun
  // at 60 Hz fires every 0.1167 s.
  g.nextFire = g.nextFire > g.time - dt - 1e-9 ? g.nextFire + w.rate : g.time + w.rate;
  if (w.mag > 0) g.mag -= 1;
  g.shots += 1;
  g.kick += w.recoil;
  return 1;
}

function finishReload(g) {
  const w = g.w, need = w.mag - g.mag;
  if (w.reserve === 0) { g.mag = w.mag; return; }
  const take = Math.min(need, g.reserve);
  g.mag += take; g.reserve -= take;
}

// ---------------------------------------------------------------------------
// Combat
// ---------------------------------------------------------------------------

/** Quake's kick: damage * 1000 / mass(200) u/s = 0.156 m/s per point. */
export const KNOCK_PER_POINT = 0.156;

/**
 * opts: { world, gravity (m/s^2, 25), selfDamage (0.5), headFrac (0.18: the
 * top of a target's box that counts as its head), killY }
 * Targets: { id, lo:[x,y,z], hi:[x,y,z], hp, maxHp?, alive?, team?, move? }.
 * A target whose id is a prim id in the trace world (a scene object tagged as
 * a target) is hit where the world trace meets that prim's own surface.
 * `move` (an fps.js state, or anything with vx/vy/vz/ground) receives knockback.
 */
export function createCombat(opts = {}) {
  const world = opts.world;
  const gravity = opts.gravity ?? 25;
  const selfDamage = opts.selfDamage ?? 0.5;
  const headFrac = opts.headFrac ?? 0.18;
  const killY = opts.killY ?? (world?.bounds ? world.bounds.lo[1] - 20 : -1000);
  const targets = [];
  const projectiles = [];
  let events = [];
  let nextProj = 1;
  const emit = (e) => { events.push(e); };
  const byId = (id) => targets.find((t) => t.id === id) || null;

  function hurt(t, amount, info) {
    if (!t || t.alive === false) return 0;
    if (info.dir && info.knock && t.move) {
      t.move.vx += info.dir[0] * info.knock; t.move.vy += info.dir[1] * info.knock; t.move.vz += info.dir[2] * info.knock;
      if (info.dir[1] * info.knock > 0.5) t.move.ground = 0;
    }
    const dmg = Math.round(amount);
    if (dmg <= 0) return 0;
    if (typeof t.hp === 'number') t.hp -= dmg;
    emit({ t: 'hit', id: t.id, by: info.by, d: dmg, w: info.w, head: !!info.head, point: info.point || null, self: !!info.self });
    if (typeof t.hp === 'number' && t.hp <= 0 && t.alive !== false) {
      t.alive = false;
      emit({ t: 'kill', id: t.id, by: info.by, w: info.w, head: !!info.head });
    }
    return dmg;
  }

  /** One hitscan line: the world stops it, then the nearest target (or all, piercing). */
  function traceLine(shooterId, o, d, range, pierce) {
    const end = [o[0] + d[0] * range, o[1] + d[1] * range, o[2] + d[2] * range];
    const tr = world ? world.trace(o, end, undefined, undefined, MASK_SHOT) : { fraction: 1, normal: null };
    const wallT = tr.fraction * range;
    const cands = [];
    for (const t of targets) {
      if (t.id === shooterId || t.alive === false) continue;
      // A target that IS a piece of the world (a scene object tagged as one):
      // the world trace stops on its own face, so that hit is the target's.
      if (tr.fraction < 1 && tr.id != null && tr.id === t.id) { cands.push({ t, at: wallT }); continue; }
      const tt = rayBox(o, d, t.lo, t.hi, wallT);
      if (tt < wallT) cands.push({ t, at: tt });
    }
    cands.sort((a, b) => a.at - b.at);
    const victims = pierce ? cands : cands.slice(0, 1);
    const stop = !pierce && victims.length ? victims[0].at : wallT;
    return {
      end: [o[0] + d[0] * stop, o[1] + d[1] * stop, o[2] + d[2] * stop],
      victims, wall: tr.fraction < 1 && (pierce || !victims.length) && !victims.some((v) => v.t.id === tr.id), normal: tr.normal, wallId: tr.id, dynamic: !!tr.dynamic, wallT,
    };
  }

  /**
   * Fire one shot. shooter: { id, move? }. at: { eye, dir (unit), shot }.
   * Hitscan, beam and melee resolve now; a projectile is launched.
   */
  function fire(shooter, w, at) {
    const { eye, dir } = at;
    const shot = at.shot ?? 0;
    emit({ t: 'fire', id: shooter.id, w: w.id, o: eye.slice(), dir: dir.slice() });
    if (w.kind === 'projectile') return launch(shooter, w, eye, dir, shot);
    const per = new Map();
    const ends = [];
    for (let k = 0; k < w.pellets; k++) {
      const d = w.spread ? spreadDir(dir, w.spread, shooter.id, shot, k) : dir;
      const r = traceLine(shooter.id, eye, d, w.range, w.pierce);
      ends.push({ end: r.end, wall: r.wall, normal: r.normal });
      for (const v of r.victims) {
        const point = [eye[0] + d[0] * v.at, eye[1] + d[1] * v.at, eye[2] + d[2] * v.at];
        const head = point[1] >= v.t.hi[1] - (v.t.hi[1] - v.t.lo[1]) * headFrac;
        const fall = 1 + (w.falloff - 1) * Math.min(1, v.at / w.range);
        const dmg = w.damage * fall * (head ? w.headMult : 1);
        const acc = per.get(v.t) || { dmg: 0, head: false, point, d };
        acc.dmg += dmg; acc.head = acc.head || head;
        per.set(v.t, acc);
      }
      if (r.wall && r.dynamic && r.wallId != null) {
        // A physics body in the line of fire: shoved along the shot.
        const dv = w.knock * KNOCK_PER_POINT * w.push;
        emit({ t: 'push', id: r.wallId, point: r.end, dv: [d[0] * dv, d[1] * dv, d[2] * dv] });
      }
    }
    // Totalled per victim: a shotgun blast is one hit marker, one kill.
    for (const [t, acc] of per) {
      const knock = (w.knock / Math.max(1e-9, w.damage)) * acc.dmg * KNOCK_PER_POINT;
      hurt(t, acc.dmg, { by: shooter.id, w: w.id, dir: acc.d, knock, head: acc.head, point: acc.point });
    }
    emit({ t: 'shot', id: shooter.id, w: w.id, kind: w.kind, o: eye.slice(), ends });
    return null;
  }

  function launch(shooter, w, eye, dir, shot) {
    // From a little ahead of the eye and below it, but never from inside a
    // wall: pulled back to the eye if the world is in the way.
    const want = [eye[0] + dir[0] * 0.5, eye[1] + dir[1] * 0.5 - 0.15, eye[2] + dir[2] * 0.5];
    const tr = world ? world.trace(eye, want, undefined, undefined, MASK_SHOT) : { fraction: 1 };
    const start = tr.fraction < 1 ? eye.slice() : want;
    const d = w.spread ? spreadDir(dir, w.spread, shooter.id, shot, 0) : dir;
    const q = {
      id: nextProj++, w, owner: shooter.id, ownerMove: shooter.move || null,
      x: start[0], y: start[1], z: start[2],
      vx: d[0] * w.speed, vy: d[1] * w.speed, vz: d[2] * w.speed,
      age: 0, bounces: 0,
    };
    projectiles.push(q);
    emit({ t: 'launch', q: q.id, w: w.id, p: start.slice() });
    if (tr.fraction < 1) { explode(q, null, null); projectiles.splice(projectiles.indexOf(q), 1); }
    return q;
  }

  /** Advance every projectile by dt. */
  function step(dt) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
      if (!stepProjectile(projectiles[i], dt)) projectiles.splice(i, 1);
    }
  }

  function stepProjectile(q, dt) {
    const w = q.w;
    q.age += dt;
    // Semi-implicit Euler (velocity first) matches the fps body, so a lobbed
    // grenade and a jumping player fall the same way.
    if (w.gravity) q.vy -= gravity * w.gravity * dt;
    const from = [q.x, q.y, q.z];
    const to = [q.x + q.vx * dt, q.y + q.vy * dt, q.z + q.vz * dt];
    const r = 0.08;
    const tr = world ? world.trace(from, to, [-r, -r, -r], [r, r, r], MASK_SHOT) : { fraction: 1 };
    let hitT = tr.fraction, hitV = null;
    const seg = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    for (const t of targets) {
      // Its own shooter is safe for the first quarter second (it starts inside them).
      if (t.alive === false || (t.id === q.owner && q.age < 0.25)) continue;
      const tt = rayBox(from, seg, t.lo.map((x) => x - r), t.hi.map((x) => x + r), 1);
      if (tt <= hitT) { hitT = tt; hitV = t; }
    }
    if (hitV) {
      q.x = from[0] + seg[0] * hitT; q.y = from[1] + seg[1] * hitT; q.z = from[2] + seg[2] * hitT;
      explode(q, hitV, null);
      return false;
    }
    if (tr.fraction < 1) {
      q.x = tr.end[0]; q.y = tr.end[1]; q.z = tr.end[2];
      const own = tr.id != null ? targets.find((t) => t.id === tr.id && t.alive !== false) : null;
      if (own) { explode(q, own, tr.normal); return false; }
      if (!tr.normal) { explode(q, null, null); return false; }
      if (tr.dynamic && tr.id != null) {
        const dv = w.knock * KNOCK_PER_POINT * w.push * 0.5;
        const sp = Math.hypot(q.vx, q.vy, q.vz) || 1;
        emit({ t: 'push', id: tr.id, point: tr.end.slice(), dv: [q.vx / sp * dv, q.vy / sp * dv, q.vz / sp * dv] });
      }
      if (w.bounce && (!w.fuse || q.age < w.fuse)) {
        const n = tr.normal, dv = q.vx * n[0] + q.vy * n[1] + q.vz * n[2];
        q.vx = (q.vx - 2 * dv * n[0]) * w.bounce; q.vy = (q.vy - 2 * dv * n[1]) * w.bounce; q.vz = (q.vz - 2 * dv * n[2]) * w.bounce;
        if (n[1] > 0.7 && Math.abs(q.vy) < 1.2) q.vy = 0;
        q.bounces += 1;
        emit({ t: 'bounce', q: q.id, p: [q.x, q.y, q.z] });
        return true;
      }
      explode(q, null, tr.normal);
      return false;
    }
    q.x = to[0]; q.y = to[1]; q.z = to[2];
    if (w.fuse && q.age >= w.fuse) { explode(q, null, null); return false; }
    if (q.age > 20 || q.y < killY) { emit({ t: 'expire', q: q.id }); return false; }
    return true;
  }

  function explode(q, direct, normal) {
    const w = q.w;
    const at = [q.x, q.y, q.z];
    // Off the wall a little, so the line-of-sight test does not start inside it.
    if (normal) for (let k = 0; k < 3; k++) at[k] += normal[k] * 0.05;
    emit({ t: 'boom', q: q.id, w: w.id, p: at.slice(), radius: w.radius, direct: direct ? direct.id : null });
    if (direct) {
      const sp = Math.hypot(q.vx, q.vy, q.vz) || 1;
      const d = [q.vx / sp, q.vy / sp, q.vz / sp];
      const head = q.y >= direct.hi[1] - (direct.hi[1] - direct.lo[1]) * headFrac;
      const dmg = w.damage * (head ? w.headMult : 1);
      hurt(direct, dmg, { by: q.owner, w: w.id, dir: d, knock: dmg * (w.knock / Math.max(1e-9, w.damage)) * KNOCK_PER_POINT, head, point: at });
    }
    if (!(w.splash > 0 && w.radius > 0)) return;
    const reach = (lo, hi) => {
      let d2 = 0;
      for (let k = 0; k < 3; k++) { const e = Math.max(lo[k] - at[k], 0, at[k] - hi[k]); d2 += e * e; }
      return Math.sqrt(d2);
    };
    const seen = (c) => !world || world.trace(at, c, undefined, undefined, MASK_SHOT).fraction >= 1;
    for (const t of targets) {
      if (t === direct || t.alive === false) continue;
      // Distance to the nearest point of the box, as Quake measures splash.
      const dist = reach(t.lo, t.hi);
      if (dist >= w.radius) continue;
      const c = [(t.lo[0] + t.hi[0]) / 2, t.lo[1] + (t.hi[1] - t.lo[1]) * 0.5, (t.lo[2] + t.hi[2]) / 2];
      if (!seen(c)) continue;
      const self = t.id === q.owner;
      const dmg = w.splash * (1 - dist / w.radius);
      let dir = [c[0] - at[0], c[1] - at[1] + 0.4, c[2] - at[2]];
      const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      dir = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
      hurt(t, self ? dmg * selfDamage : dmg, { by: q.owner, w: w.id, dir, knock: dmg * KNOCK_PER_POINT * (w.knock / Math.max(1e-9, w.damage)), self, point: at });
    }
    // The shooter's own body, when it is not registered as a target: the rocket jump.
    if (q.ownerMove && !targets.some((t) => t.id === q.owner)) {
      const m = q.ownerMove, lo = [m.x - 0.4, m.y, m.z - 0.4], hi = [m.x + 0.4, m.y + 1.8, m.z + 0.4];
      const dist = reach(lo, hi);
      const c = [m.x, m.y + 0.9, m.z];
      if (dist < w.radius && seen(c)) {
        const dmg = w.splash * (1 - dist / w.radius);
        let dir = [c[0] - at[0], c[1] - at[1] + 0.4, c[2] - at[2]];
        const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        const k = dmg * KNOCK_PER_POINT * (w.knock / Math.max(1e-9, w.damage));
        m.vx += dir[0] / dl * k; m.vy += dir[1] / dl * k; m.vz += dir[2] / dl * k;
        if (dir[1] / dl * k > 0.5) m.ground = 0;
        emit({ t: 'selfknock', id: q.owner, d: Math.round(dmg * selfDamage), dv: [dir[0] / dl * k, dir[1] / dl * k, dir[2] / dl * k] });
      }
    }
    // Physics bodies in reach are shoved away from the blast.
    if (world?.dynamics) {
      for (const b of world.dynamics) {
        const dist = reach(b.lo, b.hi);
        if (dist >= w.radius) continue;
        const c = [(b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2];
        const f = (1 - dist / w.radius) * w.splash * KNOCK_PER_POINT * (w.knock / Math.max(1e-9, w.damage)) * w.push;
        let dir = [c[0] - at[0], c[1] - at[1] + 0.3, c[2] - at[2]];
        const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        dir = dir.map((v) => v / dl);
        emit({ t: 'push', id: b.id, point: c, dv: [dir[0] * f, dir[1] * f, dir[2] * f] });
      }
    }
  }

  return {
    targets, projectiles, fire, step,
    target: byId,
    /** Damage something directly (a hazard, a fall). */
    damage: (t, amount, info = {}) => hurt(typeof t === 'string' ? byId(t) : t, amount, info),
    /** Every event since the last drain: fire, shot, launch, bounce, boom, hit, kill, push, selfknock, expire. */
    drain() { const e = events; events = []; return e; },
    get pending() { return events.length; },
  };
}

// ---------------------------------------------------------------------------
// What there is to shoot in a scene
// ---------------------------------------------------------------------------

/** A practice dummy: a box as wide as a player and as tall. */
export const DUMMY = { half: 0.4, height: 1.8 };

/**
 * Targets authored in a scene, by tag:
 *   any object tagged `target`          shot to pieces in place (`hp:<n>`, default 100)
 *   a zone tagged `dummy`               a dummy standing on the zone's floor
 *                                       (`hp:<n>`; `moving` strafes it side to side)
 * Returns [{ id, kind: 'object'|'dummy', lo, hi, hp, moving, p }].
 */
export function targetsFromScene(compiled) {
  const hpOf = (tags, d) => { const t = (tags || []).find((x) => /^hp:\d/.test(x)); return t ? Math.max(1, Number(t.slice(3)) || d) : d; };
  const out = [];
  for (const prim of compiled.prims || []) {
    if (!(prim.tags || []).includes('target') || !prim.aabb) continue;
    out.push({ id: prim.id, kind: 'object', lo: prim.aabb.min.slice(), hi: prim.aabb.max.slice(), hp: hpOf(prim.tags, 100), moving: false, p: prim.p.slice() });
  }
  for (const z of compiled.zones || []) {
    if (!(z.tags || []).includes('dummy')) continue;
    const p = [z.p[0], z.p[1] - z.half[1], z.p[2]];
    out.push({ id: z.id, kind: 'dummy', p, lo: [p[0] - DUMMY.half, p[1], p[2] - DUMMY.half], hi: [p[0] + DUMMY.half, p[1] + DUMMY.height, p[2] + DUMMY.half], hp: hpOf(z.tags, 100), moving: (z.tags || []).includes('moving') });
  }
  return out;
}

