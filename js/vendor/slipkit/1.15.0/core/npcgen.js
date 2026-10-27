// Random NPCs and animals: a town's worth of different people from one seed.
//
//   randomNpc({ role: 'guard', seed: 7 })        -> character params
//   npcVariants('villager', 12, seed)            -> 12 DIFFERENT villagers
//   randomAnimal({ kind: 'dog', seed })          -> animal params
//
// A role is weights, not code: which outfits, which bodies, which extra parts
// and which colours. Every result is ordinary `character` params (parts,
// palette, body sliders), so the NPC Maker can open it and change anything.

import { mulberry32 } from './rng.js';
import { OUTFITS, PARTS } from './assets/parts.js';
import { ANIMAL_PRESETS, normalizeAnimal } from './assets/animal.js';

/** Body types: presets of the character's proportion sliders. */
export const BODY_PRESETS = {
  adult: {},
  child: { height: 1.2, head: 1.35, legs: 0.92, build: 0.88, arms: 0.95 },
  teen: { height: 1.6, head: 1.12, build: 0.86, legs: 1.04 },
  elder: { height: 1.68, build: 0.95, stoop: 0.6, head: 1.04 },
  stocky: { height: 1.72, build: 1.32, belly: 0.6, shoulders: 1.1 },
  lanky: { height: 1.95, build: 0.74, legs: 1.14, arms: 1.1, torso: 1.06 },
  strong: { height: 1.88, build: 1.22, shoulders: 1.22, arms: 1.05, torso: 1.04 },
  dwarf: { height: 1.3, build: 1.42, legs: 0.8, head: 1.18, torso: 1.12, shoulders: 1.18, arms: 0.92 },
  gnome: { height: 0.92, build: 1.05, head: 1.55, legs: 0.86 },
  ogre: { height: 2.6, build: 1.55, head: 0.86, arms: 1.15, shoulders: 1.25, belly: 0.8, legs: 0.9 },
};
export const BODY_KINDS = Object.keys(BODY_PRESETS);

const SKIN = ['#f6d6b8', '#eec4a0', '#e8b890', '#d9a477', '#c68e5e', '#a8714a', '#8a5a3a', '#6a4229', '#4e2f1c'];
const HAIR = ['#141010', '#2a1a10', '#4a2e1a', '#6a3e1e', '#8a5426', '#b07834', '#d8b060', '#e8d8a0', '#a83a1a'];
const GREY = ['#8a8a8a', '#b4b4b0', '#d8d8d4', '#eeeeea'];
const EYES = ['#101418', '#2a1a10', '#2a4a6a', '#3a5a2a', '#4a3a2a'];
const FAB = {
  earthy: ['#7a6a4a', '#5a4a32', '#8a7a5a', '#6a5a3a', '#4a5a3a', '#7a3a2a', '#8a6a4a', '#5a5a4a'],
  bright: ['#a83a3a', '#3a6aa8', '#3a8a5a', '#c8a030', '#8a3a8a', '#2a8a8a', '#d8682a', '#5a4aa8'],
  noble: ['#5a2a6a', '#2a3a6a', '#7a1a2a', '#1a4a3a', '#3a2a5a', '#6a2a3a'],
  dark: ['#2a2a2e', '#3a3a42', '#2e2a26', '#262e2a', '#34282a'],
  pale: ['#e8e0d0', '#d8d0c0', '#f0ece4', '#c8c0b0'],
  military: ['#4a5438', '#3e4832', '#5a5a48', '#4a4a3a', '#2a3a4a'],
  metal: ['#8a96a4', '#9aa4ae', '#7a8490', '#a8b0b8'],
  leather: ['#5a3a22', '#6a4a2a', '#4a3020', '#7a5232', '#3a2818'],
  gold: ['#c89d38', '#d8b040', '#b88a28', '#e8c040'],
};

/**
 * Roles. `outfits` are OUTFITS keys with weights; `bodies` BODY_PRESETS keys;
 * `extra` adds a part per slot by chance (`[chance, { kind: weight }]`);
 * `fabric` picks the families the outfit, trim and accent come from.
 */
