// Bean Jam in the browser: the title, the lobby, the match and the results,
// around one three.js view. The game itself runs in the room (server or solo
// Worker); this file draws it, predicts your own bean and your own throws
// (matchclient.js), and sends your input.

import { createStage, THREE, PERF_LITE } from './view/stage.js';
import { buildWorld, disposeWorld } from './view/world.js';
import { makeBean, makePuffs } from './view/beans.js';
import { makeBallView } from './view/ball.js';
import { createInput, isTouch } from './input.js';
import { connectOnline, connectSolo, store } from './net.js';
import { createMatchClient } from './matchclient.js';
import { getArena } from './shared/arenas/index.js';
import { wrap } from './shared/geom.js';
import { camReach } from './view/camcast.js';
import { idealShot, perfectBand, handPoint, BST } from './shared/ball.js';
import { EV, ST, PROTOCOL, SEATS, PHYS, SHOT, TIMING, MATCH, HYPE, ABILITIES, ABILITY, PADS, BIG, EMOTES, PODIUM, clubOf, surgeAt, SURGE, teamOf } from './shared/rules.js';
import { createLocker } from './locker.js';
import { sfx, setMuted, isMuted, setMusicOn, isMusicOn, song, setIntensity, stinger, setPaused, setVolume, getVolume, kit as audioKit } from './audio.js';

const $ = (id) => document.getElementById(id);
const QS = new URLSearchParams(location.search);
const FAST = QS.get('fast') === '1';
const OFFLINE = QS.get('offline') === '1';     // solo in the browser's own Worker: practice, no server at all
const canvas = $('view');
const stage = createStage(canvas);
const input = createInput(document.body, canvas);
// (0.3 .. 900 -- the sky dome is 700 m out: with 0.1 .. 1600 the depth buffer could not tell surfaces millimetres apart, and they flickered.
// The camera keeps 0.35 m clear of everything -- view/camcast.js -- and the fog ends at 320 m.)
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 900);
// (room.js's PLAYING; its LIVE also counts the results)
const PLAYING = new Set(['warm', 'kick', 'play', 'goal', 'buzzer', 'podium']);

const G = {
  conn: null, seat: -1, board: null, boardAt: 0, skipRes: null, resSeen: null, world: null, arenaId: null, C: null,
  beans: [], beanMatch: null, mc: null, puffs: null, frame: null, ballViews: [], padViews: new Map(), rocketViews: new Map(),
  cam: { yaw: 0, el: 0.32, dist: 8.5, tx: 0, ty: 1, tz: 0, snap: true }, ballCam: false,
  lastPhase: '', countShown: null, bannerT: 0, promptT: 0, subT: 0, menu: false, offline: false, hypeSaid: false,
};
const locker = createLocker({
  color: () => G.board?.seats?.[G.seat]?.color || '#ff5fa2',
  onLook: () => G.conn?.send('look'),
});
G.locker = locker;
window.__jam = { G, stage, camera, audio: audioKit };
/** The two clubs playing (or about to): name, colours, emblem. */
const club = (t) => G.board?.teams?.[t] || { name: t ? 'Blue' : 'Pink', color: t ? '#3fb7ff' : '#ff5fa2', dark: '#333', light: '#eee', accent: '#fff', emblem: '' };

const myTeam = () => (G.seat >= 0 ? teamOf(G.seat) : -1);
const entrant = (s) => G.board?.match?.entrants?.[s] || null;
const nameOf = (s) => entrant(s)?.name || G.board?.seats?.[s]?.name || 'A bean';

// ------------------------------------------------------------ screens
const SCREENS = ['title', 'lobby', 'results'];
function show(id) { for (const s of SCREENS) $(s).hidden = s !== id; $('hud').hidden = id !== null; }
function toast(msg) {
  const box = $('h-toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => el.remove(), 3200);
}
function banner(text, gold = false, secs = 2.2) {
  const b = $('h-banner');
  b.textContent = text; b.className = `banner${gold ? ' gold' : ''}`; b.hidden = false;
  // Long club names: the type shrinks to fit the screen across (it never wraps).
  b.style.setProperty('--n', String(Math.max(10, [...text].length)));
  b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  G.bannerT = performance.now() + secs * 1000;
}
function sub(text, secs = 4) { const el = $('h-sub'); el.textContent = text; el.hidden = false; G.subT = performance.now() + secs * 1000; }
function prompt(text, hot = false, secs = 1.2) {
  const el = $('h-prompt');
  if (el.textContent !== text || el.hidden) { el.textContent = text; el.className = `prompt${hot ? ' hot' : ''}`; el.hidden = false; }
  G.promptT = performance.now() + secs * 1000;
}
const titleMsg = (m) => { $('t-msg').textContent = m || ''; };

// ------------------------------------------------------------ the world
/**
 * The stadium: built once per arena, then repainted in place for each match's clubs (a rebuild froze the page
 * for half a second at every match start and lobby -- the music stuttered and dropped out).
 */
function ensureWorld(id, clubs = null) {
  const ck = clubs ? clubs.map((c) => c.id).join(',') : '';
  if (G.arenaId === id && G.world) {
    if (G.clubKey !== ck) { G.clubKey = ck; G.world.setClubs(clubs); }
    return;
  }
  G.arenaId = id; G.clubKey = ck;
  G.C = getArena(id);
  if (G.world) {
    for (const b of G.beans) if (b) b.root.parent?.remove(b.root);
    for (const v of G.ballViews) v?.dispose();
    clearObjects();
    disposeWorld(G.world);
  }
  G.world = buildWorld(G.C);
  G.world.setClubs(clubs);
  G.puffs = makePuffs(G.world.scene);
  G.ballViews = [];
  for (const b of G.beans) if (b) G.world.scene.add(b.root);
  stage.show(G.world.scene, camera);
}

/** The thrown pads and the rockets in flight, drawn from the frame (made and removed as they come and go). */
const padGeo = new THREE.CylinderGeometry(PADS.r, PADS.r * 1.05, PADS.h, 24);
const padMats = [new THREE.MeshStandardMaterial({ color: '#ffe066', roughness: 0.4 }), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3, emissive: new THREE.Color('#ffe066').multiplyScalar(0.3) }), new THREE.MeshStandardMaterial({ color: '#ffe066' })];
const rocketGeo = new THREE.ConeGeometry(0.22, 0.8, 10); rocketGeo.rotateX(Math.PI / 2);
let podiumMesh = null;
function drawObjects(fr, dt) {
  // The podium disc, while the room has one (its collider is hype.js podiumPrim).
  if (fr.newest.pod && !podiumMesh) {
    podiumMesh = new THREE.Mesh(new THREE.CylinderGeometry(PODIUM.r, PODIUM.r, 2, 40), [padMats[0], padMats[1], padMats[0]]);
    podiumMesh.position.set(0, PODIUM.top - 1, -2); podiumMesh.castShadow = podiumMesh.receiveShadow = !PERF_LITE;
    G.world.scene.add(podiumMesh);
    G.puffs?.confetti(0, PODIUM.top, -2, PERF_LITE ? 30 : 70);
  } else if (!fr.newest.pod && podiumMesh) { G.world.scene.remove(podiumMesh); podiumMesh.geometry.dispose(); podiumMesh = null; }
  const seen = new Set();
  for (const a of fr.pads) {
    const [id, x, y, z, uses] = a;
    seen.add(`p${id}`);
    let m = G.padViews.get(id);
    if (!m) { m = new THREE.Mesh(padGeo, padMats); m.castShadow = !PERF_LITE; G.world.scene.add(m); G.padViews.set(id, m); G.puffs?.burst(x, y, z, '#ffe066', 8); }
    m.position.set(x, y - PADS.h / 2, z);
    m.scale.set(1, 0.6 + 0.4 * (uses / PADS.uses), 1);
  }
  for (const [id, m] of G.padViews) if (!seen.has(`p${id}`)) { G.world.scene.remove(m); G.padViews.delete(id); G.puffs?.burst(m.position.x, m.position.y + 0.3, m.position.z, '#ffffff', 6); }
  const live = new Set();
  for (const r of fr.rockets) {
    live.add(r.id);
    let v = G.rocketViews.get(r.id);
    if (!v) {
      v = new THREE.Mesh(rocketGeo, new THREE.MeshStandardMaterial({ color: club(r.tm).color, emissive: new THREE.Color(club(r.tm).color).multiplyScalar(0.5) }));
      v.userData.last = [r.x, r.y, r.z]; v.userData.t = 0;
      G.world.scene.add(v); G.rocketViews.set(r.id, v);
    }
    const [lx, ly, lz] = v.userData.last;
    v.position.set(r.x, r.y, r.z);
    if (Math.hypot(r.x - lx, r.y - ly, r.z - lz) > 1e-3) v.lookAt(2 * r.x - lx, 2 * r.y - ly, 2 * r.z - lz);
    v.userData.last = [r.x, r.y, r.z];
    v.userData.t += dt;
    if (v.userData.t > 0.05) { v.userData.t = 0; G.puffs?.burst(r.x, r.y, r.z, ['#ff7eb6', '#ffe066', '#7cc8ff', '#6ff0c4'][Math.floor(Math.random() * 4)], 1); }
  }
  for (const [id, v] of G.rocketViews) if (!live.has(id)) { G.world.scene.remove(v); v.material.dispose(); G.rocketViews.delete(id); }
}
function clearObjects() {
  if (podiumMesh) { G.world?.scene.remove(podiumMesh); podiumMesh.geometry.dispose(); podiumMesh = null; }
  for (const m of G.padViews.values()) G.world?.scene.remove(m);
  for (const v of G.rocketViews.values()) { G.world?.scene.remove(v); v.material.dispose(); }
  G.padViews.clear(); G.rocketViews.clear();
}

