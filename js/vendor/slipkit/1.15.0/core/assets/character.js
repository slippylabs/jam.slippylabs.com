// A low-poly humanoid with a skeleton and animation clips -- for games that
// want a character without an artist. Pure: bones, weights and keyframes are
// plain arrays; kit/render/skinned.js hands them to three.
//
//   params: { height, build, head, legs, torso, arms, shoulders, belly, stoop,
//             hair, costume, parts: { hat, face, beard, top, arms, belt, bottom, boots, back, heldR, heldL },
//             palette: { skin, shirt, pants, shoes, hair, eyes, outfit, trim, metal, leather, accent, wood } }
//
// What a character WEARS is data (parts.js): a costume is an outfit -- a
// preset of parts -- and `parts` adds to it or replaces it slot by slot, so a
// guard with a wizard's hat and a lantern is `{ costume: 'guard', parts: {
// hat: 'wizard', heldR: 'lantern' } }`. Clips: idle, walk, run, jump, then the
// standing actions in actions.js (wave, talk, sit, work, cheer, point, lookAround).
//
// 17 bones, rest pose standing with arms down, facing +Z. The mesh is boxes,
// each rigidly skinned to one bone (weight 1), the block-figure look.
//
// Walk and run are GENERATED, not hand-keyed: each ankle follows a gait
// trajectory -- during stance it moves backward at exactly the clip's ground
// speed, so with the character travelling forward at that speed the foot is
// still -- and two-bone IK turns that into thigh and knee angles, keyed 24
// times a cycle. tools/character.mjs skins the mesh at fine time steps and
// measures the planted foot's world speed; a foot that slides is a bug the eye
// forgives in a thumbnail and the player never does.

import { meshBuilder, lin, boxInto, boxGeom } from './mesh.js';
import { OUTFIT_KINDS, normalizeParts, partBoxes, separateBoxes } from './parts.js';
import { actionClips, stoopClips } from './actions.js';
import { qaxis, qmul, qrot, add, qnorm } from '../vec.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);

export const COSTUME_KINDS = ['none', ...OUTFIT_KINDS];
export const HAIR_KINDS = ['short', 'long', 'none', 'ponytail', 'bun', 'mohawk', 'curly', 'braids'];

export const CHARACTER_DEFAULTS = {
  height: 1.8, build: 1, head: 1, legs: 1, torso: 1, arms: 1, shoulders: 1, belly: 0, stoop: 0, hair: 'short', costume: 'none',
  palette: { skin: '#e8b890', shirt: '#3a6fb0', pants: '#3a3f45', shoes: '#2a2018', hair: '#4a2e1a', eyes: '#101418',
    outfit: '#6a4a8a', trim: '#e8e0d0', metal: '#9aa4ae', leather: '#5a3a22', accent: '#c89d38', wood: '#7a5230' },
};

export function normalizeCharacter(p = {}) {
  const D = CHARACTER_DEFAULTS, pal = p.palette || {};
  return {
    height: num(p.height, D.height, 0.4, 4), build: num(p.build, 1, 0.6, 1.6), head: num(p.head, 1, 0.6, 1.8), legs: num(p.legs, 1, 0.75, 1.25),
    torso: num(p.torso, 1, 0.8, 1.25), arms: num(p.arms, 1, 0.8, 1.2), shoulders: num(p.shoulders, 1, 0.8, 1.3), belly: num(p.belly, 0, 0, 1), stoop: num(p.stoop, 0, 0, 1),
    hair: HAIR_KINDS.includes(p.hair) ? p.hair : 'short',
    costume: COSTUME_KINDS.includes(p.costume) ? p.costume : 'none',
    parts: normalizeParts(p.parts),
    palette: Object.fromEntries(Object.entries(D.palette).map(([k, v]) => [k, hex(pal[k], v)])),
  };
}

