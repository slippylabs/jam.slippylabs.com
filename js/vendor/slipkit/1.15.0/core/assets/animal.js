// Four-legged animals with a skeleton and animation clips: dogs, cats, horses,
// cows... the same block-figure look as character.js, the same rules.
//
//   params: { kind, height (at the shoulder), length, build, legs, neck,
//             neckAngle, head, snout, ears, tail, tailAngle, horns, mane,
//             spots, palette: { body, head, belly, legs, feet, nose, eyes, accent } }
//
// 19 bones, rest pose standing, facing +Z (like a character). The mesh is
// boxes, each rigidly skinned to one bone.
//
// Gaits are GENERATED like the character's: each foot follows a planted-foot
// trajectory (moving backward at exactly the clip's ground speed during
// stance) and two-bone IK turns it into leg angles. A walk is the lateral
// sequence every four-legged animal uses (back-left, front-left, back-right,
// front-right, a quarter cycle apart); a run is a trot (diagonal pairs). The
// body's height each key is SOLVED from all four legs' reach, never drawn.
// Front legs bend BACKWARD (the elbow points back), back legs forward.
//
// Sit, lie and eat are poses held by the same IK: the feet stay where they
// stood (or tuck, lying down) and the body pitches about the back hips.
// tools/animal.mjs measures every planted foot from the real skinning.

import { meshBuilder, boxInto, boxGeom } from './mesh.js';
import { qaxis, qmul, qrot, add } from '../vec.js';
import { legIK, ankleAt, keyer, poseAt, skinPoint } from './rig.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

export const EAR_KINDS = ['pointy', 'floppy', 'round', 'none'];
export const HORN_KINDS = ['none', 'horns', 'antlers', 'tusks'];

export const ANIMAL_DEFAULTS = {
  kind: 'dog', height: 0.55, length: 1.25, build: 1, legs: 0.55, neck: 0.32, neckAngle: 40, head: 1, snout: 0.22,
  ears: 'pointy', tail: 0.45, tailAngle: 30, horns: 'none', mane: false, spots: false,
  palette: { body: '#a87a4a', belly: '#e8d4b4', legs: '#a87a4a', feet: '#3a2a1e', nose: '#1a1410', eyes: '#101418', accent: '#5a3a24' },
};