function setBeans(match) {
  if (G.beanMatch === match?.n) return;
  clearObjects();
  for (const b of G.beans) if (b) { b.root.parent?.remove(b.root); b.dispose(); }
  G.beans = [];
  G.beanMatch = match?.n ?? null;
  if (!match) return;
  match.entrants.forEach((e, s) => {
    if (!e) { G.beans[s] = null; return; }
    const b = makeBean(e.color, e.name, { me: s === G.seat, look: e.look, team: e.team, number: (s % 3) + 1, accent: club(e.team).accent });
    b.onTrail = (kind, x, y, z) => G.puffs?.trail(kind, x, y, z);
    G.world.scene.add(b.root);
    G.beans[s] = b;
  });
}
function ballView(k) {
  if (!G.ballViews[k]) G.ballViews[k] = makeBallView(G.world.scene);
  return G.ballViews[k];
}

// ------------------------------------------------------------ connecting
const myName = () => ($('t-player').value.trim() || 'Bean').slice(0, 16);
let connectN = 0;
async function connect(kind, code = '', practice = false) {
  if (G.conn) G.conn.close();
  G.conn = null;
  const n = ++connectN;
  store.set('jam.name', myName());
  G.seat = -1; G.board = null; G.mc = null; G.lastPhase = ''; G.lastCrown = null;
  titleMsg('Connecting...');
  // The guest cookie has to exist before the socket opens, or the server cannot pay this browser's crowns.
  await locker.ready;
  if (n !== connectN) return;
  const on = (ev, d) => { if (n === connectN) handle(ev, d); };
  const offline = () => {
    if (n !== connectN) return;
    G.conn?.close();
    G.offline = true;
    G.conn = connectSolo({ name: myName(), on, fast: FAST, practice });
  };
  G.offline = false;
  try {
    if (kind === 'solo' && OFFLINE) { offline(); return; }
    // Solo is a private room on the server; if the server cannot be reached, the same game runs right here.
    G.conn = connectOnline({ code, name: myName(), on, solo: kind === 'solo', practice });
    if (kind === 'solo') setTimeout(() => { if (n === connectN && G.seat < 0) { toast('Could not reach the server -- playing offline'); offline(); } }, 8000);
    else setTimeout(() => { if (n === connectN && G.seat < 0) titleMsg('Still trying to reach the server... Play solo works offline meanwhile.'); }, 8000);
  } catch (e) {
    if (kind === 'solo') offline(); else { titleMsg(`Could not connect: ${e.message}`); G.conn = null; }
  }
}
function leave(msg = '') {
  connectN++;
  G.conn?.close(); G.conn = null; G.board = null; G.mc = null; G.seat = -1; G.skipRes = G.resSeen = null; G.lastPhase = '';
  setMenu(false);
  setBeans(null);
  for (const v of G.ballViews) v?.dispose();
  G.ballViews = [];
  G.world?.hoops.setTeam(-1);
  document.exitPointerLock?.();
  document.body.dataset.playing = '0';
  input.setTouch(false);
  show('title');
  song(null);
  titleMsg(msg);
  if (location.search.includes('room=')) history.replaceState(null, '', location.pathname);
}

function handle(ev, d) {
  switch (ev) {
    case 'you':
      // A new seat (a reconnect after the seat was given up, or a lobby team switch): predict that one.
      if (G.seat >= 0 && d.seat !== G.seat) { G.mc = null; G.beanMatch = null; }
      G.seat = d.seat;
      if (d.protocol !== PROTOCOL) { reloadOnce(d.protocol); return; }
      if (d.code && d.code !== 'SOLO') history.replaceState(null, '', `?room=${d.code}`);
      if (G.board) { lobbyKey = ''; onBoard(G.board); }
      break;
    case 'b': onBoard(d); break;
    case 's':
      if (!G.board?.match) return;
      if (!G.mc || G.mc.n !== d.n) {
        G.mc = createMatchClient({ seat: G.seat, send: (e2, x) => G.conn?.send(e2, x), sample: () => input.sample(), onOwnEvents: ownEvents });
        G.mc.n = d.n;
      }
      remoteEvents(d);
      G.mc.onSnapshot(d, G.board.match.arena);
      break;
    case 'e': onEvent(d); break;
    case 'crown':
      G.lastCrown = d;
      locker.gained(d);
      if (d.gained) { toast(`+1 \u{1F451} -- you have ${d.crowns}!`); setTimeout(() => sfx('crown'), 900); }
      if (G.board?.phase === 'results') renderResults(G.board);
      break;
    case 'err': toast(d.msg); break;
    case 'refused': leave(d.msg); break;
    case 'kicked': leave('The host removed you from the room.'); break;
    case 'replaced': leave('You opened this room in another tab.'); break;
    case 'reload': reloadOnce(d?.protocol); break;
    case 'net':
      if (!d.up && G.board) toast('Connection lost -- reconnecting...');
      break;
    default: break;
  }
}
function reloadOnce(proto = '?') {
  try { if (sessionStorage.getItem('jam.reloaded') === String(proto)) { leave('A new version is out -- refresh the page.'); return; } sessionStorage.setItem('jam.reloaded', String(proto)); } catch { /* */ }
  location.reload();
}

