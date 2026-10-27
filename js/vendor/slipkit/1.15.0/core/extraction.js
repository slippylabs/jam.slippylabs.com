// SlipKit core/extraction: Dark and Darker style extraction looter systems.
//
// PURE and deterministic: uses pure math and explicit time steps, never
// touches DOM, window, or three.js, so it runs identically under node or
// inside any game loop actor.

export const DEFAULT_SWARM_STAGES = [
  { name: 'calm', duration: 60, radius: 120, dps: 0, isShrinking: false },
  { name: 'swarm_close_1', duration: 50, radius: 80, dps: 2.0, isShrinking: true },
  { name: 'swarm_hold_1', duration: 40, radius: 80, dps: 0, isShrinking: false },
  { name: 'swarm_close_2', duration: 45, radius: 45, dps: 4.0, isShrinking: true },
  { name: 'swarm_hold_2', duration: 30, radius: 45, dps: 0, isShrinking: false },
  { name: 'swarm_close_3', duration: 35, radius: 15, dps: 8.0, isShrinking: true },
  { name: 'swarm_final', duration: 40, radius: 0, dps: 16.0, isShrinking: true },
  { name: 'consumed', duration: Infinity, radius: 0, dps: 25.0, isShrinking: false },
];

/**
 * Extracts [x, z] coordinates from various vector formats:
 * [x, z], [x, y, z], or { x, z }.
 */
export function extractXZ(pos) {
  if (!pos) return [0, 0];
  if (Array.isArray(pos)) {
    if (pos.length === 2) return [pos[0], pos[1]];
    return [pos[0], pos[2]]; // 3D [x, y, z] -> [x, z]
  }
  return [pos.x || 0, pos.z !== undefined ? pos.z : (pos.y || 0)];
}

/**
 * Creates the Dark Swarm death circle simulation.
 */
export function createSwarm(options = {}) {
  // With no stages of its own, an initialRadius scales the default ones to it: the calm circle IS that
  // radius and every close keeps its proportion and timing. (Before v1.15 the calm stage reset the
  // radius to its own 120 m on the first tick, so a 60 m swarm round a 48 m crypt was a 120 m one.)
  const fit = !options.stages && options.initialRadius !== undefined ? options.initialRadius / DEFAULT_SWARM_STAGES[0].radius : 1;
  const stages = options.stages ? [...options.stages] : DEFAULT_SWARM_STAGES.map((s) => ({ ...s, radius: s.radius * fit }));
  const initialCenter = options.center ? [...options.center] : [0, 0];
  const initialRadius = options.initialRadius !== undefined ? options.initialRadius : (stages[0]?.radius ?? 120);

  let stageIndex = 0;
  let stageElapsed = 0;
  let totalElapsed = 0;
  let currentCenter = [...initialCenter];
  let currentRadius = initialRadius;

  function getPrevRadius() {
    if (stageIndex === 0) return initialRadius;
    return stages[stageIndex - 1].radius;
  }

  function update(dt) {
    if (dt <= 0 || stageIndex >= stages.length) return;
    totalElapsed += dt;

    let remainingDt = dt;
    while (remainingDt > 0 && stageIndex < stages.length) {
      const stage = stages[stageIndex];
      const timeNeeded = stage.duration - stageElapsed;
      const step = Math.min(remainingDt, timeNeeded);

      stageElapsed += step;
      remainingDt -= step;

      if (stage.isShrinking && stage.duration > 0) {
        const prevR = getPrevRadius();
        const targetR = stage.radius;
        const t = Math.min(1, stageElapsed / stage.duration);
        currentRadius = prevR + (targetR - prevR) * t;
      } else {
        currentRadius = stage.radius;
      }

      if (stageElapsed >= stage.duration && stageIndex < stages.length - 1) {
        stageElapsed = 0;
        stageIndex++;
        const nextStage = stages[stageIndex];
        if (!nextStage.isShrinking) {
          currentRadius = nextStage.radius;
        }
      } else {
        break;
      }
    }
  }

  function isInside(pos) {
    const [px, pz] = extractXZ(pos);
    const dist = Math.hypot(px - currentCenter[0], pz - currentCenter[1]);
    return dist <= currentRadius;
  }

  function distanceToEdge(pos) {
    const [px, pz] = extractXZ(pos);
    const dist = Math.hypot(px - currentCenter[0], pz - currentCenter[1]);
    return currentRadius - dist; // > 0: inside safe zone; < 0: outside in swarm
  }

  function getDPS() {
    const stage = stages[stageIndex] || stages[stages.length - 1];
    return stage ? stage.dps : 0;
  }

  function computeDamage(pos, dt) {
    if (isInside(pos) || dt <= 0) return 0;
    return getDPS() * dt;
  }

  function getStage() {
    const stage = stages[stageIndex] || stages[stages.length - 1];
    return {
      index: stageIndex,
      name: stage.name,
      duration: stage.duration,
      elapsed: stageElapsed,
      timeRemaining: Math.max(0, stage.duration - stageElapsed),
      isShrinking: stage.isShrinking,
      targetRadius: stage.radius,
      dps: stage.dps,
    };
  }

  function getState() {
    return {
      stageIndex,
      stageElapsed,
      totalElapsed,
      currentCenter: [...currentCenter],
      currentRadius,
      stage: getStage(),
    };
  }

  function reset() {
    stageIndex = 0;
    stageElapsed = 0;
    totalElapsed = 0;
    currentCenter = [...initialCenter];
    currentRadius = initialRadius;
  }

  return {
    update,
    isInside,
    distanceToEdge,
    getDPS,
    computeDamage,
    getCurrentRadius: () => currentRadius,
    getCurrentCenter: () => [...currentCenter],
    getStage,
    getState,
    reset,
  };
}