/** The kinds. Presets, not code paths: a horse with `ears: 'floppy'` is a horse with floppy ears. */
export const ANIMAL_PRESETS = {
  dog: {},
  cat: { height: 0.26, length: 1.5, build: 0.85, legs: 0.58, neck: 0.25, neckAngle: 35, head: 1.05, snout: 0.08, ears: 'pointy', tail: 0.95, tailAngle: 55, palette: { body: '#d08840', belly: '#f4e4cc', legs: '#d08840', feet: '#f4e4cc', nose: '#d07a7a', eyes: '#3a6a2a', accent: '#a06030' } },
  wolf: { height: 0.78, length: 1.3, build: 1.05, legs: 0.58, neck: 0.32, neckAngle: 32, head: 0.95, snout: 0.3, tail: 0.6, tailAngle: -25, palette: { body: '#7a7a7e', belly: '#d8d4cc', legs: '#8a8a8e', feet: '#4a4a4e', nose: '#1a1a1e', eyes: '#c89a2a', accent: '#4a4a4e' } },
  fox: { height: 0.4, length: 1.45, build: 0.8, legs: 0.5, neck: 0.28, neckAngle: 35, head: 0.95, snout: 0.3, tail: 0.95, tailAngle: -15, palette: { body: '#d0602a', belly: '#f4ece0', legs: '#3a2418', feet: '#2a1a10', nose: '#1a1410', eyes: '#c88a1a', accent: '#f4ece0' } },
  horse: { height: 1.6, length: 1.25, build: 0.95, legs: 0.6, neck: 0.5, neckAngle: 55, head: 0.95, snout: 0.38, ears: 'pointy', tail: 0.55, tailAngle: -65, mane: true, palette: { body: '#7a4a2a', belly: '#7a4a2a', legs: '#5a3420', feet: '#2a2420', nose: '#3a2418', eyes: '#101418', accent: '#2a1a12' } },
  cow: { height: 1.4, length: 1.45, build: 1.35, legs: 0.5, neck: 0.3, neckAngle: 22, head: 1.05, snout: 0.26, ears: 'round', tail: 0.6, tailAngle: -75, horns: 'horns', spots: true, palette: { body: '#f2efe8', belly: '#f2efe8', legs: '#f2efe8', feet: '#3a3430', nose: '#e0a8a0', eyes: '#101418', accent: '#26221e' } },
  sheep: { height: 0.75, length: 1.25, build: 1.45, legs: 0.42, neck: 0.22, neckAngle: 30, head: 0.95, snout: 0.18, ears: 'floppy', tail: 0.18, tailAngle: -60, palette: { head: '#3a342e', body: '#ece6d8', belly: '#ddd6c4', legs: '#2a2622', feet: '#1a1814', nose: '#2a2622', eyes: '#101418', accent: '#2a2622' } },
  pig: { height: 0.6, length: 1.5, build: 1.4, legs: 0.36, neck: 0.12, neckAngle: 8, head: 1.1, snout: 0.16, ears: 'floppy', tail: 0.18, tailAngle: 45, palette: { body: '#eaa8a0', belly: '#f0b8b0', legs: '#eaa8a0', feet: '#8a5a50', nose: '#d0807a', eyes: '#101418', accent: '#d0807a' } },
  deer: { height: 1.05, length: 1.15, build: 0.8, legs: 0.64, neck: 0.42, neckAngle: 58, head: 0.85, snout: 0.26, ears: 'pointy', tail: 0.16, tailAngle: 40, horns: 'antlers', spots: false, palette: { body: '#a0683a', belly: '#e8d8c0', legs: '#8a5a32', feet: '#2a2018', nose: '#1a1410', eyes: '#101418', accent: '#e0d0b0' } },
  bear: { height: 1.0, length: 1.3, build: 1.5, legs: 0.48, neck: 0.18, neckAngle: 15, head: 1.15, snout: 0.18, ears: 'round', tail: 0.1, tailAngle: -20, palette: { body: '#4a3222', belly: '#5a4030', legs: '#3e2a1c', feet: '#2a1c12', nose: '#141010', eyes: '#101418', accent: '#2a1c12' } },
  boar: { height: 0.8, length: 1.4, build: 1.25, legs: 0.42, neck: 0.12, neckAngle: 8, head: 1.15, snout: 0.22, ears: 'pointy', tail: 0.2, tailAngle: -40, horns: 'tusks', mane: true, palette: { body: '#4e3e32', belly: '#5e4e40', legs: '#3a2e24', feet: '#1e1814', nose: '#2a2018', eyes: '#101418', accent: '#ece4d4' } },
};
export const ANIMAL_KINDS = Object.keys(ANIMAL_PRESETS);

export function normalizeAnimal(p = {}) {
  const kind = ANIMAL_KINDS.includes(p.kind) ? p.kind : ANIMAL_DEFAULTS.kind;
  const D = { ...ANIMAL_DEFAULTS, ...ANIMAL_PRESETS[kind], palette: { ...ANIMAL_DEFAULTS.palette, ...(ANIMAL_PRESETS[kind].palette || {}) } };
  const pal = p.palette || {};
  return {
    kind,
    height: num(p.height, D.height, 0.15, 3), length: num(p.length, D.length, 0.8, 2), build: num(p.build, D.build, 0.6, 1.8),
    legs: num(p.legs, D.legs, 0.3, 0.7), neck: num(p.neck, D.neck, 0.08, 0.7), neckAngle: num(p.neckAngle, D.neckAngle, 0, 75),
    head: num(p.head, D.head, 0.6, 1.6), snout: num(p.snout, D.snout, 0.04, 0.5),
    ears: EAR_KINDS.includes(p.ears) ? p.ears : D.ears,
    tail: num(p.tail, D.tail, 0, 1.2), tailAngle: num(p.tailAngle, D.tailAngle, -80, 80),
    horns: HORN_KINDS.includes(p.horns) ? p.horns : D.horns,
    mane: bool(p.mane, D.mane), spots: bool(p.spots, D.spots),
    palette: (() => {
      const o = Object.fromEntries(Object.entries(D.palette).map(([k, v]) => [k, hex(pal[k], v)]));
      // The head follows the body unless it has its own colour (a sheep's dark face).
      o.head = hex(pal.head, ANIMAL_PRESETS[kind].palette?.head || o.body);
      return o;
    })(),
  };
}