// ------------------------------------------------------------ board (lobby / match / results)
function onBoard(b) {
  G.board = b; G.boardAt = performance.now();
  if (typeof b.now === 'number') G.clockOffset = b.now - Date.now();
  ensureWorld(b.match?.arena ?? b.settings.arena, b.teams);
  setBeans(b.match);
  // The clubs' colours for the scoreboard, the lobby and the results.
  for (const t of [0, 1]) document.body.style.setProperty(t ? '--blue-team' : '--pink-team', club(t).color);
  if (b.phase !== G.lastPhase) {
    lobbyKey = '';
    if (b.phase === 'warm') {
      song(b.match?.arena || 'stadium', b.match?.n, 0.25);
      setIntensity(0.25, 0.3);
      G.cam.snap = true; G.cam.yaw = myTeam() === 1 ? Math.PI : 0; G.cam.el = 0.32; G.countShown = null;
      if (document.activeElement?.closest?.('.screen')) document.activeElement.blur();
      if (!$('locker').hidden) locker.close();
      G.lastCrown = null;
      banner(b.practice ? 'PRACTICE COURT' : `${club(0).emblem} ${club(0).name} v ${club(1).name} ${club(1).emblem}`, false, 2.6);
      if (b.match?.surge) setTimeout(() => { if (G.board?.phase === 'warm') banner(`HYPE SURGE: ${ABILITIES[b.match.surge].name} x${HYPE.surge}!`, true, 2.6); }, 2700);
      sub(`Practice! ${Math.round(FAST ? TIMING.fast.warm : TIMING.normal.warm)} seconds, a ball in each half`, 4);
      G.world.hoops.setTeam(myTeam());
    }
    if (b.phase === 'kick') {
      G.countShown = null; G.cam.snap = true; G.cam.yaw = myTeam() === 1 ? Math.PI : 0;
      if (b.practice) { G.world.hoops.setTeam(myTeam()); song(b.match?.arena || 'stadium', b.match?.n, 0.3); sub('Shoot around: the ball comes back to you. Hype fills fast -- try your ability (R).', 6); }
    }
    if (b.phase === 'lobby') { G.mc = null; document.exitPointerLock?.(); song(null); }
    if (b.phase === 'podium') {
      const w = b.results?.winner;
      banner(w < 0 ? 'A DRAW!' : `${club(w).name.toUpperCase()} WIN!`, w === myTeam(), 3.5);
      sub('On the podium -- tackle away!', 4);
    }
    if (b.phase === 'results') { document.exitPointerLock?.(); song(null); }
    if (b.phase === 'lobby' || b.phase === 'results') setMenu(false);
    G.lastPhase = b.phase;
  }
  const playing = PLAYING.has(b.phase);
  document.body.dataset.playing = playing ? '1' : '0';
  document.body.dataset.touch = isTouch() ? '1' : '0';
  input.setTouch(playing && isTouch());
  const resKey = `${b.code}:${b.results?.n}`;
  if (b.phase === 'results') G.resSeen = resKey;
  const early = b.phase === 'results' && G.skipRes === resKey;
  const keep = b.phase === 'lobby' && !!b.results && G.resSeen === resKey && G.skipRes !== resKey;
  if ((b.phase === 'lobby' && !keep) || early) { show('lobby'); renderLobby(b); }
  else if (b.phase === 'results' || keep) { show('results'); renderResults(b); }
  else { show(null); renderHudStatic(b); }
}

/** The lobby's Hype Surge line: on now (and till when), or when the next one starts and for what. */
function paintSurge() {
  // (The room's clock, not this browser's: one a few minutes out would announce a surge the match won't have.)
  const el = $('l-surge'), now = Date.now() + (G.clockOffset || 0), S = surgeAt(now);
  const hhmm = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  el.hidden = false;
  el.classList.toggle('on', !!S.ab);
  el.textContent = S.ab ? `\u26A1 HYPE SURGE NOW: ${ABILITIES[S.ab].name} fills x${HYPE.surge} -- matches started before ${hhmm(S.until)}`
    : `Next Hype Surge at ${hhmm(S.startsAt)}: ${ABILITIES[S.next].name} x${HYPE.surge} for ${SURGE.mins} minutes`;
}
setInterval(() => { if (!$('lobby').hidden) paintSurge(); }, 15000);

