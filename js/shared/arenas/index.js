// The arenas. v1.0 has Crown Jam's one stadium; v1.3 adds its rotating-hammers
// variant here (an arena id the room picks between, like Tumble's courses).

import { compileArena } from '../arena.js';
import { stadiumDef } from './stadium.js';

const DEFS = { stadium: stadiumDef };
export const ARENA_IDS = Object.keys(DEFS);
const cache = new Map();

/** The compiled arena `id` (compiled once, then shared by every room in this process). */
export function getArena(id = 'stadium') {
  if (!DEFS[id]) id = 'stadium';
  if (!cache.has(id)) cache.set(id, compileArena(DEFS[id]()));
  return cache.get(id);
}
