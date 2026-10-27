// The locker: everything a crown can buy, in four slots. Shared by the
// server (prices, what a look may hold) and the browser (names, the locker,
// how a bean wears it). Imports nothing.
//
// A look is { skin, hat, face, trail }, each an item id or null. Your bean's
// colour is your seat's and always free; a skin paints over it.

export const SLOTS = ['skin', 'hat', 'face', 'trail'];
export const SLOT_NAMES = { skin: 'Skins', hat: 'Hats', face: 'Faces', trail: 'Trails' };

export const ITEMS = [
  { id: 'hat.party', slot: 'hat', name: 'Party hat', price: 1 },
  { id: 'hat.cone', slot: 'hat', name: 'Traffic cone', price: 1 },
  { id: 'hat.bunny', slot: 'hat', name: 'Bunny ears', price: 2 },
  { id: 'hat.viking', slot: 'hat', name: 'Viking helmet', price: 3 },
  { id: 'hat.propeller', slot: 'hat', name: 'Propeller cap', price: 3 },
  { id: 'hat.crown', slot: 'hat', name: 'Royal crown', price: 5 },
  { id: 'face.googly', slot: 'face', name: 'Googly eyes', price: 1 },
  { id: 'face.smug', slot: 'face', name: 'Smug', price: 1 },
  { id: 'face.shades', slot: 'face', name: 'Shades', price: 2 },
  { id: 'face.stars', slot: 'face', name: 'Starry eyes', price: 2 },
  { id: 'skin.stripes', slot: 'skin', name: 'Candy stripes', price: 2 },
  { id: 'skin.spots', slot: 'skin', name: 'Polka dots', price: 2 },
  { id: 'skin.sunset', slot: 'skin', name: 'Sunset fade', price: 3 },
  { id: 'skin.galaxy', slot: 'skin', name: 'Galaxy', price: 4 },
  { id: 'skin.gold', slot: 'skin', name: 'Solid gold', price: 5 },
  { id: 'trail.bubbles', slot: 'trail', name: 'Bubbles', price: 2 },
  { id: 'trail.sparkles', slot: 'trail', name: 'Sparkles', price: 3 },
  { id: 'trail.hearts', slot: 'trail', name: 'Hearts', price: 3 },
];
export const ITEM = Object.fromEntries(ITEMS.map((it) => [it.id, it]));

export const EMPTY_LOOK = Object.freeze({ skin: null, hat: null, face: null, trail: null });

/**
 * A look made safe: only known items, each in its own slot, and (when `owned` is given) only items that
 * are owned. Anything else is dropped to null, never an error.
 */
export function cleanLook(look, owned = null) {
  const out = { ...EMPTY_LOOK };
  if (!look || typeof look !== 'object') return out;
  for (const slot of SLOTS) {
    const id = look[slot];
    const it = typeof id === 'string' ? ITEM[id] : null;
    if (it && it.slot === slot && (!owned || owned.includes(id))) out[slot] = id;
  }
  return out;
}

/** A random free look for a bot: sometimes a hat, sometimes a face (they show the locker off). */
export function botLook(rnd) {
  const pick = (slot) => { const a = ITEMS.filter((it) => it.slot === slot); return a[Math.floor(rnd() * a.length)].id; };
  return { ...EMPTY_LOOK, hat: rnd() < 0.45 ? pick('hat') : null, face: rnd() < 0.3 ? pick('face') : null };
}
