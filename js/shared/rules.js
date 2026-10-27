// Every number Bean Jam runs on, in one table, so a tuning change is one
// edit and the oracles (tools/*.mjs) read the same values the game does.
// Imports nothing: the server, the browser and the solo Worker all load it.
//
// Bean Jam recreates Fall Guys Crown Jam (Fortnite, Jan 2026): 3 v 3 in one
// walled stadium, a single ball, one point a score (shot or dunk), a 4-point
// lead wins at once, else the higher score at 5:00, a tie goes to overtime and
// the next score wins. The bean itself is Tumble Rush's (tumble.slippylabs.com),
// with its dive traded for a double jump, an air dodge and a tackle.

/** Sent in hello. A browser on another protocol reloads once (ES-module imports carry no ?v=). */
export const PROTOCOL = 6;

export const SEATS = 6;
export const TEAM_SIZE = 3;
export const DT = 1 / 30;
export const teamOf = (s) => (s < TEAM_SIZE ? 0 : 1);

/** The bean: a capsule from its feet (y) up H metres, R wide; and how it moves. */
export const PHYS = {
  R: 0.42, H: 1.25,
  sub: 2,                 // physics substeps per 30 Hz tick
  g: 26, maxFall: 24,
  run: 6.2,               // m/s on foot (v1.3.1: 7.2 was Tumble's race pace -- "everything moves too fast")
  carry: 0.94,            // ...and this much of it with the ball
  accG: 42, accA: 14,     // how hard the stick pulls the velocity toward the wanted one: ground, air (was 60, 18)
  turn: 10,               // rad/s the bean turns to face where it is going (was 14)
  jumpV: 9.4,             // apex ~1.62 m, ~5.2 m flat at full run
  djV: 8.6,               // the double jump: a second push in the air (apex ~2.95 m all told)
  djRun: 0.85,            // ...which also turns you toward the stick at this much of a run
  coyote: 0.1,            // a jump still counts this long after running off an edge
  buffer: 0.12,           // a jump pressed this long before landing happens on landing
  // The air dodge (only after the double jump): Tumble's dive, kept for the air.
  dodgeH: 9.0, dodgeUp: 2.5,
  diveSlide: 0.32,        // belly-down on the ground this long before getting up
  diveFriction: 22,
  tumbleMin: 1.0, tumbleGround: 0.35, tumbleFriction: 7, tumbleBounce: 0.25,
  stateMax: 3,
  hardLand: -21,          // landing faster than this knocks you over (a pad-dunk drop is ~-17)
  hazardSpeed: 2.5,
  knockCap: 16,
  primVelCap: 25,
  poof: 1.0,              // seconds out after falling out of the arena (should never happen)
  push: 0.5,              // bean-on-bean separation, per tick, of the overlap
  snap: 0.18,             // a grounded bean stays grounded over a dip this deep
  // The tackle: a lunge (on the ground or in the air) that knocks the ball loose.
  tackleCd: 2.0,          // seconds between tackles, on the bean's own clock (was 1.5)
  tackleH: 9.0, tackleUp: 2.0,   // (was 10.5)
  tackleWin: 0.30,        // the lunge can land for this long
  tackleReach: 1.3,       // centre to centre
  tackleCone: 0.5,        // cos of the half-angle in front (~60 degrees either side)
  tackleDy: 1.3,
  // What a tackle does to a bean without the ball (the numbers keep Tumble's 'shove' names -- physics.js is
  // shared with it): a standing bean hops and staggers...
  shovePush: 9.5, shoveHop: 3.0, stagger: 0.6, accStagger: 7,
  shoveAir: 9.5, shoveAirUp: 4,      // ...one in the air (or mid-dodge) is knocked flat
  immune: 1.2,            // after a tackle lands, that bean cannot be tackled again for this long
  callCd: 2,              // "pass to me!" at most this often
  bumpH: 9, bumpUp: 3,    // a bumper (the centre pucks) throws you off sideways
};

