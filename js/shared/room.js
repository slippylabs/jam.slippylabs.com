// One room of Bean Jam: six seats in two teams of three, a lobby, and match
// after match. Pure: no sockets, no timers, no DOM. The server
// (server/server.mjs) and the solo Worker (js/worker.js) both drive it
// through js/shared/host.js, so online and solo are one engine.
//
//   const room = createRoom({ code, seed });
//   room.join(pid, name)          -> seat, or an error string
//   room.command(seat, cmd)       lobby commands -> null or an error string
//   room.input(seat, input, seq)  one 30 Hz input sample from a playing browser
//   room.step(dt)                 the clock; at 30 Hz
//   room.board()                  the lobby/match view (changes rarely; sent on change)
//   room.snap(seat)               the live snapshot for one seat (its own bean in full, the ball, its ack)
//
// A match: warm (20 s of practice with a ball in each half) -> kick (everyone
// on their spot, the ball over the centre spot, 3-2-1) -> play (five minutes)
// -> goal (a celebration, the clock stopped) -> kick ... -> results. A team
// four points up wins at once; otherwise the higher score at 0:00, and a tie
// goes to overtime, where the next score wins. A shot in the air at 0:00
// still counts (buzzer).
//
// Beans move exactly as in Tumble Rush: a human's bean only by that human's
// inputs, on its own clock (bt), held between MAXLAG behind and LEAD ahead of
// the room's. The BALL is the room's: it judges every grab (against where the
// ball was at the grabber's own clock, at most BALL.rewind ago -- so you take
// the ball you saw), every tackle, catch and dunk, and every goal. A throw is
// launched at the thrower's clock and fast-forwarded to now, so it flies on
// the thrower's screen exactly as it does here.

import { SEATS, TEAM_SIZE, DT, TIMING, BOT_NAMES, BTN, EV, ST, BALL, MATCH, PHYS, HYPE, ABILITY, ABILITIES, BIG, PADS, ROCKET, CLUBS, clubOf, EMOTES, EMOTE_CD, PODIUM, surgeAt, teamOf } from './rules.js';
import { rand, seedOf, shuffle } from './rng.js';
import { getArena, ARENA_IDS, ARENA_INFO } from './arenas/index.js';
import { newBean, stepBean, cleanInput, maskInput, separate, pack, NO_INPUT, tackleTarget, tackleHit, placeAt, knock, scaleOf } from './physics.js';
import { throwPad, padPrim, podiumPrim, launchRocket, stepRocket, blastVictims } from './hype.js';
import { BST, SH, newBall, placeBall, stepBall, packBall, holdBall, launchShot, launchPass, popBall, dunkHoop, inReach, handPoint, grabPoint } from './ball.js';
import { botInput, newBotMem } from './bots.js';
import { cleanLook, botLook, EMPTY_LOOK } from './cosmetics.js';

const LEAD = 3 * DT + 1e-6;
const PRACTICE_HYPE = 40;      // on the practice court Hype fills 40x (full in ~11 s): try the abilities
const PRACTICE_BACK = 2.0;     // a loose ball this long away from you comes back to your hands
const MAXLAG = 0.6;
const MAX_QUEUE = 30;
const cleanName = (n) => String(n ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16);
/** What other browsers need to draw a bean (the full record goes only to its own browser). */
const LITE = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'f', 'st', 'tt', 'g', 'ev', 'sg', 'hb', 'ch', 'tk', 'dj', 'tm', 'bg', 'hy', 'ab'];
/** The phases a match is live in (beans move, snapshots flow). */
const LIVE = new Set(['warm', 'kick', 'play', 'goal', 'buzzer', 'podium', 'results']);
const PLAYING = new Set(['warm', 'kick', 'play', 'goal', 'buzzer', 'podium']);