export const ANIMAL_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'tail1', 'tail2',
  'upperLeg.BL', 'lowerLeg.BL', 'foot.BL', 'upperLeg.BR', 'lowerLeg.BR', 'foot.BR',
  'upperLeg.FL', 'lowerLeg.FL', 'foot.FL', 'upperLeg.FR', 'lowerLeg.FR', 'foot.FR'];
export const LEGS = ['BL', 'BR', 'FL', 'FR'];
const B = Object.fromEntries(ANIMAL_BONES.map((n, i) => [n, i]));
const deg = Math.PI / 180;

/** Dimensions every other function reads, from the params. */
function dims(p) {
  const S = p.height;                         // top of the back at the shoulder
  const legRoot = S * p.legs;                 // where the legs join the body
  const Ht = S - legRoot;                     // body depth
  const ankleH = 0.07 * legRoot;
  const legLen = legRoot - ankleH;
  const a = legLen * 0.5, b = legLen * 0.5;
  const rd = 0.3 * Ht;                        // leg root below the spine line
  const hipY = legRoot + rd;
  const Lb = S * p.length * 0.75;             // hip joint to shoulder joint
  const w = 0.17 * S * p.build;               // body half width
  return { S, legRoot, Ht, ankleH, a, b, rd, hipY, Lb, w, legX: w * 0.62 };
}

export function animalSkeleton(params) {
  const p = normalizeAnimal(params), d = dims(p);
  const { hipY, Lb, rd, a, b, Ht, legX, S } = d;
  const J = {};
  J.hips = [0, hipY, -Lb / 2];
  J.spine = [0, hipY, 0];
  J.chest = [0, hipY, Lb / 2];
  J.neck = add(J.chest, [0, Ht * 0.3, Ht * 0.25]);
  const na = p.neckAngle * deg, nl = S * p.neck;
  J.head = add(J.neck, [0, nl * Math.sin(na), nl * Math.cos(na)]);
  J.tail1 = add(J.hips, [0, Ht * 0.3, -Ht * 0.3]);
  // Two segments of half the tail each, and never long enough to reach the
  // floor: a cow's tail hanging to its hocks swept the ground in every stride.
  const ta = p.tailAngle * deg, t1y = hipY + Ht * 0.3;
  const down = Math.max(0, -Math.sin(ta)) + Math.max(0, -Math.sin(ta - 20 * deg));
  const tl = Math.min(S * p.tail * 0.5, down > 0 ? (t1y - 0.12 * S) / down : Infinity);
  J.tail2 = add(J.tail1, [0, tl * Math.sin(ta), -tl * Math.cos(ta)]);
  for (const [leg, sx, root] of [['BL', 1, 'hips'], ['BR', -1, 'hips'], ['FL', 1, 'chest'], ['FR', -1, 'chest']]) {
    J[`upperLeg.${leg}`] = add(J[root], [sx * legX, -rd, 0]);
    J[`lowerLeg.${leg}`] = add(J[`upperLeg.${leg}`], [0, -a, 0]);
    J[`foot.${leg}`] = add(J[`lowerLeg.${leg}`], [0, -b, 0]);
  }
  const parent = { hips: -1, spine: B.hips, chest: B.spine, neck: B.chest, head: B.neck, tail1: B.hips, tail2: B.tail1 };
  for (const leg of LEGS) {
    parent[`upperLeg.${leg}`] = leg[0] === 'B' ? B.hips : B.chest;
    parent[`lowerLeg.${leg}`] = B[`upperLeg.${leg}`];
    parent[`foot.${leg}`] = B[`lowerLeg.${leg}`];
  }
  const bones = ANIMAL_BONES.map((name) => {
    const par = parent[name];
    const pos = par < 0 ? J[name].slice() : J[name].map((v, k) => v - J[ANIMAL_BONES[par]][k]);
    return { name, parent: par, pos, world: J[name].slice() };
  });
  return { bones, H: S, ...d, neckLen: nl, tailLen: tl };
}