export const PORTAL_TYPES = {
  escape: {
    id: 'escape',
    name: 'Blue Extraction Portal',
    color: '#38bdf8',
    lightColor: '#0284c7',
    channelTime: 3.0,
    defaultUses: 1,
    action: 'extract',
  },
  descent: {
    id: 'descent',
    name: 'Red Descent Portal',
    color: '#ef4444',
    lightColor: '#b91c1c',
    channelTime: 3.5,
    defaultUses: 1,
    action: 'descend',
  },
};

/**
 * Manages extraction and descent portals throughout the dungeon.
 */
export function createPortalManager(options = {}) {
  const portals = new Map();

  function addPortal(def) {
    const typeDef = PORTAL_TYPES[def.type] || PORTAL_TYPES.escape;
    const portal = {
      id: def.id || `portal_${portals.size + 1}`,
      type: def.type || 'escape',
      name: typeDef.name,
      pos: def.pos ? [...def.pos] : [0, 0, 0],
      state: def.state || (def.spawnDelay > 0 ? 'dormant' : 'closed'),
      spawnDelay: def.spawnDelay || 0,
      spawnTimer: def.spawnDelay || 0,
      channelTime: def.channelTime || typeDef.channelTime,
      channelTimer: 0,
      channelingPlayerId: null,
      usesRemaining: def.uses !== undefined ? def.uses : typeDef.defaultUses,
      action: typeDef.action,
    };
    portals.set(portal.id, portal);
    return portal;
  }

  if (options.portals) {
    for (const p of options.portals) addPortal(p);
  }

  function update(dt) {
    if (dt <= 0) return;
    for (const portal of portals.values()) {
      if (portal.state === 'dormant') {
        portal.spawnTimer -= dt;
        if (portal.spawnTimer <= 0) {
          portal.state = 'closed';
        }
      }
    }
  }

  function startChannel(portalId, playerId) {
    const portal = portals.get(portalId);
    if (!portal || portal.state !== 'closed') return false;
    portal.state = 'opening';
    portal.channelingPlayerId = playerId;
    portal.channelTimer = 0;
    return true;
  }

  function cancelChannel(portalId, playerId = null) {
    const portal = portals.get(portalId);
    if (!portal || portal.state !== 'opening') return false;
    if (playerId && portal.channelingPlayerId !== playerId) return false;
    portal.state = 'closed';
    portal.channelingPlayerId = null;
    portal.channelTimer = 0;
    return true;
  }

  function channel(portalId, playerId, dt) {
    const portal = portals.get(portalId);
    if (!portal || portal.state !== 'opening') {
      return { opened: false, progress: 0 };
    }
    if (portal.channelingPlayerId && portal.channelingPlayerId !== playerId) {
      return { opened: false, progress: 0 };
    }
    portal.channelTimer += dt;
    const progress = Math.min(1, portal.channelTimer / portal.channelTime);
    if (portal.channelTimer >= portal.channelTime) {
      portal.state = 'open';
      portal.channelingPlayerId = null;
      return { opened: true, progress: 1 };
    }
    return { opened: false, progress };
  }

  function usePortal(portalId, playerId) {
    const portal = portals.get(portalId);
    if (!portal) return { success: false, reason: 'not_found' };
    if (portal.state !== 'open') return { success: false, reason: 'not_open' };

    portal.usesRemaining--;
    if (portal.usesRemaining <= 0) {
      portal.state = 'consumed';
    }
    return {
      success: true,
      action: portal.action,
      type: portal.type,
      portal: { ...portal },
    };
  }

  function getPortal(portalId) {
    return portals.get(portalId) || null;
  }

  function getPortals() {
    return Array.from(portals.values());
  }

  function getActivePortals() {
    return Array.from(portals.values()).filter((p) => p.state !== 'consumed' && p.state !== 'dormant');
  }

  return {
    addPortal,
    update,
    startChannel,
    cancelChannel,
    channel,
    usePortal,
    getPortal,
    getPortals,
    getActivePortals,
  };
}

