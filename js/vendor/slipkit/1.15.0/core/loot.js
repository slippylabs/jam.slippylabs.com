// SlipKit core/loot: scaling chest loot drops, tiered weapons, visual gold
// scaling, and inter-round shop economy.
//
// PURE and deterministic: uses provided RNG or seeded generator, never touches
// DOM, window or three.js, so it can run under node or in any engine actor.

export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

export const RARITY_COLORS = {
  common: '#94a3b8',
  uncommon: '#22c55e',
  rare: '#3b82f6',
  epic: '#a855f7',
  legendary: '#f59e0b',
};

export const GOLD_BREAKPOINTS = [
  { max: 45, model: 'goldCoins', label: 'Gold Coins' },
  { max: 140, model: 'goldPouch', label: 'Gold Pouch' },
  { max: 280, model: 'goldIngot', label: 'Gold Bullion Bars' },
  { max: Infinity, model: 'treasureHoard', label: 'Treasure Hoard' },
];

/**
 * Returns the 3D model asset name for a given gold amount.
 * - <= 45g: goldCoins (loose coins / stacks)
 * - 46-140g: goldPouch (leather drawstring purse of coins)
 * - 141-280g: goldIngot (pyramid stack of stamped bullion bars)
 * - > 280g: treasureHoard (heaping mound of coins, ruby gems & chalice)
 */
export function goldModelForAmount(amount) {
  const g = Math.max(1, Math.round(amount || 0));
  for (const b of GOLD_BREAKPOINTS) {
    if (g <= b.max) return b.model;
  }
  return 'treasureHoard';
}

export const CHEST_TIERS = {
  chest: {
    name: 'Wooden Chest',
    baseGold: [15, 35],
    weights: { common: 65, uncommon: 28, rare: 7, epic: 0, legendary: 0 },
  },
  dungeonChest: {
    name: 'Dungeon Chest',
    baseGold: [30, 65],
    weights: { common: 40, uncommon: 42, rare: 16, epic: 2, legendary: 0 },
  },
  ironChest: {
    name: 'Reinforced Iron Chest',
    baseGold: [65, 130],
    weights: { common: 20, uncommon: 46, rare: 26, epic: 8, legendary: 0 },
  },
  treasureChest: {
    name: 'Ornate Treasure Chest',
    baseGold: [120, 240],
    weights: { common: 8, uncommon: 28, rare: 42, epic: 18, legendary: 4 },
  },
  royalGoldChest: {
    name: 'Royal Gold Lion Chest',
    baseGold: [220, 480],
    weights: { common: 0, uncommon: 14, rare: 40, epic: 34, legendary: 12 },
  },
};

