// SlipKit core/enemyai: Dungeon monster AI state machine, attack telegraphing,
// aggro detection, and loot drops.
//
// PURE and deterministic: pure math and logic, runs identically in Node or browser.

import { WEAPON_LOOT_TABLE } from './loot.js';

export const ENEMY_TYPES = {
  skeletonWarrior: {
    id: 'skeletonWarrior',
    name: 'Skeleton Warrior',
    model: 'skeletonWarrior',
    kind: 'melee',
    hp: 110,
    moveSpeed: 3.2,
    aggroRange: 14.0,
    attackRange: 2.0,
    attackDamage: 24,
    windupTime: 0.55,
    attackDuration: 0.25,
    cooldownTime: 1.2,
    lootTier: 'common',
    goldDrop: [10, 30],
  },
  skeletonArcher: {
    id: 'skeletonArcher',
    name: 'Skeleton Archer',
    model: 'skeletonArcher',
    kind: 'ranged',
    hp: 80,
    moveSpeed: 2.8,
    aggroRange: 18.0,
    attackRange: 16.0,
    minRange: 4.5,
    attackDamage: 28,
    windupTime: 0.8,
    attackDuration: 0.15,
    cooldownTime: 1.8,
    projSpeed: 32,
    lootTier: 'common',
    goldDrop: [12, 35],
  },
  skeletonMage: {
    id: 'skeletonMage',
    name: 'Skeleton Mage',
    model: 'skeletonMage',
    kind: 'caster',
    hp: 95,
    moveSpeed: 2.5,
    aggroRange: 16.0,
    attackRange: 14.0,
    minRange: 4.0,
    attackDamage: 38,
    windupTime: 1.0,
    attackDuration: 0.2,
    cooldownTime: 2.2,
    projSpeed: 20,
    aoeRadius: 2.5,
    lootTier: 'uncommon',
    goldDrop: [25, 60],
  },
  mimicChest: {
    id: 'mimicChest',
    name: 'Mimic Chest',
    model: 'mimicChest',
    kind: 'mimic',
    hp: 160,
    moveSpeed: 4.2,
    aggroRange: 3.5,
    isDisguised: true,
    attackRange: 2.2,
    attackDamage: 45,
    windupTime: 0.35,
    attackDuration: 0.2,
    cooldownTime: 0.9,
    lootTier: 'rare',
    goldDrop: [60, 140],
  },
  dungeonWraith: {
    id: 'dungeonWraith',
    name: 'Dungeon Wraith',
    model: 'dungeonWraith',
    kind: 'boss',
    hp: 320,
    moveSpeed: 3.8,
    aggroRange: 22.0,
    attackRange: 2.8,
    attackDamage: 55,
    windupTime: 0.6,
    attackDuration: 0.3,
    cooldownTime: 1.0,
    abilityCooldown: 6.0,
    lootTier: 'epic',
    goldDrop: [120, 260],
  },
  lichKing: {
    id: 'lichKing',
    name: 'Lich King',
    model: 'lichKing',
    kind: 'boss',
    hp: 450,
    moveSpeed: 3.2,
    aggroRange: 24.0,
    attackRange: 16.0,
    minRange: 4.0,
    attackDamage: 65,
    windupTime: 0.9,
    attackDuration: 0.25,
    cooldownTime: 1.5,
    projSpeed: 24,
    aoeRadius: 3.5,
    lootTier: 'legendary',
    goldDrop: [250, 600],
  },
  caveTroll: {
    id: 'caveTroll',
    name: 'Cave Troll',
    model: 'caveTroll',
    kind: 'boss',
    hp: 550,
    moveSpeed: 3.5,
    aggroRange: 20.0,
    attackRange: 3.2,
    attackDamage: 75,
    windupTime: 0.8,
    attackDuration: 0.35,
    cooldownTime: 1.2,
    lootTier: 'legendary',
    goldDrop: [300, 700],
  },
  deathKnight: {
    id: 'deathKnight',
    name: 'Death Knight',
    model: 'deathKnight',
    kind: 'boss',
    hp: 400,
    moveSpeed: 3.6,
    aggroRange: 22.0,
    attackRange: 2.8,
    attackDamage: 60,
    windupTime: 0.6,
    attackDuration: 0.3,
    cooldownTime: 1.1,
    lootTier: 'epic',
    goldDrop: [180, 450],
  },
  demonBerserker: {
    id: 'demonBerserker',
    name: 'Demon Berserker',
    model: 'demonBerserker',
    kind: 'boss',
    hp: 420,
    moveSpeed: 4.0,
    aggroRange: 20.0,
    attackRange: 2.6,
    attackDamage: 70,
    windupTime: 0.5,
    attackDuration: 0.25,
    cooldownTime: 1.0,
    lootTier: 'epic',
    goldDrop: [200, 500],
  },
  cryptZombie: {
    id: 'cryptZombie',
    name: 'Crypt Zombie',
    model: 'cryptZombie',
    kind: 'melee',
    hp: 130,
    moveSpeed: 2.2,
    aggroRange: 14.0,
    attackRange: 1.8,
    attackDamage: 30,
    windupTime: 0.7,
    attackDuration: 0.25,
    cooldownTime: 1.4,
    lootTier: 'common',
    goldDrop: [15, 40],
  },
  dungeonMummy: {
    id: 'dungeonMummy',
    name: 'Dungeon Mummy',
    model: 'dungeonMummy',
    kind: 'melee',
    hp: 150,
    moveSpeed: 2.4,
    aggroRange: 14.0,
    attackRange: 1.9,
    attackDamage: 35,
    windupTime: 0.65,
    attackDuration: 0.25,
    cooldownTime: 1.3,
    lootTier: 'uncommon',
    goldDrop: [25, 55],
  },
  giantSpider: {
    id: 'giantSpider',
    name: 'Giant Spider',
    model: 'giantSpider',
    kind: 'melee',
    hp: 120,
    moveSpeed: 4.4,
    aggroRange: 16.0,
    attackRange: 2.0,
    attackDamage: 28,
    windupTime: 0.3,
    attackDuration: 0.2,
    cooldownTime: 0.8,
    lootTier: 'common',
    goldDrop: [20, 45],
  },
  floatingSkull: {
    id: 'floatingSkull',
    name: 'Floating Skull',
    model: 'floatingSkull',
    kind: 'ranged',
    hp: 65,
    moveSpeed: 4.8,
    aggroRange: 18.0,
    attackRange: 12.0,
    minRange: 3.5,
    attackDamage: 32,
    windupTime: 0.4,
    attackDuration: 0.15,
    cooldownTime: 1.2,
    projSpeed: 28,
    lootTier: 'common',
    goldDrop: [18, 38],
  },
  stoneGargoyle: {
    id: 'stoneGargoyle',
    name: 'Stone Gargoyle',
    model: 'stoneGargoyle',
    kind: 'melee',
    hp: 180,
    moveSpeed: 3.8,
    aggroRange: 16.0,
    attackRange: 2.2,
    attackDamage: 42,
    windupTime: 0.55,
    attackDuration: 0.25,
    cooldownTime: 1.0,
    lootTier: 'rare',
    goldDrop: [45, 95],
  },
  goblinMage: {
    id: 'goblinMage',
    name: 'Goblin Mage',
    model: 'goblinMage',
    kind: 'caster',
    hp: 85,
    moveSpeed: 3.0,
    aggroRange: 16.0,
    attackRange: 13.0,
    minRange: 4.0,
    attackDamage: 32,
    windupTime: 0.8,
    attackDuration: 0.2,
    cooldownTime: 1.8,
    projSpeed: 22,
    aoeRadius: 2.0,
    lootTier: 'uncommon',
    goldDrop: [30, 70],
  },
};