export const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'upperArm.L', 'lowerArm.L', 'hand.L', 'upperArm.R', 'lowerArm.R', 'hand.R', 'upperLeg.L', 'lowerLeg.L', 'foot.L', 'upperLeg.R', 'lowerLeg.R', 'foot.R'];
const B = Object.fromEntries(BONES.map((n, i) => [n, i]));

/** Joint positions (model space, rest pose) and the lengths the IK needs. */
export function skeletonFor(params) {
  const p = normalizeCharacter(params);
  const H = p.height, w = p.build;
  const ankleH = 0.045 * H, thigh = 0.24 * H * p.legs, shin = 0.23 * H * p.legs, hipDrop = 0.025 * H;
  const hipsY = ankleH + shin + thigh + hipDrop;
  const J = {};
  J.hips = [0, hipsY, 0];
  // torso, arms and shoulders multiply AFTER the original products, so at 1
  // every joint is the bit-identical number it always was.
  J.spine = add(J.hips, [0, 0.07 * H * p.torso, 0]);
  J.chest = add(J.spine, [0, 0.13 * H * p.torso, 0]);
  J.neck = add(J.chest, [0, 0.13 * H * p.torso, 0]);
  J.head = add(J.neck, [0, 0.035 * H, 0]);
  for (const [side, sx] of [['L', 1], ['R', -1]]) {
    J[`upperArm.${side}`] = add(J.chest, [sx * 0.125 * H * w * p.shoulders, 0.115 * H * p.torso, 0]);
    J[`lowerArm.${side}`] = add(J[`upperArm.${side}`], [0, -0.165 * H * p.arms, 0]);
    J[`hand.${side}`] = add(J[`lowerArm.${side}`], [0, -0.15 * H * p.arms, 0]);
    J[`upperLeg.${side}`] = add(J.hips, [sx * 0.058 * H * w, -hipDrop, 0]);
    J[`lowerLeg.${side}`] = add(J[`upperLeg.${side}`], [0, -thigh, 0]);
    J[`foot.${side}`] = add(J[`lowerLeg.${side}`], [0, -shin, 0]);
  }
  const parent = { hips: -1, spine: B.hips, chest: B.spine, neck: B.chest, head: B.neck,
    'upperArm.L': B.chest, 'lowerArm.L': B['upperArm.L'], 'hand.L': B['lowerArm.L'],
    'upperArm.R': B.chest, 'lowerArm.R': B['upperArm.R'], 'hand.R': B['lowerArm.R'],
    'upperLeg.L': B.hips, 'lowerLeg.L': B['upperLeg.L'], 'foot.L': B['lowerLeg.L'],
    'upperLeg.R': B.hips, 'lowerLeg.R': B['upperLeg.R'], 'foot.R': B['lowerLeg.R'] };
  const bones = BONES.map((name) => {
    const par = parent[name];
    const pos = par < 0 ? J[name].slice() : J[name].map((v, k) => v - J[BONES[par]][k]);
    return { name, parent: par, pos, world: J[name].slice() };
  });
  return { bones, H, ankleH, thigh, shin, hipsY, hipDrop, build: w };
}