export const WEAPON_LOOT_TABLE = {
  common: [
    { id: 'rondelDagger', name: 'Rondel Dagger', kind: 'melee', model: 'rondelDagger', damage: 28, rate: 0.25, range: 1.8, knock: 18, value: 45 },
    { id: 'quarterstaff', name: 'Hardwood Quarterstaff', kind: 'melee', model: 'quarterstaff', damage: 32, rate: 0.35, range: 2.4, knock: 35, value: 50 },
    { id: 'armingSword', name: 'Knight Arming Sword', kind: 'melee', model: 'armingSword', damage: 38, rate: 0.38, range: 2.1, knock: 25, value: 60 },
    { id: 'survivalBow', name: 'Survival Recurve Bow', kind: 'projectile', model: 'survivalBow', damage: 45, rate: 0.8, speed: 45, gravity: 0.4, knock: 22, value: 65 },
    { id: 'throwingKnives', name: 'Throwing Knives', kind: 'projectile', model: 'throwingKnives', damage: 30, rate: 0.3, speed: 52, gravity: 0.3, knock: 14, value: 55 },
  ],
  uncommon: [
    { id: 'falchion', name: 'Heavy Falchion', kind: 'melee', model: 'falchion', damage: 48, rate: 0.42, range: 2.1, knock: 35, value: 95 },
    { id: 'rapier', name: 'Swept-Hilt Rapier', kind: 'melee', model: 'rapier', damage: 42, rate: 0.28, range: 2.3, headMult: 2.0, knock: 20, value: 105 },
    { id: 'horsemansAxe', name: 'Horseman Cavalry Axe', kind: 'melee', model: 'horsemansAxe', damage: 52, rate: 0.45, range: 2.0, knock: 42, value: 110 },
    { id: 'spear', name: 'Infantry Thrusting Spear', kind: 'melee', model: 'spear', damage: 46, rate: 0.45, range: 3.2, knock: 30, value: 115 },
    { id: 'castillonDagger', name: 'Parrying Castillon Dagger', kind: 'melee', model: 'castillonDagger', damage: 38, rate: 0.24, range: 1.85, headMult: 2.2, knock: 16, value: 100 },
    { id: 'franciscaAxe', name: 'Francisca Throwing Axe', kind: 'projectile', model: 'franciscaAxe', damage: 55, rate: 0.6, speed: 40, gravity: 0.5, knock: 45, value: 120 },
  ],
  rare: [
    { id: 'longsword', name: 'Two-Handed Longsword', kind: 'melee', model: 'longsword', damage: 68, rate: 0.48, range: 2.6, knock: 50, value: 185 },
    { id: 'fellingAxe', name: 'Executioner Felling Axe', kind: 'melee', model: 'fellingAxe', damage: 78, rate: 0.58, range: 2.2, knock: 65, value: 210 },
    { id: 'morningstar', name: 'Spiked Morningstar', kind: 'melee', model: 'morningstar', damage: 62, rate: 0.45, range: 2.2, knock: 55, value: 195 },
    { id: 'windlassCrossbow', name: 'Heavy Windlass Arbalest', kind: 'projectile', model: 'windlassCrossbow', damage: 95, rate: 1.2, speed: 70, gravity: 0.2, headMult: 2.5, knock: 50, value: 240 },
    { id: 'bardiche', name: 'Heavy Crescent Bardiche', kind: 'melee', model: 'bardiche', damage: 75, rate: 0.55, range: 2.8, knock: 60, value: 220 },
    { id: 'poleaxe', name: 'Knightly Poleaxe', kind: 'melee', model: 'poleaxe', damage: 72, rate: 0.52, range: 2.9, knock: 55, value: 215 },
  ],
  epic: [
    { id: 'zweihander', name: 'Flammard Zweihander', kind: 'melee', model: 'zweihander', damage: 105, rate: 0.65, range: 3.0, knock: 85, value: 360 },
    { id: 'doubleAxe', name: 'Double Battle Axe', kind: 'melee', model: 'doubleAxe', damage: 98, rate: 0.60, range: 2.5, knock: 80, value: 340 },
    { id: 'warFlail', name: 'Chained Spiked War Flail', kind: 'melee', model: 'warFlail', damage: 88, rate: 0.48, range: 2.5, knock: 70, value: 325 },
    { id: 'krisDagger', name: 'Warlock Kris Dagger', kind: 'melee', model: 'krisDagger', damage: 65, rate: 0.22, range: 1.9, headMult: 2.5, knock: 25, value: 310 },
    { id: 'magicCrystalBall', name: 'Sorcerer Crystal Focus Orb', kind: 'beam', model: 'magicCrystalBall', damage: 18, rate: 0.05, range: 32, knock: 8, value: 380 },
    { id: 'bardLute', name: 'Bard Battle Lute', kind: 'beam', model: 'bardLute', damage: 15, rate: 0.05, range: 25, knock: 6, value: 330 },
  ],
  legendary: [
    { id: 'crystalSword', name: 'Enchanted Crystal Blade', kind: 'melee', model: 'crystalSword', damage: 135, rate: 0.38, range: 2.7, knock: 80, value: 580 },
    { id: 'spellbookArcane', name: 'Arcane Grimoire Catalyst', kind: 'projectile', model: 'spellbookArcane', damage: 120, splash: 90, radius: 4.2, speed: 38, rate: 0.7, knock: 90, value: 650 },
  ],
};

