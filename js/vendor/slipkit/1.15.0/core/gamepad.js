// Gamepads, reduced to one input frame -- and the whole thing testable.
//
// Pure: no navigator, no DOM, no timers. `update()` takes the array
// navigator.getGamepads() hands back (or anything shaped like it), so a node
// oracle can drive a synthetic pad through a whole session. The browser half of
// controller support is then two lines in the game:
//
//     const pad = createPadReader();
//     pad.update(navigator.getGamepads ? navigator.getGamepads() : [], t);
//
// WHY THIS IS IN THE KIT rather than in one game: every 3D game on the estate
// wants the same four things, and each of them is a bug if it is written again
// from scratch --
//
//   1. A RADIAL deadzone, rescaled. Testing each axis on its own leaves a
//      SQUARE dead region, so a stick pushed diagonally reads 1.41 long and a
//      diagonal is faster than a cardinal; and without the rescale, the value
//      jumps from 0 to the deadzone the instant the stick leaves it.
//   2. Buttons as COUNTERS, not edge flags. A press read as `pressed && !was`
//      is silently lost whenever the sample rate misses a frame -- which on a
//      60Hz sim clock and a 250Hz pad is often. Counters can be sampled at any
//      rate and acted on exactly once. (Skate Park's keyboard already works
//      this way; this is the same rule for pads.)
//   3. Picking the RIGHT pad. getGamepads() is a sparse slot array: slot 0 is
//      frequently null, or an idle wheel/flight stick that will never move
//      while the actual controller sits in slot 1. `pads[0]` is a bug.
//   4. A stick THROW as a gesture, with hysteresis, for games that flick a
//      stick to do something (Skate Park's tricks). Re-arming needs the stick
//      to come back to centre, or one throw fires every frame it is held.
//
// Conventions: y is UP-POSITIVE here. Raw gamepad axes are y-DOWN, and the
// reader flips them once, at the edge, so nothing downstream has to remember.

/** Standard-mapping button indices. https://w3c.github.io/gamepad/#remapping */
export const BTN = {
  A: 0, B: 1, X: 2, Y: 3,
  LB: 4, RB: 5, LT: 6, RT: 7,
  SELECT: 8, START: 9,
  L3: 10, R3: 11,
  DUP: 12, DDOWN: 13, DLEFT: 14, DRIGHT: 15,
  HOME: 16,
};

/** Standard-mapping axis indices. */
export const AXIS = { LX: 0, LY: 1, RX: 2, RY: 3 };

/** Xbox-style labels, for a controls overlay. */
export const BTN_LABEL = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start',
  'L-stick', 'R-stick', 'D-up', 'D-down', 'D-left', 'D-right', 'Guide',
];

export const N_BUTTONS = 17;

/**
 * Radial deadzone with rescale.
 *
 * Returns { x, y, mag }: the direction preserved, the magnitude remapped from
 * [dz, 1] onto [0, 1], and clamped to the unit disc so a diagonal can never be
 * longer than a cardinal.
 */
export function deadzone2(x, y, dz = 0.18) {
  const mag = Math.hypot(x, y);
  if (!(mag > dz)) return { x: 0, y: 0, mag: 0 };
  const scaled = Math.min(1, (mag - dz) / (1 - dz));
  const k = scaled / mag;
  return { x: x * k, y: y * k, mag: scaled };
}

/** The same rescale for one axis (a trigger, or a single-axis control). */
export function deadzone1(v, dz = 0.18) {
  const a = Math.abs(v);
  if (!(a > dz)) return 0;
  return Math.sign(v) * Math.min(1, (a - dz) / (1 - dz));
}

/**
 * The compass octant a stick is pointing at: 1 = N (up), 2 = NE, ... 8 = NW,
 * clockwise, and 0 for "nowhere". Matches the eight-way flick grammar Skate
 * Park's trick table is written in.
 *
 * y is UP-POSITIVE. `min` is how far the stick has to be from centre to count.
 */
export function stickOctant(x, y, min = 0.6) {
  if (Math.hypot(x, y) < min) return 0;
  // atan2(x, y) is 0 at north and grows clockwise, which is the compass.
  const a = Math.atan2(x, y);
  const step = Math.round(a / (Math.PI / 4));      // -4..4, 0 = N
  return ((step + 8) % 8) + 1;
}

/** One button's live state. `downSeq`/`upSeq` are the counters. */
function newButton() {
  return { pressed: false, value: 0, downSeq: 0, upSeq: 0, downAt: -1e9, heldFor: 0 };
}

/** Read buttons[i] whether it is a GamepadButton or a bare number. */
function buttonValue(b) {
  if (b == null) return 0;
  if (typeof b === 'number') return b;
  if (typeof b.value === 'number' && (b.value > 0 || !b.pressed)) return b.value;
  return b.pressed ? 1 : 0;
}

function buttonPressed(b, threshold) {
  if (b == null) return false;
  if (typeof b === 'number') return b >= threshold;
  return typeof b.pressed === 'boolean' ? b.pressed : buttonValue(b) >= threshold;
}

/** Is anything on this pad away from rest? Used to pick the live pad. */
export function padActive(raw, dz = 0.18, threshold = 0.4) {
  if (!raw) return false;
  const axes = raw.axes || [];
  for (let i = 0; i < axes.length; i++) if (Math.abs(axes[i] || 0) > Math.max(dz, 0.3)) return true;
  const btns = raw.buttons || [];
  for (let i = 0; i < btns.length; i++) if (buttonPressed(btns[i], threshold)) return true;
  return false;
}

