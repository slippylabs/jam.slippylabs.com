// The Jam Stadium: Crown Jam's one arena, rebuilt from Epic's overhead shot
// and the trailer. A grass pitch 20 m across and 50 m long, mirrored end to
// end and tinted in each team's colour; the centre spot between two big
// split-colour discs (they turn slowly, like Fall Guys' Spinning Plates) with
// a bumper puck at each hub; a raised S-shaped walkway snaking through each
// half; stepped domes and bounce pads along the sides; bleacher ramps up to a
// terrace on both touchlines; and at each end an elevated hoop on a backboard
// in a curved half-dome alcove, with inflatable bean statues in the corners.
//
// Everything is authored ONCE for the pink half (z < 0, the hoop Pink defends)
// and mirrored through the centre spot: (x, z) -> (-x, -z), turned half round.
// So the arena is fair by construction (tools/arena_check.mjs checks it).
//
// Why a 3.60 m rim: the ball rides 1.62 m above a carrier's feet, a single
// jump peaks at ~1.62 m, so a single jump (even off the 0.2 m apron) leaves
// the ball under the rim; a double jump (~2.95 m) or a bounce pad lifts it
// over. A dunk needs one or the other -- as in the original.

import { plat, disc, post, box, ball, pad, spin, ramp, rampTop } from './kit.js';
import { TEAMS } from '../rules.js';

const { atan2, hypot, sin, cos, PI } = Math;

export const RIM = { y: 3.6, r: 0.75, z: 24.5 };
const PITCH = { w: 20, l: 50 };
const WALL = { x: 13.5, z: 27, y: 17 };

/** Each half's colours as authored (Pink's, Blue's); the view swaps them for the two clubs' (view/world.js). */
export const tint = {
  0: { main: TEAMS[0].color, light: '#ffc2dc', walk: '#ffd6e8', dark: TEAMS[0].dark, grass: '#7fd36b' },
  1: { main: TEAMS[1].color, light: '#bfe6ff', walk: '#d4efff', dark: TEAMS[1].dark, grass: '#6fcf86' },
};

/** A ramp across x: its top runs from (x0, top0) to (x1, top1), d long in z, centred on z. */
function rampX(z, x0, top0, x1, top1, d, o = {}) {
  // Always from the lower x up: given right-to-left, the roll came out ~150 degrees and the slab sat upside
  // down ABOVE its slope (the -x bleachers were raised wedges until arena_check's raycast caught one).
  if (x1 < x0) [x0, top0, x1, top1] = [x1, top1, x0, top0];
  const h = o.h ?? 1;
  const a = atan2(top1 - top0, x1 - x0), L = hypot(x1 - x0, top1 - top0);
  const xm = (x0 + x1) / 2, ym = (top0 + top1) / 2;
  return box(xm + sin(a) * h / 2, ym - cos(a) * h / 2, z, L, h, d, { roll: a, ...o });
}

/**
 * A walkway along a polyline: a slab per leg plus a round joint at every corner. Where they overlap, their
 * tops sit a few millimetres apart (legs 3 mm up from each other, joints below): exactly level, the chevrons
 * of two pieces fought for the same pixels and flickered (the play test's "flicker").
 */
function walkway(pts, w, top, o) {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1], [x1, z1] = pts[i];
    const L = hypot(x1 - x0, z1 - z0), t = top + (i - 1) * 0.003;
    out.push(box((x0 + x1) / 2, t - 0.3, (z0 + z1) / 2, w, 0.6, L, { yaw: atan2(x1 - x0, z1 - z0), ...o }));
  }
  for (const [x, z] of pts) out.push(disc(x, top - 0.004, z, w / 2, { h: 0.6, ...o }));
  return out;
}

/** A curved wall: n boxes round an arc of radius r about (cx, cz), from angle a0 to a1 (0 = toward -z). */
function arcWall(cx, cz, r, a0, a1, n, h, o = {}) {
  const out = [], step = (a1 - a0) / n, chord = 2 * r * sin(step / 2) + 0.25;
  for (let i = 0; i < n; i++) {
    const a = a0 + step * (i + 0.5);
    out.push(box(cx + r * sin(a), h / 2 - 0.5, cz - r * cos(a), chord, h + 1, 0.6, { yaw: -a, ...o }));
  }
  return out;
}

