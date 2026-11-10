// Sound: SlipKit's audio (js/vendor/slipkit/1.23.5, vendored with
// `tools/kitcopy.sh . --audio` from SlipStudio). The same calls the game always
// made -- sfx(name, vol), setMuted / isMuted -- plus the music:
//
//   * the MUSIC is composed (kit core/music, style 'party', Party Funk): the
//     title and lobby have their own theme, the stadium two songs that take
//     turns match by match. setIntensity() from the match brings parts in:
//     the later and the closer the score, the more; overtime is everything.
//   * every SOUND is the game's own design (the table below, in SlipKit's
//     format) played through the kit's sfx player: each play is one of 3-5
//     takes, never the same take twice running, plus a small wobble.
//
// Browsers refuse audio before a gesture, so the context starts on the first
// tap or key; until then everything is silent. M mutes (main.js), remembered.
// The music fades in from silence (kit 1.23.5) at a modest default level, and
// the title's / pause pane's Music button turns just the music off.

import { createMixer } from './vendor/slipkit/1.23.5/audio/mixer.js';
import { createMusic } from './vendor/slipkit/1.23.5/audio/music.js';
import { createSfx } from './vendor/slipkit/1.23.5/audio/sfx.js';

const T = (wave, f, to, dur, gain, extra = {}) => ({ t: 'tone', wave, f, ...(to == null ? {} : { to }), dur, gain, attack: 0.005, ...extra });
const N = (filter, f, dur, gain, extra = {}) => ({ t: 'noise', filter, f, dur, gain, q: 1, ...extra });
const arp = (notes, step, wave, gain) => notes.map((f, i) => T(wave, f, null, step * 1.8, gain, { delay: i * step }));

// Tumble Rush's synth sounds, plus the ball's.
const SOUNDS = {
  djump: { group: 'Player', layers: [T('triangle', 420, 880, 0.16, 0.15), N('bandpass', 2400, 0.1, 0.1, { q: 1.2 })] },
  tackle: { group: 'Melee', layers: [N('bandpass', 1100, 0.2, 0.28, { q: 0.8, to: 500 }), T('triangle', 240, 140, 0.14, 0.14)] },
  tackled: { group: 'Melee', cooldown: 0.05, layers: [T('square', 200, 90, 0.22, 0.16), N('lowpass', 900, 0.16, 0.3, { to: 200 })] },
  grab: { group: 'Ball', layers: [N('bandpass', 2000, 0.06, 0.12, { q: 2 })] },
  catch: { group: 'Ball', cooldown: 0.05, layers: [T('sine', 300, 180, 0.09, 0.22), N('lowpass', 1400, 0.07, 0.2)] },
  throw: { group: 'Ball', layers: [N('bandpass', 1800, 0.18, 0.2, { q: 0.7, to: 3600 }), T('triangle', 300, 520, 0.12, 0.08)] },
  pass: { group: 'Ball', layers: [N('bandpass', 1500, 0.14, 0.16, { q: 0.8, to: 2800 })] },
  bounce: { group: 'Ball', cooldown: 0.06, layers: [T('sine', 140, 70, 0.12, 0.34), N('lowpass', 600, 0.06, 0.2)] },
  rim: { group: 'Ball', cooldown: 0.08, layers: [T('square', 520, 500, 0.22, 0.08), T('triangle', 1040, 990, 0.3, 0.07)] },
  swish: { group: 'Ball', layers: [N('highpass', 3000, 0.35, 0.22, { to: 6000 }), T('sine', 880, 1320, 0.25, 0.06, { delay: 0.05 })] },
  dunk: { group: 'Ball', layers: [N('lowpass', 700, 0.3, 0.5, { to: 150 }), T('square', 110, 55, 0.3, 0.2), T('triangle', 660, 990, 0.3, 0.08, { delay: 0.1 })] },
  whistle: { group: 'Match', layers: [T('sine', 2600, 2500, 0.45, 0.14), T('sine', 2610, 2520, 0.45, 0.06)] },
  horn: { group: 'Match', layers: [T('sawtooth', 220, null, 0.6, 0.12), T('sawtooth', 277, null, 0.6, 0.09), T('sawtooth', 330, null, 0.6, 0.07)] },
  call: { group: 'UI', layers: arp([784, 988], 0.05, 'triangle', 0.08) },
  hype: { group: 'Player', layers: [T('sawtooth', 220, 880, 0.35, 0.1), N('bandpass', 1200, 0.3, 0.15, { to: 4000 })] },
  grow: { group: 'Player', layers: [T('square', 110, 55, 0.6, 0.18), T('sine', 220, 110, 0.6, 0.2), N('lowpass', 400, 0.5, 0.3)] },
  boom: { group: 'Melee', cooldown: 0.05, layers: [N('lowpass', 900, 0.6, 0.6, { to: 80 }), T('square', 90, 40, 0.4, 0.2), ...arp([1047, 1319, 1568], 0.04, 'triangle', 0.06)] },
  jump: { group: 'Player', layers: [T('triangle', 330, 620, 0.14, 0.16)] },
  dive: { group: 'Player', layers: [N('bandpass', 900, 0.22, 0.22, { q: 0.8, to: 2600 }), T('triangle', 500, 260, 0.16, 0.1)] },
  boing: { group: 'Ball', cooldown: 0.05, layers: [T('sine', 180, 720, 0.42, 0.32), T('triangle', 360, 1100, 0.3, 0.08, { delay: 0.02 })] },
  thud: { group: 'Player', layers: [N('lowpass', 500, 0.18, 0.45, { to: 120 }), T('sine', 90, 50, 0.14, 0.22)] },
  poof: { group: 'Player', cooldown: 0.05, layers: [N('bandpass', 1600, 0.45, 0.3, { q: 0.6, to: 300 }), T('sine', 600, 140, 0.4, 0.1)] },
  spawn: { group: 'UI', layers: arp([523, 784], 0.06, 'triangle', 0.1) },
  beep: { group: 'Match', layers: [T('square', 660, null, 0.14, 0.13)] },
  go: { group: 'Match', layers: [T('square', 1320, null, 0.4, 0.14), T('square', 990, null, 0.4, 0.08)] },
  win: { group: 'UI', layers: [...arp([392, 523, 659, 784], 0.12, 'square', 0.13), T('square', 1047, null, 0.8, 0.13, { delay: 0.5 }), T('triangle', 1568, null, 0.8, 0.08, { delay: 0.5 })] },
  crown: { group: 'UI', layers: arp([1047, 1319, 1568, 2093], 0.07, 'triangle', 0.14) },
  buy: { group: 'UI', layers: arp([660, 880, 1320], 0.06, 'square', 0.1) },
  select: { group: 'UI', layers: [T('triangle', 740, null, 0.05, 0.1)] },
  error: { group: 'UI', layers: [T('square', 220, null, 0.2, 0.09)] },
};