/** The mesh (bind pose) with rigid skin: every vertex belongs to one bone. */
export function characterGeom(params) {
  const p = normalizeCharacter(params);
  const sk = skeletonFor(p);
  const { H } = sk, w = p.build, pal = p.palette;
  const J = Object.fromEntries(sk.bones.map((b) => [b.name, b.world]));
  const b = meshBuilder();
  const joints = [];
  const drawn = [];                 // the body's boxes, so a worn part can be kept off their planes
  const boneBox = (bone, h, c, col) => {
    drawn.push({ half: h, centre: c });
    const before = b.triangles;
    b.color(col);
    boxInto(b, h, c);
    for (let t = before; t < b.triangles; t++) for (let k = 0; k < 3; k++) joints.push(B[bone]);
  };
  const mid = (a, c) => a.map((v, k) => (v + c[k]) / 2);
  const worn = partBoxes(p.costume, p.parts, { H, w, hs: 0.062 * H * p.head, ank: sk.ankleH, J, hc: add(J.head, [0, 0.062 * H * p.head * 1.05, 0]) }, pal);
  // Torso.
  boneBox('hips', [0.105 * H * w, 0.045 * H, 0.065 * H * w], add(J.hips, [0, 0.01 * H, 0]), pal.pants);
  boneBox('spine', [0.1 * H * w, 0.06 * H * p.torso, 0.06 * H * w], mid(J.spine, J.chest), pal.shirt);
  boneBox('chest', [0.12 * H * w, 0.07 * H * p.torso, 0.068 * H * w], add(J.chest, [0, 0.06 * H * p.torso, 0]), pal.shirt);
  // A belly: proud of the front of the spine box, under whatever top is worn
  // (it takes that top's colour where the top covers the spine).
  if (p.belly > 0) {
    const top = worn.boxes.find((x) => x.slot === 'top' && x.bone === 'spine');
    boneBox('spine', [0.083 * H * w, 0.0485 * H * p.torso, (0.035 + 0.03 * p.belly) * H * w], add(mid(J.spine, J.chest), [0, -0.0127 * H * p.torso, 0.031 * H * w]), top ? top.colour : pal.shirt);
  }
  boneBox('neck', [0.03 * H, 0.022 * H, 0.03 * H], add(J.neck, [0, 0.005 * H, 0]), pal.skin);
  // Head: a box, a hair cap proud on top/back/sides but NOT the face, eyes proud of the face.
  const hs = 0.062 * H * p.head, hc = add(J.head, [0, hs * 1.05, 0]);
  boneBox('head', [hs, hs * 1.08, hs], hc, pal.skin);
  if (p.hair !== 'none' && !worn.flags.hidesHair) {
    const hk = p.hair;
    if (hk === 'curly') {
      boneBox('head', [hs * 1.14, hs * 0.42, hs * 1.14], add(hc, [0, hs * 0.9, -hs * 0.03]), pal.hair);
      boneBox('head', [hs * 1.12, hs * 0.85, hs * 0.28], add(hc, [0, hs * 0.2, -hs * 0.92]), pal.hair);
    } else if (hk === 'mohawk') {
      boneBox('head', [hs * 0.16, hs * 0.32, hs * 0.95], add(hc, [0, hs * 1.22, -hs * 0.04]), pal.hair);
    } else {
      const long = hk === 'long' || hk === 'braids';
      boneBox('head', [hs * 1.07, hs * 0.32, hs * 1.07], add(hc, [0, hs * 0.86, -hs * 0.02]), pal.hair);
      // 1.06 not 1.07: the back piece's sides were coplanar with the cap's.
      boneBox('head', [hs * 1.06, hs * (long ? 1.25 : 0.7), hs * 0.2], add(hc, [0, hs * (long ? -0.1 : 0.35), -hs * 0.9]), pal.hair);
      if (hk === 'ponytail') boneBox('head', [hs * 0.18, hs * 0.6, hs * 0.18], add(hc, [0, hs * 0.05, -hs * 1.28]), pal.hair);
      if (hk === 'bun') boneBox('head', [hs * 0.36, hs * 0.3, hs * 0.36], add(hc, [0, hs * 1.28, -hs * 0.48]), pal.hair);
      if (hk === 'braids') for (const sx of [1, -1]) boneBox('head', [hs * 0.12, hs * 0.62, hs * 0.12], add(hc, [sx * hs * 1.0, -hs * 0.55, hs * 0.18]), pal.hair);
    }
  }
  for (const sx of [1, -1]) if (!(worn.flags.hidesEye === 'L' && sx === 1)) boneBox('head', [hs * 0.14, hs * 0.14, hs * 0.03], add(hc, [sx * hs * 0.38, hs * 0.1, hs + hs * 0.03]), pal.eyes);
  boneBox('head', [hs * 0.1, hs * 0.14, hs * 0.08], add(hc, [0, -hs * 0.18, hs + hs * 0.08]), pal.skin);
  // Limbs: each segment a box between its joint and the next, slightly tapering.
  for (const s of ['L', 'R']) {
    const ua = J[`upperArm.${s}`], la = J[`lowerArm.${s}`], hd = J[`hand.${s}`];
    boneBox(`upperArm.${s}`, [0.036 * H * w, (ua[1] - la[1]) / 2, 0.038 * H * w], mid(ua, la), pal.shirt);
    boneBox(`lowerArm.${s}`, [0.03 * H * w, (la[1] - hd[1]) / 2, 0.032 * H * w], mid(la, hd), pal.skin);
    boneBox(`hand.${s}`, [0.026 * H * w, 0.04 * H, 0.03 * H * w], add(hd, [0, -0.04 * H, 0]), pal.skin);
    const ul = J[`upperLeg.${s}`], ll = J[`lowerLeg.${s}`], ft = J[`foot.${s}`];
    boneBox(`upperLeg.${s}`, [0.048 * H * w, (ul[1] - ll[1]) / 2, 0.05 * H * w], mid(ul, ll), pal.pants);
    boneBox(`lowerLeg.${s}`, [0.04 * H * w, (ll[1] - ft[1]) / 2, 0.042 * H * w], mid(ll, ft), pal.pants);
    // The foot: sole exactly at y = 0, toe forward.
    boneBox(`foot.${s}`, [0.042 * H * w, sk.ankleH / 2, 0.075 * H], [ft[0], sk.ankleH / 2, ft[2] + 0.03 * H], pal.shoes);
  }
  // What it wears: the outfit's parts and any others, as data (parts.js),
  // kept off every plane the body or another part already uses.
  separateBoxes(drawn, worn.boxes);
  for (const x of worn.boxes) {
    if (!x.euler) { boneBox(x.bone, x.half, x.centre, x.colour); continue; }
    const before = b.triangles;
    b.merge(boxGeom(x.half, x.colour), { p: x.centre, e: x.euler });
    for (let t = before; t < b.triangles; t++) for (let k = 0; k < 3; k++) joints.push(B[x.bone]);
  }
  const g = b.done();
  // Rigid skin, glTF layout: 4 joints + 4 weights per vertex.
  const V = g.positions.length / 3;
  const J4 = new Uint16Array(V * 4), W4 = new Float32Array(V * 4);
  for (let v = 0; v < V; v++) { J4[v * 4] = joints[v]; W4[v * 4] = 1; }
  g.skin = { joints: J4, weights: W4 };
  g.skeleton = sk;
  g.clips = stoopClips([...characterClips(p, sk), ...actionClips(sk)], p.stoop);
  return g;
}