/** The mesh (bind pose) with rigid skin: every vertex belongs to one bone. */
export function animalGeom(params) {
  const p = normalizeAnimal(params);
  const sk = animalSkeleton(p);
  const { S, Ht, Lb, w, a, b: shin, ankleH, legX } = sk, C = p.palette;
  const J = Object.fromEntries(sk.bones.map((x) => [x.name, x.world]));
  const mb = meshBuilder();
  const joints = [];
  const own = (bone, before) => { for (let t = before; t < mb.triangles; t++) for (let k = 0; k < 3; k++) joints.push(B[bone]); };
  const box = (bone, h, c, col) => { const t0 = mb.triangles; mb.color(col); boxInto(mb, h, c); own(bone, t0); };
  // A box turned about X by `pitch` degrees (positive tips +Z down), then about Y by `yaw`.
  const rbox = (bone, h, c, col, pitch = 0, yaw = 0, roll = 0) => { const t0 = mb.triangles; mb.merge(boxGeom(h, col), { p: c, e: [pitch, yaw, roll] }); own(bone, t0); };

  // Body: three boxes along the spine. The middle one is the biggest, so the
  // joins are end faces meeting back to back, never one face over another.
  const top = S, bot = sk.legRoot - 0.12 * Ht, cy = (top + bot) / 2, hy = (top - bot) / 2;
  const zr = -Lb / 2 - 0.35 * Ht, zf = Lb / 2 + 0.3 * Ht, z1 = -Lb / 6, z2 = Lb / 6;
  box('hips', [w * 0.97, hy * 0.97, (z1 - zr) / 2], [0, cy - hy * 0.01, (zr + z1) / 2], C.body);
  box('spine', [w, hy, (z2 - z1) / 2], [0, cy, 0], C.body);
  box('chest', [w * 0.985, hy * 0.985, (zf - z2) / 2], [0, cy + hy * 0.005, (z2 + zf) / 2], C.body);
  // The belly: a strip standing 3 mm proud of the underside.
  if (C.belly !== C.body) box('spine', [w * 0.7, 0.0015 + 0.004 * S, (z2 - z1) / 2 * 0.95], [0, bot - 0.0015 - 0.004 * S - 0.003 * 0, 0], C.belly);
  // Spots: patches proud of the flanks, each a different millimetre out.
  if (p.spots) {
    const sp = [[-0.25, 0.3, 0.32], [0.12, 0.1, 0.26], [0.35, 0.45, 0.2], [-0.05, 0.55, 0.18]];
    sp.forEach(([fz, fy, r], i) => {
      for (const sx of [1, -1]) {
        const z = fz * Lb, bone = z < z1 ? 'hips' : z > z2 ? 'chest' : 'spine';
        const halfW = bone === 'hips' ? w * 0.97 : bone === 'chest' ? w * 0.985 : w;
        const so = 0.002 + 0.001 * i;
        box(bone, [0.002, r * Ht * 0.5, r * Ht * 0.7], [sx * (halfW + so + 0.002), cy + (fy - 0.5) * hy, z], C.accent);
      }
    });
  }

  // Legs: upper, lower, foot. Each leg's boxes are its own and lie along its bones.
  for (const leg of LEGS) {
    const u = J[`upperLeg.${leg}`], l = J[`lowerLeg.${leg}`], f = J[`foot.${leg}`];
    // Never as thick as the gap between the legs: the left and right thighs
    // of a broad-hipped horse met in the middle, one face over the other.
    const th = Math.min((leg[0] === 'B' ? 0.11 : 0.095) * S * Math.sqrt(p.build), legX * 0.85), lw = th * 0.8;
    box(`upperLeg.${leg}`, [th, a / 2 + th * 0.4, th * 1.1], [u[0], (u[1] + l[1]) / 2 + th * 0.2, u[2]], C.body);
    // The shin stops short of the ankle by its own half width, so a shin
    // angled through a stride keeps its corners off the floor.
    box(`lowerLeg.${leg}`, [lw, shin / 2 - lw * 0.3, lw], [l[0], (l[1] + f[1]) / 2 + lw * 0.3, l[2]], C.legs);
    // The hoof or paw reaches up past the ankle, into the shin, so no stride opens a gap between them.
    const fh = (ankleH + lw * 0.8) / 2;
    box(`foot.${leg}`, [Math.min(lw * 1.1, legX * 0.88), fh, lw * 1.15], [f[0], fh, f[2] + lw * 0.2], C.feet);
  }

  // Neck and head.
  const na = p.neckAngle, nk = J.neck, hd = J.head, nl = sk.neckLen;
  const nw = 0.1 * S * Math.sqrt(p.build) * (p.kind === 'horse' || p.kind === 'deer' ? 0.85 : 1);
  rbox('neck', [nw, nw * 1.1, nl / 2 + nw * 0.5], [0, (nk[1] + hd[1]) / 2, (nk[2] + hd[2]) / 2], C.body, -na);
  if (p.mane) rbox('neck', [nw * 0.35, nw * 0.5, nl / 2 + nw * 0.3], add([0, (nk[1] + hd[1]) / 2, (nk[2] + hd[2]) / 2], qrot(qaxis([1, 0, 0], -na * deg), [0, nw * 1.1 + nw * 0.5 + 0.002, -nw * 0.1])), C.accent, -na);
  const hs = 0.13 * S * p.head;                               // head half size
  const hc = add(hd, [0, hs * 0.35, hs * 0.2]);
  box('head', [hs * 0.9, hs, hs], hc, C.head);
  // Snout: a narrower box out of the front of the head, the nose on its tip.
  const sl = S * p.snout, sh = hs * 0.55, sw = hs * 0.6;
  const sc = add(hc, [0, -hs * 0.35, hs + sl / 2 - 0.004]);
  if (sl > 0.01) {
    box('head', [sw, sh, sl / 2 + 0.004], sc, p.kind === 'cow' || p.kind === 'pig' ? C.nose : C.head);
    box('head', [sw * 0.5, sh * 0.35, 0.006], add(sc, [0, sh * 0.5, sl / 2 + 0.004 + 0.006 + 0.001]), C.nose);
  }
  // Eyes, proud of the head's front face either side of the snout.
  for (const sx of [1, -1]) box('head', [hs * 0.14, hs * 0.16, 0.004], add(hc, [sx * hs * 0.5, hs * 0.3, hs + 0.004 + 0.0015]), C.eyes);
  // Ears.
  for (const sx of [1, -1]) {
    if (p.ears === 'pointy') rbox('head', [hs * 0.22, hs * 0.38, hs * 0.08], add(hc, [sx * hs * 0.55, hs + hs * 0.33, -hs * 0.35]), C.head, 0, 0, sx * -12);
    else if (p.ears === 'floppy') box('head', [hs * 0.1, hs * 0.45, hs * 0.3], add(hc, [sx * (hs * 0.9 + hs * 0.1 + 0.002), hs * 0.2, -hs * 0.2]), C.accent);
    else if (p.ears === 'round') box('head', [hs * 0.2, hs * 0.2, hs * 0.08], add(hc, [sx * hs * 0.62, hs + hs * 0.17, -hs * 0.4]), C.head);
  }
  // Horns, antlers, tusks.
  if (p.horns === 'horns') for (const sx of [1, -1]) rbox('head', [hs * 0.35, hs * 0.09, hs * 0.09], add(hc, [sx * hs * 1.1, hs * 0.85, -hs * 0.2]), C.accent, 0, 0, sx * 25);
  if (p.horns === 'antlers') for (const sx of [1, -1]) {
    const base = add(hc, [sx * hs * 0.45, hs, -hs * 0.3]);
    rbox('head', [hs * 0.07, hs * 0.75, hs * 0.07], add(base, [sx * hs * 0.3, hs * 0.7, 0]), C.accent, 0, 0, sx * -25);
    rbox('head', [hs * 0.06, hs * 0.35, hs * 0.06], add(base, [sx * hs * 0.75, hs * 1.2, hs * 0.25]), C.accent, -35, 0, sx * -10);
    rbox('head', [hs * 0.06, hs * 0.3, hs * 0.06], add(base, [sx * hs * 0.35, hs * 0.75, hs * 0.3]), C.accent, -45, 0, 0);
  }
  if (p.horns === 'tusks') for (const sx of [1, -1]) rbox('head', [hs * 0.06, hs * 0.22, hs * 0.06], add(sc, [sx * (sw + hs * 0.07), sh * 0.6, sl * 0.3]), C.accent, -20, 0, 0);

  // Tail: two boxes along the tail bones.
  if (p.tail > 0.02) {
    const t1 = J.tail1, t2 = J.tail2, tl = sk.tailLen, tw = 0.035 * S * (p.kind === 'fox' ? 2.2 : p.kind === 'horse' ? 1.8 : 1);
    rbox('tail1', [tw, tw, tl / 2], [0, (t1[1] + t2[1]) / 2, (t1[2] + t2[2]) / 2], p.kind === 'horse' ? C.accent : C.body, p.tailAngle, 0, 0);
    const ta2 = (p.tailAngle - 20) * deg;
    const t3 = add(t2, [0, tl * Math.sin(ta2), -tl * Math.cos(ta2)]);
    rbox('tail2', [tw * 0.92, tw * 0.92, tl / 2], [0, (t2[1] + t3[1]) / 2, (t2[2] + t3[2]) / 2], p.kind === 'fox' ? C.accent : p.kind === 'horse' ? C.accent : C.body, p.tailAngle - 20, 0, 0);
  }

  const g = mb.done();
  const V = g.positions.length / 3;
  const J4 = new Uint16Array(V * 4), W4 = new Float32Array(V * 4);
  for (let v = 0; v < V; v++) { J4[v * 4] = joints[v]; W4[v * 4] = 1; }
  g.skin = { joints: J4, weights: W4 };
  g.skeleton = sk;
  // The poses are checked against THIS mesh: a sitting pig's thighs went 3 cm
  // into the floor that the body-box test alone could not see.
  const lowest = (clip) => {
    const pose = poseAt(sk, clip, 0);
    let lo = Infinity;
    for (let v = 0; v < V; v++) lo = Math.min(lo, skinPoint(sk, pose, J4[v * 4], [g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]])[1]);
    return lo;
  };
  g.clips = animalClips(p, sk, lowest);
  return g;
}