export const ROLES = {
  villager: { label: 'Villager', outfits: { villager: 4, none: 2, bard: 1, maid: 1 }, bodies: { adult: 6, stocky: 2, lanky: 1, elder: 1, teen: 1 }, fabric: ['earthy', 'pale', 'earthy'], extra: { hat: [0.3, { cap: 2, strawhat: 1, beanie: 1, bandana: 1 }], beard: [0.25, { full: 1, moustache: 1, stubble: 2, goatee: 1 }], heldR: [0.25, { basket: 2, mug: 1, flower: 1, broom: 1, book: 1 }] } },
  farmer: { label: 'Farmer', outfits: { farmer: 3, villager: 1 }, bodies: { adult: 4, stocky: 2, elder: 1, strong: 1 }, fabric: ['earthy', 'pale', 'earthy'], extra: { heldR: [0.6, { pitchfork: 3, basket: 2, broom: 1 }], beard: [0.3, { full: 1, stubble: 2, moustache: 1 }] } },
  merchant: { label: 'Merchant', outfits: { merchant: 2, merchant2: 2, innkeeper: 1 }, bodies: { adult: 3, stocky: 3, elder: 1 }, fabric: ['bright', 'pale', 'gold'], extra: { heldL: [0.5, { coins: 3, book: 1 }], beard: [0.3, { moustache: 2, goatee: 1, full: 1 }], face: [0.2, { glasses: 1 }] } },
  guard: { label: 'Guard', outfits: { guard: 3, guard2: 3, soldier: 1 }, bodies: { adult: 3, strong: 3, stocky: 1 }, fabric: ['military', 'bright', 'gold'], extra: { heldR: [0.7, { spear: 3, sword: 2 }], heldL: [0.3, { shield: 1 }] } },
  soldier: { label: 'Soldier', outfits: { soldier: 3, scout: 1, heavy: 1 }, bodies: { adult: 3, strong: 2, lanky: 1 }, fabric: ['military', 'military', 'dark'], extra: { heldR: [0.4, { blaster: 1 }] } },
  knight: { label: 'Knight', outfits: { knight: 4, guard: 1 }, bodies: { strong: 3, adult: 2 }, fabric: ['noble', 'pale', 'gold'], extra: { back: [0.3, { cape: 1 }] } },
  noble: { label: 'Noble', outfits: { noble: 4, merchant: 1 }, bodies: { adult: 3, lanky: 1, stocky: 1, elder: 1 }, fabric: ['noble', 'pale', 'gold'], extra: { hat: [0.3, { tophat: 2, cap: 1 }], face: [0.2, { glasses: 1 }], back: [0.2, { cape: 1 }], heldR: [0.2, { wand: 1, book: 1 }] } },
  royal: { label: 'Royal', outfits: { king: 1 }, bodies: { adult: 2, elder: 1, stocky: 1 }, fabric: ['noble', 'pale', 'gold'], extra: { beard: [0.5, { full: 2, braided: 1 }] } },
  monk: { label: 'Monk', outfits: { monk: 4, cleric: 2 }, bodies: { adult: 3, elder: 2, stocky: 1 }, fabric: ['earthy', 'earthy', 'leather'], extra: { heldR: [0.4, { book: 2, staff: 1, lantern: 1 }], beard: [0.3, { full: 1, stubble: 1 }] } },
  blacksmith: { label: 'Blacksmith', outfits: { blacksmith: 4 }, bodies: { strong: 3, stocky: 2 }, fabric: ['leather', 'earthy', 'metal'], extra: { heldR: [0.7, { hammer: 1 }], beard: [0.5, { full: 2, stubble: 1, braided: 1 }] } },
  innkeeper: { label: 'Innkeeper', outfits: { innkeeper: 4, chef: 1 }, bodies: { stocky: 3, adult: 2 }, fabric: ['bright', 'pale', 'earthy'], extra: {} },
  chef: { label: 'Chef', outfits: { chef: 1 }, bodies: { stocky: 2, adult: 2 }, fabric: ['pale', 'pale', 'bright'], extra: { beard: [0.3, { moustache: 1 }] } },
  miner: { label: 'Miner', outfits: { miner: 4 }, bodies: { stocky: 2, strong: 2, dwarf: 2 }, fabric: ['earthy', 'dark', 'metal'], extra: {} },
  fisher: { label: 'Fisher', outfits: { fisher: 3, villager: 1 }, bodies: { adult: 2, elder: 1, stocky: 1 }, fabric: ['bright', 'pale', 'dark'], extra: {} },
  hunter: { label: 'Hunter', outfits: { hunter: 3, ranger: 2, scout: 1 }, bodies: { adult: 2, lanky: 2, strong: 1 }, fabric: ['earthy', 'leather', 'earthy'], extra: { beard: [0.3, { stubble: 2, full: 1 }] } },
  bandit: { label: 'Bandit', outfits: { bandit: 3, rogue: 2, pirate: 1 }, bodies: { adult: 2, lanky: 2, strong: 1 }, fabric: ['dark', 'dark', 'bright'], extra: { heldR: [0.5, { sword: 2, axe: 1 }] } },
  pirate: { label: 'Pirate', outfits: { pirate: 4 }, bodies: { adult: 2, stocky: 1, strong: 1 }, fabric: ['bright', 'pale', 'gold'], extra: { heldR: [0.5, { sword: 2, mug: 1 }] } },
  wizard: { label: 'Wizard', outfits: { wizard: 3, wizard2: 3 }, bodies: { elder: 3, adult: 1, lanky: 1 }, fabric: ['noble', 'gold', 'gold'], extra: { heldR: [0.6, { staff: 3, wand: 1, book: 1 }] } },
  scholar: { label: 'Scholar', outfits: { scholar: 4, cleric: 1 }, bodies: { adult: 2, elder: 2, lanky: 1 }, fabric: ['noble', 'pale', 'gold'], extra: { beard: [0.3, { goatee: 1, full: 1 }] } },
  child: { label: 'Child', outfits: { none: 2, villager: 2, bard: 1 }, bodies: { child: 1 }, fabric: ['bright', 'pale', 'bright'], extra: { hat: [0.3, { cap: 2, beanie: 1, flowers: 1 }], heldR: [0.3, { flower: 2, book: 1, basket: 1 }] }, noBeard: true },
  elder: { label: 'Elder', outfits: { villager: 2, none: 1, monk: 1, scholar: 1 }, bodies: { elder: 1 }, fabric: ['earthy', 'pale', 'dark'], extra: { beard: [0.5, { full: 2, moustache: 1 }], heldR: [0.5, { staff: 2, lantern: 1 }], face: [0.3, { glasses: 1 }] }, grey: true },
  viking: { label: 'Viking', outfits: { viking: 3 }, bodies: { strong: 3, stocky: 1 }, fabric: ['earthy', 'leather', 'gold'], extra: {} },
  bard: { label: 'Bard', outfits: { bard: 3, noble: 1 }, bodies: { adult: 2, lanky: 2 }, fabric: ['bright', 'bright', 'gold'], extra: {} },
  maid: { label: 'Servant', outfits: { maid: 3, innkeeper: 1 }, bodies: { adult: 3, teen: 1 }, fabric: ['dark', 'pale', 'pale'], extra: {} },
  scifi: { label: 'Sci-fi crew', outfits: { astronaut: 2, cyborg: 1, soldier: 1, scout: 1 }, bodies: { adult: 3, lanky: 1, strong: 1 }, fabric: ['pale', 'bright', 'metal'], extra: { heldR: [0.3, { blaster: 1 }] } },
  undead: { label: 'Undead', outfits: { skeleton: 1 }, bodies: { adult: 2, lanky: 1 }, fabric: ['dark', 'dark', 'metal'], extra: { heldR: [0.5, { sword: 1, spear: 1 }] }, skin: ['#dfd8c8'] },
  goblin: { label: 'Goblin', outfits: { goblin: 1 }, bodies: { gnome: 2, child: 1 }, fabric: ['earthy', 'leather', 'earthy'], extra: { heldR: [0.5, { axe: 1, torch: 1, spear: 1 }] }, skin: ['#6a9a3a', '#5a8a3a', '#7aa04a', '#4a7a3a'], noBeard: true },
  angel: { label: 'Angel', outfits: { angel: 1 }, bodies: { adult: 2, lanky: 1 }, fabric: ['pale', 'pale', 'gold'], extra: {} },
  ogre: { label: 'Ogre', outfits: { none: 2, villager: 1 }, bodies: { ogre: 1 }, fabric: ['earthy', 'leather', 'earthy'], extra: { bottom: [0.8, { loincloth: 1 }], heldR: [0.5, { hammer: 1, axe: 1 }] }, skin: ['#8aa05a', '#a08a6a', '#7a8a6a'], noBeard: true },
};
export const ROLE_KINDS = Object.keys(ROLES);