// ---------------------------------------------------------------- animation

const QX = (a) => qaxis([1, 0, 0], a), QY = (a) => qaxis([0, 1, 0], a), QZ = (a) => qaxis([0, 0, 1], a);

/**
 * Two-bone IK in the leg's sagittal (y, z) plane. Given the vector from hip to
 * ankle target (dz forward, dy up), returns the thigh pitch and the knee bend
 * (rotations about +X; +X pitch swings a hanging limb BACKWARD) with the knee
 * bending forward like a knee should.
 */
export function legIK(dz, dy, a, b) {
  const d = Math.min(Math.hypot(dz, dy), a + b - 1e-6);
  const target = Math.atan2(-dz, -dy);                  // pitch that points a straight leg at the target
  const alpha = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
  const kneeInterior = Math.acos(Math.max(-1, Math.min(1, (a * a + b * b - d * d) / (2 * a * b))));
  return { thigh: target - alpha, knee: Math.PI - kneeInterior };
}

/** One leg's ankle target, relative to its hip joint's rest position, at gait phase ph. */
function ankleAt(ph, g, sk) {
  const D = g.speed * g.duration * g.stance;               // how far the foot travels back during stance
  const restDrop = -(sk.thigh + sk.shin);
  if (ph < g.stance) {
    const u = ph / g.stance;
    return { z: D / 2 - D * u, y: restDrop, planted: true };
  }
  const u = (ph - g.stance) / (1 - g.stance), e = u * u * (3 - 2 * u);
  return { z: -D / 2 + D * e, y: restDrop + g.lift * Math.sin(Math.PI * u), planted: false };
}