/** The pink half. `T` = the colours of the team whose half it is. */
function half(T, team, rimR, hammers) {
  const P = [];
  const gz = -WALL.z / 2;
  // The ground under everything (the walls stand on it), and the grass of this half.
  P.push(plat(0, 0, gz, WALL.x * 2, WALL.z, { h: 1, color: T.grass, pattern: 'grass', color2: '#68bf58', tag: 'floor' }));
  // Side walls (the stands' fronts), then glass up to the roof.
  for (const s of [-1, 1]) {
    P.push(box(s * (WALL.x + 0.5), 2.5, gz, 1, 7, WALL.z + 0.2, { color: '#e9e1f7', tag: 'wall' }));
    P.push(box(s * (WALL.x + 0.5), 11, gz, 1, 12, WALL.z + 0.2, { hidden: true }));
  }
  // End wall, and the roof.
  P.push(box(0, 3, -(WALL.z + 0.5), WALL.x * 2 + 2, 8, 1, { color: '#e9e1f7', tag: 'wall' }));
  P.push(box(0, 12, -(WALL.z + 0.5), WALL.x * 2 + 2, 12, 1, { hidden: true }));
  P.push(plat(0, WALL.y + 1, gz, WALL.x * 2 + 2, WALL.z + 0.2, { h: 1, hidden: true }));

  // The goal end: the half-dome alcove behind the hoop, the apron in front of it.
  P.push(...arcWall(0, -(RIM.z - 3), 6, -PI / 2, PI / 2, 9, 7, { color: T.main, pattern: 'dots', color2: T.light, tag: 'alcove' }));
  // (0.215: clear of the walkway's last joint, which it overlaps -- level, they flickered.)
  P.push(disc(0, 0.215, -RIM.z + 0.5, 5.2, { h: 0.6, color: T.light, tag: 'apron' }));
  // The backboard, its post and arm, and the rim: sixteen small balls that only the ball can hit.
  P.push(box(0, RIM.y + 0.7, -(RIM.z + 0.95), 3, 2, 0.2, { color: '#ffffff', color2: T.main, pattern: 'board', tag: 'board' }));
  P.push(post(0, (RIM.y + 1.7) / 2, -(RIM.z + 2.1), 0.25, RIM.y + 1.7, { color: T.dark, tag: 'support' }));
  P.push(box(0, RIM.y + 1.3, -(RIM.z + 1.55), 0.3, 0.3, 1.0, { color: T.dark, tag: 'support' }));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 2 * PI;
    P.push(ball(rimR * cos(a), RIM.y, -RIM.z + rimR * sin(a), 0.07, { only: 'ball', mat: 'rim', hidden: true, tag: 'rim' }));
  }
  // The corners beside the alcove slope up to the statues, so a loose ball always rolls back into play
  // (a flat corner was a trap: the ball settled behind the pedestal). An inflatable bean on top of each.
  for (const s of [-1, 1]) {
    // (kit ramp() runs from z0 UP to z1 > z0: given the other way round it pitched the block ~155 degrees, its
    // solid ABOVE the slope -- tall blocks with a slot under them that wedged the ball.)
    P.push(ramp(s * 9.95, -(WALL.z + 0.2), 2.6, -(RIM.z - 3), 0, 7.1, { h: 3, color: '#e6c9a0', tag: 'corner' }));
    // (A full metre clear of the end wall: at 0.4 m a ball wedged between statue and wall, up in the air.)
    const top = rampTop(-(RIM.z - 3), 0, -(WALL.z + 0.2), 2.6, -25.0);
    P.push(post(s * 9.9, top + 1.6, -25.0, 1.0, 3.2, { hidden: true, tag: 'statue', color: team === 0 ? TEAMS[0].color : TEAMS[1].color }));
    P.push(ball(s * 9.9, top + 3.2, -25.0, 1.0, { hidden: true }));
  }

  // Bleachers up to a terrace along both touchlines.
  for (const s of [-1, 1]) {
    P.push(rampX(-10.5, s * 10, 0, s * 12, 1.2, 21, { color: T.light, pattern: 'steps', color2: T.main, tag: 'bleacher' }));
    P.push(plat(s * 12.75, 1.2, -10.5, 1.5, 21, { h: 1.4, color: T.walk, tag: 'terrace' }));
  }
  // The S walkway, team-coloured, chevrons toward the hoop it runs at.
  P.push(...walkway([[-5, -2.5], [-5, -7], [5, -11], [5, -15], [-1, -18.5]], 2.4, 0.2, { color: T.walk, pattern: 'chevron', color2: T.main, tag: 'walk' }));
  // Stepped domes near the touchlines.
  for (const s of [-1, 1]) {
    P.push(disc(s * 7.5, 0.3, -10, 2.0, { h: 0.6, color: T.walk, tag: 'dome' }));
    P.push(disc(s * 7.5, 0.6, -10, 1.4, { h: 0.6, color: T.light, tag: 'dome' }));
    P.push(disc(s * 7.5, 0.9, -10, 0.8, { h: 0.6, color: T.main, tag: 'dome' }));
  }
  // Bounce pads along the sides.
  for (const s of [-1, 1]) for (const z of [-5, -17]) P.push(pad(s * 8.2, 0, z, 15.5));
  // One of the two centre discs (its mirror is the other): split in both colours, turning slowly,
  // a bumper puck at its hub.
  P.push(spin(disc(6, 0.2, 0, 2.8, { h: 0.6, color: TEAMS[0].color, color2: TEAMS[1].color, pattern: 'split', tag: 'disc' }), 0.5));
  P.push(post(6, 0.5, 0, 0.7, 0.6, { mat: 'bumper', pow: 9, color: '#3a3550', color2: '#7dfcff', tag: 'puck' }));
  // Hammer Time (the Jan 30 "Hype Surge" update's variant): a rotating hammer in each half, between the
  // centre and the hoop. A hub, an arm sweeping at knee height and a striped head at its end: the head and
  // the outer arm move fast enough to knock you flat (and to bat the ball), the inner arm only pushes. It
  // turns the same way in both halves, so it throws you toward one hoop on one side of it, away on the other.
  if (hammers) {
    const hx = 0, hz = -14, w = 1.1;
    P.push(post(hx, 1.1, hz, 0.55, 2.2, { color: T.dark, tag: 'hammer-hub' }));
    P.push(spin(box(hx + 2.1, 0.95, hz, 3.2, 0.35, 0.35, { mat: 'hazard', color: '#ffffff', color2: T.main, pattern: 'stripes', tag: 'hammer' }), w, hx, hz));
    // (Its bottom at 0.2 m: lower, it cut through the walkway its sweep crosses.)
    P.push(spin(box(hx + 4.0, 0.85, hz, 1.1, 1.3, 1.3, { mat: 'hazard', color: '#ff4f6d', color2: '#ffffff', pattern: 'stripes', tag: 'hammer' }), w, hx, hz));
  }
  return P;
}