let lobbyKey = '';
function renderLobby(b) {
  const key = JSON.stringify([b.phase, b.seats, b.settings, b.host, b.code, b.solo, b.practice, b.results?.n, G.seat, G.offline]);
  if (key === lobbyKey) return;
  lobbyKey = key;
  const me = G.seat, host = b.host === me;
  const online = b.code !== 'SOLO' && !b.solo;
  $('l-invite').hidden = !online;
  $('l-head').textContent = b.practice ? 'Practice court' : b.solo || b.code === 'SOLO' ? (G.offline ? 'Offline practice' : 'Solo') : 'Lobby';
  // The practice court: no teams to pick, no bots -- just the arena and your ability.
  document.querySelector('#lobby .teams').hidden = !!b.practice;
  $('l-bots').closest('.set').hidden = !!b.practice; $('l-botlevel').closest('.set').hidden = !!b.practice;
  $('l-start').textContent = b.practice ? 'Start practising' : 'Start the match';
  $('l-code').textContent = b.code;
  for (const t of [0, 1]) {
    const box = $(`l-team${t}`).parentElement;
    box.style.background = club(t).light; box.querySelector('h3').textContent = `${club(t).emblem} ${club(t).name}`; box.querySelector('h3').style.color = club(t).dark;
    const ol = $(`l-team${t}`);
    ol.innerHTML = '';
    b.seats.forEach((s, i) => {
      if (s.team !== t) return;
      const li = document.createElement('li');
      const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = s.color;
      const nm = document.createElement('span'); nm.className = 'nm';
      if (s.kind === 'human') {
        li.className = 'on';
        nm.textContent = s.name + (i === me ? ' (you)' : '');
        li.append(dot, nm);
        const tag = document.createElement('span'); tag.className = 'tag';
        tag.textContent = i === b.host ? 'host' : s.connected ? '' : 'away';
        if (tag.textContent) li.append(tag);
        if (host && i !== me) {
          const k = document.createElement('button'); k.className = 'btn small kick'; k.type = 'button'; k.textContent = 'x';
          k.setAttribute('aria-label', `Remove ${s.name}`);
          k.onclick = () => G.conn?.send('cmd', { c: 'kick', seat: i });
          li.append(k);
        }
      } else {
        li.className = 'empty';
        nm.textContent = b.settings.bots ? 'Bot' : 'empty';
        dot.style.opacity = b.settings.bots ? 0.6 : 0.15;
        li.append(dot, nm);
      }
      ol.appendChild(li);
    });
    const free = b.seats.some((s) => s.team === t && s.kind === 'empty');
    const jb = $(`l-join${t}`);
    jb.hidden = me < 0 || teamOf(me) === t || b.solo || b.code === 'SOLO';
    jb.disabled = !free || b.phase !== 'lobby';
    jb.textContent = free ? `Join the ${club(t).name}` : `${club(t).name}: full`;
  }
  // The arena (the host's pick) and the Hype Surge (the same clock rule the server uses).
  const ar = $('l-arena');
  ar.innerHTML = '';
  for (const a of [...(b.arenas || []), { id: 'random', name: 'Random', blurb: 'A different arena each match' }]) {
    const bt = document.createElement('button');
    bt.type = 'button'; bt.textContent = a.name; bt.title = a.blurb;
    bt.className = b.settings.arena === a.id ? 'on' : '';
    bt.setAttribute('aria-pressed', String(b.settings.arena === a.id));
    bt.disabled = !host;
    bt.onclick = () => G.conn?.send('cmd', { c: 'arena', id: a.id });
    ar.appendChild(bt);
  }
  paintSurge();
  const ab = $('l-abil');
  ab.innerHTML = '';
  for (const a of b.abilities || []) {
    const bt = document.createElement('button');
    bt.type = 'button';
    const mine = b.seats[me]?.ab === a.id;
    bt.className = mine ? 'on' : '';
    bt.setAttribute('aria-pressed', String(mine));
    bt.innerHTML = `${a.name}<small>${a.blurb}</small>`;
    bt.disabled = me < 0 || (b.phase !== 'lobby' && b.phase !== 'results');
    bt.onclick = () => G.conn?.send('cmd', { c: 'ability', a: a.id });
    ab.appendChild(bt);
  }
  for (const bt of $('l-botlevel').querySelectorAll('button')) {
    const on = (b.settings.botLevel || 'normal') === bt.dataset.level;
    bt.className = on ? 'on' : '';
    bt.setAttribute('aria-pressed', String(on));
    bt.disabled = !host || !b.settings.bots;
  }
  for (const bt of $('l-bots').querySelectorAll('button')) {
    const on = bt.dataset.bots === '1';
    bt.className = b.settings.bots === on ? 'on' : '';
    bt.setAttribute('aria-pressed', String(b.settings.bots === on));
    bt.disabled = !host;
  }
  const humans = b.seats.filter((s) => s.kind === 'human').length;
  const h0 = b.seats.filter((s) => s.kind === 'human' && s.team === 0).length, h1 = humans - h0;
  $('l-start').hidden = !host;
  $('l-start').disabled = b.phase !== 'lobby';
  $('l-note').textContent = b.phase !== 'lobby' ? 'Everyone is still on the results -- back in a moment...'
    : !host ? 'Waiting for the host to start the match...'
    : b.settings.bots ? `${humans} ${humans === 1 ? 'bean' : 'beans'} + ${SEATS - humans} bots: three a side`
      : `${h0} v ${h1}, no bots${h0 === 0 || h1 === 0 ? ' -- one team is empty, so it is just practice' : ''}`;
  const res = b.results;
  const lr = $('l-results');
  if (res) {
    lr.hidden = false;
    lr.textContent = res.winner < 0 ? `Last match: a draw, ${res.score[0]}-${res.score[1]}` : `Last match: the ${clubOf(res.clubs?.[res.winner]).name} won ${res.score[res.winner]}-${res.score[1 - res.winner]}${res.mercy ? ' (mercy)' : res.ot ? ' in overtime' : ''}`;
  } else lr.hidden = true;
}

function fmtClock(s, ot) {
  const t = Math.max(0, ot ? Math.floor(s) : Math.ceil(s - 1e-6));
  const m = Math.floor(t / 60), r = t % 60;
  return `${ot ? 'OT +' : ''}${m}:${String(r).padStart(2, '0')}`;
}

function renderResults(b) {
  const res = b.results;
  const tb = $('r-rows').querySelector('tbody');
  tb.innerHTML = '';
  if (!res) return;
  for (const row of res.rows) {
    const tr = document.createElement('tr');
    tr.className = `t${row.team}${row.seat === G.seat ? ' me' : ''}`;
    const td = document.createElement('td');
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = row.color;
    const nm = document.createElement('span'); nm.textContent = row.name + (row.kind === 'bot' ? ' (bot)' : '') + (row.seat === res.mvp ? ' ⭐' : '');
    td.append(dot, nm);
    tr.append(td);
    for (const k of ['goals', 'dunks', 'assists', 'steals']) { const c = document.createElement('td'); c.textContent = String(row[k]); tr.append(c); }
    tb.appendChild(tr);
  }
  // (A seat a bot played -- you joined mid-match -- watched; it did not play.)
  const w = res.winner, played = res.rows.some((r) => r.seat === G.seat && r.kind === 'human'), mine = played ? myTeam() : -1;
  $('r-head').textContent = w < 0 ? 'A draw!' : mine === w ? 'You win!' : `The ${club(w).name} win${mine >= 0 ? '' : '!'}`;
  // The crown line: what the server said about this match's crown (only winners hear).
  const cl = $('r-crown'), c = G.lastCrown, won = w >= 0 && mine === w;
  cl.hidden = !won;
  if (won) {
    cl.textContent = G.offline ? 'Offline practice -- crowns are only won on the server.'
      : res.early ? 'The host ended it early -- no crowns this time.'
        : !c ? 'Paying your crown...'
          : c.gained ? `+1 \u{1F451}  You have ${c.crowns} crown${c.crowns === 1 ? '' : 's'} -- spend them in the Locker!`
            : c.why === 'practice' ? 'Practice (nobody on the other team) -- no crown. Turn the bots on for a real match.'
              : c.why === 'early' ? 'The host ended it early -- no crowns this time.'
              : c.why === 'both' ? 'You played on both teams -- no crown.'
                : c.why === 'twice' ? 'One crown each -- your other seat already had it.'
                : c.why === 'nobody' ? 'No crown: this browser blocks cookies, so there is nowhere to keep it. Sign in to keep crowns.'
                  : 'The crown store is resting -- no crown this time, sorry!';
  }
  $('r-score').innerHTML = `<span class="t0">${res.score[0]}</span> &ndash; <span class="t1">${res.score[1]}</span>${res.forfeit ? '<small>The other side\'s host gave up</small>' : res.mercy ? '<small>Mercy rule: four points clear</small>' : res.ot ? '<small>Won in overtime</small>' : res.buzzer ? '<small>On the buzzer!</small>' : ''}`;
  const mvp = res.rows.find((r) => r.seat === res.mvp);
  $('r-mvp').hidden = !mvp;
  if (mvp) $('r-mvp').textContent = `⭐ MVP: ${mvp.name} -- ${mvp.goals} pt${mvp.goals === 1 ? '' : 's'}${mvp.dunks ? `, ${mvp.dunks} dunk${mvp.dunks === 1 ? '' : 's'}` : ''}${mvp.assists ? `, ${mvp.assists} assist${mvp.assists === 1 ? '' : 's'}` : ''}${mvp.steals ? `, ${mvp.steals} steal${mvp.steals === 1 ? '' : 's'}` : ''}`;
}

