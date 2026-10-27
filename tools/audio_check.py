#!/usr/bin/env python3
"""The game's sound, in a headless browser: SlipKit's music and sfx players,
read back through window.__tr.audio (the kit's mixer, music and sfx).

    tools/audio_check.py [--url https://tumble.slippylabs.com/]

Without --url it serves the repo itself. Either way the race runs in the
browser's own Worker (?offline=1, fast clock), so no game server is needed.
  - the title plays its own theme once the page is touched (and the lobby keeps it)
  - a race plays its course's song; the audio clock moves it on; running down the course
    raises the intensity; a second race on the same course plays the course's OTHER song
  - every course song and the title are different songs (key, mode, tempo)
  - the race's events make sound, and one sound played again is a different take, never one twice running
  - the pause pane muffles the music; its sliders set and remember the buses
  - the results bring the title theme back (with a stinger if you did not get home); M mutes; no page errors
"""
import argparse, functools, http.server, os, sys, threading, time
sys.path.insert(0, "/home/slippy/projects/medievalmmo-dev/venv/lib/python3.13/site-packages")
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
GL = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"]
fails = []


def check(cond, msg, detail=""):
    print(("ok    " if cond else "FAIL  ") + msg + (f" -- {detail}" if detail else ""), flush=True)
    if not cond:
        fails.append(msg)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url")
    a = ap.parse_args()
    base = a.url
    if not base:
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}/"
    with sync_playwright() as p:
        b = p.chromium.launch(args=GL)
        pg = b.new_page(viewport={"width": 1000, "height": 600})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        J = lambda js: pg.evaluate(js)
        W = lambda js, ms=120000: pg.wait_for_function(js, timeout=ms, polling=250)
        G = "__tr.G"
        K = "__tr.audio"
        song = lambda: J(f"(() => {{ const s = {K}.music.song; return s && {{ style: s.style, seed: s.seed, key: s.tonic + ':' + s.mode + ':' + s.bpm }}; }})()")
        pg.goto(base + "?fast=1&offline=1&q=low", wait_until="domcontentloaded", timeout=180000)
        W(f"window.__tr && {G}.world && {K}", 180000)
        title = J(f"{K}.TITLE_SEED")
        pg.mouse.click(5, 5)   # a real gesture: the AudioContext may start
        time.sleep(0.6)
        check(J(f"{K}.mixer.ready"), "a gesture unlocks the audio")
        s = song()
        check(bool(s) and s["style"] == "party" and s["seed"] == title, "the title plays its theme (Party Funk)", str(s))
        J("document.getElementById('t-solo').click()")
        W(f"{G}.board && {G}.board.phase === 'lobby'", 60000)
        time.sleep(0.3)
        check(song()["seed"] == title, "the lobby keeps the title theme", str(song()))

        J(f"""(() => {{ const m = {K}.music, s = {K}.sfx; window.__stingers = []; window.__takes = [];
            window.__xs = []; const si = m.setIntensity; m.setIntensity = (x, t) => {{ __xs.push(+x.toFixed(3)); return si(x, t); }};
            const st = m.stinger; m.stinger = (k, o) => {{ const r = st(k, o); __stingers.push([k, r]); return r; }};
            const pl = s.play; s.play = (n, o) => {{ const r = pl(n, o); if (r) __takes.push([n, s.last.variant]); return r; }}; }})()""")

        J("[...document.querySelectorAll('#l-course button')].find(b => b.textContent === 'Magma Mountain').click()")
        W(f"{G}.board.settings.course === 'lava'", 20000)
        J("document.getElementById('l-start').click()")
        W(f"{G}.board.phase === 'count' || {G}.board.phase === 'race'", 60000)
        time.sleep(0.5)
        n1 = J(f"{G}.board.race.n")
        want1 = J(f"{K}.COURSE_SEEDS.lava[{n1} % 2]")
        s1 = song()
        check(s1["seed"] == want1, f"race {n1} on Magma Mountain plays its song", f"{s1} vs seed {want1}")
        b0 = J(f"{K}.music.position().beat")
        time.sleep(1.5)
        b1 = J(f"{K}.music.position().beat")
        check(b1 > b0 + 1, "the audio clock moves the song on", f"{b0:.2f} -> {b1:.2f}")
        W(f"{G}.board.phase === 'race' && {G}.rc && {G}.rc.pred", 60000)
        x0 = J(f"{K}.music.intensity")
        pg.keyboard.down("KeyW")
        for _ in range(8):
            pg.keyboard.press("Space")
            time.sleep(0.9)
        try:
            W(f"{G}.rc.pred.cp >= 1 || {G}.board.phase !== 'race'", 60000)
        except Exception:
            pass
        time.sleep(1)
        x1 = J(f"{K}.music.intensity")
        check(x1 >= 0.3, "in the race the intensity is up from the countdown's", f"{x0:.2f} -> {x1:.2f}")
        # The pause pane: muffled, and its sliders.
        if J(f"{G}.board.phase === 'race'"):
            J("document.getElementById('h-menu').click()")
            time.sleep(1)
            f = J(f"{K}.mixer.bus('muffle').frequency.value")
            check(J("!document.getElementById('h-menu-pane').hidden") and f < 3000, "the pause pane muffles the music", f"{f:.0f} Hz")
            J("(() => { const e = document.getElementById('m-vol-sfx'); e.value = '40'; e.dispatchEvent(new Event('input')); })()")
            vols = J(f"[{K}.mixer.volumes.sfx, JSON.parse(localStorage.getItem('tumble.audio') || '{{}}').sfx]")
            check(abs(vols[0] - 0.4) < 1e-6 and abs((vols[1] or 0) - 0.4) < 1e-6, "the Effects slider sets the sfx bus and remembers it", str(vols))
            J("(() => { const e = document.getElementById('m-vol-sfx'); e.value = '90'; e.dispatchEvent(new Event('input')); })()")
            J("document.getElementById('m-resume').click()")
            time.sleep(1)
            f = J(f"{K}.mixer.bus('muffle').frequency.value")
            check(f > 15000, "closing it clears the muffle", f"{f:.0f} Hz")
        else:
            check(False, "the race was still on for the pause check")
        for _ in range(6):
            pg.keyboard.press("Space")
            time.sleep(0.9)
        pg.keyboard.up("KeyW")
        W(f"{G}.board.phase === 'results'", 300000)
        time.sleep(1)
        check(song()["seed"] == title, "the results bring the title theme back", str(song()))
        st = J("__stingers")
        home = J(f"{G}.board.results.rows.find(x => x.seat === {G}.seat)?.time != null")
        if not home:
            check(any(k == "lose" and r for k, r in st), "not home in time: a 'lose' stinger", str(st))
        else:
            print(f"      (got home: stingers {st})")
        print(f"      stingers this race: {st}")
        xs = J("__xs")
        check(min(xs) <= 0.3 and max(xs) >= 0.95 and len(set(xs)) >= 3, "the race drives the intensity: countdown low, the place and course progress between, the Hurry! clock at full", f"{len(set(xs))} levels, {min(xs)}..{max(xs)}: {sorted(set(xs))[:12]}")
        takes = J("__takes")
        by = {}
        for n, v in takes:
            by.setdefault(n, []).append(v)
        played = {n: len(v) for n, v in by.items()}
        check(sum(played.values()) >= 8, "the race's events make sound", str(played))
        multi = {n: v for n, v in by.items() if len(v) >= 3}
        varied = [n for n, v in multi.items() if len(set(v)) >= 2 and all(v[i] != v[i - 1] for i in range(1, len(v)))]
        check(multi and len(varied) == len(multi), "a sound played again is a different take, never one twice running", str({n: v[:10] for n, v in multi.items()}))

        # The next race on the same course: the course's other song.
        W(f"{G}.board.phase === 'lobby'", 60000)
        J("document.getElementById('l-start').click()")
        W(f"{G}.board.phase === 'count' || {G}.board.phase === 'race'", 60000)
        time.sleep(0.5)
        n2 = J(f"{G}.board.race.n")
        s2 = song()
        check(n2 != n1 and s2["seed"] == J(f"{K}.COURSE_SEEDS.lava[{n2} % 2]") and s2["key"] != s1["key"], "the next race on the course plays its other song", f"{s1} -> {s2}")

        keys = J(f"""(() => {{ const m = {K}, out = {{ title: null }};
            m.song(null); out.title = m.music.song.tonic + ':' + m.music.song.mode + ':' + m.music.song.bpm;
            for (const c of Object.keys(m.COURSE_SEEDS)) for (const n of [0, 1]) {{
              m.song(c, n); const s = m.music.song; out[c + n] = s.tonic + ':' + s.mode + ':' + s.bpm; }}
            return out; }})()""")
        check(len(keys) == 13 and len(set(keys.values())) == 13, "13 songs (the title, two per course), all different", str(keys))
        ok = J(f"[{K}.music.stinger('win'), {K}.music.stinger('boss')]")
        check(all(ok), "win / boss stingers play", str(ok))
        pg.keyboard.press("m")
        time.sleep(0.4)
        g = J(f"{K}.mixer.bus('master').gain.value")
        check(g < 0.02 and J(f"{K}.mixer.muted"), "M mutes everything", f"master {g:.3f}")
        check(not errors, "no page errors", str(errors[:3]))
        b.close()
    if fails:
        print(f"\naudio_check: {len(fails)} FAILED")
        sys.exit(1)
    print("\naudio_check: all passed")


if __name__ == "__main__":
    main()
