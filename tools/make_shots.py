#!/usr/bin/env python3
"""Tumble Rush's pictures, from a real frame of a real race: the link-preview image (og-image.png,
1200x630, its meta tags in index.html stamped with its content hash) and the 3D Lab hub card banner
(~/3d.slippylabs.com/shots/tumble.webp, 640x360).

    ~/projects/medievalmmo-dev/venv/bin/python tools/make_shots.py [--url http://127.0.0.1:18042/] [--course candy]

Needs a server serving the files (TUMBLE_STATIC=1 PORT=18042 node server/server.mjs). It starts an
offline solo race (the browser's own Worker: twelve beans, eleven of them bots wearing the odd hat),
runs with the pack for a couple of seconds, swings the follow camera round to a three-quarter view, hides the HUD and
draws the title with Pillow.
"""
import argparse, asyncio, hashlib, io, os, re, statistics
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HUB = os.path.expanduser('~/3d.slippylabs.com/shots/tumble.webp')
ap = argparse.ArgumentParser()
ap.add_argument('--url', default='http://127.0.0.1:18042/')
ap.add_argument('--course', default='candy')
ap.add_argument('--after', type=float, default=2.6, help='seconds of race before the picture')
args = ap.parse_args()
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width': 1200, 'height': 630})
        await pg.goto(args.url + '?offline=1&q=high', wait_until='domcontentloaded', timeout=120000)
        await pg.wait_for_function("window.__tr && window.__tr.G.world", timeout=60000)
        await pg.evaluate("document.getElementById('t-solo').click()")
        await pg.wait_for_function("window.__tr.G.board && window.__tr.G.board.phase === 'lobby'", timeout=60000)
        await pg.evaluate(f"[...document.querySelectorAll('#l-course button')].find(b => window.__tr.G.board.courses.find(c => c.id === '{args.course}').name === b.textContent).click()")
        await pg.wait_for_function(f"window.__tr.G.board.settings.course === '{args.course}'", timeout=20000)
        await pg.evaluate("document.getElementById('l-start').click()")
        await pg.wait_for_function("window.__tr.G.board.phase === 'race'", timeout=60000)
        # Run with the pack, so the camera rides along in the middle of it.
        await pg.keyboard.down('KeyW')
        await pg.wait_for_function(f"window.__tr.G.board && (window.__tr.G.frame?.rt ?? 0) - window.__tr.G.board.race.t0 > {args.after}", timeout=180000, polling=200)
        await pg.add_style_tag(content='#hud,.touch,.sl-legal,#h-banner,#h-count{visibility:hidden!important}')
        # Frame the pack: from ahead and to the side of its middle, looking back at it.
        await pg.evaluate("""() => { window.__tr.noTags = true; window.__tr.camFix = (fr) => {
          const bs = fr.beans.filter((b) => b && b.st !== 4);
          if (!bs.length) return null;
          bs.sort((a, b) => a.z - b.z);
          const m = bs[Math.floor(bs.length / 2)];
          return { pos: [m.x - 5.5, m.y + 2.6, m.z + 6.5], look: [m.x + 0.8, m.y + 0.7, m.z - 1.2] };
        }; }""")
        await pg.keyboard.up('KeyW')
        await pg.wait_for_timeout(1200)
        png = await pg.screenshot()
        await b.close()
    write(Image.open(io.BytesIO(png)).convert('RGB'))


def write(img):
    px = list(img.resize((64, 34)).get_flattened_data())
    if statistics.pstdev([g for _, g, _ in px]) < 12:
        raise SystemExit('the frame is flat -- not writing it')
    w, h = img.size
    # The hub banner: the frame itself, 16:9 from the middle.
    bh = int(w * 9 / 16)
    top = max(0, (h - bh) // 2)
    img.crop((0, top, w, top + min(bh, h))).resize((640, 360), Image.LANCZOS).save(HUB, 'WEBP', quality=84, method=6)
    # The preview: the frame with the title on a soft band.
    og = img.resize((1200, 630), Image.LANCZOS).convert('RGBA')
    band = Image.new('RGBA', og.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(band)
    d.rounded_rectangle((60, 420, 880, 590), radius=34, fill=(42, 22, 64, 210))
    og = Image.alpha_composite(og, band.filter(ImageFilter.GaussianBlur(1)))
    d = ImageDraw.Draw(og)
    big, small = ImageFont.truetype(FONT, 84), ImageFont.truetype(FONT, 30)
    d.text((96, 432), 'Tumble', font=big, fill=(255, 126, 182), stroke_width=4, stroke_fill=(42, 22, 64))
    tw = d.textlength('Tumble ', font=big)
    d.text((96 + tw, 432), 'Rush', font=big, fill=(255, 224, 102), stroke_width=4, stroke_fill=(42, 22, 64))
    d.text((100, 538), 'A wobbly race for up to 12 beans', font=small, fill=(255, 255, 255))
    path = os.path.join(ROOT, 'og-image.png')
    og.convert('RGB').save(path, 'PNG', optimize=True)
    # Stamp the meta tags with the content hash, so a new picture is a new URL (the edge caches images).
    hsh = hashlib.sha256(open(path, 'rb').read()).hexdigest()[:10]
    ip = os.path.join(ROOT, 'index.html')
    html = open(ip).read()
    html = re.sub(r'og-image\.png(\?h=[0-9a-f]+)?', f'og-image.png?h={hsh}', html)
    open(ip, 'w').write(html)
    print(f'wrote {path} (h={hsh}) and {HUB}')


asyncio.run(main())
