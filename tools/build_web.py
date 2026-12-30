"""Pack the solved tides, scores and the page into one offline file: docs/index.html (served by GitHub Pages)."""
import base64
import json
import os
import sys
import zlib

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "model"))
import tide as T

rd = lambda *p: open(os.path.join(ROOT, *p), encoding="utf8").read()
b64 = lambda b: base64.b64encode(b).decode()
RES = (sys.argv[1] if len(sys.argv) > 1 else "0.5") + "deg"
WORDS = {  # short name, what the lag is counted from, explanation
    "M2": ("main Moon tide", "the Moon's pull peaks", "The strongest tide almost everywhere: two high waters in 24 h 50 min, the time the Moon takes to come back overhead."),
    "S2": ("main Sun tide", "the Sun's pull peaks", "Two high waters in 24 hours. Around new and full moon it adds to the Moon tide (spring tides, nothing to do with the season). Around half moon it works against it (neap tides)."),
    "N2": ("Moon's distance", "its own pull peaks", "The Moon's path is not a circle. This tide makes the Moon tide stronger when it is near and weaker when it is far."),
    "K2": ("tilt of Moon and Sun", "its own pull peaks", "Twice a day. Corrects M2 and S2 as the Moon and Sun move north and south of the equator."),
    "K1": ("daily, Moon and Sun", "its own pull peaks north of the equator", "Once a day, because the Moon and Sun are usually north or south of the equator. It can make one of the two daily high waters higher than the other."),
    "O1": ("daily, Moon", "its own pull peaks north of the equator", "Once a day, from the Moon's path north and south of the equator. With K1 it swells and fades over two weeks."),
    "P1": ("daily, Sun", "its own pull peaks north of the equator", "Once a day, from the Sun's path north and south of the equator. With K1 it is strongest around the solstices in June and December."),
    "Q1": ("daily, Moon's distance", "its own pull peaks north of the equator", "A small daily tide: corrects O1 as the Moon comes nearer and moves away.")}


def pack(name, a="Z", b="ref"):
    """16-bit millimetres (or mm/s), as differences between neighbours, low bytes then high bytes, deflated."""
    d = np.load(os.path.join(ROOT, "data", f"{name.lower()}_{RES}.npz"))
    Z, masks = d["Z"], (d["ocean"], np.isfinite(d["ref"]) if b == "ref" else d["ocean"])
    parts = []
    for f, ok in zip((d[a], d[b]), masks):
        for part in (f.real, f.imag):
            v = np.rint(np.where(ok, part, 0) * 1000).ravel().astype("i4")
            assert abs(v).max() < 32000, "tide too large for 16-bit millimetres"
            last = np.maximum.accumulate(np.where(ok.ravel(), np.arange(v.size), 0))  # land repeats the last sea value
            parts.append(np.diff(v[last], prepend=0).astype("<i2"))
    q = np.concatenate(parts).view("u1")
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return b64(c.compress(q[::2].tobytes() + q[1::2].tobytes()) + c.flush()), masks, Z.shape


packed = {n: pack(n) for n in T.TIDES}
sim, ref = packed["M2"][1]
for n, (_, m, _) in packed.items():
    assert np.array_equal(m[0], sim) and np.array_equal(m[1], ref), f"{n}: different sea cells"
z = np.load(os.path.join(ROOT, "data", "raw", "etopo2022_5min.npz"))["z"]
land = np.roll((z >= 0).reshape(720, 3, 1440, 3).mean((1, 3)) >= 0.5, 720, axis=1)
ny, nx = packed["M2"][2]
bits = lambda a: b64(np.packbits(a).tobytes())
data = dict(nx=nx, ny=ny, pole=[T.POLE_LAT, T.POLE_LON],
            tides=[dict(name=n, w=w, eq=amp * g, sp=s, short=WORDS[n][0], puller=WORDS[n][1], note=WORDS[n][2]) for n, (w, amp, g, s) in T.TIDES.items()],
            f=[packed[n][0] for n in T.TIDES], flow=[pack(n, "east", "north")[0] for n in T.TIDES], oceanSim=bits(sim), oceanRef=bits(ref), land=bits(land), landNx=1440, landNy=720,
            scores=json.loads(rd("data", f"scores_{RES}.json")), dates=json.loads(rd("data", "dates_check.json")), buoys=json.loads(rd("data", "current_buoys.json")),
            places=[["Uvita", 9.1, -83.8], ["Roat\u00e1n", 16.5, -86.5], ["Honolulu", 21.2, -157.9], ["San Francisco", 37.6, -122.9], ["Brest", 48.3, -5.2], ["Broome", -17.9, 121.4]])
page = rd("web", "template.html")
for tag, text in (("/*DATA*/", "window.TIDE=" + json.dumps(data) + ";"), ("/*ASTRO*/", rd("web", "astro.js")), ("/*APP*/", rd("web", "app.js"))):
    assert page.count(tag) == 1, tag
    page = page.replace(tag, text)
out = os.path.join(ROOT, "docs", "index.html")
open(out, "w", encoding="utf8", newline="\n").write(page)
open(os.path.join(ROOT, "docs", ".nojekyll"), "w").close()
print(f"{out}: {os.path.getsize(out) / 1e6:.1f} MB")
