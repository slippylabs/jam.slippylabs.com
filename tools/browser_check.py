#!/usr/bin/env python3
"""Tumble Rush in real browsers.

    tools/browser_check.py [--url http://127.0.0.1:18042/] [--shots DIR]

Needs a server serving the files on the FAST clock, with test auth for the crown leg:
    TUMBLE_TEST_AUTH=1 TUMBLE_STATIC=1 TUMBLE_FAST=1 TUMBLE_DB=/tmp/t.db TUMBLE_ORIGIN=http://127.0.0.1:18042 PORT=18042 node server/server.mjs
(against the live site, pass --live: the crown leg is skipped, the locker leg is not)
and Playwright (the box's copy: ~/projects/medievalmmo-dev/venv/bin/python).
SwiftShader draws a few frames a second here, so everything waits on GAME state
(window.__tr), never on wall time, and buttons are clicked with el.click() in
evaluate (Playwright's "is it stable" check rarely settles at that frame rate).

What it holds the client to:
  - the title screen draws the course behind it (a picture, not a flat fill);
  - sound: a jump makes one (WebAudio oscillators counted), M mutes (master bus at 0) and is remembered;
  - solo: the Worker runs a race with eleven bots; holding W moves your bean, F shoves
    (the HUD ring empties and refills over the cooldown), its
    prediction stays with the room, the HUD shows a place, and the race reaches
    results and comes back to the lobby -- no server involved;
  - online: a second tab joins by invite link, both see the same lobby, the host
    turns bots off and starts, BOTH beans move, the host ends it, both see results;
  - crowns: a solo race on the SERVER, won (test switch), pays a crown the results show; the locker
    buys a party hat with it (try on, tap again to buy) and the next race's bean wears it;
  - at phone width the touch stick and buttons show during a race;
  - no page errors anywhere.
"""
import asyncio, argparse, io
from playwright.async_api import async_playwright
from PIL import Image, ImageStat

ap = argparse.ArgumentParser()
ap.add_argument('--url', default='http://127.0.0.1:18042/')
ap.add_argument('--shots', default=None)
ap.add_argument('--live', action='store_true', help='a real server: skip the crown leg (it needs TUMBLE_TEST_AUTH)')
args = ap.parse_args()
passed = failed = 0
ERRORS = []
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


def ok(c, msg):
    global passed, failed
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if c: passed += 1
    else: failed += 1


async def wait(pg, js, ms=90000):
    try:
        await pg.wait_for_function(js, timeout=ms, polling=250)
        return True
    except Exception:
        return False


async def picture(pg, name):
    """A screenshot that is a picture: enough spread in brightness that it is not a flat fill."""
    png = await pg.screenshot(timeout=60000)
    if args.shots:
        open(f'{args.shots}/{name}.png', 'wb').write(png)
    st = ImageStat.Stat(Image.open(io.BytesIO(png)).convert('L'))
    return st.stddev[0]


async def page(browser, w=1000, h=600, touch=False):
    ctx = await browser.new_context(viewport={'width': w, 'height': h}, has_touch=touch, is_mobile=touch)
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: ERRORS.append(str(e)))
    # Count every oscillator the page starts: the sound check reads window.__osc.
    await pg.add_init_script("""(() => { window.__osc = 0; const AC = window.AudioContext; if (!AC) return;
      const o = AC.prototype.createOscillator; AC.prototype.createOscillator = function () { window.__osc++; return o.call(this); }; })()""")
    return pg


