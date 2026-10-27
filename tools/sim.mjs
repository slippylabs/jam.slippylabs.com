// A bots-only match, start to finish, with everything the match and bot oracles look at.

import { botRoom } from './lib.mjs';
import { BST } from '../js/shared/ball.js';
import { ST } from '../js/shared/rules.js';

export function simMatch(seed, { maxT = 600 } = {}) {
  const room = botRoom(seed);
  const st = { seed, events: {}, goals: [], phases: [], loose: 0, longestLoose: 0, spacing: [], stuck: 0, perfect: 0, shots: 0, t: 0 };
  const stillT = new Array(6).fill(0);
  let looseRun = 0, lastTid = -1;
  while (room.phase !== 'lobby' && st.t < maxT) {
    room.step(); st.t += 1 / 30;
    const ph = room.phase;
    if (st.phases[st.phases.length - 1] !== ph) st.phases.push(ph);
    for (const e of room.drainEvents()) {
      st.events[e.ev] = (st.events[e.ev] || 0) + 1;
      if (e.ev === 'goal') st.goals.push(e);
    }
    const M = room.r.match;
    if (!M || ph !== 'play') continue;
    const B = M.balls[0];
    if (B.st === BST.SHOT && B.tid !== lastTid) { lastTid = B.tid; st.shots++; if (B.sh & 1) st.perfect++; }
    looseRun = B.st === BST.LOOSE ? looseRun + 1 / 30 : 0;
    st.longestLoose = Math.max(st.longestLoose, looseRun);
    // Spacing: each bean's nearest teammate, while the play is not a scrum for a loose ball.
    if (B.st === BST.HELD) {
      for (const [k, b] of M.beans.entries()) {
        if (!b || k === B.own) continue;
        let d = Infinity;
        for (const [j, c] of M.beans.entries()) if (c && j !== k && j !== B.own && c.tm === b.tm) d = Math.min(d, Math.hypot(c.x - b.x, c.z - b.z));
        if (Number.isFinite(d)) st.spacing.push(d);
      }
    }
    // Stuck: a bot on its feet that has not moved for 4 s while the ball is in play.
    for (const [k, b] of M.beans.entries()) {
      if (!b) continue;
      const v = Math.hypot(b.vx, b.vz);
      stillT[k] = b.st === ST.RUN && v < 0.3 ? stillT[k] + 1 / 30 : 0;
      if (stillT[k] > 4) { st.stuck++; stillT[k] = 0; }
    }
  }
  const R = room.r.results;
  st.ended = !!R && room.phase === 'lobby';
  st.score = R?.score; st.winner = R?.winner; st.mercy = R?.mercy; st.ot = R?.ot;
  st.hash = JSON.stringify([R?.score, st.goals.map((g) => [g.scorer, g.kind, g.score])]);
  return st;
}