/**
 * Creates persistent player stash for out-of-raid bank storage.
 */
export function createStash(options = {}) {
  const capacity = options.capacity || 48;
  const slots = new Array(capacity).fill(null);
  let gold = Math.max(0, Math.round(options.gold || 0));

  if (Array.isArray(options.items)) {
    for (let i = 0; i < Math.min(options.items.length, capacity); i++) {
      if (options.items[i]) slots[i] = { ...options.items[i] };
    }
  }

  function addItem(item) {
    if (!item) return { success: false, slot: -1 };
    const slot = slots.findIndex((s) => s === null);
    if (slot === -1) return { success: false, slot: -1 };
    slots[slot] = { ...item };
    return { success: true, slot };
  }

  function removeItem(slot) {
    if (slot < 0 || slot >= capacity || slots[slot] === null) return null;
    const item = slots[slot];
    slots[slot] = null;
    return item;
  }

  function getItem(slot) {
    if (slot < 0 || slot >= capacity) return null;
    return slots[slot];
  }

  function swapSlots(slotA, slotB) {
    if (slotA < 0 || slotA >= capacity || slotB < 0 || slotB >= capacity) return false;
    const tmp = slots[slotA];
    slots[slotA] = slots[slotB];
    slots[slotB] = tmp;
    return true;
  }

  function addGold(amount) {
    const val = Math.max(0, Math.round(amount || 0));
    gold += val;
    return gold;
  }

  function removeGold(amount) {
    const val = Math.max(0, Math.round(amount || 0));
    if (gold < val) return false;
    gold -= val;
    return true;
  }

  function getItemCount() {
    return slots.filter((s) => s !== null).length;
  }

  function isFull() {
    return slots.every((s) => s !== null);
  }

  function getItems() {
    return slots.map((item, slot) => (item ? { slot, ...item } : null)).filter(Boolean);
  }

  function toJSON() {
    return { capacity, gold, slots: slots.map((s) => (s ? { ...s } : null)) };
  }

  function fromJSON(data) {
    if (!data) return;
    if (data.gold !== undefined) gold = Math.max(0, Math.round(data.gold));
    if (Array.isArray(data.slots)) {
      for (let i = 0; i < capacity; i++) {
        slots[i] = data.slots[i] ? { ...data.slots[i] } : null;
      }
    }
  }

  return {
    addItem,
    removeItem,
    getItem,
    swapSlots,
    addGold,
    removeGold,
    getGold: () => gold,
    getCapacity: () => capacity,
    getItemCount,
    isFull,
    getItems,
    toJSON,
    fromJSON,
  };
}