const weighted = (rnd, w) => {
  const e = Object.entries(w), tot = e.reduce((s, [, v]) => s + v, 0);
  let x = rnd() * tot;
  for (const [k, v] of e) { x -= v; if (x < 0) return k; }
  return e[e.length - 1][0];
};
const pick = (rnd, a) => a[Math.floor(rnd() * a.length)];
const r2 = (v) => Math.round(v * 100) / 100;
const jitter = (rnd, v, amt) => r2(v * (1 + (rnd() * 2 - 1) * amt));

/** Lighten or darken a hex colour by f (0.85 = darker). */
function shade(hex, f) {
  const c = [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * One NPC. `lock` keeps choices: `{ body: 'stocky', parts: { hat: 'cap' },
 * palette: { skin: '#...' } }` pins those and randomizes the rest -- the
 * NPC Maker's padlocks.
 */
export function randomNpc({ role = 'villager', seed = 1, lock = {} } = {}) {
  const R = ROLES[role] || ROLES.villager;
  const rnd = mulberry32(((seed >>> 0) * 2654435761 + 0x9e37) >>> 0);
  const outfit = weighted(rnd, R.outfits);
  const body = lock.body && BODY_PRESETS[lock.body] ? lock.body : weighted(rnd, R.bodies);
  const B = BODY_PRESETS[body];
  // Jittered, then held inside the character's own ranges (an ogre's build is already at the top).
  const LIM = { height: [0.4, 4], build: [0.6, 1.6], head: [0.6, 1.8], legs: [0.75, 1.25], torso: [0.8, 1.25], arms: [0.8, 1.2], shoulders: [0.8, 1.3], belly: [0, 1], stoop: [0, 1] };
  const J = (k, v, amt) => Math.max(LIM[k][0], Math.min(LIM[k][1], jitter(rnd, v, amt)));
  const p = {
    height: J('height', B.height ?? 1.8, 0.05),
    build: J('build', B.build ?? 1, 0.06),
    head: J('head', B.head ?? 1, 0.04),
    legs: J('legs', B.legs ?? 1, 0.03),
  };
  for (const k of ['torso', 'arms', 'shoulders']) if (B[k] !== undefined) p[k] = J(k, B[k], 0.03);
  if (B.belly) p.belly = J('belly', B.belly, 0.2);
  if (B.stoop) p.stoop = J('stoop', B.stoop, 0.15);
  p.hair = weighted(rnd, { short: 4, long: 3, none: 1 });
  if (outfit !== 'none') p.costume = outfit;
  // Extra parts, each by chance.
  const parts = {};
  for (const [slot, [chance, kinds]] of Object.entries(R.extra || {})) if (rnd() < chance) parts[slot] = weighted(rnd, kinds);
  if (R.noBeard) parts.beard = 'none';
  else if (!parts.beard && body !== 'child' && rnd() < 0.15) parts.beard = weighted(rnd, { stubble: 2, moustache: 1, goatee: 1, full: 1 });
  Object.assign(parts, lock.parts || {});
  if (Object.keys(parts).length) p.parts = parts;
  // Colours: skin and hair from people, clothes from the role's families.
  const [fa, fb, fc] = R.fabric;
  const outfitPal = OUTFITS[outfit]?.palette || {};
  const hairCol = R.grey || body === 'elder' ? pick(rnd, GREY) : pick(rnd, HAIR);
  const pal = {
    skin: pick(rnd, R.skin || SKIN),
    hair: hairCol,
    eyes: pick(rnd, EYES),
    shirt: shade(pick(rnd, FAB[fb]), 0.9 + rnd() * 0.2),
    pants: shade(pick(rnd, FAB.earthy.concat(FAB.dark)), 0.85 + rnd() * 0.3),
    shoes: pick(rnd, FAB.leather),
    outfit: shade(rnd() < 0.5 && outfitPal.outfit ? outfitPal.outfit : pick(rnd, FAB[fa]), 0.88 + rnd() * 0.24),
    trim: rnd() < 0.5 && outfitPal.trim ? outfitPal.trim : pick(rnd, FAB[fb]),
    accent: rnd() < 0.5 && outfitPal.accent ? outfitPal.accent : pick(rnd, FAB[fc]),
    leather: pick(rnd, FAB.leather),
    metal: pick(rnd, FAB.metal),
  };
  // The ORIGINAL costumes colour their pieces with the shirt; give the shirt the outfit colour there.
  if (Object.values(PARTS).some((slot) => Object.values(slot).some((pt) => pt.legacy === outfit))) pal.shirt = pal.outfit;
  p.palette = { ...pal, ...(lock.palette || {}) };
  return p;
}

/** What tells two NPCs apart at a glance: outfit, worn parts, body and main colours. */
export function npcSignature(p) {
  return JSON.stringify([p.costume || 'none', p.parts || {}, Math.round((p.height || 1.8) * 10), Math.round((p.build || 1) * 10), p.hair, p.palette?.skin, p.palette?.outfit, p.palette?.shirt, p.palette?.hair]);
}

/** n different NPCs of one role (or a mix: `role` may be { guard: 2, villager: 5 }). */
export function npcVariants(role, n, seed = 1, lock = {}) {
  const out = [], seen = new Set();
  const rnd = mulberry32(((seed >>> 0) ^ 0x5bd1e995) >>> 0);
  for (let tries = 0; out.length < n && tries < n * 40; tries++) {
    const r = typeof role === 'string' ? role : weighted(rnd, role);
    const p = randomNpc({ role: r, seed: Math.floor(rnd() * 2 ** 31), lock });
    const sig = npcSignature(p);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ role: r, params: p });
  }
  return out;
}

