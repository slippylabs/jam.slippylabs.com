// Crowns and the locker, in the browser: who you are (an account, or this
// browser's guest), how many crowns you hold, and the locker screen where you
// try things on, buy them and wear them. Every change goes through the
// server's /api (server/server.mjs); the page never decides what you own.
//
//   const lk = createLocker({ color: () => '#ff5fa2', onLook: () => conn.send('look') })
//   await lk.ready          /api/me answered (or gave up): the guest cookie exists before a socket opens
//   lk.me                   { signedIn, guest, name, crowns, wins, owned, equipped, guestOffer, catalog }
//   lk.open() / lk.close() / lk.gained(d)

import { THREE } from './view/stage.js';
import { makeBean } from './view/beans.js';
import { ITEMS, ITEM, SLOTS, SLOT_NAMES, EMPTY_LOOK, cleanLook } from './shared/cosmetics.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const LOGIN = 'https://admin.slippylabs.com/login';

async function call(path, body) {
  const r = await fetch(path, body === undefined ? { credentials: 'same-origin' } : {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  let j = {};
  try { j = await r.json(); } catch { /* */ }
  if (!r.ok) throw new Error(j.error || `The server said ${r.status}`);
  return j;
}

export function createLocker({ color = () => '#ff5fa2', onLook = () => {}, onClose = () => {} } = {}) {
  const lk = { me: { signedIn: false, guest: false, crowns: 0, wins: 0, owned: [], equipped: { ...EMPTY_LOOK }, offline: true }, ready: null };
  let slot = 'hat', sel = null, preview = null, raf = 0, armed = null;

  function paint() {
    const me = lk.me;
    for (const el of document.querySelectorAll('.crown-n')) el.textContent = String(me.crowns ?? 0);
    const who = $('t-who');
    const login = `${LOGIN}?next=${encodeURIComponent(location.origin + location.pathname)}`;
    if (me.offline) who.textContent = 'Crowns are offline right now';
    else if (me.limited) who.textContent = 'Too many new guests from your network this hour -- sign in to keep crowns';
    else if (me.signedIn) who.textContent = `Signed in as ${me.name}`;
    else { who.innerHTML = ''; const a = document.createElement('a'); a.href = login; a.textContent = 'Sign in'; who.append(a, ' to keep your crowns in your account'); }
    $('lk-acct').innerHTML = '';
    if (me.offline) $('lk-acct').textContent = 'The crown store is unreachable right now -- try again in a bit.';
    else if (me.signedIn) $('lk-acct').textContent = `Your crowns and locker are saved to ${me.name}.`;
    else { const a = document.createElement('a'); a.href = login; a.textContent = 'Sign in'; $('lk-acct').append('Playing as a guest: this browser keeps your crowns. ', a, ' and they come with you into your account.'); }
    const off = me.signedIn && me.guestOffer;
    $('lk-merge').hidden = !off;
    if (off) $('lk-merge-text').textContent = `This browser has ${off.crowns} crown${off.crowns === 1 ? '' : 's'} and ${off.items.length} item${off.items.length === 1 ? '' : 's'} from playing as a guest.`;
    if (!$('locker').hidden) renderShop();
  }

  async function refresh() {
    try { lk.me = { ...(await call('/api/me')), offline: false }; }
    catch { lk.me = { ...lk.me, offline: true }; }
    paint();
    return lk.me;
  }
  // The page waits for this before opening a socket (so the guest cookie rides along), but never long.
  lk.ready = Promise.race([refresh(), new Promise((r) => setTimeout(r, 3000))]);

  // ---------------------------------------------------------------- the shop
  const tryLook = () => (sel ? { ...lk.me.equipped, [ITEM[sel].slot]: sel } : lk.me.equipped);
  function renderShop() {
    const me = lk.me;
    const tabs = $('lk-slots');
    tabs.innerHTML = '';
    for (const s of SLOTS) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = SLOT_NAMES[s]; b.className = s === slot ? 'on' : '';
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(s === slot));
      b.onclick = () => { slot = s; sel = null; armed = null; renderShop(); };
      tabs.appendChild(b);
    }
    const ul = $('lk-items');
    ul.innerHTML = '';
    for (const it of ITEMS.filter((x) => x.slot === slot)) {
      const owned = me.owned.includes(it.id), on = me.equipped[slot] === it.id;
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.item = it.id;
      b.className = [owned ? 'owned' : '', on ? 'on' : '', sel === it.id ? 'sel' : '', !owned && me.crowns < it.price ? 'poor' : ''].join(' ').trim();
      const nm = document.createElement('span'); nm.textContent = it.name;
      const sm = document.createElement('small');
      sm.textContent = on ? 'Wearing -- tap to take off' : owned ? 'Owned -- tap to wear' : armed === it.id ? `Tap again to buy for \u{1F451} ${it.price}` : `\u{1F451} ${it.price}`;
      b.append(nm, sm);
      b.onclick = () => pick(it);
      li.appendChild(b);
      ul.appendChild(li);
    }
    dressPreview();
  }

  async function pick(it) {
    const me = lk.me;
    const owned = me.owned.includes(it.id);
    sel = it.id;
    $('lk-msg').textContent = '';
    if (me.offline) { $('lk-msg').textContent = 'The crown store is unreachable right now.'; renderShop(); return; }
    try {
      if (owned) {
        lk.me = { ...me, ...(await call('/api/equip', { slot: it.slot, item: me.equipped[it.slot] === it.id ? null : it.id })) };
        sel = null; onLook(); sfx('select');
      } else if (me.crowns < it.price) {
        sfx('error');
        $('lk-msg').textContent = `${it.name} costs ${it.price} crown${it.price === 1 ? '' : 's'}. Win matches to earn crowns!`;
        armed = null;
      } else if (armed !== it.id) {
        armed = it.id;        // first tap: try it on and ask
        sfx('select');
      } else {
        lk.me = { ...me, ...(await call('/api/buy', { item: it.id })) };
        armed = null; sel = null;
        $('lk-msg').textContent = `${it.name} is yours!`;
        sfx('buy');
        onLook();
      }
    } catch (e) { $('lk-msg').textContent = e.message; armed = null; }
    paint();
    renderShop();
  }

  async function merge() {
    try {
      const r = await call('/api/guest/merge', {});
      $('lk-msg').textContent = `Brought over ${r.moved.crowns} crown${r.moved.crowns === 1 ? '' : 's'} and ${r.moved.items} item${r.moved.items === 1 ? '' : 's'}.`;
      await refresh();
      onLook();
    } catch (e) { $('lk-msg').textContent = e.message; }
  }

  // ---------------------------------------------------------------- the preview
  function ensurePreview() {
    if (preview) return preview;
    const canvas = $('lk-view');
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); } catch { return null; }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.setSize(canvas.clientWidth || 240, canvas.clientHeight || 240, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#ffffff', '#ffc4e1', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6); sun.position.set(2, 4, 3); scene.add(sun);
    const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    cam.position.set(0, 1.25, 4.3); cam.lookAt(0, 0.85, 0);
    preview = { renderer, scene, cam, bean: null, key: '' };
    return preview;
  }
  function dressPreview() {
    const p = ensurePreview();
    if (!p) return;
    const look = cleanLook(tryLook());
    const key = JSON.stringify(look) + color();
    if (key === p.key) return;
    p.key = key;
    if (p.bean) { p.scene.remove(p.bean.root); p.bean.dispose(); }
    p.bean = makeBean(color(), '', { look });
    p.bean.setTag(false);
    p.scene.add(p.bean.root);
  }
  function spin(now) {
    raf = requestAnimationFrame(spin);
    const p = preview;
    if (!p?.bean) return;
    const t = now / 1000;
    const s = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, f: Math.sin(t * 0.7) * 0.9, st: 0, tt: 0, g: 1, done: 0, sw: 0, sg: 0 };
    p.bean.update(s, 1 / 60, t, 0);
    p.renderer.render(p.scene, p.cam);
  }

  lk.open = () => {
    $('locker').hidden = false;
    sel = null; armed = null;
    $('lk-msg').textContent = '';
    refresh();
    renderShop();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(spin);
  };
  lk.close = () => { $('locker').hidden = true; cancelAnimationFrame(raf); onClose(); };
  /** The server paid (or did not pay) a crown at the end of a match. */
  lk.gained = (d) => { if (d.gained && typeof d.crowns === 'number') { lk.me = { ...lk.me, crowns: d.crowns, wins: d.wins ?? lk.me.wins }; paint(); } };
  lk.refresh = refresh;

  $('lk-back').onclick = () => lk.close();
  // Escape is Back too: the locker opens over the title or the lobby, and closing it shows that again.
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !$('locker').hidden) { e.preventDefault(); lk.close(); } });
  $('lk-merge-go').onclick = merge;
  for (const id of ['t-locker', 'l-locker']) $(id).onclick = () => lk.open();
  return lk;
}
