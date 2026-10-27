// Every way to play, merged: keyboard + mouse, a gamepad (SlipKit's reader),
// and on-screen controls for touch.
//
//   const input = createInput(root, canvas);
//   input.sample()     -> { x, y, b }   stick (x right, y forward, camera-relative) + button bits; clears latches
//   input.look()       -> { yaw, pitch } camera turn since the last call (radians)
//   input.onPress(fn)  fn('jump' | 'act' | 'pass' | 'tackle' | 'dodge' | 'hype' | 'cam' | 'menu') on any new press; from a
//                      gamepad also 'pad-a' | 'pad-b' | 'up' | 'down' | 'left' | 'right' (menu navigation)
//   input.setTouch(on) show or hide the on-screen controls
//
//   Jump / double jump   Space, Z          pad A        Jump
//   Grab / hold to shoot left click, J     pad X or RT  Shoot (hold)
//   Pass / "pass to me!" right click, K    pad Y or RB  Pass
//   Tackle               F, L              pad B        Tackle
//   Air dodge            Shift, Ctrl       pad LB       Dodge
//   Hype ability         R                 pad LT       Hype (rainbow when full)
//   Ball Cam             V, C              pad R3       Cam
//   Emotes 1-4           1, 2, 3, 4        d-pad        Emote (then pick one)
//
// A press is LATCHED until it has been sampled once, so a tap shorter than a
// 30 Hz tick is never lost between samples. Shooting needs the HOLD: ACT is
// down for as long as the button is.

import { createPadReader, BTN as PAD } from './vendor/slipkit/1.15.0/core/gamepad.js';
import { BTN } from './shared/rules.js';

const KEYS = {
  jump: ['Space', 'KeyZ'],
  act: ['KeyJ'],
  pass: ['KeyK'],
  tackle: ['KeyF', 'KeyL'],
  dodge: ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'],
  hype: ['KeyR'],
  cam: ['KeyV', 'KeyC'],
};
const GAME = ['jump', 'act', 'pass', 'tackle', 'dodge', 'hype'];
const BIT = { jump: BTN.JUMP, act: BTN.ACT, pass: BTN.PASS, tackle: BTN.TACKLE, dodge: BTN.DODGE, hype: BTN.ABILITY };