/** Coat colours per kind: [body, belly?, legs?, accent?] -- missing entries keep the kind's own. */
const COATS = {
  dog: [['#a87a4a'], ['#2a2420', '#c8a070', '#2a2420'], ['#f0ece4', '#f0ece4', '#f0ece4', '#2a2420'], ['#d8a850', '#f0dcb0', '#d8a850'], ['#5a3a24', '#c8a070', '#5a3a24'], ['#8a8a8a', '#e8e8e4', '#8a8a8a']],
  cat: [['#d08840'], ['#3a3a3e', '#e8e8e4', '#3a3a3e'], ['#f0ece4', '#f0ece4', '#f0ece4'], ['#8a8a8e', '#d8d8d4', '#8a8a8e'], ['#141414', '#141414', '#141414']],
  horse: [['#7a4a2a'], ['#3a2418', '#3a2418', '#2a1a12'], ['#a0602a', '#a0602a', '#a0602a', '#e8d8b0'], ['#d8d4cc', '#d8d4cc', '#c8c4bc', '#f0ece4'], ['#1a1614', '#1a1614', '#1a1614']],
  cow: [['#f2efe8'], ['#5a3a24', '#e8dcc8', '#5a3a24', '#f0ece4'], ['#2a2420', '#2a2420', '#2a2420', '#f0ece4'], ['#a8683a', '#e8dcc8', '#a8683a', '#f0ece4']],
  sheep: [['#ece6d8'], ['#2a2622', '#2a2622'], ['#d8ccb4']],
  pig: [['#eaa8a0'], ['#3a2e2a', '#4a3a34', '#3a2e2a'], ['#d8a088', '#e8b8a0', '#d8a088', '#3a2e2a']],
  wolf: [['#7a7a7e'], ['#4a4a4e', '#8a8a8e'], ['#d8d4cc', '#f0ece4', '#d8d4cc'], ['#8a6a4a', '#d8c8a8', '#8a6a4a']],
  fox: [['#d0602a'], ['#c8c4bc', '#f4ece0', '#3a3a3a'], ['#a04020']],
  deer: [['#a0683a'], ['#8a5a32'], ['#b88050']],
  bear: [['#4a3222'], ['#1e1a18', '#2a2420', '#1e1a18'], ['#f0ece4', '#f0ece4', '#f0ece4'], ['#8a5a32', '#9a6a42', '#7a4a2a']],
  boar: [['#4e3e32'], ['#3a2e26'], ['#6a5242']],
};