function renderHudStatic(b) {
  const spec = b.match?.entrants[G.seat]?.kind !== 'human';      // (a bot plays a seat you joined mid-match)
  $('h-spec').hidden = !spec;
  $('m-end').hidden = b.host !== G.seat;
  $('m-end').textContent = b.practice ? 'Leave the court (back to its lobby)' : 'End the match (host)';
  $('m-skip').hidden = b.host !== G.seat || b.phase !== 'warm';
}

// ------------------------------------------------------------ events
function onEvent(e) {
  switch (e.ev) {
    case 'goal': {
      const H = G.C.hoops.find((h) => h.team !== e.team);
      G.world.hoops.swish(H.k);
      G.world.crowd?.cheer?.(e.team);
      G.puffs?.confetti(H.x, H.y, H.z, PERF_LITE ? 24 : 50);
      const mine = e.team === myTeam();
      const who = e.scorer >= 0 ? (e.scorer === G.seat ? 'You' : nameOf(e.scorer)) : '';
      const what = e.kind === 'dunk' ? 'SLAM DUNK!' : e.kind === 'own' ? 'OWN GOAL!' : e.kind === 'tap' ? 'TAP IN!' : e.dist >= 14 ? 'FROM DOWNTOWN!' : 'SCORE!';
      banner(e.buzzer ? 'BUZZER BEATER!' : what, mine, 2.4);
      sub(`${e.kind === 'own' ? 'Own goal' : who ? `${who} scored` : 'Basket'}${e.perfect && e.kind !== 'dunk' ? ' -- perfect release' : ''}${e.assist >= 0 ? `, assist ${e.assist === G.seat ? 'you' : nameOf(e.assist)}` : ''}  ${e.score[0]}-${e.score[1]}`, 3);
      sfx(e.kind === 'dunk' ? 'dunk' : 'swish');
      setTimeout(() => sfx('horn'), 250);
      if (mine) stinger('levelup', 0.6);
      break;
    }
    case 'practiceGoal':
      if (G.board?.practice) {
        G.world.hoops.swish(G.C.hoops.findIndex((h) => h.team !== e.team));
        banner(e.kind === 'dunk' ? 'DUNK!' : e.kind === 'tap' ? 'TAP IN!' : e.perfect ? 'PERFECT!' : 'SCORE!', true, 1.2);
        sfx(e.kind === 'dunk' ? 'dunk' : 'swish');
      } else { if (e.scorer === G.seat) toast(e.kind === 'dunk' ? 'Practice dunk!' : 'Practice basket!'); sfx('swish', 0.6); }
      break;
    case 'ballBack': if (e.seat === G.seat) sfx('catch', 0.7); break;
    case 'kickoff': sfx('whistle'); break;
    case 'lastMinute': sub('LESS THAN A MINUTE REMAINING', 4); stinger('boss', 0.5); break;
    case 'overtime': banner('OVERTIME!', true, 2.6); sub('Next score wins', 4); sfx('whistle'); break;
    case 'buzzer': sub('Shot on the buzzer...', 2); sfx('horn'); break;
    case 'mercy': banner('MERCY RULE!', true, 2.4); break;
    case 'pop':
      if (e.victim === G.seat) { toast(`${nameOf(e.tackler)} knocked the ball out of your hands!`); }
      else if (e.tackler === G.seat) toast('Stolen!');
      break;
    case 'intercept':
      if (e.seat === G.seat) toast(e.block ? 'Blocked!' : 'Intercepted!');
      else if (e.from === G.seat) toast(`${nameOf(e.seat)} ${e.block ? 'blocked your shot' : 'picked off your pass'}!`);
      sfx('catch', 0.8);
      break;
    case 'pass': if (e.to === G.seat) { prompt('INCOMING PASS!', true, 1.2); sfx('call', 0.6); } break;
    case 'call':
      if (e.seat !== G.seat && teamOf(e.seat) === myTeam()) { toast(`${nameOf(e.seat)}: "Pass to me!"`); G.beans[e.seat]?.call?.(); sfx('call', 0.5); }
      break;
    case 'ability': {
      const nm = e.seat === G.seat ? 'You' : nameOf(e.seat);
      const what = e.ab === ABILITY.BIG ? 'went BIG!' : e.ab === ABILITY.PAD ? 'threw a Bounce Pad!' : 'fired a Confetti Crash!';
      if (e.seat !== G.seat) toast(`${nm} ${what}`);
      if (e.ab === ABILITY.BIG) G.puffs?.confetti(G.frame?.beans?.[e.seat]?.x ?? 0, 0, G.frame?.beans?.[e.seat]?.z ?? 0, 20);
      sfx(e.ab === ABILITY.BIG ? 'grow' : 'hype', e.seat === G.seat ? 1 : 0.6);
      break;
    }
    case 'boom':
      G.puffs?.confetti(e.x, e.y - 3, e.z, PERF_LITE ? 20 : 40);
      G.puffs?.burst(e.x, e.y, e.z, '#ffe066', 10);
      sfx('boom', Math.max(0.3, 1 - Math.hypot(e.x - camera.position.x, e.z - camera.position.z) / 40));
      if (e.hit.includes(G.seat)) toast(`${nameOf(e.own)}'s Confetti Crash got you!`);
      else if (e.own === G.seat && e.hit.length) toast(e.pops ? 'Confetti Crash! Ball loose!' : `Confetti Crash! ${e.hit.length} flattened`);
      break;
    case 'emote': {
      G.beans[e.seat]?.emote?.(e.e, EMOTES[e.e]?.icon);
      if (e.seat === G.seat) sfx('select');
      break;
    }
    case 'noRoom': if (e.seat === G.seat) toast('No room for a Bounce Pad there -- your Hype is kept'); break;
    case 'bigHit':
      if (e.victim === G.seat) toast(`Flattened by ${nameOf(e.big)}, the Big Bean!`);
      break;
    case 'matchOver': {
      const mine = myTeam();
      if (mine >= 0 && e.winner === mine) stinger('win', 0.8);
      else if (mine >= 0 && e.winner >= 0) stinger('lose', 0.8);
      sfx('horn');
      break;
    }
    default: break;
  }
}
function ownEvents(ev, b) {
  const snd = ev & EV.POOF ? 'poof' : ev & EV.BOING ? 'boing' : ev & EV.THUD ? 'thud' : ev & EV.TACKLE ? 'tackle'
    : ev & EV.HYPE ? null : ev & EV.THROW ? 'throw' : ev & EV.PASS ? 'pass' : ev & EV.DODGE ? 'dive' : ev & EV.DJUMP ? 'djump' : ev & EV.JUMP ? 'jump'
      : ev & EV.GRAB ? 'grab' : ev & EV.CALL ? 'call' : ev & EV.SPAWN ? 'spawn' : null;
  if (snd) sfx(snd);
  if (ev & EV.CALL) toast('"Pass to me!"');
  if (ev & EV.POOF) G.puffs?.burst(b.x, b.y + 0.6, b.z, '#ffffff', 12);
  if (ev & EV.SPAWN) G.puffs?.burst(b.x, b.y + 0.6, b.z, '#ffe066', 8);
  if (ev & EV.DJUMP) G.puffs?.burst(b.x, b.y + 0.1, b.z, '#ffffff', 5);
  if (ev & EV.TACKLE) G.puffs?.burst(b.x + Math.sin(b.f) * 0.9, b.y + 0.8, b.z + Math.cos(b.f) * 0.9, '#ffffff', 4);
}
function remoteEvents(s) {
  s.b.forEach((a, i) => {
    if (!a) return;
    const ev = a[10];
    if (!ev) return;
    // What the room did to a bean (tackled, caught it, dunked) arrives in the snapshot even for my own.
    if (ev & EV.TACKLED) G.puffs?.burst(a[0], a[1] + 0.8, a[2], '#fff3b0', i === G.seat ? 8 : 5);
    if (i === G.seat) {
      if (ev & EV.TACKLED) { sfx('tackled'); }
      if (ev & EV.CATCH) sfx('catch');
      return;
    }
    const d = Math.hypot(a[0] - camera.position.x, a[1] - camera.position.y, a[2] - camera.position.z);
    const v = 0.6 * (1 - d / 30);
    if (v > 0) {
      const snd = ev & EV.TACKLED ? 'tackled' : ev & EV.CATCH ? 'catch' : ev & EV.THROW ? 'throw' : ev & EV.BOING ? 'boing' : ev & EV.TACKLE ? 'tackle' : ev & EV.DJUMP ? 'djump' : null;
      if (snd) sfx(snd, v);
    }
    if (ev & EV.SPAWN) G.puffs?.burst(a[0], a[1] + 0.6, a[2], '#ffe066', 5);
  });
}