/**
 * Handles successful extraction from a dungeon raid:
 * transfers inventory items into permanent stash and adds raid gold.
 */
export function extractRaid({ inventory = [], stash, raidGold = 0, convertOverflow = true } = {}) {
  if (!stash) throw new Error('extractRaid requires a stash instance');

  const savedItems = [];
  const overflowItems = [];
  let overflowGold = 0;

  for (const item of inventory) {
    if (!item) continue;
    const res = stash.addItem(item);
    if (res.success) {
      savedItems.push({ ...item, slot: res.slot });
    } else {
      if (convertOverflow) {
        const itemVal = Math.max(5, Math.round((item.value || 20) * 0.5));
        overflowGold += itemVal;
        overflowItems.push({ ...item, convertedGold: itemVal });
      } else {
        overflowItems.push({ ...item, convertedGold: 0 });
      }
    }
  }

  const totalGained = Math.max(0, Math.round(raidGold)) + overflowGold;
  stash.addGold(totalGained);

  return {
    extracted: true,
    savedItems,
    overflowItems,
    goldGained: totalGained,
    overflowGold,
    totalGold: stash.getGold(),
  };
}

/**
 * Handles raid failure / death:
 * player drops inventory and loses raid gold, keeping only protected items.
 */
export function failRaid({ inventory = [], keepProtected = false, raidGold = 0 } = {}) {
  const savedItems = [];
  const lostItems = [];

  for (const item of inventory) {
    if (!item) continue;
    if (keepProtected && item.isProtected) {
      savedItems.push({ ...item });
    } else {
      lostItems.push({ ...item });
    }
  }

  return {
    extracted: false,
    lostItems,
    savedItems,
    lostGold: Math.max(0, Math.round(raidGold)),
  };
}

/**
 * Resolves a lockpicking skill check on locked chests or doors.
 */
export function attemptLockpick({ difficulty = 0.5, toolBonus = 0.1, skill = 0, roll = Math.random() } = {}) {
  const effectiveRoll = roll + toolBonus + skill * 0.05;
  const margin = effectiveRoll - difficulty;
  const success = margin >= 0;
  const brokePick = !success && margin < -0.25;

  return {
    success,
    brokePick,
    margin,
    effectiveRoll,
    difficulty,
  };
}

/**
 * Simulates a resting campfire providing an area-of-effect healing rest aura.
 */
export function createCampfire({ duration = 30, healPerSec = 10, radius = 4.0, pos = [0, 0, 0] } = {}) {
  let elapsed = 0;
  let active = true;
  let totalHealed = 0;
  const centerXZ = extractXZ(pos);

  function update(dt, playerPositions = []) {
    if (!active || dt <= 0) return [];
    elapsed += dt;
    if (elapsed >= duration) {
      active = false;
    }

    const healAmount = healPerSec * dt;
    const results = [];

    for (let i = 0; i < playerPositions.length; i++) {
      const p = playerPositions[i];
      if (!p) continue;
      const [px, pz] = extractXZ(p);
      const dist = Math.hypot(px - centerXZ[0], pz - centerXZ[1]);
      if (dist <= radius) {
        totalHealed += healAmount;
        results.push({ playerIndex: i, healedAmount: healAmount, distance: dist });
      }
    }
    return results;
  }

  return {
    update,
    isActive: () => active,
    getElapsed: () => elapsed,
    getRemainingTime: () => Math.max(0, duration - elapsed),
    getTotalHealed: () => totalHealed,
    getState: () => ({
      active,
      elapsed,
      remainingTime: Math.max(0, duration - elapsed),
      pos: [...pos],
      radius,
      healPerSec,
      totalHealed,
    }),
  };
}