export const CONSUMABLE_ITEMS = [
  { id: 'potion', name: 'Health Draught', kind: 'consumable', model: 'potion', cost: 40, rarity: 'common', effect: { type: 'heal', amount: 50 }, desc: 'Restores 50 HP immediately' },
  { id: 'potionMana', name: 'Greater Healing Draught', kind: 'consumable', model: 'potionMana', cost: 75, rarity: 'uncommon', effect: { type: 'heal', amount: 100 }, desc: 'Fully restores health to maximum' },
  { id: 'potionStamina', name: 'Elixir of Swiftness', kind: 'consumable', model: 'potionStamina', cost: 110, rarity: 'rare', effect: { type: 'speed_buff', multiplier: 1.25, duration: 45 }, desc: '+25% Movement speed buff' },
  { id: 'rubyGem', name: 'Dragon Vitality Ruby', kind: 'upgrade', model: 'rubyGem', cost: 180, rarity: 'rare', effect: { type: 'max_hp', amount: 25 }, desc: 'Permanently increases Max HP by 25' },
  { id: 'ancientKey', name: 'Ancient Dungeon Key', kind: 'upgrade', model: 'ancientKey', cost: 150, rarity: 'rare', effect: { type: 'luck', amount: 15 }, desc: 'Grants +15% Luck on chest loot rolls' },
  { id: 'shield', name: 'Steel Armor Plating', kind: 'upgrade', model: 'shield', cost: 220, rarity: 'epic', effect: { type: 'defense', reduction: 0.15 }, desc: 'Reduces all incoming damage by 15%' },
  { id: 'chalice', name: 'Golden Chalice of Fortune', kind: 'upgrade', model: 'chalice', cost: 260, rarity: 'epic', effect: { type: 'gold_mult', multiplier: 1.3 }, desc: '+30% bonus gold earned on all rewards' },
];

/**
 * Calculates gold drop for a given chest and dungeon round.
 */
export function calculateGoldDrop(chestType = 'chest', round = 1, rng = Math.random) {
  const cfg = CHEST_TIERS[chestType] || CHEST_TIERS.chest;
  const [minG, maxG] = cfg.baseGold;
  const r = Math.max(1, round);
  // Gold multiplier scales smoothly with round number (+35% per round after round 1)
  const roundMult = 1 + (r - 1) * 0.35;
  const roll = minG + rng() * (maxG - minG);
  return Math.round(roll * roundMult);
}

/**
 * Rolls rarity tier based on chest weights, round progression, and luck.
 */
export function rollRarity(chestType = 'chest', round = 1, luck = 0, rng = Math.random) {
  const cfg = CHEST_TIERS[chestType] || CHEST_TIERS.chest;
  const r = Math.max(1, round);
  const w = { ...cfg.weights };

  // Round progression shifts common weights upwards to higher tiers
  const tierShift = Math.min(45, (r - 1) * 8 + luck * 0.5);
  w.common = Math.max(0, w.common - tierShift);
  w.uncommon += tierShift * 0.4;
  w.rare += tierShift * 0.35;
  w.epic += tierShift * 0.2;
  w.legendary += tierShift * 0.05;

  let total = 0;
  for (const k of RARITIES) total += w[k];
  let roll = rng() * total;
  for (const k of RARITIES) {
    if (roll < w[k]) return k;
    roll -= w[k];
  }
  return 'common';
}

/**
 * Generates full loot dropped by opening a chest.
 */
export function generateChestLoot({ chestType = 'chest', round = 1, luck = 0, rng = Math.random } = {}) {
  const gold = calculateGoldDrop(chestType, round, rng);
  const goldModel = goldModelForAmount(gold);
  const rarity = rollRarity(chestType, round, luck, rng);

  // Pick an item from the rolled rarity tier
  const pool = WEAPON_LOOT_TABLE[rarity] || WEAPON_LOOT_TABLE.common;
  const idx = Math.floor(rng() * pool.length);
  const weapon = { ...pool[idx], rarity };

  return {
    chestType,
    round,
    gold,
    goldModel,
    rarity,
    rarityColor: RARITY_COLORS[rarity],
    item: weapon,
  };
}

/**
 * Initializes a player's economy and shopping state.
 */
export function createEconomy({ initialGold = 0 } = {}) {
  return {
    gold: Math.max(0, initialGold),
    round: 1,
    totalEarned: Math.max(0, initialGold),
    totalSpent: 0,
    purchases: 0,
    luck: 0,
    bonusGoldMult: 1.0,
    damageReduction: 0,
    maxHpBonus: 0,
    speedBuff: 1.0,
  };
}

/**
 * Completes a dungeon round: calculates round clear bonus + kill bonus + gold mult,
 * updates economy, and advances round.
 */
export function completeRound(economy, { round = 1, kills = 0, headshots = 0, chestsOpened = 0 } = {}) {
  const r = Math.max(1, round);
  const baseBonus = r * 60 + kills * 15 + headshots * 10 + chestsOpened * 25;
  const clearBonus = Math.round(baseBonus * (economy.bonusGoldMult || 1.0));

  economy.gold += clearBonus;
  economy.totalEarned += clearBonus;
  economy.round = r + 1;

  return {
    round: r,
    nextRound: economy.round,
    clearBonus,
    stats: { kills, headshots, chestsOpened },
    newGold: economy.gold,
  };
}