// ---------------------------------------------------------------- animation

const QX = (r) => qaxis([1, 0, 0], r), QY = (r) => qaxis([0, 1, 0], r), QZ = (r) => qaxis([0, 0, 1], r);
const ID = [0, 0, 0, 1];
const legDir = (leg) => (leg[0] === 'F' ? -1 : 1);

/** Leg root (upperLeg joint) in the body frame, relative to the hips joint. */
function legRootRel(sk, leg) {
  const u = sk.bones[B[`upperLeg.${leg}`]].world, h = sk.bones[B.hips].world;
  return [u[0] - h[0], u[1] - h[1], u[2] - h[2]];
}

/**
 * Pose the four legs for a body at hips position `hp` pitched `pitch` (about
 * X, radians; negative lifts the front) with each ankle at a WORLD target.
 * Returns the three rotations per leg -- the foot's keeps the sole flat.
 */
function solveLegs(sk, hp, pitch, ankles, put) {
  const qb = QX(pitch), qbi = QX(-pitch);
  for (const leg of LEGS) {
    const root = add(hp, qrot(qb, legRootRel(sk, leg)));
    const t = ankles[leg];
    const d = qrot(qbi, [t[0] - root[0], t[1] - root[1], t[2] - root[2]]);
    const ik = legIK(d[2], d[1], sk.a, sk.b, legDir(leg));
    put(`upperLeg.${leg}`, QX(ik.thigh));
    put(`lowerLeg.${leg}`, QX(ik.knee));
    put(`foot.${leg}`, QX(-(pitch + ik.thigh + ik.knee)));
  }
}