/** Bean states. */
export const ST = { RUN: 0, DIVE: 2, TUMBLE: 3, POOF: 4 };

/** Per-bean event bits, OR'd together between snapshots: the browser plays sounds and puffs from them. */
export const EV = {
  JUMP: 1, BOING: 2, HIT: 4, THUD: 8, DODGE: 16, POOF: 32, SPAWN: 64, TACKLE: 128, TACKLED: 256,
  DJUMP: 512, GRAB: 1024, THROW: 2048, PASS: 4096, CATCH: 8192, DROP: 16384, CALL: 32768, DUNK: 65536,
  HYPE: 131072,           // used a Hype ability
};

/** Input buttons, a bitmask on the wire. ABILITY fires your Hype ability (v1.1). */
export const BTN = { JUMP: 1, ACT: 2, PASS: 4, TACKLE: 8, DODGE: 16, ABILITY: 32 };

/** The Jam Ball. */
export const BALL = {
  r: 0.32,
  g: 16,                  // floatier than a bean: a lob hangs
  sub: 4,                 // a 23 m/s ball moves under 0.2 m a substep
  e: 0.72, eWall: 0.6, eRim: 0.55, ePad: 0.8, eBump: 1.1,
  fric: 0.85,             // tangential speed kept at a bounce
  roll: 2.0,              // m/s^2 of rolling drag on the ground
  sleep: 0.3,             // slower than this on the ground, it stops
  hold: 1.62,             // the ball's centre above the carrier's feet (overhead)
  grabWin: 0.20,          // a grab press reaches for this long
  grabR: 1.05, grabRAir: 1.25,
  lockThrower: 0.20,      // the thrower cannot catch their own throw for this long (then: air dribble)
  lockVictim: 0.80,       // a tackled carrier cannot grab the ball back for this long
  catchR: 1.4,            // a pass is caught automatically by its receiver this close
  popUp: 6.5, popFwd: 3.5,
  rewind: 0.45,           // a grab is judged against where the ball was this long ago at most (lag), and a
                          // throw from further behind than this starts this far back (its flight is never skipped)
  hist: 24,               // ticks of ball history kept for that
};

/** Shooting. Hold to charge, release to throw; a green band on the meter is "in". */
export const SHOT = {
  full: 1.0,              // seconds to charge to 100%
  maxHold: 1.6,           // the charge stops growing here (160%: far too far)
  vMin: 8, vMax: 23,      // launch speed at 0% and 100%
  over: 1.2,              // above 100% the throw goes this much harder (red: too far)
  theta: 52 * Math.PI / 180, thetaMax: 78 * Math.PI / 180, thetaFree: 45 * Math.PI / 180,
  entry: 42 * Math.PI / 180,   // a shot drops into the rim at least this steeply
  cone: 0.30,             // rad: aimed this close to the hoop, the throw snaps onto it
  winAbs: 0.9, winRel: 0.06,   // m/s either side of the perfect speed that still counts as perfect
  tap: 0.18,              // a press shorter than this...
  tapRange: 5.0,          // ...this close to the rim is a tap-shot: always in
  aimUp: 0.05,
};

/** Passing: a lob to the teammate you are facing, led to where they are running. */
export const PASS = { tMin: 0.45, tMax: 1.1, tPerM: 1 / 22, lead: 4, cone: 1.2 };

/**
 * Hype (v1.1): a meter that fills by itself and faster for playing well; full, it fires the ability you
 * picked in the lobby. The bonuses are Crown Jam's (tackle 30, pass 30, steal 45, dunk 100), with a basket
 * and an assist added. The meter's size was never published: at 100 (a dunk maxing it) bots chained Big
 * Beans and every match ended on the mercy rule inside two minutes; at 200 a bot still fired ~7 a match (the
 * bonuses pay ~1000 a match). 450 gives a player two or three.
 */
