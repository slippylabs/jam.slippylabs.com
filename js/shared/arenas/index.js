// The arenas: Crown Jam's stadium, and (v1.3) its rotating-hammers variant from
// the Jan 30 update. The host picks one in the lobby, or Random.

import { compileArena } from '../arena.js';
import { stadiumDef } from './stadium.js';

const DEFS = { stadium: () => stadiumDef(), hammers: () => stadiumDef({ hammers: true }) };
export const ARENA_INFO = Object.keys(DEFS).map((id) => { const d = DEFS[id](); return { id, name: d.name, blurb: d.blurb }; });
export const ARENA_IDS = Object.keys(DEFS);
const cache = new Map();

/** The compiled arena `id` (compiled once, then shared by every room in this process). */
export function getArena(id = 'stadium') {
  if (!DEFS[id]) id = 'stadium';
  if (!cache.has(id)) cache.set(id, compileArena(DEFS[id]()));
  return cache.get(id);
}