/** Every ankle's rest (world) position. */
const restAnkles = (sk) => Object.fromEntries(LEGS.map((l) => [l, sk.bones[B[`foot.${l}`]].world.slice()]));

function gaitClip(name, g, sk, phases) {
  const keys = 48, times = [], K = keyer(), hipsPos = [];
  const reach = 0.99 * (sk.a + sk.b), restDrop = -(sk.a + sk.b);
  const rest = restAnkles(sk);
  for (let k = 0; k <= keys; k++) {
    const t = (k / keys) * g.duration, ph = k / keys;
    times.push(t);
    // Body height: as high as all four legs allow, never above the crouch line.
    let drop = -g.crouch;
    const an = {};
    for (const leg of LEGS) {
      const a0 = ankleAt((ph + phases[leg]) % 1, g, restDrop);
      an[leg] = a0;
      drop = Math.min(drop, a0.y + Math.sqrt(Math.max(0, reach * reach - a0.z * a0.z)));
    }
    const hp = [0, sk.hipY + drop, -sk.Lb / 2];
    hipsPos.push(...hp);
    K.put('hips', ID); K.put('spine', ID); K.put('chest', ID);
    // Ankle targets in WORLD (the body is at rest x/z; it travels by root motion).
    const ankles = {};
    for (const leg of LEGS) { const r = rest[leg], root = sk.bones[B[`upperLeg.${leg}`]].world; ankles[leg] = [r[0], root[1] + an[leg].y, root[2] + an[leg].z]; }
    solveLegs(sk, hp, 0, ankles, K.put);
    const s = Math.sin(2 * Math.PI * ph * 2);
    K.put('neck', QX(g.nod * s));
    K.put('head', QX(-g.nod * s * 0.6));
    K.put('tail1', QY(g.wag * Math.sin(2 * Math.PI * ph)));
    K.put('tail2', QY(g.wag * 0.6 * Math.sin(2 * Math.PI * ph - 0.8)));
  }
  return { name, duration: g.duration, loop: true, speed: g.speed, stance: g.stance, phases,
    tracks: [{ bone: 'hips', path: 'position', times, values: hipsPos }, ...K.tracks(times)] };
}

