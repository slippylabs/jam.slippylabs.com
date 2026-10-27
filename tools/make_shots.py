#!/usr/bin/env python3
"""The pictures: og-image.png (1200x630, the link preview) and the 3D Lab hub's card banner
(~/3d.slippylabs.com/shots/jam.webp, 640x360). An offline solo match (no server needed), bots playing,
the camera pinned by window.__jam.camFix near a hoop, the HUD and name tags hidden.

    JAM_STATIC=1 PORT=18045 node server/server.mjs            (anything serving the repo)
    /home/slippy/projects/medievalmmo-dev/venv/bin/python tools/make_shots.py [--url URL]

It also stamps the og-image's content hash into index.html (og:image ...?h=), so a new picture gets a new URL.
"""
import asyncio, hashlib, io, os, re, sys
from PIL import Image
from playwright.async_api import async_playwright

URL = sys.argv[sys.argv.index('--url') + 1] if '--url' in sys.argv else 'http://127.0.0.1:18045/'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HUB = os.path.expanduser('~/3d.slippylabs.com/shots/jam.webp')
HIDE = '#hud, .sl-legal, .screen, .touch { display: none !important; }'
# The shot: from beside the Pink alcove, up high, over the pitch toward the centre and the far hoop.
CAM = "() => ({ pos: [7.5, 7.2, -21.5], look: [-0.5, 1.4, -6] })"


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width': 1200, 'height': 630})
        await pg.goto(URL + '?offline=1&q=high')
        await pg.wait_for_timeout(1500)
        await pg.click('#t-solo')
        await pg.wait_for_function("() => !document.getElementById('lobby').hidden", timeout=10000)
        await pg.click('#l-start')
        await pg.wait_for_function("() => window.__jam.G.board?.phase === 'warm'", timeout=10000)
        await pg.evaluate("() => window.__jam.G.conn.send('cmd', { c: 'skip' })")
        await pg.wait_for_function("() => window.__jam.G.board?.phase === 'play'", timeout=10000)
        await pg.add_style_tag(content=HIDE)
        await pg.evaluate(f"() => {{ window.__jam.noTags = true; window.__jam.camFix = {CAM}; }}")
        # Wait for the play to come our way: most beans in the near half.
        for _ in range(60):
            await pg.wait_for_timeout(500)
            near = await pg.evaluate("() => (window.__jam.G.frame?.beans || []).filter(b => b && b.z < -6).length")
            if near >= 4:
                break
        await pg.wait_for_timeout(300)
        og = await pg.screenshot(type='png')
        with open(os.path.join(ROOT, 'og-image.png'), 'wb') as f:
            f.write(og)
        await pg.set_viewport_size({'width': 1280, 'height': 720})
        await pg.wait_for_timeout(600)
        shot = Image.open(io.BytesIO(await pg.screenshot(type='png'))).convert('RGB').resize((640, 360), Image.LANCZOS)
        shot.save(HUB, 'WEBP', quality=82)
        await b.close()
    h = hashlib.sha256(og).hexdigest()[:10]
    idx = os.path.join(ROOT, 'index.html')
    s = open(idx).read()
    s2, n = re.subn(r'og-image\.png\?h=[0-9a-f]+', f'og-image.png?h={h}', s)
    assert n >= 2, 'index.html has no og-image.png?h= to stamp (og:image and twitter:image)'
    open(idx, 'w').write(s2)
    print('og-image.png', h, '| hub banner', HUB)


asyncio.run(main())