// The songs (audition any of them in SlipStudio's Sound tab, studio.slippylabs.com/?tab=sound, Party Funk,
// same seed). Not Tumble Rush's or Star Scramble's seeds: Bean Jam has its own.
export const TITLE_SEED = 41;
export const ARENA_SEEDS = {
  stadium: [44, 47],
  hammers: [51, 56],
};
/** The song for match `n` in an arena: its two take turns. */
export const arenaSeed = (arena, n = 1) => { const s = ARENA_SEEDS[arena] || ARENA_SEEDS.stadium; return s[Math.abs(n | 0) % s.length]; };

const mixer = createMixer({ storageKey: 'jam.audio' });
const music = createMusic({ mixer });
const player = createSfx({ mixer, theme: 'cartoon', volume: 0.7, storageKey: 'jam.sfxmuted' }).defineAll(SOUNDS);

let wanted = null, paused = false;
function startWanted() {
  if (wanted === null || !mixer.ready) return;
  music.play('party', wanted.seed, { intensity: wanted.intensity, fade: 1.4 });
}
function unlock() {
  const first = !mixer.ready;
  if (mixer.unlock() && first) { player.unlock(); startWanted(); } else player.unlock();
}
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, unlock, { passive: true, capture: true });

export function setMuted(m) { mixer.setMuted(m); }
export const isMuted = () => mixer.muted;
/** Music on/off (effects keep playing), remembered. */
export const setMusicOn = (on) => mixer.setMusicOn(on);
export const isMusicOn = () => mixer.musicOn;
/** 'music' | 'sfx' | 'master', 0..1, remembered. */
export const setVolume = (bus, v) => mixer.setVolume(bus, v);
export const getVolume = (bus) => mixer.volumes[bus];

/** Play an effect by name, at `vol` (0..1) of its usual loudness. Silent until the first gesture. */
// Captions (the shared accessibility panel, 2026-11-10): the sounds that carry information, said in
// words when the player has captions on -- before the sound, so they show even with the sound off.
// UI clicks get none. window.SlippyA11y is slippylabs.com/a11y/a11y.js, loaded by ui/gamenav.js.
const CAPTIONS = {
  beep: 'Countdown',
  go: 'Jam!',
  whistle: 'Whistle',
  horn: 'Horn',
  swish: 'Basket!',
  call: 'Teammate calls for the ball',
  tackled: 'You were tackled',
  boom: 'Explosion',
  crown: 'Crown won!',
};

export function sfx(name, vol = 1) {
  const cap = CAPTIONS[name];
  if (cap && typeof window !== 'undefined' && window.SlippyA11y && window.SlippyA11y.cue) window.SlippyA11y.cue(cap);
  if (!mixer.ready || !player.has(name) || vol <= 0.02) return;
  try { player.play(name, { gain: Math.min(1, vol) }); } catch { /* a closed context: nothing to do */ }
}

/** The title / lobby theme (arena null), or match `n`'s song in `arena`. A song already playing carries on. */
export function song(arena = null, n = 1, intensity = 0.3) {
  const seed = arena ? arenaSeed(arena, n) : TITLE_SEED;
  if (wanted && wanted.seed === seed) return;
  wanted = { seed, intensity };
  startWanted();
}
export function setIntensity(x, tau = 0.8) { if (mixer.ready) music.setIntensity(x, tau); }
/** 'win' | 'lose' | 'levelup' | 'boss' | 'start', in the song's key, the song ducked under it. */
export function stinger(kind, duck = 0.7) { if (mixer.ready) music.stinger(kind, { duck }); }
/** The pause pane over the match: the music heard through a wall. */
export function setPaused(p) { if (!!p !== paused) { paused = !!p; mixer.muffle(paused ? 0.7 : 0, 0.15); } }

/** For tests: the kit objects and the song table. */
export const kit = { mixer, music, sfx: player, song, ARENA_SEEDS, TITLE_SEED };
