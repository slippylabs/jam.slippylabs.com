// The Jam Stadium, drawn: every compiled prim as a mesh placed by the SAME
// pose() physics uses (so a spinning disc is drawn exactly where it carries
// you), the pitch markings, the hoops (view/hoops.js), and the crowd, stands
// and inflatable statues around it (view/crowd.js).
//
//   const w = buildWorld(arena);   w.scene
//   w.update(t, now)               place every moving piece at arena time t
//   w.hoops                        the hoops' view (target beam, net swish)

import { THREE, PERF_LITE, skyDome, sunlight, disposeTree } from './stage.js';
import { tint } from '../shared/arenas/stadium.js';
import { TEAMS } from '../shared/rules.js';
import { pose } from '../shared/geom.js';
import { primGeometry, place } from './primgeo.js';
import { buildHoops } from './hoops.js';
import { buildCrowd } from './crowd.js';

// ------------------------------------------------------------ patterns
const texCache = new Map();
export function patternTex(kind, c1, c2) {
  const key = `${kind}|${c1}|${c2}`;
  if (texCache.has(key)) return texCache.get(key);
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = c1; g.fillRect(0, 0, S, S);
  g.fillStyle = c2;
  if (kind === 'checker') { g.fillRect(0, 0, S / 2, S / 2); g.fillRect(S / 2, S / 2, S / 2, S / 2); }
  else if (kind === 'grass') {
    // Mown stripes: one lighter band per tile.
    g.fillRect(0, 0, S, S / 2);
    g.globalAlpha = 0.18; g.fillStyle = '#ffffff';
    for (let i = 0; i < 160; i++) g.fillRect((i * 37) % S, (i * 61) % S, 2, 5);
    g.globalAlpha = 1;
  } else if (kind === 'dots') {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { g.beginPath(); g.arc(x * S / 4 + (y % 2 ? S / 8 : 0) + S / 16, y * S / 4 + S / 8, S / 14, 0, Math.PI * 2); g.fill(); }
  } else if (kind === 'chevron') {
    // Arrows along the walkway (texture v runs along its length).
    g.lineWidth = S / 9; g.strokeStyle = c2; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const y0 of [S * 0.3, S * 0.75]) { g.beginPath(); g.moveTo(S * 0.3, y0 - S * 0.12); g.lineTo(S * 0.5, y0); g.lineTo(S * 0.7, y0 - S * 0.12); g.stroke(); }
  } else if (kind === 'steps') {
    for (let i = 0; i < 4; i++) g.fillRect((i * S) / 4, 0, S / 12, S);
  } else if (kind === 'split') {
    g.fillRect(S / 2, 0, S / 2, S);
  } else if (kind === 'board') {
    g.lineWidth = S / 14; g.strokeStyle = c2;
    g.strokeRect(S * 0.08, S * 0.08, S * 0.84, S * 0.84);
    g.strokeRect(S * 0.32, S * 0.42, S * 0.36, S * 0.4);
  } else if (kind === 'stripes') {
    for (let i = -2; i < 4; i++) { g.beginPath(); g.moveTo(i * S / 2, 0); g.lineTo(i * S / 2 + S / 4, 0); g.lineTo(i * S / 2 + S / 4 - S, S); g.lineTo(i * S / 2 - S, S); g.closePath(); g.fill(); }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  texCache.set(key, t);
  return t;
}

const matCache = new Map();
export function mat(color, map = null, extra = {}) {
  const key = `${color}|${map?.uuid || ''}|${JSON.stringify(extra)}`;
  if (matCache.has(key)) return matCache.get(key);
  const m = PERF_LITE
    ? new THREE.MeshLambertMaterial({ color: map ? '#ffffff' : color, map, ...extra })
    : new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : color, map, roughness: 0.5, metalness: 0.02, ...extra });
  matCache.set(key, m);
  return m;
}

/** The maps a prim's faces wear (a cylinder: side, top, bottom), for colours c1/c2. */
function faceMaps(p, c1, c2) {
  const pat = p.pattern ? patternTex(p.pattern, c1, c2 || '#ffffff') : null;
  if (p.shape !== 'cyl') return [pat];
  // A split disc: the colours on its top only; the side in one colour.
  const top = pat && (p.pattern === 'split' || p.pattern === 'rings') ? pat : pat && p.pattern !== 'dots' ? pat : null;
  return [p.pattern === 'split' ? null : pat, top, null];
}
/** A prim in a team's colours: its own materials, so a new pair of clubs can repaint it in place. */
const tinted = (p) => TINTED.has(p.color) || (p.color2 && TINTED.has(p.color2));
const TINTED = new Set([0, 1].flatMap((t) => [tint[t].main, tint[t].light, tint[t].walk, tint[t].dark, TEAMS[t].color, TEAMS[t].dark]));
function paint(mesh, p, recolor) {
  const c1 = recolor(p.color), c2 = p.color2 && recolor(p.color2);
  const maps = faceMaps(p, c1, c2);
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  mats.forEach((m, i) => { const map = maps[i] ?? null; if (m.map !== map) { m.map = map; m.needsUpdate = true; } m.color.set(map ? '#ffffff' : c1); });
}
/**
 * The tinted pieces' materials: one per look (colours, pattern, face), shared by every piece that looks the
 * same -- one per piece made the frame's draw setup ~3x slower -- and repainted in place for new clubs.
 */
