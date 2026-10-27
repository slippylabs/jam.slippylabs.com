#!/usr/bin/env python3
"""Bean Jam in a real browser (Playwright, SwiftShader WebGL).

    JAM_STATIC=1 JAM_TEST=1 PORT=18045 node server/server.mjs        (another shell, fresh for every run: one
                                                                      address may hold only 4 rooms)
    /home/slippy/projects/medievalmmo-dev/venv/bin/python tools/browser_check.py [--url URL] [--live]

--live skips the legs that need the server's test commands (JAM_TEST): run it against the real site.

  1. solo: title -> lobby -> warm-up -> skip -> kickoff; the HUD, the scoreboard and the clock run
  2. (test) a shot: hold J to the green, let go -- the browser's throw is the room's (throwExact), and the
     charge meter showed a green band while it charged
  3. Esc opens and closes the pause pane; V turns Ball Cam on; the host ends the match; the results come up
     with a score and the stat table; Esc on the results is Back to the lobby
  4. a fake gamepad: the left stick moves the bean, Start opens the pause pane, B (the menu's Back) closes it
  5. two tabs online: the second joins by code on the other team; both see two humans
  6. phone 390x844: the touch controls show in play; nothing on the lobby and results overlaps the
     Privacy link when scrolled to the bottom
  7. offline (?offline=1): the solo game runs in a Worker with no server
"""
import asyncio, json, sys
from playwright.async_api import async_playwright

URL = sys.argv[sys.argv.index('--url') + 1] if '--url' in sys.argv else 'http://127.0.0.1:18045/'
LIVE = '--live' in sys.argv
ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--ignore-certificate-errors']
fails = 0
passes = 0


def check(ok, msg):
    global fails, passes
    if ok:
        passes += 1
    else:
        fails += 1
    print(('  ok   ' if ok else '  FAIL ') + msg)


FAKE_PAD = """(() => {
  const btn = () => ({ pressed: false, touched: false, value: 0 });
  window.__pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn) };
  navigator.getGamepads = () => [{ id: 'fake pad', index: 0, connected: true, mapping: 'standard',
    timestamp: performance.now(), axes: window.__pad.axes.slice(), buttons: window.__pad.buttons.map((b) => ({ ...b })) }];
  window.__press = (i, on) => { window.__pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; };
})();"""


async def page(b, **kw):
    pg = await b.new_page(**kw)
    pg.errors = []
    pg.on('pageerror', lambda e: pg.errors.append(str(e)))
    return pg


async def js(pg, expr):
    return await pg.evaluate(expr)


async def wait_for(pg, expr, ms=8000):
    try:
        await pg.wait_for_function(expr, timeout=ms)
        return True
    except Exception:
        return False


