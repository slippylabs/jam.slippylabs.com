// The things an NPC does standing (or sitting) still: wave, talk, sit, work,
// cheer, point and look around. Pure keyframes on the character skeleton, the
// same tracks walk and run use, so a game plays them by name.
//
// The feet are the contract: every clip but `sit` leaves the legs and the hips
// exactly where the rest pose put them, so a standing NPC never slides
// (tools/character.mjs measures it). `sit` lowers the hips until the thighs are
// level and the shins upright, and says where the seat must be: `clip.seatY`
// is the height of the underside of the thighs, so a game puts the character
// on a chair whose seat is that high -- and `clip.seatZ` how far forward of the
// hips the knees reach (the front edge of that seat).

import { qaxis, qmul } from '../vec.js';
import { keyer } from './rig.js';

const QX = (a) => qaxis([1, 0, 0], a), QY = (a) => qaxis([0, 1, 0], a), QZ = (a) => qaxis([0, 0, 1], a);
const ID = [0, 0, 0, 1];
const TAU = Math.PI * 2;

export const ACTION_CLIPS = ['wave', 'talk', 'sit', 'work', 'cheer', 'point', 'lookAround'];

/** A looping clip from a function of phase (0..1) that sets each bone's rotation. */
function loopClip(name, sk, duration, keys, pose, hipsAt = () => sk.hipsY) {
  const times = [], hips = [], K = keyer();
  for (let k = 0; k <= keys; k++) {
    // The last key IS the first: phase 1 is computed as phase 0, so the loop closes exactly.
    const ph = k === keys ? 0 : k / keys;
    times.push((k / keys) * duration);
    hips.push(0, hipsAt(ph), 0);
    pose(ph, K.put);
  }
  return { name, duration, loop: true, speed: 0, tracks: [{ bone: 'hips', path: 'position', times, values: hips }, ...K.tracks(times)] };
}

/** Arms at the sides, a little out, as the idle clip holds them. */
const restArm = (put, s, sx, sway = 0) => { put(`upperArm.${s}`, qmul(QZ(sx * 0.07), QX(0.03 * sway))); put(`lowerArm.${s}`, QX(-0.12)); };

export function actionClips(sk) {
  const H = sk.H;
  const wave = loopClip('wave', sk, 1.6, 24, (ph, put) => {
    const s = Math.sin(TAU * ph);
    put('head', QZ(0.08));
    put('chest', QZ(-0.04));
    // Right arm up and out (-Z lifts the right arm away from the body), forearm waving.
    put('upperArm.R', QZ(-2.55));
    put('lowerArm.R', QZ(-0.35 + 0.45 * s));
    put('hand.R', ID);
    restArm(put, 'L', 1, s);
  });
  const talk = loopClip('talk', sk, 2.4, 24, (ph, put) => {
    const s = Math.sin(TAU * ph), s2 = Math.sin(TAU * ph * 2);
    put('head', qmul(QX(0.05 * s2), QY(0.12 * s)));
    put('chest', QY(0.06 * s));
    for (const [side, sx, off] of [['L', 1, 0], ['R', -1, 0.5]]) {
      const g = Math.sin(TAU * (ph + off));
      put(`upperArm.${side}`, qmul(QZ(sx * 0.12), QX(-0.25 - 0.12 * g)));
      put(`lowerArm.${side}`, QX(-1.05 - 0.35 * g));
      put(`hand.${side}`, QZ(sx * 0.3 * g));
    }
  });
  // Sit: thighs level (-90 degrees about X swings a hanging leg forward), shins upright.
  const sitHips = sk.ankleH + sk.shin + sk.hipDrop;
  const sit = loopClip('sit', sk, 3, 12, (ph, put) => {
    const s = Math.sin(TAU * ph);
    put('spine', QX(0.04 + 0.02 * s));
    put('head', QX(0.03 * s));
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      put(`upperLeg.${side}`, QX(-Math.PI / 2));
      put(`lowerLeg.${side}`, QX(Math.PI / 2));
      put(`foot.${side}`, ID);
      // Hands resting on the thighs.
      put(`upperArm.${side}`, qmul(QZ(sx * 0.1), QX(-0.4)));
      put(`lowerArm.${side}`, QX(-0.85));
    }
  }, () => sitHips);
  const legBox = 0.05 * H * (sk.build || 1);
  sit.seatY = sitHips - sk.hipDrop - legBox;
  sit.seatZ = sk.thigh;
  const work = loopClip('work', sk, 1.3, 26, (ph, put) => {
    // Raise slowly, strike fast: the swing is eased, not a sine.
    const up = ph < 0.6 ? ph / 0.6 : 1 - (ph - 0.6) / 0.4;
    const e = up * up * (3 - 2 * up);
    put('spine', QX(0.32 * (1 - e)));
    put('head', QX(-0.1 * e));
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      put(`upperArm.${side}`, qmul(QZ(-sx * 0.12), QX(-0.6 - 1.9 * e)));
      put(`lowerArm.${side}`, QX(-0.25 - 0.35 * e));
      put(`hand.${side}`, ID);
    }
  });
  const cheer = loopClip('cheer', sk, 1.0, 20, (ph, put) => {
    const s = Math.sin(TAU * ph);
    put('head', QX(-0.18));
    put('chest', QX(-0.06));
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      put(`upperArm.${side}`, QZ(sx * (2.65 + 0.18 * s)));
      put(`lowerArm.${side}`, QZ(sx * (0.15 + 0.15 * s)));
      put(`hand.${side}`, ID);
    }
  });
  const point = loopClip('point', sk, 2.5, 12, (ph, put) => {
    const s = Math.sin(TAU * ph);
    put('head', qmul(QY(-0.18), QX(0.02 * s)));
    put('chest', QY(-0.1));
    put('upperArm.R', qmul(QZ(-0.12), QX(-1.45 + 0.03 * s)));
    put('lowerArm.R', QX(-0.08));
    put('hand.R', ID);
    restArm(put, 'L', 1, s);
  });
  const lookAround = loopClip('lookAround', sk, 4.8, 24, (ph, put) => {
    const s = Math.sin(TAU * ph);
    put('neck', QY(0.35 * s));
    put('head', qmul(QY(0.45 * s), QX(-0.06 * Math.abs(s))));
    put('chest', QY(0.12 * s));
    restArm(put, 'L', 1, s); restArm(put, 'R', -1, s);
  });
  return [wave, talk, sit, work, cheer, point, lookAround];
}

/**
 * An elderly stoop, put on top of every clip: the spine pitches forward and the
 * neck lifts the head back up to look ahead. A no-op at 0, so a character that
 * never asked for it is the same character, keyframe for keyframe.
 */
export function stoopClips(clips, stoop) {
  if (!(stoop > 0)) return clips;
  const bend = QX(0.42 * stoop), lift = QX(-0.3 * stoop);
  return clips.map((c) => {
    const tracks = c.tracks.map((t) => ({ ...t, values: t.values.slice() }));
    for (const [bone, q] of [['spine', bend], ['neck', lift]]) {
      let tr = tracks.find((t) => t.bone === bone && t.path === 'rotation');
      if (!tr) {
        const times = tracks[0].times;
        tr = { bone, path: 'rotation', times, values: times.flatMap(() => ID) };
        tracks.push(tr);
      }
      for (let i = 0; i < tr.values.length; i += 4) tr.values.splice(i, 4, ...qmul(q, tr.values.slice(i, i + 4)));
    }
    return { ...c, tracks };
  });
}