const tintMats = new Map();
function primMesh(p) {
  const pat = p.pattern ? patternTex(p.pattern, p.color, p.color2 || '#ffffff') : null;
  const glow = p.mat === 'bounce' ? { emissive: new THREE.Color(p.color).multiplyScalar(0.25) } : p.mat === 'bumper' ? { emissive: new THREE.Color(p.color2 || '#7dfcff').multiplyScalar(0.35) } : {};
  // (A split disc keeps the cylinder's own 0..1 cap UVs: one tile = the whole top, cut down the middle.)
  const geo = primGeometry(p, !!pat && !(p.shape === 'cyl' && (p.pattern === 'split' || p.pattern === 'dots')));
  const own = tinted(p);
  const fresh = (map) => (PERF_LITE ? new THREE.MeshLambertMaterial({ color: map ? '#ffffff' : p.color, map, ...glow }) : new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : p.color, map, roughness: 0.5, metalness: 0.02, ...glow }));
  const mk = (map, face) => {
    if (!own) return mat(p.color, map, glow);
    const key = `${p.color}|${p.color2}|${p.pattern}|${p.shape}|${face}|${p.mat}`;
    if (!tintMats.has(key)) tintMats.set(key, fresh(map));
    return tintMats.get(key);
  };
  const maps = faceMaps(p, p.color, p.color2);
  const material = p.shape === 'cyl' ? maps.map((m, i) => mk(m, i)) : mk(maps[0], 0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = !PERF_LITE && (p.moving || p.tag === 'support' || p.tag === 'board');
  mesh.receiveShadow = !PERF_LITE;
  return mesh;
}

// ------------------------------------------------------------ the world
/**
 * The stadium is authored in Pink's and Blue's colours; a match's two clubs (board.teams: { color, light, dark,
 * accent }) repaint them -- the halves, walkways, alcoves, discs and statues. null keeps Pink v Blue.
 */
function recolorer(clubs) {
  if (!clubs) return (c) => c;
  const map = new Map();
  for (const t of [0, 1]) {
    const T = tint[t], K = clubs[t];
    map.set(T.main, K.color); map.set(TEAMS[t].color, K.color); map.set(T.light, K.light); map.set(T.walk, K.walk || K.light);
    map.set(T.dark, K.dark); map.set(TEAMS[t].dark, K.dark);
  }
  return (c) => map.get(c) ?? c;
}

/** Throw a world away: its meshes, and the material and texture caches it filled (a new one rebuilds them). */
export function disposeWorld(w) {
  disposeTree(w.scene);
  matCache.clear(); texCache.clear(); tintMats.clear();
}

/**
 * The stadium, built ONCE per arena. A new match's clubs repaint it in place (setClubs): rebuilding it froze
 * the page for half a second at every match start and every return to the lobby -- long enough for the music
 * scheduler (150 ms ahead) to drop notes (the play test's stuttering music).
 */
export function buildWorld(arena) {
  const th = arena.theme;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(th.skyHorizon);
  scene.fog = new THREE.Fog(th.fog || th.skyHorizon, 90, 320);
  scene.add(skyDome(th.skyTop, th.skyHorizon));
  // (The shadow camera stays over the whole stadium: following the bean made every shadow edge shimmer.)
  const sun = sunlight(scene, { extent: 30 });
  sun.follow(0, 0, 0);
  sun.follow = () => {};

  const movers = [], paints = [];
  for (const p of arena.prims) {
    if (p.hidden || p.ghost) continue;
    const mesh = primMesh(p);
    if (tinted(p)) paints.push({ mesh, p });
    place(mesh, pose(p, 0));
    scene.add(mesh);
    if (p.moving) movers.push({ p, mesh });
  }
  const crests = markings(scene, arena);
  const hoops = buildHoops(scene, arena);
  const crowd = buildCrowd(scene, arena);

  return {
    scene, sun, hoops, crowd,
    /** Dress the stadium in a match's two clubs (board.teams), or back in Pink and Blue (null). */
    setClubs(clubs) {
      const recolor = recolorer(clubs);
      for (const { mesh, p } of paints) paint(mesh, p, recolor);
      crests.forEach((m, k) => m.material.color.set(clubs ? clubs[arena.hoops[k].team].color : TEAMS[arena.hoops[k].team].color));
      crowd.setClubs(clubs);
    },
    update(t, now) {
      for (const { p, mesh } of movers) place(mesh, pose(p, t));
      hoops.update(now);
      crowd.update(now);
    },
  };
}

/** The painted lines: the halfway line, the centre circle and spot, a team crest in each half. */
function markings(scene, arena) {
  const white = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const flat = (geo, x, z, y = 0.012) => { const m = new THREE.Mesh(geo, white); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.renderOrder = 1; scene.add(m); return m; };
  flat(new THREE.PlaneGeometry(arena.bounds.x * 2 - 4, 0.18), 0, 0);
  flat(new THREE.RingGeometry(1.0, 1.18, 40), 0, 0);
  flat(new THREE.CircleGeometry(0.28, 20), 0, 0);
  // Each team's crest near its own side of the centre: a big soft blob of its colour with a bean face.
  return arena.hoops.map((H) => {
    const c = new THREE.MeshBasicMaterial({ color: TEAMS[H.team].color, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const m = new THREE.Mesh(new THREE.CircleGeometry(1.4, 6), c);
    m.rotation.x = -Math.PI / 2;
    m.position.set(H.z < 0 ? -2.6 : 2.6, 0.013, H.z < 0 ? -3.2 : 3.2);
    scene.add(m);
    return m;
  });
}
