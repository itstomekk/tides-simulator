"""NOAA tide gauges (measured on site) against the simulation and EOT20 at the nearest cell, all eight tides.
python tools/gauges.py [0.5]   writes data/gauges.json; then run: node tools/check_dates.js"""
import json
import os
import sys
import urllib.request

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = sys.argv[1] if len(sys.argv) > 1 else "0.5"
NAMES = ("M2", "S2", "N2", "K2", "K1", "O1", "P1", "Q1")
ST = {"Honolulu": 1612340, "Midway": 1619910, "Wake Island": 1890000, "Guam": 1630000, "Pago Pago": 1770000,
      "Kwajalein": 1820000, "Bermuda": 2695540, "San Juan": 9755371, "Adak": 9461380, "Puntarenas": 9684403,
      "San Francisco": 9414290, "Atlantic City": 8534720}
d = {n: np.load(os.path.join(ROOT, "data", f"{n.lower()}_{RES}deg.npz")) for n in NAMES}
v = lambda la, lo: np.stack([np.cos(np.radians(la)) * np.cos(np.radians(lo)), np.cos(np.radians(la)) * np.sin(np.radians(lo)), np.sin(np.radians(la))])
cells, ok = v(d["M2"]["glat"], d["M2"]["glon"]), d["M2"]["ocean"] & np.isfinite(d["M2"]["ref"])
Z, R = {n: d[n]["Z"] for n in NAMES}, {n: d[n]["ref"] for n in NAMES}
rows = []
for name, sid in ST.items():
    base = f"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/{sid}"
    s = json.load(urllib.request.urlopen(base + ".json", timeout=40))["stations"][0]
    h = {x["name"]: x for x in json.load(urllib.request.urlopen(base + "/harcon.json?units=metric", timeout=40))["HarmonicConstituents"]}
    dist = np.where(ok, 6371 * np.arccos(np.clip((cells * v(s["lat"], s["lng"])[:, None, None]).sum(0), -1, 1)), 1e9)
    k = np.unravel_index(dist.argmin(), dist.shape)
    pair = lambda z: [float(z.real), float(z.imag)]
    G = {n: h[n]["amplitude"] * np.exp(-1j * np.radians(h[n]["phase_GMT"])) if n in h else 0j for n in NAMES}
    rows.append(dict(name=name, id=sid, cell_km=float(dist[k]), gauge=[pair(G[n]) for n in NAMES], sim=[pair(Z[n][k]) for n in NAMES], eot=[pair(R[n][k]) for n in NAMES]))
    print(f"{name:14s} {dist[k]:4.0f} km | rms cm sim/EOT20: " + ", ".join(f"{n} {abs(Z[n][k] - G[n]) * 70.7:.1f}/{abs(R[n][k] - G[n]) * 70.7:.1f}" for n in NAMES))
json.dump(rows, open(os.path.join(ROOT, "data", "gauges.json"), "w"), indent=1)