export function randomAnimal({ kind = 'dog', seed = 1 } = {}) {
  const rnd = mulberry32(((seed >>> 0) * 2246822519 + 0x27d4) >>> 0);
  const base = normalizeAnimal({ kind });
  const coat = pick(rnd, COATS[kind] || [[base.palette.body]]);
  const pal = {};
  if (coat[0]) { pal.body = coat[0]; pal.head = coat[0]; }
  if (coat[1]) pal.belly = coat[1];
  if (coat[2]) pal.legs = coat[2];
  if (coat[3]) pal.accent = coat[3];
  if (kind === 'sheep' && coat[0] !== '#ece6d8') pal.head = '#2a2622';
  const f = 0.92 + rnd() * 0.16;
  return {
    kind,
    height: r2(base.height * f),
    length: r2(base.length * (0.95 + rnd() * 0.1)),
    build: r2(base.build * (0.92 + rnd() * 0.16)),
    head: r2(base.head * (0.95 + rnd() * 0.1)),
    tailAngle: Math.round(base.tailAngle + (rnd() - 0.5) * 20),
    ...(kind === 'cow' ? { spots: rnd() < 0.7 } : {}),
    palette: pal,
  };
}
export const ANIMAL_ROLE_KINDS = Object.keys(ANIMAL_PRESETS);