/**
 * Generates shop inventory for inter-round shopping.
 * Stock scales with round difficulty, offering appropriate tier weapons,
 * consumables, and upgrades.
 */
export function createShopInventory({ round = 1, seed = undefined, rng = Math.random } = {}) {
  const r = Math.max(1, round);
  const items = [];

  // Determine available weapon rarities based on round
  const allowedRarities = [];
  if (r <= 2) allowedRarities.push('common', 'uncommon');
  else if (r <= 4) allowedRarities.push('uncommon', 'rare', 'epic');
  else allowedRarities.push('rare', 'epic', 'legendary');

  // Pick 3 weapons
  let wId = 0;
  for (let i = 0; i < 3; i++) {
    const rarity = allowedRarities[Math.floor(rng() * allowedRarities.length)];
    const pool = WEAPON_LOOT_TABLE[rarity];
    const baseW = pool[Math.floor(rng() * pool.length)];
    // Shop price scales slightly with round
    const cost = Math.round(baseW.value * (1 + (r - 1) * 0.15));
    items.push({
      shopId: `shop_weapon_${r}_${++wId}`,
      type: 'weapon',
      rarity,
      rarityColor: RARITY_COLORS[rarity],
      cost,
      inStock: true,
      weapon: { ...baseW, rarity },
      name: baseW.name,
      model: baseW.model,
      desc: `${baseW.damage} dmg · ${baseW.kind} · ${rarity.toUpperCase()}`,
    });
  }

  // Pick 2 consumables / upgrades
  let cId = 0;
  const shuffledConsumables = [...CONSUMABLE_ITEMS].sort(() => rng() - 0.5);
  for (let i = 0; i < Math.min(3, shuffledConsumables.length); i++) {
    const c = shuffledConsumables[i];
    const cost = Math.round(c.cost * (1 + (r - 1) * 0.1));
    items.push({
      shopId: `shop_item_${r}_${++cId}`,
      type: c.kind,
      rarity: c.rarity,
      rarityColor: RARITY_COLORS[c.rarity],
      cost,
      inStock: true,
      effect: c.effect,
      name: c.name,
      model: c.model,
      desc: c.desc,
    });
  }

  return items;
}

/**
 * Buys an item from the shop, updating economy and player state.
 */
export function buyShopItem(economy, playerState, shopItemId, inventory) {
  const item = inventory.find((it) => it.shopId === shopItemId);
  if (!item) return { success: false, reason: 'not_found' };
  if (!item.inStock) return { success: false, reason: 'out_of_stock' };
  if (economy.gold < item.cost) return { success: false, reason: 'insufficient_funds', needed: item.cost - economy.gold };

  // Deduct cost and mark out of stock
  economy.gold -= item.cost;
  economy.totalSpent += item.cost;
  economy.purchases += 1;
  item.inStock = false;

  // Apply effect to playerState
  if (item.type === 'weapon') {
    if (!playerState.loadout) playerState.loadout = [];
    playerState.loadout.push(item.weapon);
    playerState.currentWeapon = item.weapon;
  } else if (item.effect) {
    const eff = item.effect;
    switch (eff.type) {
      case 'heal':
        const maxHp = (playerState.maxHp || 100) + (economy.maxHpBonus || 0);
        playerState.hp = Math.min(maxHp, (playerState.hp || 100) + eff.amount);
        break;
      case 'max_hp':
        economy.maxHpBonus = (economy.maxHpBonus || 0) + eff.amount;
        playerState.maxHp = (playerState.maxHp || 100) + eff.amount;
        playerState.hp = (playerState.hp || 100) + eff.amount;
        break;
      case 'speed_buff':
        economy.speedBuff = (economy.speedBuff || 1.0) * eff.multiplier;
        playerState.speedBuff = economy.speedBuff;
        break;
      case 'luck':
        economy.luck = (economy.luck || 0) + eff.amount;
        break;
      case 'defense':
        economy.damageReduction = Math.min(0.6, (economy.damageReduction || 0) + eff.reduction);
        playerState.damageReduction = economy.damageReduction;
        break;
      case 'gold_mult':
        economy.bonusGoldMult = (economy.bonusGoldMult || 1.0) * eff.multiplier;
        break;
    }
  }

  return {
    success: true,
    item,
    remainingGold: economy.gold,
    economy,
    playerState,
  };
}