/** Turn a pink-half piece into its blue-half mirror: (x, z) -> (-x, -z), half a turn round. */
function mirror(a) {
  const m = { ...a, x: -a.x, z: -a.z, yaw: (a.yaw || 0) + PI };
  if (a.motion?.type === 'spin') m.motion = { ...a.motion, px: -a.motion.px, pz: -a.motion.pz };
  return m;
}
/** The stadium. `rimR` is for the oracles' CONTROL variants only (a rim too small to score through). */
export function stadiumDef({ rimR = RIM.r, hammers = false } = {}) {
  const pink = half(tint[0], 0, rimR, hammers);
  const blue = half(tint[1], 1, rimR, hammers).map(mirror);
  return {
    id: hammers ? 'hammers' : 'stadium',
    name: hammers ? 'Hammer Time' : 'Jam Stadium',
    blurb: hammers ? 'The stadium with a rotating hammer in each half: it launches you toward the hoop, or away' : 'Crown Jam\'s arena: hoops at both ends, pads and walkways between',
    pieces: [...pink, ...blue],
    bounds: WALL,
    pitch: PITCH,
    hoops: [
      { x: 0, y: RIM.y, z: -RIM.z, r: rimR, team: 0 },
      { x: 0, y: RIM.y, z: RIM.z, r: rimR, team: 1 },
    ],
    // Kickoff spots for Pink (z < 0); Blue's are the mirror image. Three abreast just off the centre circle,
    // clear of the walkway and the discs.
    kick: [[-2.5, 0.05, -4.5], [0, 0.05, -5], [2.5, 0.05, -4.5]],
    floor: -6,
    theme: { skyTop: '#5aa9ff', skyHorizon: '#ffd9f2', fog: '#f6e9ff' },
  };
}