export const HYPE = { max: 450, rate: 1, tackle: 30, pass: 30, steal: 45, dunk: 100, goal: 50, assist: 30, surge: 5 };

/**
 * The Hype Surge (v1.3; Crown Jam's Jan 30 update): an hourly event in which one ability's Hype fills five
 * times as fast. Here: the first SURGE.mins minutes of every hour (UTC), the three abilities taking turns
 * hour by hour. Pure, so the server, the solo Worker and the lobby all read the same clock the same way.
 * A match keeps the surge it started with.
 */
export const SURGE = { mins: 10 };
export function surgeAt(ms) {
  const hour = Math.floor(ms / 3600e3), into = ms - hour * 3600e3;
  const ab = (hour % 3) + 1;
  const active = into < SURGE.mins * 60e3;
  const next = active ? ab : ((hour + 1) % 3) + 1;
  return { ab: active ? ab : 0, next, until: active ? hour * 3600e3 + SURGE.mins * 60e3 : 0, startsAt: active ? 0 : (hour + 1) * 3600e3 };
}
export const ABILITY = { BIG: 1, PAD: 2, ROCKET: 3 };
export const ABILITIES = [
  null,
  { id: 1, key: 'big', short: 'Big', name: 'Big Bean', blurb: 'Grow huge for 10 s: faster, flattens anyone you touch, keeps the ball' },
  { id: 2, key: 'pad', short: 'Pad', name: 'Bounce Pad', blurb: 'Throw down a drum anyone can bounce off: big air, three bounces' },
  { id: 3, key: 'rocket', short: 'Rocket', name: 'Confetti Crash', blurb: 'A homing rocket: knocks the nearest rival flat and the ball loose' },
];
/** Big Bean: bigger (body and reach), faster, no double jump; flattens opponents it touches; only another can stop it. */
export const BIG = { secs: 10, scale: 2.5, run: 1.2, immune: 1.0, knockH: 9, knockUp: 6 };
/** The thrown Bounce Pad: lands `throw` m ahead, `uses` bounces or `life` s, a big launch with a forward kick. */
// (Its collider is a low dome r across, h high: a drum's edge stopped a runner dead -- see hype.js padPrim.)
export const PADS = { throw: 4, uses: 3, life: 12, r: 1.1, h: 0.25, pow: 19, kick: 5 };
/** Confetti Crash: a rocket that climbs, then homes onto its target; the blast knocks opponents within r flat. */
export const ROCKET = { up: 9, speed: 15, turn: 5, home: 0.35, life: 4, r: 3.2, hitR: 1.2, cone: 1.2, range: 30, knockH: 9, knockUp: 7 };

/** The match. */
export const MATCH = {
  mercy: 4,               // a lead this big wins at once
  clock: 300,             // five minutes
  lastMinute: 60,
  assist: 6,              // the last teammate to pass to the scorer within this long gets an assist
  buzzerMax: 2.5,         // a shot in the air at 0:00 still counts for this long
};

export const TIMING = {
  normal: { warm: 20, kick: 3, goal: 3, podium: 8, results: 9 },
  fast: { warm: 0.5, kick: 0.3, goal: 0.3, podium: 0.4, results: 0.6 },
};

/** Crown Jam's four emotes (v1.2): keys 1-4, the d-pad, or the touch Emote button; one every EMOTE_CD s. */
export const EMOTES = [null, { id: 1, name: 'Basketball', icon: '\u{1F3C0}' }, { id: 2, name: 'Cheer', icon: '\u{1F389}' }, { id: 3, name: 'Self High Five', icon: '\u{270B}' }, { id: 4, name: 'Warm Up', icon: '\u{1F4AA}' }];
export const EMOTE_CD = 1.5;
/** The podium after the final whistle (v1.2): a disc on the centre spot, the winners on top, everyone free. */
export const PODIUM = { r: 3.2, top: 1.2 };