/** The lowest point of the body boxes (hips/spine/chest corners) for a body pose. */
function bodyLow(sk, hp, pitch) {
  const qb = QX(pitch), h = sk.bones[B.hips].world;
  const zr = -sk.Lb / 2 - 0.35 * sk.Ht, zf = sk.Lb / 2 + 0.3 * sk.Ht, bot = sk.legRoot - 0.12 * sk.Ht;
  let lo = Infinity;
  for (const z of [zr, zf]) for (const y of [bot, sk.S]) lo = Math.min(lo, add(hp, qrot(qb, [0, y - h[1], z - h[2]]))[1]);
  return lo;
}

/** A held pose as a short loop (breathing / tail), feet on their targets. */
function poseClip(name, sk, { hipsDrop = 0, pitch = 0, ankles = restAnkles(sk), neck = 0, head = 0, duration = 2.4, wag = 0.15, breathe = 0.01, tailFlat = false, tailAngle = 0 }) {
  const keys = 12, times = [], K = keyer(), hipsPos = [];
  for (let k = 0; k <= keys; k++) {
    const t = (k / keys) * duration, ph = k / keys, s = Math.sin(2 * Math.PI * ph);
    times.push(t);
    const hp = [0, sk.hipY - hipsDrop, -sk.Lb / 2];
    hipsPos.push(...hp);
    K.put('hips', QX(pitch)); K.put('spine', ID); K.put('chest', ID);
    // Legs are children of the pitched body; solveLegs undoes the pitch.
    solveLegs(sk, hp, pitch, ankles, K.put);
    K.put('neck', QX(neck - pitch + breathe * s));
    K.put('head', QX(head + breathe * 2 * Math.sin(2 * Math.PI * ph + 1)));
    // Sitting or lying, the tail lies out flat behind instead of through the floor.
    if (tailFlat) { K.put('tail1', qmul(QX(-pitch - tailAngle * deg), QY(wag * s))); K.put('tail2', qmul(QX(-20 * deg), QY(wag * 0.7 * Math.sin(2 * Math.PI * ph - 0.8)))); }
    else { K.put('tail1', QY(wag * s)); K.put('tail2', QY(wag * 0.7 * Math.sin(2 * Math.PI * ph - 0.8))); }
  }
  return { name, duration, loop: true, speed: 0, tracks: [{ bone: 'hips', path: 'position', times, values: hipsPos }, ...K.tracks(times)] };
}

