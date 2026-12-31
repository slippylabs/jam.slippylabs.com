# Bean Jam

> **Archived on 31 December 2026.** Bean Jam is finished: it is no longer hosted (jam.slippylabs.com now
> redirects to the [3D Lab](https://3d.slippylabs.com)) and will not be worked on again. The source is
> published as-is, read-only, for anyone who wants to run it, learn from it or build on it. Everything
> needed to run your own copy is under [Running it](#running-it): a static page plus one Node server.

**jam.slippylabs.com**: three-on-three bean basketball in a bouncy stadium. It's a recreation of
*Fall Guys Crown Jam*, the limited-time Fortnite mode from January 2026, kept as close to the
original's rules and arena as we could rebuild them from Epic's posts, the in-game rules card and
gameplay footage. Play with friends online, against bots, or both.

It runs on three.js. The stadium, beans and ball are all built in code from data, so the game ships no
model files.

## The rules (as in Crown Jam)

- **3 v 3**, one walled stadium, one continuous **five-minute** match. Nobody is ever eliminated.
- Every basket is **one point**, whether it's a shot, a tap-in or a dunk.
- Get **four points ahead** and you win on the spot (the mercy rule). Otherwise the higher score at
  0:00 wins. A tie goes to **overtime**: the next score wins. A shot in the air when the clock runs
  out still counts.
- Before the match there's a short **warm-up** with a ball in each half. Then everyone lines up for
  kickoff, with the ball over the centre spot, and both teams race for it. After every basket,
  everyone goes back to their spots for another kickoff.

## Moves

| | Keyboard / mouse | Pad | Touch |
|---|---|---|---|
| Move | WASD / arrows | left stick | stick |
| Jump, then **double jump** | Space | A | Jump |
| **Grab** (only the ball, never a bean) / hold to **shoot** | left click, J | X or RT | Grab / Shoot |
| **Pass** / "pass to me!" | right click, K | Y or RB | Pass / Call |
| **Tackle**: knocks the ball loose | F | B | Tackle |
| **Air dodge** (after the double jump) | Shift | LB | Dodge |
| **Hype ability** (when the meter is full) | R | LT | Hype |
| **Ball Cam** | V | R3 | Cam |

- **Shooting.** Hold to charge, let go to throw. Face the hoop and the meter shows a **green band**:
  let go in it and the ball drops through. Past 100% the meter goes red and the shot flies long. A quick
  tap right under the rim always goes in.
- **Dunking.** The rim is 3.6 m up. A single jump can't reach it with the ball, but a **double jump**
  or a **bounce pad** can, and a dunk is almost always a point.
- **Passing** goes to the teammate you're facing, lobbed to where they're running. An opponent can jump
  and pick it off.
- **Tackling** knocks the carrier flat and pops the ball loose. Anyone else is just staggered, so
  nobody can be pinned down.

## Hype (v1.1)

The Hype meter fills slowly by itself and much faster for playing well: 30 for a tackle or a caught pass,
45 for a steal, 100 for a dunk, 50 for a basket and 30 for an assist. Those bonuses are Crown Jam's own;
the basket and assist values are additions. When the meter is full, R (or LT) fires the ability you
picked in the lobby:

- **Big Bean.** You grow 2.5 times bigger for 10 seconds and run faster.
  - Any opponent you touch is knocked flat, and drops the ball if they had it.
  - A normal tackle can't stop you; only another Big Bean can.
  - You keep the ball, and a single jump is enough to dunk. You lose the double jump.
- **Bounce Pad.** A drum lands 4 m ahead of you. Anyone who runs onto it is launched high and forward.
  It lasts three bounces or 12 seconds.
- **Confetti Crash.** A rocket climbs, then homes in on the nearest opponent in front of you. The blast
  knocks every opponent within 3 m flat and pops the ball loose. Teammates are never hit.

The meter's maximum was never published. At 100, bots chained Big Beans and every match ended on the
mercy rule within two minutes, so it's 450: about two or three abilities per player per match.

## Clubs, crowns, emotes and the podium (v1.2)

- **Clubs.** Every match draws two of Crown Jam's six clubs:
  - Bean City Birds
  - Dunktown Dinos
  - Fairycorn Stampede
  - Fallhalla Longboats
  - Plunderdome Pirates
  - Windy Wood Howlers

  The beans wear the club kit: shades of the club's colour, an accent band, and a jersey number from 1
  to 3. The stadium, the crowd and the scoreboard all take the two clubs' colours.
- **Crowns.** When a match ends, the server pays a crown to every human on the winning team. There are
  three exceptions:
  - The other team was empty. That's practice; with bots on, there's always another team.
  - The host ended the match early.
  - The match was a draw.

  Spend crowns in the **Locker** on hats, faces and trails. There are no skins: the club kit is your
  outfit. Without an account a browser plays as a guest, kept by a `jb_guest` cookie. Sign in and the
  guest's crowns move into your account. This is Tumble Rush's store, ported.
- **Emotes.** Crown Jam's four: Basketball, Cheer, Self High Five and Warm Up. Use keys 1–4, the d-pad,
  or the touch Emote button. You can play one every 1.5 s.
- **The podium.** After the final whistle the winners stand on a podium on the centre spot, with everyone
  else around it. Everyone is free to move and tackle for 8 seconds, then the results come up.

## Hammer Time and the Hype Surge (v1.3)

Both come from Crown Jam's Jan 30 update.

- **Hammer Time.** The stadium with a rotating hammer in each half, between the centre and the hoop. The
  head and the outer arm knock you flat and bat the ball; the inner arm only pushes. It turns the same way
  in both halves, so it throws you toward the hoop on one side of it and away on the other. The host picks
  the arena in the lobby: the Jam Stadium, Hammer Time, or Random, which never repeats the last one.
- **The Hype Surge.** For the first 10 minutes of every hour, one ability fills its Hype five times as
  fast, both by itself and from bonuses. The abilities take turns hour by hour. The lobby shows the current
  or next surge, and a match keeps the surge it started with.

## The practice court and the first play test (v1.3.1)

- **The practice court.** On the title screen. It's just you and the ball: no clock, no bots, no warm-up.
  The ball comes back to your hands after a basket, or when it lies loose more than 3 m away for 2 seconds.
  Hype fills 40 times as fast, so you can try each ability. The clock pill counts made/attempted shots, and
  Leave goes back to the court's lobby.
- **Slower pace.** Running speed is 6.2 m/s (was 7.2), with softer acceleration. The tackle cooldown is 2.0 s
  (was 1.5) and the lunge is shorter.
- **Bot level.** The host picks Easy, Normal or Hard in the lobby. A level sets how skilled the bots are,
  how fast they react, how often they tackle (each second, not each tick) and how fast they run.
- **Camera.** The follow camera no longer goes through walls, the backboard alcoves or the stands. A sphere
  is swept from the bean toward the camera, and the camera stops where it hits something; it then eases
  back out.
- **Music and flicker.** A new club draw used to rebuild the whole stadium. That froze the page for about
  half a second and the music scheduler skipped notes. The colours are now repainted in place. The walkway
  joints and the hoop aprons no longer share a plane with the floor, the shadow camera stays still, and
  the depth range is tighter, which removes the z-fighting flicker.
- **Rooms.** Leaving a solo room or the practice court closes it right away. Before, it stayed open for
  the idle sweep and used up one of the address's four rooms, so switching between Solo and Practice a few
  times got you refused.

## The stadium

A 20 x 50 m grass pitch, mirrored end to end and tinted in each team's colour:

- Two big split-colour discs turn slowly on the halfway line, with bumper pucks at their hubs.
- A raised S-shaped walkway runs through each half, and there are stepped domes and bounce pads along
  the sides.
- Bleacher ramps rise to a terrace on both touchlines.
- At each end an elevated hoop sits in a curved half-dome alcove, with inflatable bean statues in the
  corners.
- The hoop you shoot at shows a tick and a beam of light; your own shows a cross.

## How it's built

Forked from Tumble Rush (tumble.slippylabs.com) v1.8.2 @ 94e3ce8, whose bean, netcode and room engine
it shares. The engine files carry an `ENGINE:` header, and `tools/engine_diff.sh` shows how far they've
drifted from Tumble's.

- `js/shared/` runs in three places: the server, the solo Worker and the browser's prediction.
  - `rules.js` holds every number.
  - `physics.js` is the bean: run, jump, double jump, dodge, tackle, carry and charge.
  - `ball.js` is the ball: flight, bounces, shots, passes, goals and dunks.
  - `room.js` is the match.
  - `bots.js` is the bots.
  - `arenas/stadium.js` is the stadium.
- **Netcode.** Your bean is predicted with Tumble's "bean clock". The **ball belongs to the server**:
  it judges every grab, tackle, catch, dunk and goal. Grabs are judged against where the ball was at
  your own clock (up to 0.45 s back), so you take the ball you saw. Your shots are launched in your
  browser the moment you let go, using the same code the server runs, so they fly at once and land
  exactly where the server has them. Passes are predicted too, but only approximately, because the
  server leads the receiver from where they really are. Any gap fades out.
- **Solo** is a private room on the server, with five bots. If the server can't be reached, the same
  engine runs in a Web Worker (`?offline=1` forces it).

## Running it

```
cd server && npm ci && cd ..
JAM_STATIC=1 PORT=18045 node server/server.mjs      # then open http://127.0.0.1:18045/
```

`JAM_FAST=1` puts every room on the fast clock. `JAM_TEST=1` turns on the test commands
(`testGive`, `testScore`, `testClock`, `testPlace`). Both are for local testing only.

### Checks

Each check has a CONTROL: a deliberately broken variant that the check must catch.

- **Node:**
  - `node tools/physics_check.mjs`
  - `node tools/ball_check.mjs`
  - `node tools/tackle_check.mjs`
  - `node tools/match_check.mjs`
  - `node tools/bot_check.mjs`
  - `node tools/arena_check.mjs`
  - `node tools/hype_check.mjs`
  - `node tools/podium_check.mjs`
  - `node tools/camera_check.mjs` (the follow camera stays out of the walls)
  - `node tools/practice_check.mjs` (the practice court)
  - `node tools/store_check.mjs` (crowns: the store on its own with `--store-only`, else over a `JAM_TEST=1` server)
- **Network** (needs a running fast server): `node tools/net_check.mjs --url http://127.0.0.1:18045`
- **Browser:** `tools/browser_check.py` drives the page with Playwright.
- **Sound:** `tools/audio_check.py [--url …]` (v1.4.0, SlipKit audio 1.23.5: the music fades in to a quiet default; the Music on/off button on the title and pause pane silences only the music): title theme, arena song, pause muffle, M mutes.

## Pictures

`tools/make_shots.py` captures `og-image.png` (the link preview) and the 3D Lab hub's card banner, and
stamps the image's hash into `index.html`.