// ------------------------------------------------------------ the frame
let lastT = performance.now(), hudAt = 0;
const ballSeen = [];
function loop(now) {
  requestAnimationFrame(loop);
  const rawDt = Math.max(0, (now - lastT) / 1000);
  const dt = Math.min(0.1, rawDt);     // animation; the input clock gets the real gap (matchclient caps it at 0.5 s)
  lastT = now;
  const b = G.board;
  const look = input.look();
  if (G.world) {
    let fr = null;
    if (G.mc && b?.match) fr = G.mc.frame(rawDt, G.cam.yaw);
    G.frame = fr;
    if (fr) {
      G.world.update(fr.tObs, now / 1000);
      fr.beans.forEach((s, i) => {
        const m = G.beans[i];
        if (!m || !s) return;
        const g = (fr.C || G.C).groundBelow(s.x, s.y + 0.3, s.z, fr.tObs, 14);
        m.update(s, dt, now / 1000, g ? g.y : null);
        m.setTag(!window.__jam.noTags);
      });
      fr.balls.forEach((s, k) => {
        const v = ballView(k);
        const g = s ? G.C.groundBelow(s.x, s.y, s.z, fr.tObs, 20) : null;
        v.update(s, dt, g ? g.y : null);
        // A bounce you can hear.
        if (s && ballSeen[k] && s.st !== BST.HELD && s.st !== BST.DEAD && ballSeen[k].vy < -2.5 && (s.vy ?? 0) > 0.5) {
          const d = Math.hypot(s.x - camera.position.x, s.z - camera.position.z);
          sfx(s.y > 3 ? 'rim' : 'bounce', Math.max(0, 0.8 - d / 40));
        }
        ballSeen[k] = s ? { vy: s.vy ?? 0 } : null;
      });
      for (let k = fr.balls.length; k < G.ballViews.length; k++) G.ballViews[k]?.update(null, dt, null);
      drawObjects(fr, dt);
      followCam(fr, dt, look);
      const fix = window.__jam.camFix?.(fr);
      if (fix) { camera.position.set(...fix.pos); camera.lookAt(...fix.look); }
    } else {
      G.world.update(now / 1000, now / 1000);
      for (const v of G.ballViews) v?.update(null, dt, null);
      attractCam(now / 1000);
    }
    G.puffs?.update(dt);
    stage.render(now);
  }
  if (now - hudAt > 60) { hudAt = now; hud(now); resultsNext(now); }
  if (G.bannerT && now > G.bannerT) { $('h-banner').hidden = true; G.bannerT = 0; }
  if (G.subT && now > G.subT) { $('h-sub').hidden = true; G.subT = 0; }
  if (G.promptT && now > G.promptT) { $('h-prompt').hidden = true; G.promptT = 0; }
}

function followCam(fr, dt, look) {
  const c = G.cam;
  // The podium: one shot of it from the far end, everyone in frame.
  if (G.board?.phase === 'podium') {
    camera.position.set(0, 6.5, 10); camera.lookAt(0, PODIUM.top + 0.8, -2);
    c.snap = true;
    return;
  }
  c.yaw += look.yaw;
  c.el = Math.max(-0.15, Math.min(1.2, c.el + look.pitch));
  let s = fr.me;
  const ball = fr.balls.find((x) => x && x.st !== BST.DEAD) || fr.balls[0];
  if (!s) s = ball ? { x: ball.x, y: Math.max(0, ball.y - 1.3), z: ball.z, st: 0 } : null;   // spectating: follow the ball
  if (!s) return;
  if (s.st === ST.POOF) return;
  // Ball Cam: swing round behind me, looking at the ball (it gives way while I charge a shot: that is aiming).
  if (G.ballCam && fr.me && ball && !(fr.me.hb && fr.me.ca)) {
    if (!(ball.st === BST.HELD && ball.own === G.seat)) {
      const want = Math.atan2(ball.x - s.x, ball.z - s.z);
      const d = wrap(want - c.yaw);
      c.yaw += d * (1 - Math.exp(-dt * 5));
    }
  }
  const tx = s.x, ty = s.y + 1.3 * (c.zoom ?? 1), tz = s.z;
  if (c.snap || Math.hypot(tx - c.tx, ty - c.ty, tz - c.tz) > 8) { c.tx = tx; c.ty = ty; c.tz = tz; c.snap = false; }
  else {
    const k = 1 - Math.exp(-dt * 16), ky = 1 - Math.exp(-dt * 7);
    c.tx += (tx - c.tx) * k; c.tz += (tz - c.tz) * k; c.ty += (ty - c.ty) * ky;
  }
  const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
  const ce = Math.cos(c.el), se = Math.sin(c.el);
  // A Big Bean is seen from further back (eased in and out with its growing).
  c.zoom = (c.zoom ?? 1) + (((s.bg > 0) ? 1.9 : 1) - (c.zoom ?? 1)) * (1 - Math.exp(-dt * 4));
  // Where it would like to be, then as far toward that as it can go without touching the stadium
  // (view/camcast.js): in at once when something is in the way, back out gently.
  const dist = c.dist * c.zoom;
  const eye = [c.tx, c.ty, c.tz];
  const want = [c.tx - fx * dist * ce, c.ty + dist * se + 0.6, c.tz - fz * dist * ce];
  const reach = camReach(fr.C || G.C, eye, want);
  c.reach = Math.min(reach, (c.reach ?? reach) + dt * 1.5);
  const k2 = c.reach;
  camera.position.set(eye[0] + (want[0] - eye[0]) * k2, eye[1] + (want[1] - eye[1]) * k2, eye[2] + (want[2] - eye[2]) * k2);
  camera.lookAt(c.tx + fx * 2, c.ty + 0.3, c.tz + fz * 2);
}

function attractCam(t) {
  // The title: a slow orbit high over the stadium.
  const a = t * 0.08;
  camera.position.set(Math.sin(a) * 30, 22, Math.cos(a) * 38);
  camera.lookAt(0, 0, 0);
}