function gaitClip(name, g, sk) {
  // 48 keys a cycle: the solved hip height has a kink where the limiting leg
  // changes, and at 24 keys interpolation across it slid the foot at 11% of
  // walking speed; at 48 it is under 5%.
  const keys = 48, times = [], tracks = new Map();
  const add = (bone, q) => { if (!tracks.has(bone)) tracks.set(bone, []); tracks.get(bone).push(...q); };
  const hipsPos = [];
  for (let k = 0; k <= keys; k++) {
    const t = (k / keys) * g.duration, ph = k / keys;
    times.push(t);
    // Hips height: as high as the legs allow, never above the crouch line.
    // A stride longer than a straight leg can span is only possible if the
    // hips come DOWN at foot-strike and push-off -- the inverted-pendulum
    // vault of a real walk -- so the height is solved from both ankle targets
    // (no leg straighter than 99% of its length), not drawn as a sine. The
    // first version drew a sine: the IK could not reach, the planted foot
    // lifted 7 cm and slid at a third of walking speed.
    const reach = 0.99 * (sk.thigh + sk.shin);
    let drop = -g.crouch;
    for (const off of [0, 0.5]) {
      const a0 = ankleAt((ph + off) % 1, g, sk);
      drop = Math.min(drop, a0.y + Math.sqrt(Math.max(0, reach * reach - a0.z * a0.z)));
    }
    const bob = drop + g.crouch;       // <= 0: how far below the crouch line
    hipsPos.push(0, sk.hipsY + bob - g.crouch, 0);
    // No twist on the hips: they carry the hip joints, and turning them would
    // move the legs' roots off the positions the IK solved for -- a sliding foot.
    add('hips', [0, 0, 0, 1]);
    add('spine', qmul(QY(Math.sin(2 * Math.PI * ph) * g.twist), QX(-g.lean)));
    add('chest', QY(-Math.sin(2 * Math.PI * ph) * g.twist * 1.4));
    add('neck', QX(g.lean * 0.5));
    add('head', [0, 0, 0, 1]);
    for (const [s, off] of [['L', 0], ['R', 0.5]]) {
      const lp = (ph + off) % 1;
      const a = ankleAt(lp, g, sk);
      // The ankle target is relative to the hip joint, which moved with the bob.
      const ik = legIK(a.z, a.y - (bob - g.crouch), sk.thigh, sk.shin);
      add(`upperLeg.${s}`, QX(ik.thigh));
      add(`lowerLeg.${s}`, QX(ik.knee));
      add(`foot.${s}`, QX(-(ik.thigh + ik.knee)));        // keep the sole flat
      // Arms swing against the opposite leg.
      const swing = Math.sin(2 * Math.PI * (lp + 0.25)) * g.armSwing;
      const sx = s === 'L' ? 1 : -1;
      add(`upperArm.${s}`, qmul(QZ(sx * 0.08), QX(swing)));
      add(`lowerArm.${s}`, QX(-g.elbow));
      add(`hand.${s}`, [0, 0, 0, 1]);
    }
  }
  return {
    name, duration: g.duration, loop: true, speed: g.speed, stance: g.stance,
    tracks: [{ bone: 'hips', path: 'position', times, values: hipsPos },
      ...[...tracks.entries()].map(([bone, values]) => ({ bone, path: 'rotation', times, values }))],
  };
}

