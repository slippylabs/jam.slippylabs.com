// The browser's half of a match: sample the input 30 times a second, send it,
// predict your own bean with the room's own physics, and hand the view a
// frame to draw. (Tumble Rush's raceclient.js, with the ball added.)
//
// YOUR bean is PREDICTED: each input is applied here at once with stepBean()
// -- the function the room runs -- and when a snapshot arrives, the inputs it
// has not applied yet (seq > ack) are replayed on top of the room's record of
// your bean. Everyone else is drawn INTERP seconds behind, blended.
//
// THE BALL is the room's. It is drawn at YOUR bean's clock (tObs): the newest
// record the room sent, run forward with stepBall() -- so a loose ball is
// where the room will judge your grab (the room rewinds grabs to your clock).
//   * held by you        in your predicted hands, no lag
//   * thrown by you      launched HERE, the moment you let go, with the same
//                        launchShot()/launchPass() the room runs -- so it flies
//                        at once; when the room's copy arrives it is the same
//                        ball (stats.throwExact counts them), and any gap fades
//   * held by someone    in their (interpolated) hands
//   * stolen, popped...  the room's word, the jump faded out over a moment

import { stepBean, cleanInput, maskInput, unpack } from './shared/physics.js';
import { BST, unpackBall, stepBall, launchShot, launchPass, handPoint } from './shared/ball.js';
import { DT, ST } from './shared/rules.js';
import { LITE } from './shared/room.js';
import { getArena } from './shared/arenas/index.js';
import { padPrim, podiumPrim } from './shared/hype.js';
import { wrap } from './shared/geom.js';

const INTERP = 0.11;
const clone = (o) => ({ ...o });
const liteOf = (a) => { if (!a) return null; const o = {}; LITE.forEach((k, i) => { o[k] = a[i]; }); return o; };