function resultsNext(now) {
  const b = G.board;
  if (!b || $('results').hidden) return;
  const left = Math.max(0, (FAST ? TIMING.fast : TIMING.normal).results - (b.pt + (now - G.boardAt) / 1000));
  const txt = b.phase !== 'results' ? (b.host === G.seat ? 'The lobby is ready for the next match.' : 'Everyone is back in the lobby.')
    : `The lobby opens in ${Math.ceil(left)}s`;
  if ($('r-next').textContent !== txt) $('r-next').textContent = txt;
}

const V3 = new THREE.Vector3();
function hud(now) {
  const b = G.board;
  if (!b || !PLAYING.has(b.phase)) return;
  const fr = G.frame;
  const snap = fr?.newest;
  const sc = snap?.sc || b.match?.score || [0, 0];
  $('h-s0').textContent = String(sc[0]); $('h-s1').textContent = String(sc[1]);
  const ot = snap ? snap.ot : b.match?.ot;
  const clk = snap ? snap.clk : b.match?.clock ?? MATCH.clock;
  const ck = $('h-clock');
  ck.textContent = snap?.pr ? `${snap.pr[0]} / ${snap.pr[1]} made` : b.phase === 'warm' ? 'WARM-UP' : fmtClock(clk, ot);
  ck.classList.toggle('ot', !!ot);
  ck.classList.toggle('low', !ot && b.phase !== 'warm' && clk <= MATCH.lastMinute);
  // The kickoff countdown, on the whistle's clock.
  const cnt = $('h-count');
  if (b.phase === 'kick' && snap) {
    const left = snap.goAt - snap.t;
    const n = Math.max(1, Math.ceil(left));
    if (n !== G.countShown && left <= 3.05) { sfx('beep'); cnt.textContent = String(n); cnt.hidden = false; cnt.style.animation = 'none'; void cnt.offsetWidth; cnt.style.animation = ''; G.countShown = n; }
  } else if (b.phase === 'play' && G.countShown !== 'go' && G.countShown !== null) {
    cnt.textContent = 'JAM!'; cnt.hidden = false; G.countShown = 'go'; sfx('go');
    setTimeout(() => { if (G.countShown === 'go') { cnt.hidden = true; G.countShown = null; } }, 800);
  } else if (b.phase !== 'kick' && G.countShown !== 'go') cnt.hidden = true;
  const me = fr?.me;
  // Tackle cooldown ring (and the touch button's fill).
  const cd = me ? Math.max(0, Math.min(1, me.sc / PHYS.tackleCd)) : 1;
  document.body.style.setProperty('--tackle', cd.toFixed(3));
  document.body.classList.toggle('tackle-ready', !!me && cd <= 0 && !me.hb);
  const ring = $('h-tackle');
  ring.hidden = !me || input.touchShown;
  ring.querySelector('span').textContent = input.padConnected ? 'B' : 'F';
  // The Hype ring: fills with the meter, rainbow when full (and while you are big, how long is left).
  const hy = me ? Math.min(1, me.hy / HYPE.max) : 0, abName = me ? ABILITIES[me.ab]?.short || '' : '';
  const ringH = $('h-hype');
  ringH.hidden = !me || input.touchShown;
  ringH.style.setProperty('--hype', (me && me.bg > 0 ? me.bg / BIG.secs : hy).toFixed(3));
  ringH.classList.toggle('ready', hy >= 1);
  ringH.classList.toggle('surge', !!me && me.hm > 1);
  ringH.querySelector('span').textContent = input.padConnected ? 'LT' : 'R';
  ringH.querySelector('small').textContent = me && me.bg > 0 ? `BIG ${Math.ceil(me.bg)}s` : abName;
  if (me && hy >= 1 && !G.hypeSaid) { G.hypeSaid = true; prompt(`HYPE! Press ${input.padConnected ? 'LT' : isTouch() ? 'Hype' : 'R'}: ${ABILITIES[me.ab]?.name}`, true, 2); sfx('call', 0.7); }
  if (hy < 1) G.hypeSaid = false;
  if (me) input.setContext({ dodge: !me.g && !!me.dj && !me.dd, carrying: !!me.hb, hype: hy, ability: abName || 'Hype', surge: me.hm > 1 });
  // The charge meter: how hard, and where the green is from here.
  const ch = $('h-charge');
  if (me && me.hb) {
    ch.hidden = false;
    const p = me.ca ? me.ch / SHOT.full : 0;
    $('h-fill').style.width = `${Math.min(100, (p / (SHOT.maxHold / SHOT.full)) * 100)}%`;
    ch.classList.toggle('over', p > 1);
    const h = handPoint(me);
    const I = idealShot(G.C, me.tm, h[0], h[1], h[2]);
    const off = wrap(G.cam.yaw - I.yaw);
    const band = $('h-band');
    if (Number.isFinite(I.v) && Math.abs(off) <= SHOT.cone && I.p <= 1) {
      const w = perfectBand(I.v), scale = SHOT.full / SHOT.maxHold;
      band.hidden = false;
      band.style.left = `${Math.max(0, (I.p - w) * scale * 100)}%`;
      band.style.width = `${Math.max(1, 2 * w * scale * 100)}%`;
    } else band.hidden = true;
    if (!me.ca && G.promptT < now) prompt(Math.abs(off) <= SHOT.cone ? 'Hold to shoot • pass • dunk!' : 'Turn to face the hoop to aim', false, 0.5);
  } else ch.hidden = true;
  // Prompts: an incoming pass; a loose ball in reach.
  if (fr?.incoming) prompt('INCOMING PASS -- CATCH!', true, 0.4);
  else if (me && !me.hb) {
    const ball = fr.balls.find((x) => x && (x.st === BST.LOOSE || x.st === BST.SHOT || x.st === BST.PASS) && Math.hypot(x.x - me.x, x.z - me.z) < 2.2 && x.y < me.y + 3.6);
    if (ball) prompt(ball.y > me.y + 2 ? 'Jump and GRAB!' : `GRAB! (${input.padConnected ? 'X' : isTouch() ? 'Grab' : 'click / J'})`, false, 0.3);
  }
  // Where the ball is, when it is off screen.
  const arrow = $('h-arrow');
  const ball = fr?.balls?.find((x) => x && x.st !== BST.DEAD);
  if (ball && !(ball.st === BST.HELD && ball.own === G.seat)) {
    V3.set(ball.x, ball.y, ball.z).project(camera);
    const behind = V3.z > 1;
    let x = V3.x, y = V3.y;
    if (behind) { x = -x; y = -y; }
    const off = behind || Math.abs(x) > 0.95 || Math.abs(y) > 0.95;
    arrow.hidden = !off;
    if (off) {
      const m = Math.max(Math.abs(x), Math.abs(y)) || 1;
      x /= m; y /= m;
      const W2 = innerWidth / 2, H2 = innerHeight / 2;
      arrow.style.transform = `translate(${W2 + x * (W2 - 34) - 17}px, ${H2 - y * (H2 - 34) - 17}px) rotate(${Math.atan2(x, y)}rad)`;
    }
  } else arrow.hidden = true;
  $('h-cam').hidden = !G.ballCam;
  // The music: closer to the end and closer the score, the more comes in.
  if (b.phase === 'play' || b.phase === 'goal') {
    const close = 1 - Math.min(1, Math.abs(sc[0] - sc[1]) / MATCH.mercy);
    const late = ot ? 1 : 1 - Math.min(1, clk / MATCH.clock);
    setIntensity(ot ? 1 : 0.35 + 0.35 * late + 0.25 * close, 1.2);
  }
}

