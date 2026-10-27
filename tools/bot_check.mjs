#!/usr/bin/env node
// The bots play the game, not just run at the ball: over seeded bots-only matches they pass, intercept,
// tackle the ball loose, dunk and hit perfect releases; they spread out (the nearest teammate is usually
// more than a few metres away, not a scrum); and nobody stands frozen. CONTROL: with the anti-clump rule
// off, the spacing measure must drop.
//
//   node tools/bot_check.mjs [--seeds N]

import { check, control, done } from './lib.mjs';
import { simMatch } from './sim.mjs';
import { BOT_TUNING } from '../js/shared/bots.js';

console.log('bot_check');
const SEEDS = process.argv.includes('--seeds') ? +process.argv[process.argv.indexOf('--seeds') + 1] : 8;
const runs = [];
for (let s = 101; s < 101 + SEEDS; s++) runs.push(simMatch(s));
const sum = (k) => runs.reduce((a, r) => a + (r.events[k] || 0), 0);
const dunks = runs.reduce((a, r) => a + r.goals.filter((g) => g.kind === 'dunk').length, 0);
const perfect = runs.reduce((a, r) => a + r.perfect, 0), shots = runs.reduce((a, r) => a + r.shots, 0);
check(sum('pass') > 10 * SEEDS, 'they pass', sum('pass'));
check(sum('intercept') > 2 * SEEDS, 'they pick off passes and block shots', sum('intercept'));
check(sum('pop') > 5 * SEEDS, 'they tackle the ball loose', sum('pop'));
check(dunks > 0, 'they dunk', dunks);
check(shots > 0 && perfect / shots > 0.3 && perfect / shots < 0.97, 'their releases are often, but not always, perfect', `${perfect}/${shots}`);
const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const spacing = median(runs.flatMap((r) => r.spacing));
check(spacing > 4, 'they spread out (median distance to the nearest teammate, our ball)', `${spacing.toFixed(1)} m`);
const stuck = runs.reduce((a, r) => a + r.stuck, 0);
check(stuck <= SEEDS, 'nobody stands frozen for long', `${stuck} four-second freezes in ${SEEDS} matches`);
BOT_TUNING.antiClump = false;
const clumped = median([simMatch(101), simMatch(102)].flatMap((r) => r.spacing));
BOT_TUNING.antiClump = true;
control(clumped < spacing - 0.4, `anti-clump off: the spacing drops (${clumped.toFixed(1)} m)`);
done('bot_check');
