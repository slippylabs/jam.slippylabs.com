#!/usr/bin/env python3
"""The game's sound, in a headless browser: SlipKit's music and sfx players,
read back through window.__jam.audio (the kit's mixer, music and sfx).

    tools/audio_check.py [--url https://jam.slippylabs.com/]

Without --url it serves the repo itself. The match runs in the browser's own
Worker (?offline=1), so no game server is needed.
  - a gesture unlocks the audio and the title plays its theme (Party Funk)
  - the music fades in to a quiet default (kit 1.23.5) rather than starting at full level
  - the title's Music button turns only the music off (remembered, every label says off) and back on
  - a solo match plays its arena's song; the pause pane muffles it and its Music button matches the title's
  - M mutes everything; no page errors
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
        pg = b.new_page(viewport={"width": 800, "height": 500})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        J = lambda js: pg.evaluate(js)
        W = lambda js, ms=120000: pg.wait_for_function(js, timeout=ms, polling=250)
        G = "__jam.G"
        K = "__jam.audio"
        song = lambda: J(f"(() => {{ const s = {K}.music.song; return s && {{ style: s.style, seed: s.seed }}; }})()")
        pg.goto(base + "?offline=1", wait_until="domcontentloaded", timeout=180000)
        W(f"window.__jam && {K}", 180000)
        pg.mouse.click(5, 5)   # a real gesture: the AudioContext may start
        time.sleep(0.6)
        check(J(f"{K}.mixer.ready"), "a gesture unlocks the audio")
        s = song()
        check(bool(s) and s["style"] == "party" and s["seed"] == J(f"{K}.TITLE_SEED"), "the title plays its theme (Party Funk)", str(s))
        mg = J(f"{K}.mixer.bus('music').gain.value")
        check(mg < 0.29, "the music fades in rather than starting at full level", f"music bus {mg:.3f} after 0.6 s")
        time.sleep(3.2)
        mg = J(f"{K}.mixer.bus('music').gain.value")
        check(0.2 < mg <= 0.31, "the music settles at the quiet default", f"music bus {mg:.3f}")
        J("document.getElementById('t-music').click()")
        time.sleep(0.5)
        mg, sg, st = J(f"[{K}.mixer.bus('music').gain.value, {K}.mixer.bus('sfx').gain.value, JSON.parse(localStorage.getItem('jam.audio') || '{{}}').musicOff]")
        lbl = J("document.getElementById('t-music').textContent + '|' + document.getElementById('m-music').textContent")
        check(mg < 0.01 and sg > 0.5 and st is True and lbl.count("off") == 2, "the title's Music button turns only the music off, remembered", f"music {mg:.3f} sfx {sg:.2f} stored {st} {lbl}")
        J("document.getElementById('t-music').click()")
        time.sleep(1.5)
        mg = J(f"{K}.mixer.bus('music').gain.value")
        check(mg > 0.2 and "on" in J("document.getElementById('t-music').textContent"), "and back on", f"music bus {mg:.3f}")

        J("document.getElementById('t-solo').click()")
        W(f"{G}.board && {G}.board.phase === 'lobby'", 60000)
        J("document.getElementById('l-start').click()")
        W(f"{G}.board && ['warm', 'kick', 'play'].includes({G}.board.phase)", 60000)
        time.sleep(0.5)
        s = song()
        arena = J(f"{G}.board.match && {G}.board.match.arena") or "stadium"
        check(bool(s) and s["seed"] in J(f"{K}.ARENA_SEEDS[{arena!r}]"), "the match plays its arena's song", f"{arena} {s}")
        J("document.getElementById('h-menu').click()")
        time.sleep(0.6)
        f = J(f"{K}.mixer.bus('muffle').frequency.value")
        check(f < 5000, "the pause pane muffles the music", f"low-pass {f:.0f} Hz")
        J("document.getElementById('m-music').click()")
        time.sleep(0.5)
        mg = J(f"{K}.mixer.bus('music').gain.value")
        lbl = J("document.getElementById('t-music').textContent + '|' + document.getElementById('m-music').textContent")
        check(mg < 0.01 and lbl.count("off") == 2 and J("document.getElementById('m-music').getAttribute('aria-pressed')") == "false", "the pause pane's Music button turns it off too, labels in sync", f"music {mg:.3f} {lbl}")
        J("document.getElementById('m-music').click()")
        J("document.getElementById('m-resume').click()")
        time.sleep(0.4)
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