/**
 * Crown Jam's six clubs (v1.2). Every match draws two; their kits dress the beans (shades of the club's
 * main colour, numbered 1-3), and the stadium, the hoops' beams and the scoreboard take their colours.
 * main = the kit and that half of the pitch, light/walk = walkways and trim, dark = the alcove trim,
 * accent = the band round the kit.
 */
export const CLUBS = [
  { id: 'birds', name: 'Bean City Birds', main: '#3f8cff', light: '#bcd8ff', walk: '#d6e7ff', dark: '#1f5bbf', accent: '#ffd23f', shades: ['#3f8cff', '#6aa7ff', '#2a74e6'], emblem: '\u{1F426}' },
  { id: 'dinos', name: 'Dunktown Dinos', main: '#ff8a2a', light: '#ffd2a8', walk: '#ffe3c8', dark: '#c45f0e', accent: '#5ed05e', shades: ['#ff8a2a', '#ffa65c', '#ec7414'], emblem: '\u{1F996}' },
  { id: 'fairy', name: 'Fairycorn Stampede', main: '#2ec4b6', light: '#b5efe9', walk: '#d2f6f2', dark: '#178a80', accent: '#ff7eb6', shades: ['#2ec4b6', '#5ed6ca', '#1faea1'], emblem: '\u{1F984}' },
  { id: 'vikings', name: 'Fallhalla Longboats', main: '#3fae5a', light: '#c3e8b9', walk: '#dcf1d4', dark: '#2c7a3f', accent: '#a8743f', shades: ['#3fae5a', '#64c27a', '#2f9a4a'], emblem: '\u{26F5}' },
  { id: 'pirates', name: 'Plunderdome Pirates', main: '#ff5fa2', light: '#ffc2dc', walk: '#ffd6e8', dark: '#b8326f', accent: '#7cc8ff', shades: ['#ff5fa2', '#ff86bb', '#e8478d'], emblem: '\u{1F3F4}' },
  { id: 'howlers', name: 'Windy Wood Howlers', main: '#8f5bff', light: '#d6c3ff', walk: '#e6dbff', dark: '#5f35c4', accent: '#ff9f40', shades: ['#8f5bff', '#a87dff', '#7a45ec'], emblem: '\u{1F43A}' },
];
export const clubOf = (id) => CLUBS.find((c) => c.id === id) || CLUBS[0];

/** The two teams of v1.0 (v1.2's clubs dress them per match): each seat a shade of its team's colour. */
export const TEAMS = [
  { name: 'Pink', color: '#ff5fa2', shades: ['#ff5fa2', '#ff86bb', '#e8478d'], dark: '#b8326f' },
  { name: 'Blue', color: '#3fb7ff', shades: ['#3fb7ff', '#73cbff', '#279de6'], dark: '#1f74ad' },
];
export const COLORS = [...TEAMS[0].shades, ...TEAMS[1].shades];

/**
 * How the bots play (v1.3.1; the play test: "bots too aggressive"). skill: how close to perfect they shoot and
 * how well they read the play; react: seconds before they act on what they see; tackle: how many tackles a
 * second they try once in reach; pace: how fast they run, as a share of a full run.
 */
export const BOT_LEVELS = {
  easy: { name: 'Easy', skill: [0.2, 0.45], react: 0.45, tackle: 0.5, pace: 0.78 },
  normal: { name: 'Normal', skill: [0.35, 0.65], react: 0.28, tackle: 1.0, pace: 0.88 },
  hard: { name: 'Hard', skill: [0.5, 0.85], react: 0.15, tackle: 2.5, pace: 1.0 },
};

export const BOT_NAMES = ['Jellybean', 'Wobbles', 'Sir Topple', 'Gumdrop', 'Noodle', 'Puddin', 'Bumper', 'Sprinkles', 'Kerplunk', 'Marsh', 'Swish', 'Dunkles'];
