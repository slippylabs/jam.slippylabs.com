// A seeded RNG whose whole state is ONE number kept on a plain object, so a
// room or a minigame state stays serialisable data and a replay from the same
// seed and inputs gives the same game. The step is mulberry32, the estate's
// standard (SlipKit core/rng.js), written against a state field instead of a
// closure.

export function seedOf(n) { return (n >>> 0) || 0x9e3779b9; }

/** The next float in [0,1), advancing `o.rs`. */
export function rand(o) {
  o.rs = (o.rs + 0x6D2B79F5) >>> 0;
  let t = o.rs;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const randInt = (o, n) => Math.floor(rand(o) * n);            // 0..n-1
export const randRange = (o, lo, hi) => lo + (hi - lo) * rand(o);
export const randPick = (o, arr) => arr[randInt(o, arr.length)];
export function shuffle(o, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(o, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export function weighted(o, items) {
  let total = 0;
  for (const it of items) total += it.w;
  let r = rand(o) * total;
  for (const it of items) { r -= it.w; if (r < 0) return it; }
  return items[items.length - 1];
}
/** A closure RNG for callers that want one (bots), drawing from an object's state. */
export const rngFn = (o) => () => rand(o);
