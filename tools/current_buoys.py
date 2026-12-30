"""Tidal currents against real current meters on NDBC buoys in open shelf seas.
python tools/current_buoys.py [0.5]   writes data/current_buoys.json

Stations are picked by rule, not by result: active NDBC station with an archived current profile, more
than 15 km from land, water 20 to 200 m deep, profile covering at least half the depth, at least 1400 hourly
values (58 days). The model cell must have a similar depth (within a factor of 2): current is flow divided by depth, so a
buoy on a narrow shelf cannot be compared with a 55 km cell that is mostly deep ocean. Those are listed as left out.
The tide in each record is found by a least-squares fit with the same angles as web/astro.js. The model gives the mean
over the whole depth, a buoy misses the slow layer near the bed, so the model should read a little low."""
import gzip
import json
import os
import re
import sys
import urllib.request

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = sys.argv[1] if len(sys.argv) > 1 else "0.5"
URL = "https://www.ndbc.noaa.gov/"
CACHE = os.path.join(ROOT, "data", "raw", "ndbc")
os.makedirs(CACHE, exist_ok=True)
NAMES = ("M2", "S2", "N2", "K1", "O1")


def get(path):
    f = os.path.join(CACHE, re.sub(r"\W", "_", path))
    if not os.path.exists(f):
        data = urllib.request.urlopen(urllib.request.Request(URL + path, headers={"User-Agent": "Mozilla/5.0"}), timeout=90).read()
        with open(f, "wb") as o:
            o.write(data)
    with open(f, "rb") as o:
        return o.read()


def angles(days):
    """f and V + u (radians) for NAMES; days since 2000-01-01 12:00 UTC. Same formulas as web/astro.js."""
    T, r = days / 36525, np.pi / 180
    t, s, h = 360 * ((days + .5) % 1), 218.3164477 + 481267.88123421 * T, 280.46646 + 36000.76983 * T
    p, N = 83.3532465 + 4069.0137287 * T, (125.04452 - 1934.136261 * T) * r
    c, n = np.cos(N), np.sin(N)
    V = (2 * (t - s + h) - 2.1 * n, 2 * t, 2 * t - 3 * s + 2 * h + p - 2.1 * n, t + h + 90 - 8.9 * n, t - 2 * s + h - 90 + 10.8 * n)
    f = (1 - .037 * c, 1 + 0 * c, 1 - .037 * c, 1.006 + .115 * c, 1.009 + .187 * c)
    return f, [v * r for v in V]


def read(path):
    """days, depth-mean east and north current in cm/s, share of the depth covered is judged by the deepest good bin"""
    rows = []
    for line in gzip.decompress(get(path)).decode("ascii", "replace").splitlines():
        if line.startswith(("#", "YY")):
            continue
        q = [float(x) if re.fullmatch(r"-?[\d.]+", x) else np.nan for x in line.split()]
        if len(q) < 8 or (len(q) - 5) % 3:
            continue
        b = np.array(q[5:]).reshape(-1, 3)
        b = b[(b[:, 0] < 900) & (b[:, 1] <= 360) & (b[:, 2] < 400)]
        if len(b):
            a = np.radians(b[:, 1])
            day = np.datetime64(f"{int(q[0]):04d}-{int(q[1]):02d}-{int(q[2]):02d}T{int(q[3]):02d}:{int(q[4]):02d}")
            rows.append(((day - np.datetime64("2000-01-01T12:00")) / np.timedelta64(1, "m") / 1440, (b[:, 2] * np.sin(a)).mean(), (b[:, 2] * np.cos(a)).mean(), b[:, 0].max()))
    return np.array(rows).reshape(-1, 4)


def fit(days, y):
    f, V = angles(days)
    A = np.stack([1 + 0 * days] + [g * fn(v) for g, v in zip(f, V) for fn in (np.cos, np.sin)], 1)
    keep = np.ones(len(y), bool)
    for _ in range(3):  # drop spikes
        x = np.linalg.lstsq(A[keep], y[keep], rcond=None)[0]
        res = y - A @ x
        keep = abs(res) < 4 * res[keep].std()
    return {n: complex(x[1 + 2 * k], -x[2 + 2 * k]) for k, n in enumerate(NAMES)}  # height = Re(Z exp(i a))


def ellipse(e, n):
    s, t = abs(e) ** 2 + abs(n) ** 2, abs(e * e + n * n)
    q = np.exp(-0.5j * np.angle(e * e + n * n))
    return np.sqrt((s + t) / 2), np.degrees(np.arctan2((e * q).real, (n * q).real)) % 180