export function characterClips(params, sk = skeletonFor(params)) {
  const H = sk.H;
  const walk = gaitClip('walk', { speed: 0.7 * H, duration: 0.92, stance: 0.58, lift: 0.07 * H, bob: 0, crouch: 0.012 * H, lean: 0.04, twist: 0.08, armSwing: 0.45, elbow: 0.25 }, sk);
  const run = gaitClip('run', { speed: 2.0 * H, duration: 0.66, stance: 0.3, lift: 0.16 * H, bob: 0, crouch: 0.05 * H, lean: 0.22, twist: 0.12, armSwing: 0.9, elbow: 1.3 }, sk);
  // Idle: breathing and a slow sway; feet planted at rest.
  const idleT = [], idleHips = [], idle = new Map();
  const put = (bone, q) => { if (!idle.has(bone)) idle.set(bone, []); idle.get(bone).push(...q); };
  for (let k = 0; k <= 16; k++) {
    const t = (k / 16) * 3.2, ph = k / 16, s = Math.sin(2 * Math.PI * ph);
    idleT.push(t); idleHips.push(0, sk.hipsY - 0.003 * H * (1 - Math.cos(2 * Math.PI * ph)), 0);
    put('chest', QX(-0.025 * s)); put('head', QY(0.06 * Math.sin(2 * Math.PI * ph + 1)));
    for (const [side, sx] of [['L', 1], ['R', -1]]) { put(`upperArm.${side}`, qmul(QZ(sx * (0.07 + 0.015 * s)), QX(0.03 * s))); put(`lowerArm.${side}`, QX(-0.12)); }
  }
  const idleClip = { name: 'idle', duration: 3.2, loop: true, speed: 0, tracks: [{ bone: 'hips', path: 'position', times: idleT, values: idleHips }, ...[...idle.entries()].map(([bone, values]) => ({ bone, path: 'rotation', times: idleT, values }))] };
  // Jump: crouch, launch, tuck, land. Feet via the same IK, planted at the ends.
  const jT = [0, 0.18, 0.3, 0.5, 0.72, 0.9], lift = [0, -0.12, 0.05, 0.22, 0.02, -0.1].map((v) => v * H);
  const tuck = [0, 0, 0, 0.12 * H, 0, 0];
  const jHips = [], jr = new Map();
  const jput = (bone, q) => { if (!jr.has(bone)) jr.set(bone, []); jr.get(bone).push(...q); };
  jT.forEach((t, k) => {
    jHips.push(0, sk.hipsY + lift[k], 0);
    const onGround = k === 0 || k === 1 || k === 5;
    for (const [s, sx] of [['L', 1], ['R', -1]]) {
      // On the ground the ankle stays at rest height, so the hips' drop bends the knee.
      const dy = onGround ? -(sk.thigh + sk.shin) - lift[k] : -(sk.thigh + sk.shin) + tuck[k];
      const ik = legIK(0.02 * H, Math.min(dy, -0.2 * H), sk.thigh, sk.shin);
      jput(`upperLeg.${s}`, QX(ik.thigh)); jput(`lowerLeg.${s}`, QX(ik.knee)); jput(`foot.${s}`, QX(-(ik.thigh + ik.knee)));
      const raise = k === 2 || k === 3 ? -2.4 : k === 1 ? 0.5 : 0.15;
      jput(`upperArm.${s}`, qmul(QZ(sx * 0.12), QX(raise))); jput(`lowerArm.${s}`, QX(-0.3));
    }
    jput('spine', QX(k === 1 ? 0.25 : k === 5 ? 0.15 : -0.05));
  });
  const jumpClip = { name: 'jump', duration: 0.9, loop: false, speed: 0, tracks: [{ bone: 'hips', path: 'position', times: jT, values: jHips }, ...[...jr.entries()].map(([bone, values]) => ({ bone, path: 'rotation', times: jT, values }))] };
  return [idleClip, walk, run, jumpClip];
}

// ---------------------------------------------------------------- sampling + skinning (for oracles and games without three)

function sampleTrack(tr, t) {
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
  if (clip) for (const tr of clip.tracks) {
    const i = BONES.indexOf(tr.bone);
    if (i < 0) continue;
    const v = sampleTrack(tr, tt);
    if (tr.path === 'position') local[i].p = v; else local[i].q = v;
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