export function createMatchClient({ seat, send, sample, onOwnEvents = () => {} }) {
  const snaps = [];             // { s, at } newest last
  const pending = [];           // { seq, i } not yet acked
  let n = null, C = null, Cx = null, padKey = '', seq = 0, acc = 0, pred = null, prev = null, clk = null, goAt = 0;
  const err = { x: 0, y: 0, z: 0 };      // visual correction offset for my bean, decaying to 0
  const stats = { corrections: 0, maxCorrection: 0, teleports: 0, sent: 0, snaps: 0, big: [], throws: 0, throwExact: 0, throwErr: 0, ballJumps: 0, flightJumps: 0 };
  let live = false, abilityOk = false;
  // Per ball: the forward-simulated copy we draw, the record it came from, and a fading offset.
  const view = [];
  let local = null;             // my own throw, flying here before the room has it: { k, B, P (prev), seq, tid }
  let lastBeans = [], lastRt = 0;

  function reset(m) {
    n = m.n; snaps.length = 0; pending.length = 0; pred = prev = null; clk = null; acc = 0; err.x = err.y = err.z = 0;
    view.length = 0; local = null;
  }

  function onSnapshot(m, arenaId) {
    if (!m) return;
    if (m.n !== n) reset(m);
    C = getArena(arenaId);
    // The thrown Bounce Pads: the arena my bean and the ball move in has them in it, as the room's does.
    // (Not `uses` in the key: a bounce changes no shape. The podium joins the pads after the final whistle.)
    const pk = (m.pads || []).map((a) => `${a[0]}:${a[1]}:${a[2]}:${a[3]}`).join('|') + (m.pod ? '|pod' : '');
    if (pk !== padKey || !Cx) {
      padKey = pk;
      const extra = (m.pads || []).map((a) => padPrim({ id: a[0], x: a[1], y: a[2], z: a[3] }));
      if (m.pod) extra.push(podiumPrim());
      Cx = C.with(extra);
    }
    stats.snaps++;
    snaps.push({ s: m, at: performance.now() / 1000 });
    if (snaps.length > 30) snaps.shift();
    live = m.ph !== 'results';      // (the podium is live: you can still move and tackle there)
    abilityOk = m.ph === 'play' || m.ph === 'buzzer';
    goAt = m.goAt || 0;
    // The balls: a fresh record for each.
    m.balls.forEach((a, k) => {
      const S = unpackBall(a);
      const v = view[k] || (view[k] = { S: null, B: null, P: null, off: { x: 0, y: 0, z: 0 } });
      // My throw, now in the room's hands: is it the ball I have been drawing?
      if (local && local.k === k && m.ack >= local.seq) {
        if (S.tid === local.tid) {
          // Compare at one ball clock: step whichever is behind.
          const X = { ...S }, L = { ...local.B };
          while (X.bt < L.bt - 1e-6 && X.st !== BST.HELD && X.st !== BST.DEAD) stepBall(X, Cx);
          while (L.bt < X.bt - 1e-6 && L.st !== BST.HELD && L.st !== BST.DEAD) stepBall(L, Cx);
          local.B = L;
          const e = Math.hypot(X.x - L.x, X.y - L.y, X.z - L.z);
          stats.throws++;
          if (e < 0.02) stats.throwExact++;
          stats.throwErr = Math.max(stats.throwErr, e);
          if (e < 3) { v.off.x += local.B.x - X.x; v.off.y += local.B.y - X.y; v.off.z += local.B.z - X.z; }
          v.S = S; v.B = X; v.P = { ...X };
        } else { v.S = S; v.B = { ...S }; v.P = null; }
        local = null;
        return;
      }
      if (local && local.k === k) return;          // still mine: the room has not seen my throw yet
      const free = (X) => X && X.st !== BST.HELD && X.st !== BST.DEAD;
      const before = free(v.B) ? { ...v.B } : null;
      v.S = S; v.B = { ...S }; v.P = null;
      if (free(S)) {
        // Run the room's record up to where the drawn ball was (the same ball clock), and fade any gap
        // between them: none for a ball nobody touched (stepBall is deterministic), a step for a steal.
        const upTo = before ? before.bt : pred ? pred.bt : S.bt;
        while (v.B.bt < upTo - 1e-6) stepBall(v.B, Cx);
        if (before) {
          // (The room's record can be AHEAD of the drawn ball: then it is the drawn one that catches up.)
          while (before.bt < v.B.bt - 1e-6) stepBall(before, Cx);
          const dx = before.x - v.B.x, dy = before.y - v.B.y, dz = before.z - v.B.z, e = Math.hypot(dx, dy, dz);
          if (e > 0.05) { stats.ballJumps++; if (before.tid === S.tid) stats.flightJumps++; }
          if (e < 3) { v.off.x += dx; v.off.y += dy; v.off.z += dz; } else v.off.x = v.off.y = v.off.z = 0;
        } else v.off.x = v.off.y = v.off.z = 0;
      } else v.off.x = v.off.y = v.off.z = 0;
    });
    view.length = m.balls.length;
    if (!m.me) return;
    while (pending.length && pending[0].seq <= m.ack) pending.shift();
    const base = unpack(m.me);
    for (const it of pending) stepBean(base, maskInput(it.i, base.bt, goAt, abilityOk), Cx);
    base.ev = 0;
    if (pred) {
      const dx = pred.x - base.x, dy = pred.y - base.y, dz = pred.z - base.z;
      const e = Math.hypot(dx, dy, dz);
      // (Over 3 m is the room putting you somewhere -- a kickoff -- not a prediction error: counted apart.)
      if (e > 3) stats.teleports++;
      else if (e > 0.02) { stats.corrections++; stats.maxCorrection = Math.max(stats.maxCorrection, e); }
      if (e > 3 && stats.big.length < 8) stats.big.push({ e: +e.toFixed(2), room: [base.st, +base.x.toFixed(1), +base.z.toFixed(1)], mine: [pred.st, +pred.x.toFixed(1), +pred.z.toFixed(1)], pending: pending.length });
      if (e < 3) { err.x += dx; err.y += dy; err.z += dz; }
      if (prev) { prev.x += base.x - pred.x; prev.y += base.y - pred.y; prev.z += base.z - pred.z; prev.bt = base.bt - DT; }
    }
    if (!prev) prev = clone(base);
    pred = base;
  }

  /** My bean just let go of the ball (pred.tq): launch the same throw here, now. */
  function throwHere() {
    const k = view.findIndex((v) => v?.S && v.S.st === BST.HELD && v.S.own === seat);
    if (k < 0) return;
    const B = { ...view[k].S };
    if (pred.tq === 1) launchShot(B, pred, seat, C);
    else {
      // The room passes to where the receivers are NOW; we see them INTERP (+ the trip) late: carry them on.
      const ahead = Math.max(0, pred.bt - lastRt);
      launchPass(B, pred, seat, lastBeans.map((x) => (x ? { ...x, x: x.x + x.vx * ahead, z: x.z + x.vz * ahead } : x)), C);
    }
    local = { k, B, P: { ...B }, seq, tid: B.tid };
    view[k].off.x = view[k].off.y = view[k].off.z = 0;
  }

  /** Called every animation frame. `camYaw` turns stick input into a world direction and is the aim. */
  function frame(dt, camYaw) {
    const dts = Math.min(Math.max(dt, 0), 0.25);
    if (live && pred && seat >= 0) {
      acc += Math.min(Math.max(dt, 0), 0.5);
      while (acc >= DT) {
        acc -= DT;
        const raw = sample();
        // Camera-relative stick -> world. Looking down +z (yaw 0), screen-right is -x.
        const c = Math.cos(camYaw), s = Math.sin(camYaw);
        const wx = -c * raw.x + s * raw.y, wz = s * raw.x + c * raw.y;
        const wire = [+wx.toFixed(3), +wz.toFixed(3), raw.b | 0, +camYaw.toFixed(4)];
        seq++;
        const i = cleanInput({ x: wire[0], z: wire[1], b: wire[2], a: wire[3] });
        pending.push({ seq, i });
        if (pending.length > 90) pending.shift();
        send('in', [[seq, ...wire]]);
        stats.sent++;
        prev = clone(pred);
        pred.ev = 0;
        stepBean(pred, maskInput(i, pred.bt, goAt, abilityOk), Cx);
        if (pred.tq) throwHere();
        if (pred.ev) onOwnEvents(pred.ev, pred);
      }
    } else { sample(); acc = 0; }
    const k = Math.exp(-dts / 0.08);
    err.x *= k; err.y *= k; err.z *= k;

    if (!snaps.length) return null;
    const newest = snaps[snaps.length - 1];
    const now = performance.now() / 1000;
    const target = newest.s.t + (now - newest.at);
    if (clk === null || Math.abs(target - clk) > 0.35) clk = target;
    else clk += dts + (target - clk) * Math.min(1, dts * 2.5);
    const rt = clk - INTERP;
    let a = snaps[0], b = newest;
    for (let q = snaps.length - 1; q > 0; q--) if (snaps[q - 1].s.t <= rt) { a = snaps[q - 1]; b = snaps[q]; break; }
    const span = b.s.t - a.s.t;
    const u = span > 1e-6 ? Math.max(0, Math.min(1, (rt - a.s.t) / span)) : 1;
    const beans = b.s.b.map((cur, i) => {
      const B = liteOf(cur), A = liteOf(a.s.b[i]);
      if (!B) return null;
      if (A && Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z) < 3 && A.st !== ST.POOF && B.st !== ST.POOF) {
        B.x = A.x + (B.x - A.x) * u; B.y = A.y + (B.y - A.y) * u; B.z = A.z + (B.z - A.z) * u;
        B.f = A.f + wrap(B.f - A.f) * u;
      }
      return B;
    });
    let tObs = rt;
    let me = null;
    if (pred && seat >= 0 && beans[seat]) {
      const al = live ? Math.min(1, acc / DT) : 1;
      const P0 = prev || pred;
      const df = wrap(pred.f - P0.f);
      me = {
        ...pred,
        x: P0.x + (pred.x - P0.x) * al + err.x, y: P0.y + (pred.y - P0.y) * al + err.y, z: P0.z + (pred.z - P0.z) * al + err.z,
        f: P0.f + df * al,
      };
      beans[seat] = me;
      tObs = P0.bt + (pred.bt - P0.bt) * al;
    }
    lastBeans = beans; lastRt = rt;

    // The balls, at my clock.
    const balls = view.map((v, k2) => {
      if (!v?.S) return null;
      v.off.x *= k; v.off.y *= k; v.off.z *= k;
      if (local && local.k === k2) {
        while (local.B.bt < tObs - 1e-6) { local.P = { ...local.B }; stepBall(local.B, Cx); }
        return drawn(local.P, local.B, tObs, v.off);
      }
      const S = v.S;
      if (S.st === BST.HELD) {
        const c = S.own === seat ? me : beans[S.own];
        // My bean let go but the room has not said so yet: keep it in my hands until it does.
        if (c) { const h = handPoint(c); return { x: h[0], y: h[1], z: h[2], st: BST.HELD, sh: 0, vx: c.vx, vz: c.vz, f: c.f, own: S.own, rcv: -1 }; }
        return { ...S };
      }
      if (S.st === BST.DEAD) return { ...S, x: S.x + v.off.x, y: S.y + v.off.y, z: S.z + v.off.z };
      while (v.B.bt < tObs - 1e-6) { v.P = { ...v.B }; stepBall(v.B, Cx); }
      return drawn(v.P || v.B, v.B, tObs, v.off);
    });
    const incoming = balls.some((x) => x && x.st === BST.PASS && x.rcv === seat);
    // Rockets: the room's, drawn INTERP behind like the other beans.
    const rk = (b.s.rk || []).map((r) => {
      const o = (a.s.rk || []).find((q) => q[0] === r[0]);
      return o ? { id: r[0], x: o[1] + (r[1] - o[1]) * u, y: o[2] + (r[2] - o[2]) * u, z: o[3] + (r[3] - o[3]) * u, tm: r[4] } : { id: r[0], x: r[1], y: r[2], z: r[3], tm: r[4] };
    });
    return { beans, me, balls, tObs, rt, ph: newest.s.ph, newest: newest.s, incoming, rockets: rk, pads: newest.s.pads || [], C: Cx };
  }

  /** Between two ticks of a ball, at time t, plus the fading offset. */
  function drawn(P, B, t, off) {
    const span = B.bt - P.bt;
    const w = span > 1e-6 ? Math.max(0, Math.min(1, 1 - (B.bt - t) / span)) : 1;
    return {
      x: P.x + (B.x - P.x) * w + off.x, y: P.y + (B.y - P.y) * w + off.y, z: P.z + (B.z - P.z) * w + off.z,
      st: B.st, sh: B.sh, vx: B.vx, vy: B.vy, vz: B.vz, own: B.own, rcv: B.rcv, lt: B.lt,
    };
  }

  return {
    onSnapshot, frame, stats,
    get pred() { return pred; }, get pending() { return pending.length; },
    get goAt() { return goAt; },
  };
}