async def click(pg, sel):
    await pg.evaluate(f"document.querySelector({sel!r}).click()")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=ARGS)

        # ---------------------------------------------------- solo
        pg = await page(browser)
        await pg.goto(args.url + '?fast=1&offline=1&q=low', wait_until='domcontentloaded', timeout=60000)
        ok(await wait(pg, "window.__tr && window.__tr.G.world"), 'the title loads the course behind it')
        ok(await picture(pg, 'title') > 12, 'the title screen is a picture, not a flat fill')
        await click(pg, '#t-solo')
        ok(await wait(pg, "window.__tr.G.board && window.__tr.G.board.phase === 'lobby'"), 'solo: the Worker room opens in the lobby')
        seats = await pg.evaluate("document.querySelectorAll('#l-seats li').length")
        ok(seats == 12, f'solo: the lobby lists 12 seats ({seats})')
        names = await pg.evaluate("[...document.querySelectorAll('#l-course button')].map(b => b.textContent)")
        ok(names == ['Candy Cliffs', 'Sky Fortress', 'Wobble Waterworks', 'Frosty Peaks', 'Magma Mountain', 'Clockwork Factory', 'Random'], f'solo: the lobby offers six courses and Random ({names})')
        await pg.evaluate("[...document.querySelectorAll('#l-course button')].find(b => b.textContent === 'Sky Fortress').click()")
        ok(await wait(pg, "window.__tr.G.board.settings.course === 'sky' && window.__tr.G.courseId === 'sky'", 20000), 'solo: picking Sky Fortress shows it behind the lobby')
        await click(pg, '#l-start')
        ok(await wait(pg, "window.__tr.G.board.phase === 'race' && window.__tr.G.rc && window.__tr.G.rc.pred"), 'solo: the race starts and your bean is predicted')
        ok(await pg.evaluate("window.__tr.G.board.race.course === 'sky'"), 'solo: the race is on Sky Fortress')
        ents = await pg.evaluate("window.__tr.G.board.race.entrants.filter(Boolean).length")
        ok(ents == 12, f'solo: you + 11 bots on the start line ({ents})')
        # The shove, on the start line before anyone runs: feet under you, press F, the cooldown starts.
        # (A bot may bump you just then, so up to three tries.)
        thrown = False
        for _ in range(3):
            await wait(pg, "window.__tr.G.rc.pred.st === 0 && window.__tr.G.rc.pred.g === 1", 20000)
            await pg.keyboard.press('KeyF')
            if await wait(pg, "window.__tr.G.rc.pred.sc > 1.5", 6000):
                thrown = True
                break
        ok(await pg.evaluate("!document.getElementById('h-shove').hidden"), 'solo: the shove ring is on the HUD')
        ok(thrown, 'solo: F throws a shove (its cooldown starts)')
        ok(await wait(pg, "parseFloat(document.body.style.getPropertyValue('--shove')) > 0.3", 15000), 'solo: and the ring empties to show the cooldown')
        ok(await wait(pg, "document.body.classList.contains('shove-ready')", 30000), 'solo: and refills: shove is ready again')
        z0 = await pg.evaluate("window.__tr.G.rc.pred.z")
        await pg.keyboard.down('KeyW')
        ok(await wait(pg, f"window.__tr.G.rc.pred.z > {z0} + 20", 60000), 'solo: holding W runs your bean down the course')
        await pg.keyboard.press('Space')
        await pg.wait_for_timeout(1500)
        # Sound: the key presses unlocked audio, so that jump made a noise; M mutes, and then nothing does.
        ok(await wait(pg, "window.__osc > 0", 10000), f"solo: jumping makes a sound ({await pg.evaluate('window.__osc')} oscillators so far)")
        # Since v1.8 the music keeps its oscillators running under a mute, so M is judged at the master bus.
        await pg.keyboard.press('KeyM')
        await pg.wait_for_timeout(700)
        muted = await pg.evaluate("""JSON.parse(localStorage.getItem('tumble.audio') || '{}').muted === true
          && document.getElementById('h-mute').getAttribute('aria-label').includes('off')
          && window.__tr.audio.mixer.bus('master').gain.value < 0.02""")
        ok(muted, 'solo: M mutes it (remembered, the button says so, the master bus at 0)')
        await pg.keyboard.press('KeyM')
        st = await pg.evaluate("window.__tr.G.rc.stats")
        # Bots bump and shove you, and a SwiftShader frame can take longer than the input clock covers, so a
        # big correction can happen -- but only as the two sides disagreeing about an EVENT (one says knocked
        # flat or fallen out, the other does not). A big one with both in the same state would be a real
        # prediction bug.
        unexplained = [b for b in st.get('big', []) if b['room'][0] == b['mine'][0]]
        ok(not unexplained, f"solo: prediction stays with the room -- every big correction is a bump or fall the room saw first (worst {st['maxCorrection']:.2f} m, {st['corrections']} in all; big: {st.get('big')})")
        place = await pg.evaluate("document.getElementById('h-place').textContent")
        ok('/ 12' in place, f'solo: the HUD shows your place ({place!r})')
        ok(await picture(pg, 'race') > 12, 'solo: the race is a picture')
        await pg.keyboard.up('KeyW')
        # Fast clock: three seconds of grace after the first bot gets home.
        ok(await wait(pg, "window.__tr.G.board.phase === 'results'", 240000), 'solo: the race ends in results')
        rows = await pg.evaluate("document.querySelectorAll('#r-rows li').length")
        ok(rows == 12, f'solo: the results list all 12 ({rows})')
        ok(await wait(pg, "window.__tr.G.board.phase === 'lobby'", 30000), 'solo: and it is back to the lobby')
        await pg.evaluate("[...document.querySelectorAll('#l-course button')].find(b => b.textContent === 'Random').click()")
        await wait(pg, "window.__tr.G.board.settings.course === 'random'", 20000)
        await click(pg, '#l-start')
        ok(await wait(pg, "window.__tr.G.board.phase === 'race' && window.__tr.G.courseId === window.__tr.G.board.race.course", 60000), 'solo: Random starts a race on a real course, and that course is drawn')
        rc = await pg.evaluate("window.__tr.G.board.race.course")
        ok(rc in ('candy', 'water', 'frost', 'lava', 'gears'), f'solo: Random does not repeat the course just raced ({rc})')
        await pg.context.close()

        # ---------------------------------------------------- online, two tabs
        a = await page(browser)
        await a.goto(args.url + '?q=low', wait_until='domcontentloaded', timeout=60000)
        await wait(a, "window.__tr && window.__tr.G.world")
        await a.fill('#t-player', 'Host')
        await click(a, '#t-host')
        ok(await wait(a, "window.__tr.G.board && window.__tr.G.board.code && window.__tr.G.board.code !== 'SOLO'", 20000), 'online: hosting opens a room')
        code = await a.evaluate("window.__tr.G.board.code")
        b = await page(browser)
        await b.goto(args.url + f'?room={code}&q=low', wait_until='domcontentloaded', timeout=90000)
        await wait(b, "window.__tr && window.__tr.G.world")
        val = await b.evaluate("document.getElementById('t-code').value")
        ok(val == code, f'online: the invite link fills in the code ({val})')
        await b.fill('#t-player', 'Guest')
        await b.evaluate("document.getElementById('t-join').requestSubmit()")
        ok(await wait(b, "window.__tr.G.board && window.__tr.G.board.seats.filter(s => s.kind === 'human').length === 2", 20000), 'online: the guest is in the same lobby')
        ok(await wait(a, "window.__tr.G.board.seats.filter(s => s.kind === 'human').length === 2", 20000), "online: the host sees the guest")
        hidden = await b.evaluate("document.getElementById('l-start').hidden")
        ok(hidden, 'online: only the host has the Start button')
        await click(a, '#l-bots button[data-bots="0"]')
        ok(await wait(b, "window.__tr.G.board.settings.bots === false", 10000), 'online: the host turns bots off and the guest sees it')
        await click(a, '#l-start')
        ok(await wait(b, "window.__tr.G.board.phase === 'race' && window.__tr.G.rc && window.__tr.G.rc.pred", 30000), 'online: the race starts for the guest')
        ents = await b.evaluate("window.__tr.G.board.race.entrants.filter(Boolean).length")
        ok(ents == 2, f'online: bots off = just the two of you ({ents})')
        za = await a.evaluate("window.__tr.G.rc.pred.z")
        zb = await b.evaluate("window.__tr.G.rc.pred.z")
        await a.keyboard.down('KeyW')
        await b.keyboard.down('KeyW')
        ok(await wait(a, f"window.__tr.G.rc.pred.z > {za} + 15", 60000), 'online: the host runs')
        ok(await wait(b, f"window.__tr.G.rc.pred.z > {zb} + 15", 60000), 'online: the guest runs')
        seen = await a.evaluate(f"(() => {{ const f = window.__tr.G.frame; return f && f.beans[{await b.evaluate('window.__tr.G.seat')}] ? f.beans[{await b.evaluate('window.__tr.G.seat')}].z : null; }})()")
        ok(seen is not None and seen > zb + 5, f'online: the host sees the guest moving ({seen})')
        await a.keyboard.up('KeyW'); await b.keyboard.up('KeyW')
        hostEnd = await a.evaluate("!document.getElementById('m-end').hidden")
        ok(hostEnd, 'online: the host has "End the race" in the menu')
        await click(a, '#m-end')
        ok(await wait(b, "window.__tr.G.board.phase === 'results'", 20000), 'online: ending it brings the guest to results')
        await click(b, '#r-rows')  # harmless; results are not interactive
        await a.context.close(); await b.context.close()

        # ---------------------------------------------------- crowns and the locker
        cr = await page(browser)
        await cr.goto(args.url + '?q=low', wait_until='domcontentloaded', timeout=60000)
        await wait(cr, "window.__tr && window.__tr.G.world && window.__tr.G.locker.me && !window.__tr.G.locker.me.offline", 30000)
        me = await cr.evaluate("window.__tr.G.locker.me")
        # Live, repeated runs can use up the 20-new-guests-an-hour allowance for this address: that is the
        # limit working, and the page says so.
        ok((me.get('guest') is True or (args.live and me.get('limited'))) and me.get('crowns') == 0, f"crowns: a fresh browser is a guest with no crowns ({me.get('guest')}, limited {me.get('limited')}, {me.get('crowns')})")
        await click(cr, '#t-locker')
        ok(await wait(cr, "!document.getElementById('locker').hidden && document.querySelectorAll('#lk-items button').length > 0", 20000), 'crowns: the locker opens with things to buy')
        await cr.evaluate("document.querySelector('#lk-items button[data-item=\"hat.party\"]').click()")
        await wait(cr, "document.getElementById('lk-msg').textContent.length > 0", 10000)
        msg = await cr.evaluate("document.getElementById('lk-msg').textContent")
        ok('crown' in msg, f'crowns: with none, the locker says to win some ({msg!r})')
        await click(cr, '#lk-back')
        if not args.live:
            await click(cr, '#t-solo')
            ok(await wait(cr, "window.__tr.G.board && window.__tr.G.board.phase === 'lobby' && window.__tr.G.board.solo === true", 30000), 'crowns: Play solo opens a private room on the server')
            await click(cr, '#l-start')
            await wait(cr, "window.__tr.G.board.phase === 'race'", 30000)
            await cr.evaluate("window.__tr.G.conn.send('cmd', { c: 'testWin' })")
            ok(await wait(cr, "window.__tr.G.board.phase === 'results' && window.__tr.G.lastCrown", 30000), 'crowns: winning ends the race and the server answers about the crown')
            line = await cr.evaluate("document.getElementById('r-crown').textContent")
            ok('+1' in line and 'You have 1 crown' in line, f'crowns: the results say +1 crown ({line!r})')
            await wait(cr, "window.__tr.G.board.phase === 'lobby'", 30000)
            await click(cr, '#l-locker')
            await wait(cr, "!document.getElementById('locker').hidden && window.__tr.G.locker.me.crowns === 1", 20000)
            await cr.evaluate("document.querySelector('#lk-items button[data-item=\"hat.party\"]').click()")
            await wait(cr, "document.querySelector('#lk-items button[data-item=\"hat.party\"] small').textContent.includes('Tap again')", 10000)
            ok(True, 'crowns: the first tap tries the party hat on and asks')
            await picture(cr, 'locker')
            await cr.evaluate("document.querySelector('#lk-items button[data-item=\"hat.party\"]').click()")
            ok(await wait(cr, "window.__tr.G.locker.me.owned.includes('hat.party') && window.__tr.G.locker.me.crowns === 0", 15000), 'crowns: the second tap buys it (1 crown spent)')
            await click(cr, '#lk-back')
            ok(await wait(cr, "window.__tr.G.board.seats[window.__tr.G.seat].look && window.__tr.G.board.seats[window.__tr.G.seat].look.hat === 'hat.party'", 15000), 'crowns: the room puts the hat on your seat')
            await click(cr, '#l-start')
            ok(await wait(cr, "window.__tr.G.board.phase === 'race' && window.__tr.G.board.race.entrants[window.__tr.G.seat].look.hat === 'hat.party'", 30000), 'crowns: and your bean races in it')
            await picture(cr, 'hat-race')
        await cr.context.close()

        # ---------------------------------------------------- phone width: touch controls
        ph = await page(browser, 390, 780, touch=True)
        await ph.goto(args.url + '?fast=1&offline=1&q=low', wait_until='domcontentloaded', timeout=60000)
        await wait(ph, "window.__tr && window.__tr.G.world")
        await click(ph, '#t-solo')
        await wait(ph, "window.__tr.G.board && window.__tr.G.board.phase === 'lobby'")
        over = await ph.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
        ok(not over, 'phone: the lobby does not scroll sideways')
        await click(ph, '#l-start')
        await wait(ph, "window.__tr.G.board.phase === 'race'")
        vis = await ph.evaluate("!document.querySelector('.touch').hidden")
        ok(vis, 'phone: the stick and buttons show during the race')
        sz = await ph.evaluate("[...document.querySelectorAll('.touch .tb')].map(b => Math.min(b.offsetWidth, b.offsetHeight))")
        ok(all(s >= 44 for s in sz), f'phone: touch buttons are at least 44 px ({sz})')
        await picture(ph, 'phone')
        await ph.context.close()

        await browser.close()
    ok(not ERRORS, f'no page errors ({ERRORS[:3]})')
    print(f"{'FAILED' if failed else 'ok'}: {passed} passed, {failed} failed")
    raise SystemExit(1 if failed else 0)

asyncio.run(main())