export function animalClips(params, sk = animalSkeleton(params), lowest = null) {
  const p = normalizeAnimal(params);
  const L = sk.a + sk.b;
  const froude = Math.sqrt(L / 0.5);
  const walkDur = 0.95 * froude, runDur = 0.6 * froude;
  const walkD = 0.75 * L, runD = 0.95 * L;
  const walk = gaitClip('walk', { duration: walkDur, stance: 0.64, speed: walkD / (walkDur * 0.64), lift: 0.14 * L, crouch: 0.02 * L, nod: 0.06, wag: 0.12 }, sk,
    { BL: 0, FL: 0.25, BR: 0.5, FR: 0.75 });
  const run = gaitClip('run', { duration: runDur, stance: 0.42, speed: runD / (runDur * 0.42), lift: 0.22 * L, crouch: 0.05 * L, nod: 0.1, wag: 0.25 }, sk,
    { BL: 0, FR: 0, BR: 0.5, FL: 0.5 });
  const idle = poseClip('idle', sk, { duration: 3.2, wag: 0.12, breathe: 0.015 });

  // Eat: neck down until the mouth reaches the ground (or as far as it goes).
  const nk = sk.bones[B.neck].world, na = p.neckAngle * deg;
  const want = Math.max(-1, Math.min(1, (0.13 * sk.S * p.head * 0.9 - nk[1]) / sk.neckLen));
  const neckDown = Math.min(1.4, na - Math.asin(want));
  const eat = poseClip('eat', sk, { neck: neckDown, head: 0.35, duration: 1.6, breathe: 0.05, wag: 0.08 });

  // Sit: the back end drops, the body pitches up about the hips until the
  // front legs are nearly straight, and the back end is kept off the floor.
  const rest = restAnkles(sk);
  const frontReach = (drop, pitch) => {
    let m = 0;
    for (const leg of ['FL', 'FR']) {
      const root = add([0, sk.hipY - drop, -sk.Lb / 2], qrot(QX(pitch), legRootRel(sk, leg)));
      m = Math.max(m, Math.hypot(rest[leg][1] - root[1], rest[leg][2] - root[2]));
    }
    return m;
  };
  let drop = 0.42 * L, sit = null;
  for (let it = 0; it < 30; it++) {
    let lo = 0, hi = 1.2;                       // radians of nose-up pitch (negative X)
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (frontReach(drop, -mid) < 0.97 * L) lo = mid; else hi = mid; }
    const pitch = -lo;
    sit = poseClip('sit', sk, { hipsDrop: drop, pitch, duration: 3, wag: 0.05, tailFlat: true, tailAngle: p.tailAngle });
    if (bodyLow(sk, [0, sk.hipY - drop, -sk.Lb / 2], pitch) >= 0.02 * sk.S && (!lowest || lowest(sit) >= -0.002 * sk.S)) break;
    drop *= 0.9;
  }

  // Lie: the body comes down to rest just above the floor, front legs out in
  // front, back legs tucked under.
  // The leg roots stay a thigh's thickness up, so the thighs are not in the floor.
  const lieDrop = Math.max(0, sk.legRoot - 0.16 * sk.S);
  const tuck = {};
  for (const leg of LEGS) {
    const r = rest[leg], root = sk.bones[B[`upperLeg.${leg}`]].world, ry = root[1] - lieDrop;
    // Front legs straight out in front at the height of their roots; back legs folded under, forward.
    // (A front leg asked to reach less than straight bends its elbow DOWN, into the floor.)
    tuck[leg] = leg[0] === 'F' ? [r[0], Math.max(sk.ankleH, ry), root[2] + 0.985 * L] : [r[0], sk.ankleH, root[2] + 0.45 * L];
  }
  const lie = poseClip('lie', sk, { hipsDrop: lieDrop, ankles: tuck, duration: 4, wag: 0.04, breathe: 0.012, tailFlat: true, tailAngle: p.tailAngle });
  return [idle, walk, run, eat, sit, lie];
}

export { poseAt, skinPoint };