/**
 * Choose which pad to listen to.
 *
 * Sticky: once a pad is chosen it keeps the frame until it disconnects or a
 * DIFFERENT pad is actively moved. Anything less ends up reading a wheel, a
 * dance mat or an empty slot, because `getGamepads()[0]` is whatever the
 * browser put in slot 0 -- often null, often not the thing in your hands.
 */
export function pickPad(raw, currentIndex = -1, dz = 0.18) {
  const list = raw || [];
  const connected = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p && p.connected !== false && p.axes) connected.push({ i, p });
  }
  if (!connected.length) return -1;
  const held = connected.find((c) => c.i === currentIndex);
  const moved = connected.find((c) => padActive(c.p, dz));
  if (held && (!moved || moved.i === currentIndex)) return currentIndex;
  if (moved) return moved.i;
  return held ? currentIndex : connected[0].i;
}

/**
 * The reader. Holds the counters between frames; `update` is the only mutation.
 *
 *   dz        radial deadzone for both sticks
 *   throwMin  how far the right stick must go to throw a flick
 *   throwBack how far back toward centre it must come to re-arm one
 */
export function createPadReader({ dz = 0.18, threshold = 0.4, throwMin = 0.62, throwBack = 0.36 } = {}) {
  const pad = {
    connected: false,
    index: -1,
    id: '',
    mapping: '',
    standard: false,
    connectSeq: 0,             // bumps whenever a different pad takes over
    lx: 0, ly: 0, lmag: 0,
    rx: 0, ry: 0, rmag: 0,
    dx: 0, dy: 0,              // d-pad, as an axis pair
    lt: 0, rt: 0,              // analog triggers
    buttons: Array.from({ length: N_BUTTONS }, newButton),
    flickDir: 0,               // 1..8 compass, latched
    flickSeq: 0,               // counter: bumps once per throw
    anyInput: false,
    /** Is button i held down right now? */
    down(i) { const b = this.buttons[i]; return !!b && b.pressed; },
    /** How long button i has been held, in seconds (0 if up). */
    heldFor(i) { const b = this.buttons[i]; return b ? b.heldFor : 0; },
  };

  let armed = true;            // the flick stick has returned to centre

  function update(rawPads, t = 0) {
    const idx = pickPad(rawPads, pad.index, dz);
    const raw = idx >= 0 ? rawPads[idx] : null;

    if (idx !== pad.index) {
      pad.index = idx;
      if (idx >= 0) pad.connectSeq += 1;
    }

    if (!raw) {
      // Unplugged mid-game. Everything goes to rest, and every held button
      // releases properly -- a button left "pressed" in the state after the pad
      // vanished is a stuck input the player cannot clear.
      if (pad.connected) {
        for (const b of pad.buttons) {
          if (b.pressed) { b.pressed = false; b.upSeq += 1; }
          b.value = 0; b.heldFor = 0;
        }
      }
      pad.connected = false;
      pad.id = ''; pad.mapping = ''; pad.standard = false;
      pad.lx = pad.ly = pad.lmag = pad.rx = pad.ry = pad.rmag = 0;
      pad.dx = pad.dy = pad.lt = pad.rt = 0;
      pad.anyInput = false;
      armed = true;
      return pad;
    }

    pad.connected = true;
    pad.id = raw.id || '';
    pad.mapping = raw.mapping || '';
    // A pad the browser could not remap reports mapping ''. Its axes and
    // buttons are then in whatever order its firmware chose, so the sticks are
    // usually still 0..3 but the face buttons may be anywhere. Games should say
    // so rather than pretend the bindings are right.
    pad.standard = raw.mapping === 'standard';

    const axes = raw.axes || [];
    const l = deadzone2(axes[AXIS.LX] || 0, -(axes[AXIS.LY] || 0), dz);
    const r = deadzone2(axes[AXIS.RX] || 0, -(axes[AXIS.RY] || 0), dz);
    pad.lx = l.x; pad.ly = l.y; pad.lmag = l.mag;
    pad.rx = r.x; pad.ry = r.y; pad.rmag = r.mag;

    const btns = raw.buttons || [];
    for (let i = 0; i < N_BUTTONS; i++) {
      const b = pad.buttons[i];
      const was = b.pressed;
      const now = buttonPressed(btns[i], threshold);
      b.value = buttonValue(btns[i]);
      b.pressed = now;
      if (now && !was) { b.downSeq += 1; b.downAt = t; b.heldFor = 0; }
      else if (!now && was) { b.upSeq += 1; b.heldFor = 0; }
      else if (now) b.heldFor = Math.max(0, t - b.downAt);
    }

    pad.lt = pad.buttons[BTN.LT].value;
    pad.rt = pad.buttons[BTN.RT].value;
    pad.dx = (pad.buttons[BTN.DRIGHT].pressed ? 1 : 0) - (pad.buttons[BTN.DLEFT].pressed ? 1 : 0);
    pad.dy = (pad.buttons[BTN.DUP].pressed ? 1 : 0) - (pad.buttons[BTN.DDOWN].pressed ? 1 : 0);

    // The flick. Latched on the throw and FROZEN until the stick comes back:
    // a direction that keeps updating while the stick is held is the bug that
    // ate Skate Park's tricks once already (something recomputed after the
    // gesture had been latched, and silently won).
    const mag = Math.hypot(pad.rx, pad.ry);
    if (armed && mag >= throwMin) {
      const dir = stickOctant(pad.rx, pad.ry, throwMin);
      if (dir) { pad.flickDir = dir; pad.flickSeq += 1; armed = false; }
    } else if (!armed && mag <= throwBack) {
      armed = true;
    }

    pad.anyInput = pad.lmag > 0 || pad.rmag > 0 || pad.dx !== 0 || pad.dy !== 0
      || pad.buttons.some((b) => b.pressed);
    return pad;
  }

  return { pad, update, get armed() { return armed; } };
}