async def solo_to_play(pg, bots=True, tap=False):
    click = pg.tap if tap else pg.click
    await click('#t-solo')
    await wait_for(pg, "() => !document.getElementById('lobby').hidden")
    if not bots:
        await click('#l-bots button[data-bots="0"]')
        await pg.wait_for_timeout(300)
    await click('#l-start')
    await wait_for(pg, "() => window.__jam.G.board?.phase === 'warm'")


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=ARGS)

        # ---------------------------------------------------------------- 1-3. solo
        pg = await page(b, viewport={'width': 1280, 'height': 760})
        await pg.add_init_script(FAKE_PAD)
        await pg.goto(URL)
        await pg.wait_for_timeout(1200)
        check(await js(pg, "() => !document.getElementById('title').hidden && document.title === 'Bean Jam'"), 'the title screen comes up')
        await pg.click('#t-solo')
        await wait_for(pg, "() => !document.getElementById('lobby').hidden")
        heads = await js(pg, "() => [...document.querySelectorAll('.team h3')].map(h => h.textContent)")
        check(len(heads) == 2 and all('Pink' not in h and 'Blue' not in h and len(h) > 8 for h in heads) and heads[0] != heads[1], f'the lobby shows the two clubs drawn for the match ({heads})')
        await pg.click('#l-locker')
        await pg.wait_for_timeout(500)
        opened = await js(pg, "() => !document.getElementById('locker').hidden && document.querySelectorAll('#lk-items button').length > 0")
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(300)
        check(opened and await js(pg, "() => document.getElementById('locker').hidden"), 'the Locker opens from the lobby (with items) and Esc closes it')
        n = await js(pg, "() => document.querySelectorAll('#l-abil button').length")
        await pg.click('#l-abil button:nth-child(3)')
        await pg.wait_for_timeout(300)
        picked = await js(pg, "() => window.__jam.G.board.seats[window.__jam.G.seat].ab")
        check(n == 3 and picked == 3, f'the lobby offers three Hype abilities, and picking one sticks ({n}, {picked})')
        await pg.click('#l-abil button:nth-child(1)')
        await pg.click('#l-botlevel button[data-level="hard"]')
        await pg.wait_for_timeout(300)
        lvl = await js(pg, "() => window.__jam.G.board.settings.botLevel")
        await pg.click('#l-botlevel button[data-level="normal"]')
        await pg.wait_for_timeout(300)
        check(lvl == 'hard' and await js(pg, "() => window.__jam.G.board.settings.botLevel === 'normal' && document.querySelector('#l-botlevel [data-level=normal]').getAttribute('aria-pressed') === 'true'"), f'the bot level picker sets the room\'s bot level ({lvl})')
        await pg.click('#l-bots button[data-bots="0"]')
        await pg.wait_for_timeout(300)
        await pg.click('#l-start')
        await wait_for(pg, "() => window.__jam.G.board?.phase === 'warm'")
        check(await js(pg, "() => !document.getElementById('hud').hidden && document.getElementById('h-clock').textContent === 'WARM-UP'"), 'solo: the warm-up, with the HUD up')
        await js(pg, "() => window.__jam.G.conn.send('cmd', { c: 'skip' })")
        check(await wait_for(pg, "() => window.__jam.G.board?.phase === 'play'", 6000), 'skip the warm-up: the kickoff and the whistle')
        await pg.wait_for_timeout(1200)
        clk = await js(pg, "() => document.getElementById('h-clock').textContent")
        check(clk.startswith('4:5'), f'the clock runs ({clk})')

        if not LIVE:
            # (A small window: at 1280x760 SwiftShader draws ~6 frames a second, inputs arrive in bursts and the
            # bean lags the room by ~0.4 s -- past the rewind, where the room starts a throw late on purpose.)
            await pg.set_viewport_size({'width': 480, 'height': 300})
            await js(pg, "() => window.__jam.G.conn.send('cmd', { c: 'testPlace', x: 0, z: 10 })")
            await pg.wait_for_timeout(200)
            await js(pg, "() => window.__jam.G.conn.send('cmd', { c: 'testGive' })")
            await pg.wait_for_timeout(700)
            info = await js(pg, """async () => { const G = window.__jam.G; const B = await import('/js/shared/ball.js');
                const me = G.frame.me; const I = B.idealShot(G.C, me.tm, ...B.handPoint(me)); G.cam.yaw = I.yaw; return { p: I.p, hb: me.hb }; }""")
            check(info['hb'] == 1, 'testGive: the ball is in my hands')
            await pg.keyboard.down('KeyJ')
            await pg.wait_for_timeout(int(info['p'] * 1000 * 0.6))
            meter = await js(pg, "() => ({ shown: !document.getElementById('h-charge').hidden, band: !document.getElementById('h-band').hidden, fill: document.getElementById('h-fill').style.width })")
            await pg.wait_for_timeout(int(info['p'] * 1000 * 0.4))
            await pg.keyboard.up('KeyJ')
            check(meter['shown'] and meter['band'] and meter['fill'] not in ('', '0%'), f'the charge meter fills, with the green band showing ({meter})')
            await pg.wait_for_timeout(1500)
            st = await js(pg, "() => window.__jam.G.mc.stats")
            check(st['throws'] >= 1 and st['throwExact'] == st['throws'], f"the shot the browser threw is the room's ({st['throwExact']}/{st['throws']})")
            await pg.set_viewport_size({'width': 1280, 'height': 760})

        if not LIVE:
            # Hype: the ring fills, R fires the ability picked in the lobby (Big Bean by default). (In play: the
            # shot above may have scored, and the button is dead in a goal celebration and a kickoff.)
            await wait_for(pg, "() => window.__jam.G.board?.phase === 'play' && window.__jam.G.frame?.newest?.ph === 'play'", 12000)
            await js(pg, "() => window.__jam.G.conn.send('cmd', { c: 'testHype' })")
            ready = await wait_for(pg, "() => document.getElementById('h-hype').classList.contains('ready')", 4000)
            await pg.keyboard.press('KeyR')
            await pg.wait_for_timeout(700)
            big = await js(pg, "() => window.__jam.G.frame.me.bg")
            check(ready and big > 8, f'Hype: the ring goes rainbow when full and R makes you a Big Bean ({ready}, {big:.1f} s)')

        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(200)
        check(await js(pg, "() => !document.getElementById('h-menu-pane').hidden"), 'Esc opens the pause pane')
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(200)
        check(await js(pg, "() => document.getElementById('h-menu-pane').hidden"), 'Esc closes it again')
        await pg.keyboard.press('Digit2')
        emo = await wait_for(pg, "() => window.__jam.G.beans[window.__jam.G.seat]?.emoting", 3000)
        check(emo, 'key 2: your bean cheers (the emote reaches the room and comes back)')
        await pg.keyboard.press('KeyV')
        await pg.wait_for_timeout(200)
        check(await js(pg, "() => window.__jam.G.ballCam && !document.getElementById('h-cam').hidden"), 'V turns Ball Cam on')
        await pg.keyboard.press('KeyV')

        # ---- 4. the fake gamepad
        await wait_for(pg, "() => window.__jam.G.frame?.newest?.ph === 'play'", 12000)
        await pg.wait_for_timeout(300)
        x0 = await js(pg, "() => window.__jam.G.mc.pred.z")
        await js(pg, "() => { window.__pad.axes[1] = -1; }")          # stick forward
        await pg.wait_for_timeout(900)
        await js(pg, "() => { window.__pad.axes[1] = 0; }")
        x1 = await js(pg, "() => window.__jam.G.mc.pred.z")
        check(abs(x1 - x0) > 2, f'pad: the left stick moves the bean ({abs(x1 - x0):.1f} m)')
        await js(pg, "() => window.__press(9, true)")
        await pg.wait_for_timeout(150)
        await js(pg, "() => window.__press(9, false)")
        await pg.wait_for_timeout(200)
        check(await js(pg, "() => !document.getElementById('h-menu-pane').hidden"), 'pad: Start opens the pause pane')
        await js(pg, "() => window.__press(1, true)")
        await pg.wait_for_timeout(150)
        await js(pg, "() => window.__press(1, false)")
        await pg.wait_for_timeout(200)
        check(await js(pg, "() => document.getElementById('h-menu-pane').hidden"), 'pad: B closes it (Back)')

        # ---- the end: the podium (not live: it needs the test clock), the results, Back
        if not LIVE:
            await js(pg, "() => { window.__jam.G.conn.send('cmd', { c: 'testScore', t: 0, n: 2 }); window.__jam.G.conn.send('cmd', { c: 'testClock', s: 0.1 }); }")
            pod = await wait_for(pg, "() => window.__jam.G.board?.phase === 'podium' && window.__jam.G.frame?.newest?.pod === 1", 6000)
            on = await js(pg, "() => { const me = window.__jam.G.frame?.me; return me ? +me.y.toFixed(2) : null }")
            check(pod and on is not None and on > 1.0, f'the final whistle: the podium, and the winners (us) stand on it (y {on})')
            await wait_for(pg, "() => window.__jam.G.board?.phase === 'results'", 12000)
        else:
            await js(pg, "() => window.__jam.G.conn.send('cmd', { c: 'end' })")
        check(await wait_for(pg, "() => !document.getElementById('results').hidden", 4000), 'the host ends the match: the results come up')
        res = await js(pg, "() => ({ head: document.getElementById('r-head').textContent, score: document.getElementById('r-score').textContent, rows: document.querySelectorAll('#r-rows tbody tr').length })")
        check(res['rows'] >= 1 and '–' in res['score'], f'with a score and the stat table ({res})')
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(300)
        check(await js(pg, "() => !document.getElementById('lobby').hidden"), 'Esc on the results: back to the lobby')
        check(not pg.errors, f'no page errors ({pg.errors[:2]})')
        await pg.close()     # (frees its room: one address may hold 4)
        host_code = None

        # ---------------------------------------------------------------- 5. two tabs online
        h = await page(b, viewport={'width': 1000, 'height': 700})
        await h.goto(URL)
        await h.wait_for_timeout(800)
        await h.click('#t-host')
        if not await wait_for(h, "() => window.__jam.G.board?.code && window.__jam.G.board.code !== 'SOLO'"):
            msg = await js(h, "() => document.getElementById('t-msg').textContent")
            check(False, f'two tabs: could not host ({msg}) -- a server only lets one address hold 4 rooms: restart it between runs')
            raise SystemExit(1)
        host_code = await js(h, "() => window.__jam.G.board.code")
        g = await page(b, viewport={'width': 1000, 'height': 700})
        await g.goto(URL + f'?room={host_code}')
        await g.wait_for_timeout(800)
        await g.click('#t-join button')
        await wait_for(g, "() => window.__jam.G.seat >= 0")
        await h.wait_for_timeout(500)
        seats = await js(h, "() => window.__jam.G.board.seats.filter(s => s.kind === 'human').map(s => s.team)")
        gseat = await js(g, "() => window.__jam.G.seat")
        check(sorted(seats) == [0, 1] and gseat >= 3, f'two tabs: the guest joins by code, on the other team ({seats}, seat {gseat})')
        await h.click('#l-start')
        ok = await wait_for(g, "() => window.__jam.G.board?.phase === 'warm' && window.__jam.G.frame?.beans?.filter(Boolean).length === 6", 8000)
        check(ok, 'two tabs: the match starts on both, six beans (two humans, four bots)')
        await h.close()
        await g.close()

        # ---------------------------------------------------------------- 6. phone
        ph = await page(b, viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
        await ph.goto(URL)
        await ph.wait_for_timeout(1000)
        await solo_to_play(ph, tap=True)
        await ph.wait_for_timeout(800)
        check(await js(ph, "() => !document.querySelector('.touch').hidden && document.querySelectorAll('.touch .tb:not(.tb-e)').length === 8"), 'phone: the touch controls (eight, with Hype and Emote) show in play')
        # Nothing on the touch cluster overlaps anything else in it.
        over = await js(ph, """() => { const els = [...document.querySelectorAll('.touch .tb, .touch .stick')].map(e => [e.dataset.k, e.getBoundingClientRect()]);
            const hit = []; for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) { const a = els[i][1], c = els[j][1];
            if (a.left < c.right - 2 && c.left < a.right - 2 && a.top < c.bottom - 2 && c.top < a.bottom - 2) hit.push(els[i][0] + '/' + els[j][0]); } return hit; }""")
        check(not over, f'phone: no two touch controls overlap ({over})')
        await js(ph, "() => window.__jam.G.conn.send('cmd', { c: 'end' })")
        await wait_for(ph, "() => !document.getElementById('results').hidden", 4000)
        for screen in ['results', 'lobby']:
            if screen == 'lobby':
                await ph.tap('#r-lobby')
                await ph.wait_for_timeout(400)
            hits = await js(ph, f"""() => {{ const s = document.getElementById('{screen}'); s.scrollTop = 1e6; const legal = document.querySelector('.sl-legal a').getBoundingClientRect();
                return [...s.querySelectorAll('button')].filter(b => b.getClientRects().length).filter(b => {{ const r = b.getBoundingClientRect();
                return r.left < legal.right && legal.left < r.right && r.top < legal.bottom && legal.top < r.bottom; }}).map(b => b.id || b.textContent); }}""")
            width = await js(ph, f"() => document.getElementById('{screen}').scrollWidth <= 390")
            check(not hits and width, f'phone {screen}: no button under the Privacy link, nothing wider than the screen ({hits})')
        check(not ph.errors, f'phone: no page errors ({ph.errors[:2]})')
        await ph.close()

        # ---------------------------------------------------------------- 7. offline
        off = await page(b, viewport={'width': 1000, 'height': 700})
        await off.goto(URL + '?offline=1')
        await off.wait_for_timeout(800)
        await solo_to_play(off)
        await off.wait_for_timeout(1500)
        st = await js(off, "() => ({ kind: window.__jam.G.conn.st.kind, beans: window.__jam.G.frame?.beans?.filter(Boolean).length })")
        check(st['kind'] == 'solo' and st['beans'] == 6, f'offline: the match runs in the browser\'s own Worker ({st})')
        await off.close()

        # ---------------------------------------------------------------- 8. the practice court (v1.3.1)
        pr = await page(b, viewport={'width': 1000, 'height': 700})
        await pr.goto(URL)
        await pr.wait_for_timeout(800)
        # (A solo lobby first, then the practice court: the lobby must re-draw for it.)
        await pr.click('#t-solo')
        await wait_for(pr, "() => !document.getElementById('lobby').hidden")
        await pr.click('#l-leave')
        await wait_for(pr, "() => !document.getElementById('title').hidden")
        await pr.click('#t-practice')
        await wait_for(pr, "() => !document.getElementById('lobby').hidden && window.__jam.G.board?.practice")
        lob = await js(pr, "() => ({ teams: document.querySelector('#lobby .teams').hidden, bots: document.getElementById('l-bots').closest('.set').hidden, start: document.getElementById('l-start').textContent })")
        check(lob['teams'] and lob['bots'] and 'practis' in lob['start'], f'practice: the lobby has no teams or bots to pick ({lob})')
        await pr.click('#l-start')
        ok = await wait_for(pr, "() => window.__jam.G.board?.phase === 'play' && window.__jam.G.frame?.beans?.filter(Boolean).length === 1", 8000)
        check(ok, 'practice: straight to play, just your bean')
        ok = await wait_for(pr, "() => window.__jam.G.frame?.me?.hb === 1", 8000)
        check(ok, 'practice: the ball comes to your hands')
        if not LIVE:
            await pr.set_viewport_size({'width': 480, 'height': 300})
            await js(pr, "() => window.__jam.G.conn.send('cmd', { c: 'testPlace', x: 0, z: 18 })")
            await pr.wait_for_timeout(400)
            await wait_for(pr, "() => window.__jam.G.frame?.me?.hb === 1", 6000)
            # Run up under the hoop and tap it in (a tap inside 5 m always goes in).
            info = await js(pr, """async () => { const G = window.__jam.G; const B = await import('/js/shared/ball.js');
                const me = G.frame.me; const I = B.idealShot(G.C, me.tm, ...B.handPoint(me)); G.cam.yaw = I.yaw; return { p: I.p }; }""")
            await pr.keyboard.down('KeyJ')
            await pr.wait_for_timeout(int(info['p'] * 1000))
            await pr.keyboard.up('KeyJ')
            made = await wait_for(pr, "() => (window.__jam.G.frame?.newest?.pr || [0])[0] >= 1", 6000)
            await pr.wait_for_timeout(300)
            clk = await js(pr, "() => document.getElementById('h-clock').textContent")
            check(made and clk.startswith('1 / 1'), f'practice: a shot goes in and the score pill counts it ({clk})')
            back = await wait_for(pr, "() => window.__jam.G.frame?.me?.hb === 1", 6000)
            check(back, 'practice: the ball comes back after the basket')
        hype = await wait_for(pr, "() => (window.__jam.G.frame?.me?.hy ?? 0) >= 450", 20000)
        check(hype, 'practice: Hype refills fast (abilities to try)')
        await js(pr, "() => window.__jam.G.conn.send('cmd', { c: 'end' })")
        check(await wait_for(pr, "() => !document.getElementById('lobby').hidden && window.__jam.G.board?.phase === 'lobby'", 4000), 'practice: leaving the court goes back to its lobby')
        check(not pr.errors, f'practice: no page errors ({pr.errors[:2]})')
        await pr.close()
        await b.close()
    print(f"browser_check: {passes} passed, {fails} failed")
    sys.exit(1 if fails else 0)


asyncio.run(main())
