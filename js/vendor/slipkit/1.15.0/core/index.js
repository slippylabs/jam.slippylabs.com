// SlipKit core: everything that runs with no three.js and no DOM.
// A game (or a node test) imports from here; kit/render/ adds the three.js half.
export * from './vec.js';
export * from './color.js';
export * from './rng.js';
export * from './loop.js';
export * from './interp.js';
export * from './materials.js';
export * from './schema.js';
export * from './geom.js';
export * from './compile.js';
export * from './lookdev.js';
export * from './audit.js';
export * from './physics.js';
export * from './terrain.js';
export * from './scatter.js';
export * from './raycast.js';
export * from './easing.js';
export * as noise from './noise.js';
export * as vfx from './vfx.js';
export * from './building.js';
export * from './anim.js';
export * from './camera.js';
export * from './texgen.js';
export * from './nav.js';
export * from './zones.js';
export * from './brief.js';
export * from './gamepad.js';
export * as sceneops from './sceneops.js';
export * as scenecmd from './scenecmd.js';
export * as catalog from './catalog.js';
// Play: the shooter's and the racer's physics, on any compiled scene.
export * as trace from './trace.js';
export * as fps from './fps.js';
export * as weapons from './weapons.js';
export * as loot from './loot.js';
export * as extraction from './extraction.js';
export * as enemyai from './enemyai.js';
export * as drive from './drive.js';
// Makers: random NPCs, animals, buildings and streets.
export * as npcgen from './npcgen.js';
export * as buildgen from './buildgen.js';
export const KIT_VERSION = '1.15.0';