// ------------------------------------------------------------ wiring
$('t-player').value = store.get('jam.name') || '';
$('t-solo').onclick = () => connect('solo');
$('t-practice').onclick = () => connect('solo', '', true);
$('t-host').onclick = () => connect('online', '');
$('t-join').onsubmit = (e) => { e.preventDefault(); const code = $('t-code').value.trim().toUpperCase(); if (!/^[A-Z]{4}$/.test(code)) { titleMsg('A room code is four letters'); return; } connect('online', code); };
$('l-start').onclick = () => G.conn?.send('cmd', { c: 'start' });
$('l-leave').onclick = () => leave();
$('l-join0').onclick = () => G.conn?.send('cmd', { c: 'team', t: 0 });
$('l-join1').onclick = () => G.conn?.send('cmd', { c: 'team', t: 1 });
$('r-leave').onclick = () => leave();
$('r-lobby').onclick = () => { const b = G.board; if (b?.phase === 'results' || b?.phase === 'lobby') { G.skipRes = `${b.code}:${b.results?.n}`; onBoard(b); } };
for (const bt of $('l-bots').querySelectorAll('button')) bt.onclick = () => G.conn?.send('cmd', { c: 'bots', on: bt.dataset.bots === '1' });
for (const bt of $('l-botlevel').querySelectorAll('button')) bt.onclick = () => G.conn?.send('cmd', { c: 'botLevel', level: bt.dataset.level });
$('l-copy').onclick = async () => {
  const url = `${location.origin}${location.pathname}?room=${G.board?.code}`;
  try { await navigator.clipboard.writeText(url); $('l-copy').textContent = 'Copied!'; } catch { window.prompt('Copy this link', url); }
  setTimeout(() => { $('l-copy').textContent = 'Copy invite link'; }, 1500);
};
function paintMute() {
  const m = isMuted();
  $('h-mute').textContent = m ? '\u{1F507}' : '\u{1F50A}';
  $('h-mute').setAttribute('aria-label', m ? 'Sound off (M)' : 'Sound on (M)');
  $('m-mute').textContent = m ? 'Sound: off (M)' : 'Sound: on (M)';
}
const toggleMute = () => { setMuted(!isMuted()); paintMute(); if (!isMuted()) sfx('select'); };
$('h-mute').onclick = toggleMute;
$('m-mute').onclick = toggleMute;
function paintMusic() {
  const on = isMusicOn();
  for (const id of ['t-music', 'm-music']) { $(id).textContent = on ? '\u266A Music: on' : '\u266A Music: off'; $(id).setAttribute('aria-pressed', String(on)); }
}
for (const id of ['t-music', 'm-music']) $(id).onclick = () => { setMusicOn(!isMusicOn()); paintMusic(); sfx('select'); };
for (const bus of ['music', 'sfx']) {
  const el = $(`m-vol-${bus}`);
  el.value = String(Math.round(getVolume(bus) * 100));
  el.addEventListener('input', () => { setVolume(bus, Number(el.value) / 100); if (bus === 'sfx') sfx('select'); else paintMusic(); });
}
paintMusic();
addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) toggleMute(); });
paintMute();
const setMenu = (on) => { G.menu = on; $('h-menu-pane').hidden = !on; setPaused(on); if (on) document.exitPointerLock?.(); };
$('h-menu').onclick = () => setMenu(!G.menu);
$('m-resume').onclick = () => setMenu(false);
$('m-end').onclick = () => { G.conn?.send('cmd', { c: 'end' }); setMenu(false); };
$('m-skip').onclick = () => { G.conn?.send('cmd', { c: 'skip' }); setMenu(false); };
$('m-leave').onclick = () => { setMenu(false); leave(); };
const playingNow = () => PLAYING.has(G.board?.phase);
input.onPress((k) => {
  if (k === 'menu' && playingNow() && $('locker').hidden) setMenu(!G.menu);
  if (k === 'cam' && playingNow()) { G.ballCam = !G.ballCam; sfx('select'); }
  const em = /^emote(\d)$/.exec(k);
  if (em && playingNow() && !G.menu) G.conn?.send('cmd', { c: 'emote', e: +em[1] });
  // The d-pad emotes in play (in a menu it moves the focus). Only the d-pad: a pushed stick also says 'up'...
  const dp = ['dpad-up', 'dpad-right', 'dpad-down', 'dpad-left'].indexOf(k);
  if (dp >= 0) { if (playingNow() && !G.menu && !menuRoot()) G.conn?.send('cmd', { c: 'emote', e: dp + 1 }); return; }
  const root = menuRoot();
  if (!root) return;
  if (k === 'up' || k === 'down' || k === 'left' || k === 'right') padStep(root, k);
  else if (k === 'pad-a') {
    const el = document.activeElement;
    if (el && el !== document.body && root.contains(el) && focusables(root).includes(el)) { if (el.tagName !== 'INPUT') el.click(); }
    else padStep(root, 'down');
  } else if (k === 'pad-b') goBack();
});
addEventListener('keydown', (e) => { if (e.code === 'Escape' && !$('results').hidden && $('locker').hidden) { e.preventDefault(); goBack(); } });
function goBack() {
  if (!$('locker').hidden) locker.close();
  else if (G.menu && !$('hud').hidden) setMenu(false);
  else if (!$('results').hidden) $('r-lobby').click();
  // The title and the lobby have no Back: Leave is a button, never a stray B (a host leaving ends the room).
}
function menuRoot() {
  if (!$('locker').hidden) return $('locker');
  if (G.menu && !$('hud').hidden) return $('h-menu-pane');
  if (!$('hud').hidden) return null;
  return SCREENS.map($).find((el) => !el.hidden) || null;
}
const focusables = (root) => [...root.querySelectorAll('button, input, summary, a[href]')]
  .filter((el) => !el.disabled && !el.closest('[hidden]') && el.getClientRects().length > 0);
function padStep(root, dir) {
  const list = focusables(root);
  if (!list.length) return;
  const cur = list.includes(document.activeElement) ? document.activeElement : null;
  let best = cur ? null : (list.find((el) => el.classList.contains('primary')) || list[0]);
  if (cur) {
    const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let bd = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect(), dx = r.left + r.width / 2 - ax, dy = r.top + r.height / 2 - ay;
      const along = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx;
      const across = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
      if (along < 4) continue;
      const d = along + across * 2;
      if (d < bd) { bd = d; best = el; }
    }
  }
  if (!best) return;
  document.body.classList.add('pad-nav');
  best.focus();
  best.scrollIntoView({ block: 'nearest' });
}
addEventListener('pointerdown', () => document.body.classList.remove('pad-nav'), { capture: true, passive: true });
const room = (QS.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
if (room) { $('t-code').value = room; titleMsg(`Invited to room ${room} -- pick a name and press Join`); }
show('title');
song(null);
ensureWorld('stadium');
requestAnimationFrame(loop);
if (QS.get('solo') === '1') connect('solo');