// clock: the wall clock (ms), for the hourly Hype Surge -- the server and the Worker pass Date.now; left out (the
// oracles), there is never a surge, so a seed replays the same match.
// practice: the practice court (v1.3.1) -- a solo room with no clock, no bots and no warm-up; the ball comes
// back to you after a basket or when it lies loose away from you, and Hype refills fast.
export function createRoom({ code = 'SOLO', seed = 1, fast = false, solo = false, test = false, clock = null, practice = false } = {}) {
  const T = fast ? TIMING.fast : TIMING.normal;
  const r = {
    code, fast, solo: solo || practice, test, practice, rs: seedOf(seed), br: { rs: seedOf(Math.imul(seed ^ 0x2545f491, 0x9e3779b1)) },
    t: 0, pt: 0, ver: 1, phase: 'lobby',
    settings: { bots: true, botLevel: 'normal', arena: ARENA_IDS[0] },
    seats: [], host: -1,
    match: null, results: null, matchN: 0, events: [], clubs: null,
  };
  for (let s = 0; s < SEATS; s++) r.seats.push({ kind: 'empty', pid: null, name: '', connected: false, look: EMPTY_LOOK, ab: ABILITY.BIG });

  const bump = () => { r.ver++; };
  /** The next match's two clubs (v1.2): drawn from the room's stream, never the same club twice. */
  function drawClubs() { const a = Math.floor(rand(r) * CLUBS.length); let b = Math.floor(rand(r) * (CLUBS.length - 1)); if (b >= a) b++; r.clubs = [CLUBS[a].id, CLUBS[b].id]; }
  drawClubs();
  const kit = (s) => clubOf(r.clubs[teamOf(s)]).shades[s % TEAM_SIZE];
  const brnd = () => rand(r.br);
  const setPhase = (p) => { r.phase = p; r.pt = 0; bump(); };
  const humansOn = (t) => r.seats.filter((x, s) => x.kind === 'human' && teamOf(s) === t).length;

  // ------------------------------------------------------------ seats
  function join(pid, name) {
    const had = r.seats.findIndex((x) => x.pid === pid);
    if (had >= 0) return had;
    if (r.solo && r.seats.some((x) => x.kind === 'human')) return 'That is a solo game -- ask your friend to host a party instead';
    // The team with fewer humans first (Pink on a tie), then any free seat.
    const order = humansOn(1) < humansOn(0) ? [1, 0] : [0, 1];
    let s = -1;
    for (const t of order) { s = r.seats.findIndex((x, k) => x.kind === 'empty' && teamOf(k) === t); if (s >= 0) break; }
    if (s < 0) return 'That room is full -- six beans already';
    // Mid-match, a newcomer can only take a seat nobody is playing in (bots hold the rest until the lobby).
    Object.assign(r.seats[s], { kind: 'human', pid, name: cleanName(name) || `Bean ${s + 1}`, connected: true, look: EMPTY_LOOK, ab: r.seats[s].ab || ABILITY.BIG });
    if (r.host < 0 || !r.seats[r.host]?.connected) r.host = s;
    bump();
    return s;
  }
  function newHost() { r.host = r.seats.findIndex((x) => x.kind === 'human' && x.connected); }
  /** A human leaves for good. If they were playing, a bot plays on in their place. */
  function leave(s) {
    const seat = r.seats[s];
    if (!seat || seat.kind !== 'human') return;
    Object.assign(seat, { kind: 'empty', pid: null, name: '', connected: false, look: EMPTY_LOOK, ab: ABILITY.BIG });
    const e = r.match?.entrants[s];
    if (e && e.kind === 'human') { e.kind = 'bot'; r.match.mem[s] = newBotMem(brnd, r.settings.botLevel); r.match.q[s] = []; if (r.match.beans[s]) r.match.beans[s].bt = r.t; }
    if (r.host === s) newHost();
    bump();
  }
  function setConnected(s, up) {
    const seat = r.seats[s];
    if (!seat || seat.kind !== 'human') return;
    seat.connected = up;
    if (up && (r.host < 0 || !r.seats[r.host]?.connected)) r.host = s;
    if (!up && r.host === s) newHost();
    bump();
  }
  /** Move a human in the lobby to the first free seat of team t. */
  function switchTeam(s, t) {
    if (teamOf(s) === t) return s;
    const k = r.seats.findIndex((x, i) => x.kind === 'empty' && teamOf(i) === t);
    if (k < 0) return 'That team is full';
    r.seats[k] = r.seats[s];
    r.seats[s] = { kind: 'empty', pid: null, name: '', connected: false, look: EMPTY_LOOK, ab: ABILITY.BIG };
    if (r.host === s) r.host = k;
    bump();
    return k;
  }

  // ------------------------------------------------------------ matches
  function startMatch() {
    // Random: either arena but the last one played (from the room's stream, so a seed replays it).
    let id = r.settings.arena;
    if (id === 'random') { const pool = ARENA_IDS.filter((a) => a !== r.lastArena); id = pool[Math.floor(rand(r) * pool.length)] || ARENA_IDS[0]; }
    r.lastArena = id;
    const C = getArena(id);
    const surge = clock ? surgeAt(clock()).ab : 0;
    const entrants = new Array(SEATS).fill(null);
    const botNames = shuffle(r, BOT_NAMES);
    let nb = 0;
    for (let s = 0; s < SEATS; s++) {
      const x = r.seats[s];
      // (The club kit is the outfit: a locker skin is not worn in a match; hats, faces and trails are.)
      if (x.kind === 'human' && x.connected) entrants[s] = { kind: 'human', name: x.name, color: kit(s), team: teamOf(s), look: { ...x.look, skin: null }, ab: x.ab || ABILITY.BIG };
      else if (r.settings.bots && !r.practice) {
        // A bot picks an ability the way the high-rank meta did: mostly Big Bean, then Confetti Crash.
        const u = rand(r), ab = u < 0.45 ? ABILITY.BIG : u < 0.75 ? ABILITY.ROCKET : ABILITY.PAD;
        entrants[s] = { kind: 'bot', name: botNames[nb++ % botNames.length], color: kit(s), team: teamOf(s), look: { ...botLook(() => rand(r)), skin: null }, ab };
      }
    }
    const beans = new Array(SEATS).fill(null), mem = new Array(SEATS).fill(null);
    for (let s = 0; s < SEATS; s++) {
      if (!entrants[s]) continue;
      beans[s] = newBean(C, teamOf(s), s % TEAM_SIZE, r.t, entrants[s].ab);
      beans[s].hm = surge && entrants[s].ab === surge ? HYPE.surge : 1;
      if (entrants[s].kind === 'bot') mem[s] = newBotMem(brnd, r.settings.botLevel);
    }
    r.matchN++;
    r.match = {
      n: r.matchN, arena: C.id, C, entrants, beans, mem,
      q: new Array(SEATS).fill(null).map(() => []), ack: new Array(SEATS).fill(0), lastSeq: new Array(SEATS).fill(0), lastIn: new Array(SEATS).fill(null),
      surge, pads: [], padPrims: [], Cx: C, rockets: [], objN: 0, podium: false, clubs: r.clubs.slice(), emoteAt: new Array(SEATS).fill(-9),
      balls: [], hist: [], score: [0, 0], clock: MATCH.clock, ot: 0, goAt: 0, lastMinute: false,
      lastPass: null, last: null, respawn: [], mercy: false, buzzerBeat: false,
      stats: entrants.map(() => ({ goals: 0, dunks: 0, assists: 0, steals: 0, passes: 0, shots: 0 })),
      hadHuman: entrants.some((e) => e && e.kind === 'human'),
    };
    r.results = null;
    if (r.practice) {
      // The practice court: one ball, you, and the whistle right away. Hype fills PRACTICE_HYPE times as fast.
      r.match.practice = true; r.match.shots = 0; r.match.backT = 0;
      for (const b of beans) if (b) b.hm = PRACTICE_HYPE;
      kickoff();
      return;
    }
    // The warm-up: everyone free, a ball dropping into each half.
    r.match.balls = [placeBall(newBall(), 0, 3, -9, r.t), placeBall(newBall(), 0, 3, 9, r.t)];
    r.match.hist = r.match.balls.map(() => []);
    setPhase('warm');
  }

  /** Everyone back on their spots, one ball hanging over the centre spot, and the whistle in T.kick. */
  function kickoff() {
    const M = r.match;
    for (const b of M.beans) if (b) { placeAt(b, M.C); }
    M.balls = [newBall(0, 2.6, 0, r.t)];
    M.hist = [[]];
    M.respawn = [];
    M.pads = []; M.rockets = []; padsChanged();
    M.goAt = +(r.t + T.kick).toFixed(4);
    M.lastPass = null;
    setPhase('kick');
  }

  const ownerOf = (s) => r.match.balls.find((B) => B.st === BST.HELD && B.own === s) || null;

  /** Where ball k was at (about) time t, if it has not been thrown, popped or caught since; else where it is now. */
  function ballAt(k, t) {
    const B = r.match.balls[k], H = r.match.hist[k];
    for (let i = H.length - 1; i >= 0; i--) {
      if (H[i].t <= t + 1e-6) return H[i].tid === B.tid && H[i].st === B.st ? H[i] : B;
    }
    return B;
  }

  // (Nothing counts in the warm-up: practice steals and passes went into the results, and beans reached the
  // kickoff with up to 335 Hype.)
  function stat(s, k) { if (s >= 0 && r.match.stats[s] && r.phase !== 'warm') r.match.stats[s][k]++; }
  /** Hype for playing well (the room's call: it arrives in your snapshot). */
  function hype(s, n) { const b = s >= 0 ? r.match?.beans[s] : null; if (b && b.bg <= 0 && r.phase !== 'warm') b.hy = Math.min(HYPE.max, b.hy + n * (b.hm || 1)); }   // (none while big; x5 in a surge)
  /** Seat s plays emote e (v1.2), at most one every EMOTE_CD seconds. */
  function emote(s, e) {
    const M = r.match;
    if (!EMOTES[e] || r.t - M.emoteAt[s] < EMOTE_CD) return false;
    M.emoteAt[s] = r.t;
    r.events.push({ ev: 'emote', seat: s, e });
    return true;
  }
  /** The thrown pads changed: the arena the beans and the ball move in changes with them. */
  function padsChanged() { const M = r.match; M.padPrims = M.pads.map(padPrim); if (M.podium) M.padPrims.push(podiumPrim()); M.Cx = M.C.with(M.padPrims); }
  /** Knock bean k flat, away from (x, z): a carrier's ball pops loose. Who did it gets the steal. */
  function flatten(k, x, z, hx, up, by) {
    const M = r.match, c = M.beans[k];
    let ux = c.x - x, uz = c.z - z;
    const m = Math.hypot(ux, uz) || 1; ux /= m; uz /= m;
    const B = ownerOf(k);
    knock(c, ux * hx, up, uz * hx);
    c.sv = PHYS.immune; c.ev |= EV.TACKLED;
    if (B) { popBall(B, c, k, ux, uz, r.t); if (by >= 0) { stat(by, 'steals'); hype(by, HYPE.steal); } }
    return !!B;
  }

  /** Ball k went through hoop h (or was dunked by `dunker`). */
  function scored(k, h, dunker = -1) {
    const M = r.match, B = M.balls[k], H = M.C.hoops[h];
    const team = 1 - H.team;                         // a hoop scores for the team attacking it
    const by = dunker >= 0 ? dunker : B.last;
    const own = by >= 0 && teamOf(by) === H.team;
    const kind = dunker >= 0 ? 'dunk' : own ? 'own' : (B.sh & SH.TAP) ? 'tap' : 'shot';
    placeBall(B, H.x, H.y - 0.5, H.z, B.bt, BST.DEAD);
    B.vy = -3;
    if (M.practice) {
      M.score[0]++;
      r.events.push({ ev: 'practiceGoal', team, scorer: by, kind, made: M.score[0], shots: M.shots, perfect: !!(B.sh & SH.PERFECT) || kind === 'dunk' });
      M.backT = PRACTICE_BACK - 0.7;                // back in your hands in 0.7 s
      return;
    }
    if (r.phase === 'warm') {
      r.events.push({ ev: 'practiceGoal', team, scorer: by, kind });
      M.respawn.push({ k, at: r.t + 1.2, z: H.z > 0 ? 9 : -9 });
      return;
    }
    M.score[team]++;
    const scorer = own ? -1 : by;
    let assist = -1;
    if (scorer >= 0 && M.lastPass && M.lastPass.to === scorer && M.lastPass.from !== scorer && teamOf(M.lastPass.from) === team && r.t - M.lastPass.t <= MATCH.assist) assist = M.lastPass.from;
    if (scorer >= 0) { stat(scorer, 'goals'); hype(scorer, kind === 'dunk' ? HYPE.dunk : HYPE.goal); }
    if (kind === 'dunk') stat(scorer, 'dunks');
    if (assist >= 0) { stat(assist, 'assists'); hype(assist, HYPE.assist); }
    const dist = by >= 0 && kind !== 'dunk' && (B.sh & SH.SHOT) ? +Math.hypot(B.sx - H.x, B.sz - H.z).toFixed(1) : 0;
    const buzzer = r.phase === 'buzzer';
    if (buzzer) M.buzzerBeat = true;
    if (scorer >= 0 && M.entrants[scorer]?.kind === 'bot' && brnd() < 0.5) emote(scorer, 2);
    r.events.push({ ev: 'goal', team, scorer, by, assist, kind, perfect: !!(B.sh & SH.PERFECT) || kind === 'dunk', dist, score: M.score.slice(), buzzer, ot: !!M.ot });
    setPhase('goal');
  }

  /** Step one bean, then land whatever it started: a tackle, a throw, a grab, a dunk. */
  function stepOne(s, b, i) {
    const M = r.match, C = M.C;
    const hb0 = b.hb, pc0 = b.pc;
    stepBean(b, maskInput(i, b.bt, M.goAt, r.phase === 'play' || r.phase === 'buzzer'), M.Cx);
    // A bounce off a thrown pad uses it up (lp is set by the bounce; not part of the bean's record).
    if (b.lp != null) {
      const P = M.pads.find((q) => q.id === b.lp);
      delete b.lp;
      if (P && --P.uses <= 0) { M.pads.splice(M.pads.indexOf(P), 1); padsChanged(); }
    }
    // The Hype ability, fired this tick.
    if (b.au) {
      r.events.push({ ev: 'ability', seat: s, ab: b.au });
      if (b.au === ABILITY.PAD) {
        for (let k = M.pads.length - 1; k >= 0; k--) if (M.pads[k].own === s) M.pads.splice(k, 1);    // one pad each
        padsChanged();                                          // (or the new pad lands on the old one)
        const pad = throwPad(b, s, M.Cx, r.t, ++M.objN);
        if (pad) { M.pads.push(pad); padsChanged(); } else { b.hy = HYPE.max; r.events.push({ ev: 'noRoom', seat: s }); }
      } else if (b.au === ABILITY.ROCKET) M.rockets.push(launchRocket(b, s, M.beans, ++M.objN));
    }
    const B = ownerOf(s);
    // A throw.
    if (b.tq && B) {
      if (b.tq === 1) { launchShot(B, b, s, C); stat(s, 'shots'); if (M.practice) M.shots++; }
      else {
        launchPass(B, b, s, M.beans, C); stat(s, 'passes');
        M.lastPass = { from: s, to: B.rcv, t: r.t };
        if (B.rcv >= 0) r.events.push({ ev: 'pass', from: s, to: B.rcv });
      }
      const k = M.balls.indexOf(B);
      // A throw from far behind (lag past what a grab may be rewound) starts no earlier than that: its
      // flight is never skipped where nobody could reach it.
      if (B.bt < r.t - BALL.rewind) B.bt = r.t - BALL.rewind;
      while (B.bt < r.t - 1e-6 && r.phase !== 'goal') advanceBall(k);
    } else if (hb0 && !b.hb && B) {
      // Dropped it (a hard landing, a bumper, a fall): it squirts loose.
      popBall(B, b, s, Math.sin(b.f), Math.cos(b.f), r.t, true);
    }
    // A tackle that lands.
    if (b.tk > 0) {
      const k = tackleTarget(b, M.beans);
      if (k >= 0) {
        const c = M.beans[k];
        const VB = ownerOf(k);
        const res = tackleHit(b, c);
        hype(s, HYPE.tackle);
        if (VB) {
          popBall(VB, c, k, res.ux, res.uz, r.t);
          stat(s, 'steals'); hype(s, HYPE.steal);
          r.events.push({ ev: 'pop', tackler: s, victim: k });
        }
        r.events.push({ ev: 'tackle', tackler: s, victim: k, carrier: !!VB });
      }
    }
    // A grab, or a pass arriving in its receiver's hands.
    if (!b.hb && b.st === ST.RUN) {
      for (let k = 0; k < M.balls.length; k++) {
        const X = M.balls[k];
        if (X.st === BST.HELD || X.st === BST.DEAD || (X.lk === s && X.lkT > 0)) continue;
        if (b.gw <= 0) continue;
        const at = ballAt(k, Math.max(b.bt, r.t - BALL.rewind));
        if (!inReach(b, at.x, at.y, at.z)) continue;
        // Not taken yet: every bean moves first, then the nearest hand gets it (resolveGrabs).
        const g = grabPoint(b), d = Math.hypot(g[0] - at.x, g[1] - at.y, g[2] - at.z);
        const c = M.claims[k];
        if (!c || d < c.d || (d === c.d && s < c.s)) M.claims[k] = { s, d };
        break;
      }
    }
    // A dunk: over the other team's rim with the ball.
    if (b.hb) {
      const h = dunkHoop(b, C);
      const B2 = ownerOf(s);
      if (h >= 0 && C.hoops[h].team !== b.tm && B2) {
        b.hb = 0; b.ca = 0; b.ch = 0; b.ev |= EV.DUNK;
        scored(M.balls.indexOf(B2), h, s);
      }
    }
    if (b.pc > pc0) r.events.push({ ev: 'call', seat: s });
  }

  /** Seat s's bean b takes ball k into its hands: a grab, an interception, a block or a catch. */
  function take(s, b, k) {
    const M = r.match, X = M.balls[k];
    const was = X.st, from = X.last, fromTeam = X.lt;
    holdBall(X, b, s, r.t);
    X.tid++;
    if (M.lastPass && M.lastPass.to !== s) M.lastPass = null;       // a pass only assists if it was caught
    b.hb = 1; b.gw = 0; b.ca = 0; b.ch = 0; b.ev |= EV.CATCH;
    if ((was === BST.PASS || was === BST.SHOT) && fromTeam >= 0 && fromTeam !== b.tm) { stat(s, 'steals'); hype(s, HYPE.steal); r.events.push({ ev: 'intercept', seat: s, from, block: was === BST.SHOT }); }
    else if (was === BST.PASS && from !== s) { hype(from, HYPE.pass); r.events.push({ ev: 'catch', seat: s, from }); }
  }

  /** One tick of a free ball: on its own clock, recording where it was, scoring if it drops through a rim. */
  function advanceBall(k) {
    const M = r.match, B = M.balls[k];
    const res = stepBall(B, M.Cx);
    const H = M.hist[k];
    H.push({ t: B.bt, x: B.x, y: B.y, z: B.z, tid: B.tid, st: B.st });
    if (H.length > BALL.hist) H.shift();
    if (res.goal >= 0 && (r.phase === 'play' || r.phase === 'buzzer' || r.phase === 'warm')) scored(k, res.goal);
    return res;
  }

  // The order beans are stepped in: the teams take turns going first, tick by tick, so neither is always
  // first to a loose ball or a tackle (in seat order Pink won 100-62 over twenty bot matches).
  const ORDERS = [[0, 3, 1, 4, 2, 5], [3, 0, 4, 1, 5, 2]];
  let tickN = 0;
  function stepLive() {
    const M = r.match;
    const view = { beans: M.beans, balls: M.balls, seat: -1, cache: {} };   // the bots' view (cache: where each ball comes down)
    M.claims = [];
    for (const s of ORDERS[tickN++ & 1]) {
      const b = M.beans[s], e = M.entrants[s];
      if (!b) continue;
      if (e.kind === 'bot') {
        view.seat = s;
        // On the podium a bot just hops about (it would run back to its position, off the disc).
        if (r.phase === 'podium') { stepOne(s, b, cleanInput({ b: brnd() < 0.04 ? BTN.JUMP : 0, a: b.f })); continue; }
        stepOne(s, b, cleanInput(botInput(b, M.Cx, M.mem[s], brnd, view)));
        continue;
      }
      const q = M.q[s];
      let n = 0;
      while (q.length && b.bt < r.t + LEAD && n < 4) { const it = q.shift(); stepOne(s, b, it.i); M.lastIn[s] = it.i; M.ack[s] = it.seq; n++; }
      // A stalled browser: its bean carries on with the last input it sent (a charge held stays held, aimed
      // where it was -- NO_INPUT let go of it, a shot thrown due north).
      while (b.bt < r.t - MAXLAG) stepOne(s, b, M.lastIn[s] || NO_INPUT);
    }
    // Grabs: each ball to the nearest hand that reached for it this tick (lower seat on a dead heat).
    M.claims.forEach((c, k) => {
      if (!c) return;
      const b = M.beans[c.s], X = M.balls[k];
      if (b && !b.hb && b.st === ST.RUN && X.st !== BST.HELD && X.st !== BST.DEAD) take(c.s, b, k);   // (not one tackled since)
    });
    // Big Beans flatten the opponents they touch (never another Big Bean: only one can stop one).
    for (let s = 0; s < SEATS; s++) {
      const b = M.beans[s];
      if (!b || b.bg <= 0 || b.st === ST.POOF) continue;
      const reach = PHYS.R * (scaleOf(b) + 1) + 0.15, top = b.y + PHYS.H * scaleOf(b);
      for (let k = 0; k < SEATS; k++) {
        const c = M.beans[k];
        if (!c || c.tm === b.tm || c.bg > 0 || c.st === ST.POOF || c.sv > 0) continue;
        if (Math.hypot(c.x - b.x, c.z - b.z) > reach || c.y > top || c.y + PHYS.H < b.y) continue;
        const carrier = flatten(k, b.x, b.z, BIG.knockH, BIG.knockUp, -1);      // (no Hype for it: it snowballed)
        r.events.push({ ev: 'bigHit', big: s, victim: k, carrier });
      }
    }
    // Rockets fly; a blast flattens the opponents round it.
    for (let i = M.rockets.length - 1; i >= 0; i--) {
      const R = M.rockets[i];
      if (!stepRocket(R, M.beans, M.Cx, DT)) continue;
      M.rockets.splice(i, 1);
      const hit = blastVictims(R.x, R.y, R.z, R.tm, M.beans);
      let pops = 0;
      for (const k of hit) if (flatten(k, R.x, R.z, ROCKET.knockH, ROCKET.knockUp, R.own)) pops++;
      r.events.push({ ev: 'boom', x: R.x, y: R.y, z: R.z, own: R.own, hit, pops });
    }
    // Pads run out.
    if (M.pads.some((q) => r.t - q.born >= PADS.life)) { M.pads = M.pads.filter((q) => r.t - q.born < PADS.life); padsChanged(); }
    separate(M.beans);
    // Held balls ride their carriers; the rest fly on their own clocks up to now.
    for (let k = 0; k < M.balls.length; k++) {
      const B = M.balls[k];
      if (B.st === BST.HELD) {
        const c = M.beans[B.own];
        if (!c || !c.hb) { popBall(B, c || { x: B.x, y: B.y - BALL.hold, z: B.z, f: 0, vx: 0, vz: 0 }, B.own, 0, 0, r.t, true); continue; }
        const h = handPoint(c);
        B.x = h[0]; B.y = h[1]; B.z = h[2]; B.bt = r.t;
        M.hist[k].push({ t: B.bt, x: B.x, y: B.y, z: B.z, tid: B.tid, st: B.st });
        if (M.hist[k].length > BALL.hist) M.hist[k].shift();
      } else if (B.st === BST.DEAD) {
        if (B.y > 0.5 && r.phase !== 'kick') { B.y = Math.max(0.5, B.y + B.vy * DT); B.vy -= BALL.g * DT; }
        B.bt = r.t;
      } else {
        while (B.bt < r.t - 1e-6) advanceBall(k);
        // A loose ball sitting still up off the floor is wedged somewhere: nudge it back toward the pitch.
        B._still = B.st === BST.LOOSE && B.y > 1.0 && Math.hypot(B.vx, B.vy, B.vz) < 0.25 ? (B._still || 0) + DT : 0;
        if (B._still > 1) { B.vx = -Math.sign(B.x) * 2.5; B.vz = -Math.sign(B.z) * 2.5; B.vy = 1.5; B._still = 0; B.tid++; }
      }
    }
    // A pass arriving: its receiver catches it, whether or not their browser sent anything this tick.
    for (let k = 0; k < M.balls.length; k++) {
      const X = M.balls[k];
      if (X.st !== BST.PASS || X.rcv < 0) continue;
      const c = M.beans[X.rcv];
      if (!c || c.hb || c.st !== ST.RUN) continue;
      const h = handPoint(c);
      if (Math.hypot(h[0] - X.x, h[1] - X.y, h[2] - X.z) <= BALL.catchR) take(X.rcv, c, k);
    }
    // Every bean's hands agree with the balls: nobody holds what the room says they do not.
    for (let s = 0; s < SEATS; s++) {
      const b = M.beans[s];
      if (!b) continue;
      const has = !!ownerOf(s);
      if (b.hb && !has) { b.hb = 0; b.ca = 0; b.ch = 0; }
    }
    // Warm-up balls that went in come back to their half.
    if (M.respawn.length) for (const q of M.respawn.slice()) {
      if (r.t >= q.at) { placeBall(M.balls[q.k], 0, 3, q.z, r.t); M.balls[q.k].tid++; M.respawn.splice(M.respawn.indexOf(q), 1); }
    }
  }

  /** The practice court: a ball that went in, or lies loose away from you, comes back to your hands. */
  function practiceBall() {
    const M = r.match, B = M.balls[0];
    const s = M.beans.findIndex(Boolean), b = M.beans[s];
    if (!B || !b || b.hb || B.st === BST.HELD || B.st === BST.SHOT || B.st === BST.PASS) { M.backT = 0; return; }
    const far = Math.hypot(B.x - b.x, B.z - b.z) > 3;
    M.backT = B.st === BST.DEAD || far ? M.backT + DT : 0;
    if (M.backT < PRACTICE_BACK || b.st !== ST.RUN) return;
    holdBall(B, b, s, r.t); B.tid++; b.hb = 1; b.ca = 0; b.ch = 0; b.ev |= EV.CATCH;
    M.backT = 0;
    r.events.push({ ev: 'ballBack', seat: s });
  }

  function endOfTime() {
    const M = r.match;
    if (M.score[0] !== M.score[1]) return finishMatch();
    M.ot = 1; M.clock = 0;
    r.events.push({ ev: 'overtime' });
    // After a basket (a tying buzzer-beater) the ball is in the net: overtime starts from a kickoff.
    if (M.balls.some((B) => B.st === BST.DEAD)) kickoff(); else setPhase('play');
  }

  /** The match is over: results, crowns (the server, from matchOver), then the podium (unless cut short). */
  function finishMatch(early = false) {
    const M = r.match;
    const winner = M.score[0] > M.score[1] ? 0 : M.score[1] > M.score[0] ? 1 : -1;
    const rows = M.entrants.map((e, s) => (e ? { seat: s, team: teamOf(s), name: e.name, kind: e.kind, color: e.color, ...M.stats[s] } : null)).filter(Boolean)
      .sort((a, b) => (a.team - b.team) || (b.goals - a.goals) || (b.dunks - a.dunks) || (b.assists - a.assists) || (a.seat - b.seat));
    const mvp = rows.slice().sort((a, b) => (b.team === winner) - (a.team === winner) || (b.goals - a.goals) || (b.dunks - a.dunks) || (b.assists - a.assists) || (b.steals - a.steals) || (a.seat - b.seat))[0];
    r.results = { n: M.n, score: M.score.slice(), winner, mercy: M.mercy, ot: !!M.ot, buzzer: M.buzzerBeat, forfeit: !!M.forfeit, mvp: mvp ? mvp.seat : -1, rows, early, clubs: M.clubs.slice() };
    // Who played: a crown needs a real match -- both teams on the pitch (bots count), not ended early by the host.
    const sides = [0, 1].map((t) => M.entrants.some((e, s) => e && teamOf(s) === t));
    r.events.push({ ev: 'matchOver', n: M.n, winner, score: M.score.slice(), mercy: M.mercy, ot: !!M.ot, early, contested: sides[0] && sides[1], humans: M.entrants.map((e, s) => (e && e.kind === 'human' ? s : -1)).filter((s) => s >= 0) });
    if (early) { setPhase('results'); return; }
    // The podium: the winners on the disc, everyone else round it, all free to move (and tackle). No ball.
    M.podium = true; M.pads = []; M.rockets = []; M.balls = []; M.hist = [];
    padsChanged();
    // Winners in a ring on the disc; everyone else in a row in front of it (toward the camera, clear of the
    // turning discs at (+-6, 0)).
    const top = winner < 0 ? [0, 1] : [winner];
    const upS = [], downS = [];
    M.beans.forEach((b, s) => { if (b) (top.includes(teamOf(s)) ? upS : downS).push(s); });
    upS.forEach((s, i) => {
      const a = (i / upS.length) * Math.PI * 2, rad = PODIUM.r * 0.55;
      Object.assign(M.beans[s], { x: Math.sin(a) * rad, y: PODIUM.top + 0.05, z: -2 + Math.cos(a) * rad });
    });
    downS.forEach((s, i) => Object.assign(M.beans[s], { x: (i - (downS.length - 1) / 2) * 1.8, y: 0.05, z: -2 + PODIUM.r + 1.6 }));
    for (const b of M.beans) if (b) Object.assign(b, { vx: 0, vy: 0, vz: 0, f: 0, st: ST.RUN, hb: 0, bg: 0, tk: 0, ca: 0, ch: 0, ev: EV.SPAWN });
    setPhase('podium');
  }

  function step(dt = DT) {
    r.t += dt; r.pt += dt;
    const M = r.match;
    if (PLAYING.has(r.phase)) {
      stepLive();
      // Nobody left to play for: the match ends (a dropped human's seat is held for the host's grace first).
      const anyHuman = M.entrants.some((e, s) => e && e.kind === 'human' && r.seats[s].kind === 'human');
      if (!anyHuman && M.hadHuman) return finishMatch(true);
    }
    switch (r.phase) {
      case 'warm':
        if (r.pt >= T.warm - 1e-6) kickoff();
        break;
      case 'kick':
        if (r.t >= M.goAt - 1e-6) {
          const B = M.balls[0];
          B.st = BST.LOOSE; B.vy = 0; B.bt = r.t;
          r.events.push({ ev: 'kickoff' });
          setPhase('play');
        }
        break;
      case 'play':
        if (M.practice) { practiceBall(); break; }
        if (M.ot) { M.clock += dt; break; }
        M.clock = Math.max(0, M.clock - dt);
        if (!M.lastMinute && M.clock <= MATCH.lastMinute) { M.lastMinute = true; r.events.push({ ev: 'lastMinute' }); }
        if (M.clock <= 0) {
          if (M.balls.some((B) => B.st === BST.SHOT)) { r.events.push({ ev: 'buzzer' }); setPhase('buzzer'); }
          else endOfTime();
        }
        break;
      case 'buzzer':
        if (!M.balls.some((B) => B.st === BST.SHOT) || r.pt >= MATCH.buzzerMax) endOfTime();
        break;
      case 'goal':
        if (r.pt >= T.goal - 1e-6) {
          if (Math.abs(M.score[0] - M.score[1]) >= MATCH.mercy) { M.mercy = true; r.events.push({ ev: 'mercy' }); finishMatch(); }
          else if (M.ot || M.buzzerBeat || M.clock <= 0) endOfTime();
          else kickoff();
        }
        break;
      case 'podium':
        // Bots celebrate (or sulk) with an emote now and then.
        M.beans.forEach((b, s) => { if (b && M.entrants[s].kind === 'bot' && brnd() < 0.012) emote(s, r.results.winner === teamOf(s) ? (brnd() < 0.5 ? 2 : 1) : 4); });
        if (r.pt >= T.podium - 1e-6) setPhase('results');
        break;
      case 'results':
        if (r.pt >= T.results - 1e-6) { r.match = null; drawClubs(); setPhase('lobby'); }
        break;
      default:
    }
  }

  // ------------------------------------------------------------ commands
  function command(s, cmd) {
    if (!cmd || typeof cmd !== 'object') return 'Bad command';
    const seat = r.seats[s];
    if (!seat || seat.kind !== 'human') return 'You are not in this room';
    const isHost = s === r.host;
    const M = r.match;
    switch (cmd.c) {
      case 'name':
        seat.name = cleanName(cmd.name) || seat.name; bump(); return null;
      case 'bots':
        if (!isHost) return 'Only the host can change that';
        if (r.phase !== 'lobby') return 'Wait for the lobby';
        r.settings.bots = !!cmd.on; bump(); return null;
      case 'team': {
        if (r.phase !== 'lobby') return 'Wait for the lobby';
        const t = Number(cmd.t);
        if (t !== 0 && t !== 1) return 'No such team';
        const k = switchTeam(s, t);
        if (typeof k === 'string') return k;
        if (k !== s) r.events.push({ ev: 'moved', to: seat.pid, seat: k });
        return null;
      }
      case 'ability': {
        const a = Number(cmd.a);
        if (!ABILITIES[a]) return 'No such ability';
        if (r.phase !== 'lobby' && r.phase !== 'results') return 'Pick your ability in the lobby';
        seat.ab = a; bump(); return null;
      }
      case 'testHype':
        if (!r.test || !M || !M.beans[s]) return 'No';
        M.beans[s].hy = HYPE.max; if (cmd.ab) M.beans[s].ab = Number(cmd.ab); return null;
      case 'botLevel':
        if (!isHost) return 'Only the host can change that';
        if (r.phase !== 'lobby') return 'Wait for the lobby';
        if (!['easy', 'normal', 'hard'].includes(cmd.level)) return 'No such level';
        r.settings.botLevel = cmd.level; bump(); return null;
      case 'arena':
        if (!isHost) return 'Only the host can change that';
        if (r.phase !== 'lobby') return 'Wait for the lobby';
        if (!ARENA_IDS.includes(cmd.id) && cmd.id !== 'random') return 'No such arena';
        r.settings.arena = cmd.id; bump(); return null;
      case 'start':
        if (!isHost) return 'Only the host can start';
        if (r.phase !== 'lobby') return 'A match is already on';
        startMatch(); return null;
      case 'skip':
        if (!isHost) return 'Only the host can do that';
        if (r.phase !== 'warm') return 'Not warming up';
        kickoff(); return null;
      case 'end':
        if (!isHost) return 'Only the host can end the match';
        if (M?.practice) { r.match = null; setPhase('lobby'); return null; }
        if (!PLAYING.has(r.phase) || r.phase === 'podium') return 'No match to end';
        // A host behind on the scoreboard forfeits: the leaders' win stands (and is paid). Level or ahead,
        // it is called off -- no crowns -- so ending can neither steal a win nor farm one.
        if (M && r.phase !== 'warm' && M.score[teamOf(s)] < M.score[1 - teamOf(s)]) { M.forfeit = true; finishMatch(false); return null; }
        finishMatch(true); return null;
      case 'emote':
        if (!M || !M.beans[s] || M.entrants[s]?.kind !== 'human' || !PLAYING.has(r.phase)) return 'No';
        return emote(s, Number(cmd.e)) ? null : 'Not so fast';
      case 'kick': {
        if (!isHost) return 'Only the host can do that';
        const k = Number(cmd.seat);
        if (!Number.isInteger(k) || k === s || r.seats[k]?.kind !== 'human') return 'Nobody to remove there';
        const pid = r.seats[k].pid;
        leave(k);
        r.events.push({ ev: 'kicked', to: pid });
        return null;
      }
      // Local tests only (the server turns them on with JAM_TEST).
      case 'testGive': {
        if (!r.test || !M || !M.beans[s]) return 'No';
        const B = M.balls[0];
        if (B.st === BST.HELD && B.own >= 0 && M.beans[B.own]) M.beans[B.own].hb = 0;
        holdBall(B, M.beans[s], s, r.t); B.tid++; M.beans[s].hb = 1;
        if (r.phase === 'kick') { M.goAt = Math.min(r.t, M.beans[s].bt); r.events.push({ ev: 'kickoff' }); setPhase('play'); }
        return null;
      }
      case 'testScore':
        if (!r.test || !M) return 'No';
        M.score[cmd.t ? 1 : 0] = Math.max(0, cmd.n | 0); bump(); return null;
      case 'testClock':
        if (!r.test || !M) return 'No';
        M.clock = Math.max(0, Number(cmd.s) || 0); bump(); return null;
      case 'testPlace': {
        if (!r.test || !M || !M.beans[s]) return 'No';
        Object.assign(M.beans[s], { x: +cmd.x || 0, y: +cmd.y || 0.05, z: +cmd.z || 0, vx: 0, vy: 0, vz: 0, f: +cmd.f || 0 });
        return null;
      }
      default: return 'Unknown command';
    }
  }

  /** One input sample from seat s. Out-of-order and repeated samples are dropped. */
  function input(s, inp, seq) {
    const M = r.match;
    if (!M || !PLAYING.has(r.phase) || !M.beans[s] || M.entrants[s].kind !== 'human') return;
    if (!Number.isInteger(seq) || seq <= M.lastSeq[s]) return;
    M.lastSeq[s] = seq;
    if (M.q[s].length >= MAX_QUEUE) return;
    M.q[s].push({ seq, i: cleanInput(inp) });
  }

  // ------------------------------------------------------------ views
  function board() {
    const M = r.match;
    return {
      code: r.code, phase: r.phase, t: +r.t.toFixed(3), pt: +r.pt.toFixed(3), ver: r.ver, host: r.host,
      settings: { ...r.settings }, solo: r.solo, test: r.test, practice: r.practice,
      teams: (M ? M.clubs : r.clubs).map((id) => { const c = clubOf(id); return { id: c.id, name: c.name, color: c.main, dark: c.dark, light: c.light, walk: c.walk, accent: c.accent, emblem: c.emblem }; }),
      seats: r.seats.map((x, s) => ({ kind: x.kind, name: x.name, color: kit(s), team: teamOf(s), connected: x.connected, look: x.look, ab: x.ab })),
      abilities: ABILITIES.filter(Boolean), arenas: ARENA_INFO,
      now: clock ? clock() : null,        // the room's wall clock: the lobby reads the Hype Surge off it, not the browser's
      match: M ? {
        n: M.n, arena: M.arena, surge: M.surge, score: M.score.slice(), clock: +M.clock.toFixed(2), ot: M.ot, goAt: M.goAt,
        phaseLen: T[r.phase === 'kick' ? 'kick' : r.phase] ?? null,
        entrants: M.entrants.map((e) => (e ? { kind: e.kind, name: e.name, color: e.color, team: e.team, look: e.look, ab: e.ab } : null)),
      } : null,
      results: r.results,
    };
  }
  // Everything but `me` and `ack` is the same for every seat: built once per snapshot round.
  let shared = null, sharedAt = -1;
  function snap(seat) {
    const M = r.match;
    if (!M) return null;
    if (sharedAt !== r.t || shared?.n !== M.n) { shared = { n: M.n, b: M.beans.map((x) => (x ? LITE.map((k) => x[k]) : null)), balls: M.balls.map(packBall), pads: M.pads.map((q) => [q.id, q.x, q.y, q.z, q.uses, q.own]), rk: M.rockets.map((q) => [q.id, q.x, q.y, q.z, q.tm]) }; sharedAt = r.t; }
    const b = shared.b;
    return {
      // Your own bean in full only if it IS yours: a seat a bot is playing (you joined mid-match) is spectating.
      n: M.n, t: +r.t.toFixed(4), ph: r.phase, b, me: seat >= 0 && M.beans[seat] && M.entrants[seat]?.kind === 'human' ? pack(M.beans[seat]) : null, ack: seat >= 0 ? M.ack[seat] : 0,
      pod: M.podium ? 1 : 0, pr: M.practice ? [M.score[0], M.shots] : null, balls: shared.balls, sc: M.score.slice(), clk: +M.clock.toFixed(2), ot: M.ot, goAt: M.goAt, pads: shared.pads, rk: shared.rk,
    };
  }
  /** After a snapshot round: the event bits it carried are spent. */
  function clearEvents() { if (r.match) for (const b of r.match.beans) if (b) b.ev = 0; }

  /** A browser (re)attached to seat s: its input numbering starts again from 1. */
  function rejoin(s) {
    const M = r.match;
    if (!M || !M.beans[s]) return;
    M.q[s] = []; M.lastSeq[s] = 0; M.ack[s] = 0;
  }

  function setLook(s, look) {
    const seat = r.seats[s];
    if (!seat || seat.kind !== 'human') return;
    seat.look = cleanLook(look);
    bump();
  }

  return {
    r, join, leave, setConnected, command, input, step, board, snap, clearEvents, setLook, rejoin,
    get phase() { return r.phase; },
    get live() { return LIVE.has(r.phase); },
    get ver() { return r.ver; },
    drainEvents() { const e = r.events; r.events = []; return e; },
  };
}

export { LITE };