z = np.load(os.path.join(ROOT, "data", "raw", "etopo2022_5min.npz"))
Zb, blat, blon = z["z"], z["lat"], z["lon"]
v = lambda la, lo: np.stack([np.cos(np.radians(la)) * np.cos(np.radians(lo)), np.cos(np.radians(la)) * np.sin(np.radians(lo)), np.sin(np.radians(la))])


def place(la, lo):
    """depth of the sea and distance to land in km"""
    j, i = np.abs(blat - la).argmin(), np.abs((blon - lo + 180) % 360 - 180).argmin()
    J, I = np.arange(max(0, j - 12), min(len(blat), j + 13)), np.arange(i - 16, i + 17) % len(blon)
    c = v(*np.broadcast_arrays(blat[J][:, None], blon[I][None, :]))
    km = 6371 * np.arccos(np.clip((c * v(la, lo)[:, None, None]).sum(0), -1, 1))
    land = Zb[np.ix_(J, I)] >= 0
    return -float(Zb[j, i]), float(km[land].min()) if land.any() else 99.0


d = {n: dict(np.load(os.path.join(ROOT, "data", f"{n.lower()}_{RES}deg.npz"))) for n in NAMES}
cells, oc = v(d["M2"]["glat"], d["M2"]["glon"]), d["M2"]["ocean"]
pos = {a.lower(): (float(b), float(c), nm) for a, b, c, nm in re.findall(r'<station id="(\w+)" lat="([-\d.]+)" lon="([-\d.]+)"[^>]*?name="([^"]*)"', get("activestations.xml").decode("utf8", "replace"))}
files = {}
for f in re.findall(r'href="([^"]+\.txt\.gz)"', get("data/historical/adcp/").decode()):
    files.setdefault(f[:5].lower(), []).append(f)
rows, left = [], []
for sid, fs in sorted(files.items()):
    if sid not in pos or sid.startswith("45"):  # 45: Great Lakes
        continue
    la, lo, name = pos[sid]
    depth, km = place(la, lo)
    if not (20 <= depth <= 200 and km > 15):
        continue
    r = np.concatenate([read("data/historical/adcp/" + f) for f in fs[-3:]])
    good = r[r[:, 3] >= 0.5 * depth] if len(r) else r
    if len(good) < 1400:
        print(f"{sid} {name[:40]:40s} skipped: {len(good)} usable hours, depth {depth:.0f} m")
        continue
    E, N = fit(good[:, 0], good[:, 1]), fit(good[:, 0], good[:, 2])
    dist = np.where(oc, (cells * v(la, lo)[:, None, None]).sum(0), -2)
    k = np.unravel_index(dist.argmax(), oc.shape)
    row = dict(id=sid, name=name, lat=la, lon=lo, depth=depth, cell_depth=float(d["M2"]["depth"][k]), hours=len(good))
    for c in NAMES:
        e, n = 100 * d[c]["east"][k], 100 * d[c]["north"][k]
        (a, az), (b, bz) = ellipse(E[c], N[c]), ellipse(e, n)
        row[c] = dict(buoy=float(a), model=float(b), turn=float(abs((az - bz + 90) % 180 - 90)),
                      rms=float(np.sqrt((abs(E[c] - e) ** 2 + abs(N[c] - n) ** 2) / 2)), size=float(np.sqrt((abs(E[c]) ** 2 + abs(N[c]) ** 2) / 2)))
    fits = 0.5 <= row['cell_depth'] / depth <= 2
    (rows if fits else left).append(row)
    print(f"{'' if fits else 'LEFT OUT, cell depth: '}{sid} {name[:40]:40s} {depth:4.0f} m (cell {row['cell_depth']:5.0f}) {len(good):6d} h | " + " | ".join(f"{c} {row[c]['buoy']:5.1f} model {row[c]['model']:5.1f} turn {row[c]['turn']:3.0f} rms {row[c]['rms']:4.1f}" for c in ("M2", "K1")))
q = np.array([r["M2"]["model"] / r["M2"]["buoy"] for r in rows])
big = [r for r in rows if r["M2"]["buoy"] >= 5]
rb = np.array([r["M2"]["model"] / r["M2"]["buoy"] for r in big])
med = dict(n=len(rows), ratio=float(np.median(q)), within2=int(((q > .5) & (q < 2)).sum()), n_big=len(big), ratio_big=float(np.median(rb)),
           turn_big=float(np.median([r["M2"]["turn"] for r in big])), explained_big=float(100 * (1 - sum(r["M2"]["rms"] ** 2 for r in big) / sum(r["M2"]["size"] ** 2 for r in big))))
print(med)
json.dump(dict(median=med, stations=rows, left_out=left), open(os.path.join(ROOT, "data", "current_buoys.json"), "w"), indent=1)