export function createInput(root, canvas) {
  const keys = new Set();
  const latch = { jump: false, act: false, pass: false, tackle: false, dodge: false, hype: false };
  const mouse = { act: false, pass: false };
  const touch = { x: 0, y: 0, id: null, lookId: null, lx: 0, ly: 0, jump: false, act: false, pass: false, tackle: false, dodge: false, hype: false };
  const look = { yaw: 0, pitch: 0 };
  // createPadReader() returns { pad, update }: the live state is its .pad.
  const padReader = createPadReader();
  const pad = padReader.pad;
  const listeners = [];
  const press = (k) => { for (const fn of listeners) fn(k); };
  const MOVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName);
  const playing = () => root.dataset.playing === '1';
  addEventListener('keydown', (e) => {
    if (typing(e)) return;
    if (e.code === 'Space' && e.target?.closest?.('button, a, summary')) return;
    const which = Object.keys(KEYS).find((k) => KEYS[k].includes(e.code));
    if ((which && playing()) || e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (keys.has(e.code)) return;
    keys.add(e.code);
    if (which) { if (latch[which] !== undefined) latch[which] = true; press(which); }
    if (e.code === 'Escape' || e.code === 'Tab') press('menu');
    const em = /^Digit([1-4])$/.exec(e.code);
    if (em && playing()) press(`emote${em[1]}`);
  });
  addEventListener('keyup', (e) => { keys.delete(e.code); });
  addEventListener('blur', () => { keys.clear(); mouse.act = mouse.pass = false; });

  // ---- mouse: the first click captures the pointer (and does nothing else); then left = grab/shoot, right = pass
  let dragging = false;
  const MOUSE = 0.0042;
  const locked = () => document.pointerLockElement === canvas;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (playing() && locked()) {
      if (e.button === 0) { mouse.act = true; latch.act = true; press('act'); }
      if (e.button === 2) { mouse.pass = true; latch.pass = true; press('pass'); }
      return;
    }
    if (e.button !== 0) return;
    dragging = true;
    if (playing() && !matchMedia('(pointer: coarse)').matches) canvas.requestPointerLock?.()?.catch?.(() => {});
  });
  addEventListener('mouseup', (e) => {
    dragging = false;
    if (e.button === 0) mouse.act = false;
    if (e.button === 2) mouse.pass = false;
  });
  addEventListener('mousemove', (e) => {
    if (locked() || dragging) { look.yaw -= e.movementX * MOUSE; look.pitch += e.movementY * MOUSE; }
  });
  document.addEventListener('pointerlockchange', () => { if (!locked()) mouse.act = mouse.pass = false; });

  // ---- the on-screen controls: a stick on the left, buttons on the right, drag anywhere else to look
  const ui = document.createElement('div');
  ui.className = 'touch';
  ui.hidden = true;
  ui.innerHTML = '<div class="stick" data-k="stick"><div class="nub"></div></div>'
    + '<button class="tb tb-cam" type="button" data-k="cam" aria-label="Ball Cam">Cam</button>'
    + '<button class="tb tb-hype" type="button" data-k="hype" aria-label="Hype ability">Hype</button>'
    + '<button class="tb tb-emote" type="button" data-k="emote" aria-label="Emote">\u{1F600}</button>'
    + '<div class="emotes">' + ['\u{1F3C0}', '\u{1F389}', '\u{270B}', '\u{1F4AA}'].map((ic, i) => `<button class="tb tb-e" type="button" data-e="${i + 1}" aria-label="Emote ${i + 1}">${ic}</button>`).join('') + '</div>'
    + '<button class="tb tb-dodge" type="button" data-k="dodge">Dodge</button>'
    + '<button class="tb tb-tackle" type="button" data-k="tackle">Tackle</button>'
    + '<button class="tb tb-pass" type="button" data-k="pass">Pass</button>'
    + '<button class="tb tb-act" type="button" data-k="act">Shoot</button>'
    + '<button class="tb tb-jump" type="button" data-k="jump">Jump</button>';
  root.appendChild(ui);
  const stick = ui.querySelector('.stick'), nub = ui.querySelector('.nub');
  const moveStick = (e) => {
    const r = stick.getBoundingClientRect();
    const R = r.width / 2;
    let dx = (e.clientX - (r.left + R)) / R, dy = (e.clientY - (r.top + R)) / R;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    touch.x = Math.abs(dx) < 0.12 ? 0 : dx; touch.y = Math.abs(dy) < 0.12 ? 0 : -dy;
    nub.style.transform = `translate(${dx * R * 0.6}px, ${dy * R * 0.6}px)`;
  };
  stick.addEventListener('pointerdown', (e) => { touch.id = e.pointerId; stick.setPointerCapture(e.pointerId); moveStick(e); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === touch.id) moveStick(e); });
  const endStick = (e) => { if (e.pointerId !== touch.id) return; touch.id = null; touch.x = touch.y = 0; nub.style.transform = ''; };
  stick.addEventListener('pointerup', endStick);
  stick.addEventListener('pointercancel', endStick);
  // The Emote button opens four choices for a few seconds; picking one plays it.
  let emoClose = 0;
  for (const b of ui.querySelectorAll('.tb-e')) b.addEventListener('pointerdown', (e) => { e.preventDefault(); press(`emote${b.dataset.e}`); ui.classList.remove('emo-open'); });
  ui.querySelector('.tb-emote').addEventListener('pointerdown', (e) => {
    e.preventDefault(); ui.classList.toggle('emo-open'); clearTimeout(emoClose); emoClose = setTimeout(() => ui.classList.remove('emo-open'), 3000);
  });
  for (const b of ui.querySelectorAll('.tb:not(.tb-e):not(.tb-emote)')) {
    const k = b.dataset.k;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); if (k !== 'cam') { touch[k] = true; latch[k] = true; } b.classList.add('on'); press(k); });
    const up = () => { if (k !== 'cam') touch[k] = false; b.classList.remove('on'); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  }
  canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && touch.lookId === null) { touch.lookId = e.pointerId; touch.lx = e.clientX; touch.ly = e.clientY; } });
  addEventListener('pointermove', (e) => {
    if (e.pointerId !== touch.lookId) return;
    look.yaw -= (e.clientX - touch.lx) * 0.008; look.pitch += (e.clientY - touch.ly) * 0.006;
    touch.lx = e.clientX; touch.ly = e.clientY;
  });
  const endLook = (e) => { if (e.pointerId === touch.lookId) touch.lookId = null; };
  addEventListener('pointerup', endLook); addEventListener('pointercancel', endLook);

  // ---- the gamepad
  const padSeen = {};
  let padLook = { x: 0, y: 0 };
  let stickDir = '';
  function pollPad() {
    const raw = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    padReader.update(raw, performance.now() / 1000);
    if (!pad.connected) return null;
    const B = pad.buttons;
    const st = pad.ly > 0.6 ? 'up' : pad.ly < -0.6 ? 'down' : pad.lx > 0.6 ? 'right' : pad.lx < -0.6 ? 'left' : '';
    if (Math.hypot(pad.lx, pad.ly) < 0.35) stickDir = '';
    else if (st && !stickDir) { stickDir = st; press(st); }      // one step per push: back to centre re-arms it
    const map = [['jump', B[PAD.A]], ['act', B[PAD.X]], ['act2', B[PAD.RT]], ['pass', B[PAD.Y]], ['pass2', B[PAD.RB]],
      ['tackle', B[PAD.B]], ['dodge', B[PAD.LB]], ['hype', B[PAD.LT]], ['cam', B[PAD.R3]], ['menu', B[PAD.START]],
      ['up', B[PAD.DUP]], ['down', B[PAD.DDOWN]], ['left', B[PAD.DLEFT]], ['right', B[PAD.DRIGHT]]];
    for (const [k, b] of map) {
      if (!b) continue;
      if (padSeen[k] === undefined) padSeen[k] = b.downSeq;
      else if (b.downSeq > padSeen[k]) {
        padSeen[k] = b.downSeq;
        const kk = k.replace(/2$/, '');
        if (latch[kk] !== undefined) latch[kk] = true;
        press(kk);
        if (k === 'jump') press('pad-a');
        // The d-pad also says it was the d-pad: in play it emotes (a pushed stick only moves the menus' focus).
        if (k === 'up' || k === 'down' || k === 'left' || k === 'right') press(`dpad-${k}`);
        if (k === 'tackle') press('pad-b');
      }
    }
    padLook = { x: pad.rx, y: pad.ry };
    const x = pad.lx, y = pad.ly;            // (the d-pad emotes in play, so only the stick moves)
    const held = (b) => !!b?.pressed;
    return { x, y, jump: held(B[PAD.A]), act: held(B[PAD.X]) || held(B[PAD.RT]), pass: held(B[PAD.Y]) || held(B[PAD.RB]), tackle: held(B[PAD.B]), dodge: held(B[PAD.LB]), hype: held(B[PAD.LT]) };
  }
  setInterval(() => { if (document.visibilityState === 'visible') pollPad(); }, 33);

  function sample() {
    let x = 0, y = 0;
    const k = (c) => keys.has(c);
    if (k('KeyA') || k('ArrowLeft')) x -= 1;
    if (k('KeyD') || k('ArrowRight')) x += 1;
    if (k('KeyW') || k('ArrowUp')) y += 1;
    if (k('KeyS') || k('ArrowDown')) y -= 1;
    const held = {};
    for (const g of GAME) held[g] = KEYS[g].some(k) || touch[g] || latch[g];
    held.act ||= mouse.act; held.pass ||= mouse.pass;
    const p = pollPad();
    if (p) { if (Math.hypot(p.x, p.y) > Math.hypot(x, y)) { x = p.x; y = p.y; } for (const g of GAME) held[g] ||= p[g]; }
    if (touch.x || touch.y) { x = touch.x; y = touch.y; }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    let b = 0;
    for (const g of GAME) if (held[g]) b |= BIT[g];
    for (const g of GAME) latch[g] = false;
    return { x, y, b };
  }

  let lastLook = performance.now();
  function takeLook() {
    const now = performance.now(), dt = Math.min(0.1, (now - lastLook) / 1000);
    lastLook = now;
    let yaw = look.yaw, pitch = look.pitch;
    look.yaw = look.pitch = 0;
    if (keys.has('KeyQ')) yaw += 2.4 * dt;
    if (keys.has('KeyE')) yaw -= 2.4 * dt;
    yaw -= padLook.x * 3.0 * dt; pitch -= padLook.y * 1.8 * dt;
    return { yaw, pitch };
  }

  return {
    sample, look: takeLook,
    onPress(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
    setTouch(on) { ui.hidden = !on; },
    /** The touch buttons that only make sense now: Dodge in the air after a double jump. */
    setContext({ dodge = false, carrying = false, hype = 0, ability = '', surge = false } = {}) {
      ui.classList.toggle('can-dodge', dodge);
      ui.classList.toggle('surging', surge);
      ui.classList.toggle('hype-ready', hype >= 1);
      ui.style.setProperty('--hype', String(Math.max(0, Math.min(1, hype))));
      const hb = ui.querySelector('.tb-hype');
      if (ability && hb.textContent !== ability) hb.textContent = ability;
      ui.querySelector('.tb-act').textContent = carrying ? 'Shoot' : 'Grab';
      ui.querySelector('.tb-pass').textContent = carrying ? 'Pass' : 'Call';
    },
    get touchShown() { return !ui.hidden; },
    get moving() { return MOVE.some((c) => keys.has(c)); },
    get padConnected() { return pad.connected; },
  };
}

/** A touch-first device, for deciding whether to show the on-screen controls. */
export const isTouch = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