function extractXZ(pos) {
  if (!pos) return [0, 0];
  if (Array.isArray(pos)) {
    if (pos.length === 2) return [pos[0], pos[1]];
    return [pos[0], pos[2]];
  }
  return [pos.x || 0, pos.z !== undefined ? pos.z : (pos.y || 0)];
}

/**
 * Creates dungeon monster AI manager.
 */
export function createDungeonAI(options = {}) {
  const monsters = new Map();
  const rng = options.rng || Math.random;

  function addMonster(def) {
    const typeDef = ENEMY_TYPES[def.type] || ENEMY_TYPES.skeletonWarrior;
    const monster = {
      id: def.id || `monster_${monsters.size + 1}`,
      type: def.type || 'skeletonWarrior',
      name: typeDef.name,
      model: typeDef.model,
      kind: typeDef.kind,
      hp: def.hp !== undefined ? def.hp : typeDef.hp,
      maxHp: def.maxHp !== undefined ? def.maxHp : typeDef.hp,
      pos: def.pos ? [...def.pos] : [0, 0, 0],
      heading: def.heading || 0,
      state: def.state || (typeDef.isDisguised ? 'dormant' : 'idle'),
      isDisguised: def.isDisguised !== undefined ? def.isDisguised : !!typeDef.isDisguised,
      moveSpeed: def.moveSpeed || typeDef.moveSpeed,
      aggroRange: def.aggroRange || typeDef.aggroRange,
      attackRange: def.attackRange || typeDef.attackRange,
      minRange: typeDef.minRange || 0,
      attackDamage: def.attackDamage || typeDef.attackDamage,
      windupTime: typeDef.windupTime,
      attackDuration: typeDef.attackDuration,
      cooldownTime: typeDef.cooldownTime,
      windupTimer: 0,
      attackTimer: 0,
      cooldownTimer: 0,
      hurtTimer: 0,
      lootTier: typeDef.lootTier,
      goldDrop: typeDef.goldDrop,
      targetId: null,
    };
    monsters.set(monster.id, monster);
    return monster;
  }

  if (options.monsters) {
    for (const m of options.monsters) addMonster(m);
  }

  function getMonster(id) {
    return monsters.get(id) || null;
  }

  function getMonsters() {
    return Array.from(monsters.values());
  }

  function getActiveMonsters() {
    return Array.from(monsters.values()).filter((m) => m.state !== 'dead');
  }

  function damageMonster(monsterId, amount, { sourcePos = null, knockback = 0 } = {}) {
    const monster = monsters.get(monsterId);
    if (!monster || monster.state === 'dead') return null;

    monster.hp = Math.max(0, monster.hp - amount);
    if (monster.isDisguised) monster.isDisguised = false;

    // Apply knockback
    if (knockback > 0 && sourcePos) {
      const [sx, sz] = extractXZ(sourcePos);
      const kdx = monster.pos[0] - sx;
      const kdz = monster.pos[2] - sz;
      const kdist = Math.hypot(kdx, kdz) || 1;
      monster.pos[0] += (kdx / kdist) * knockback;
      monster.pos[2] += (kdz / kdist) * knockback;
    }

    if (monster.hp <= 0) {
      monster.state = 'dead';
      // Roll gold drop
      const [gMin, gMax] = monster.goldDrop;
      const gold = Math.round(gMin + (gMax - gMin) * rng());
      // Roll loot item from tier
      const tierTable = WEAPON_LOOT_TABLE[monster.lootTier] || WEAPON_LOOT_TABLE.common;
      const lootItem = tierTable.length > 0 ? { ...tierTable[Math.floor(rng() * tierTable.length)] } : null;

      return {
        dead: true,
        monsterId: monster.id,
        pos: [...monster.pos],
        goldDrop: gold,
        lootTier: monster.lootTier,
        lootDrop: lootItem,
      };
    }

    // Wake up dormant or switch to aggro
    if (monster.state === 'dormant' || monster.state === 'idle') {
      monster.state = 'aggro';
    }
    // Stagger if significant damage
    if (amount >= 25 && monster.state !== 'attack') {
      monster.state = 'hurt';
      monster.hurtTimer = 0.3;
    }

    return {
      dead: false,
      monsterId: monster.id,
      hp: monster.hp,
      maxHp: monster.maxHp,
      state: monster.state,
    };
  }

  function update(dt, targets = []) {
    if (dt <= 0) return { attacks: [], telegraphs: [], deaths: [] };

    const attackEvents = [];
    const telegraphEvents = [];
    const deathEvents = [];

    // Target extraction: find nearest target for each monster
    for (const monster of monsters.values()) {
      if (monster.state === 'dead') continue;

      let nearestTarget = null;
      let nearestDist = Infinity;

      for (const t of targets) {
        if (!t || !t.pos) continue;
        const [tx, tz] = extractXZ(t.pos);
        const dist = Math.hypot(tx - monster.pos[0], tz - monster.pos[2]);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestTarget = { id: t.id || 'target', pos: t.pos, x: tx, z: tz, dist };
        }
      }

      // Handle states
      if (monster.state === 'dormant') {
        if (nearestTarget && nearestDist <= monster.aggroRange) {
          monster.state = 'aggro';
          monster.isDisguised = false;
          monster.targetId = nearestTarget.id;
        }
        continue;
      }

      if (monster.state === 'idle') {
        if (nearestTarget && nearestDist <= monster.aggroRange) {
          monster.state = 'aggro';
          monster.targetId = nearestTarget.id;
        }
        continue;
      }

      if (monster.state === 'hurt') {
        monster.hurtTimer -= dt;
        if (monster.hurtTimer <= 0) {
          monster.state = 'aggro';
        }
        continue;
      }

      if (monster.state === 'cooldown') {
        monster.cooldownTimer -= dt;
        if (monster.cooldownTimer <= 0) {
          monster.state = 'aggro';
        }
        // Face target during cooldown
        if (nearestTarget) {
          const dx = nearestTarget.x - monster.pos[0];
          const dz = nearestTarget.z - monster.pos[2];
          monster.heading = Math.atan2(dx, dz);
        }
        continue;
      }

      if (monster.state === 'windup') {
        monster.windupTimer -= dt;
        if (nearestTarget) {
          const dx = nearestTarget.x - monster.pos[0];
          const dz = nearestTarget.z - monster.pos[2];
          monster.heading = Math.atan2(dx, dz);
        }
        const progress = Math.min(1, 1 - (monster.windupTimer / monster.windupTime));
        telegraphEvents.push({
          monsterId: monster.id,
          kind: monster.kind,
          pos: [...monster.pos],
          progress,
          remaining: Math.max(0, monster.windupTimer),
        });

        if (monster.windupTimer <= 0) {
          monster.state = 'attack';
          monster.attackTimer = monster.attackDuration;

          const dx = nearestTarget ? nearestTarget.x - monster.pos[0] : Math.sin(monster.heading);
          const dz = nearestTarget ? nearestTarget.z - monster.pos[2] : Math.cos(monster.heading);
          const len = Math.hypot(dx, dz) || 1;

          const typeDef = ENEMY_TYPES[monster.type];
          attackEvents.push({
            monsterId: monster.id,
            type: monster.type,
            kind: monster.kind,
            damage: monster.attackDamage,
            pos: [...monster.pos],
            targetPos: nearestTarget ? [...extractXZ(nearestTarget.pos)] : null,
            dir: [dx / len, 0, dz / len],
            projSpeed: typeDef.projSpeed || 0,
            aoeRadius: typeDef.aoeRadius || 0,
          });
        }
        continue;
      }

      if (monster.state === 'attack') {
        monster.attackTimer -= dt;
        if (monster.attackTimer <= 0) {
          monster.state = 'cooldown';
          monster.cooldownTimer = monster.cooldownTime;
        }
        continue;
      }

      if (monster.state === 'aggro') {
        if (!nearestTarget || nearestDist > monster.aggroRange * 1.6) {
          monster.state = 'idle';
          monster.targetId = null;
          continue;
        }

        const dx = nearestTarget.x - monster.pos[0];
        const dz = nearestTarget.z - monster.pos[2];
        const dist = Math.hypot(dx, dz);
        monster.heading = Math.atan2(dx, dz);

        // Kiting logic for ranged/caster if too close
        if (monster.minRange > 0 && dist < monster.minRange) {
          // Back up
          monster.pos[0] -= (dx / dist) * monster.moveSpeed * dt;
          monster.pos[2] -= (dz / dist) * monster.moveSpeed * dt;
        } else if (dist > monster.attackRange) {
          // Move towards target
          const stepMove = monster.moveSpeed * dt;
          if (dist - stepMove <= monster.attackRange) {
            monster.pos[0] += (dx / dist) * (dist - monster.attackRange);
            monster.pos[2] += (dz / dist) * (dist - monster.attackRange);
            monster.state = 'windup';
            monster.windupTimer = monster.windupTime;
          } else {
            monster.pos[0] += (dx / dist) * stepMove;
            monster.pos[2] += (dz / dist) * stepMove;
          }
        } else {
          // In attack range -> initiate windup
          monster.state = 'windup';
          monster.windupTimer = monster.windupTime;
        }
      }
    }

    return {
      attacks: attackEvents,
      telegraphs: telegraphEvents,
      deaths: deathEvents,
    };
  }

  return {
    addMonster,
    getMonster,
    getMonsters,
    getActiveMonsters,
    damageMonster,
    update,
  };
}
