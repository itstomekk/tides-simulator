"""Why the tide changes so fast near some coasts: M2 along lines from the deep ocean to the shore.
python tools/coast_probe.py   (reads data/m2_0.5deg.npz, prints only)"""
import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "model"))
import tide as T

d = np.load(os.path.join(ROOT, "data", "m2_0.5deg.npz"))
Z, R, oc, dep = d["Z"], d["ref"], d["ocean"], d["depth"]
ok = oc & np.isfinite(R)
xyz = lambda la, lo: np.stack([np.cos(np.radians(la)) * np.cos(np.radians(lo)), np.cos(np.radians(la)) * np.sin(np.radians(lo)), np.sin(np.radians(la))])
cells = xyz(d["glat"], d["glon"])


def near(la, lo):
    c = np.where(ok, (cells * xyz(la, lo)[:, None, None]).sum(0), -2)
    return np.unravel_index(c.argmax(), c.shape)


print("wave speed and M2 wavelength by depth")
for h in (4000, 1000, 200, 50, 20):
    c = np.sqrt(T.GRAV * h)
    print(f"  {h:5d} m: {c * 3.6:5.0f} km/h, {c * 2 * np.pi / T.W_M2 / 1000:6.0f} km")

LINES = {"Patagonia (47.5S)": [(-47.5, x) for x in (-50, -55, -58, -60, -62, -64, -65.5)],
         "NW Australia (to Broome)": [(-14, 114), (-15, 117), (-16, 119), (-17, 120.5), (-17.8, 121.8)],
         "Brittany / Channel": [(46, -14), (47, -9), (48, -6.5), (48.9, -3.5), (48.9, -2)],
         "Panama, Pacific side": [(3, -84), (5.5, -81.5), (7, -79.5), (8.3, -79)],
         "Panama, Caribbean side": [(9.8, -79.5), (12, -79.5)],
         "Amazon mouth": [(4, -44), (2, -46.5), (1, -48.5)]}
for name, pts in LINES.items():
    print(name)
    for la, lo in pts:
        k = near(la, lo)
        g = lambda z: f"{200 * abs(z[k]):4.0f} cm, phase {-np.degrees(np.angle(z[k])) % 360:4.0f}"
        print(f"  {d['glat'][k]:6.1f} {d['glon'][k]:7.1f} depth {dep[k]:5.0f} m | range sim {g(Z)} | EOT20 {g(R)}")

# is the sharpness real? compare neighbouring cells in the simulation and in EOT20
print("neighbouring cells (about 55 km apart) that differ by more than 50 cm at one moment, share of ocean pairs")
for label, F in (("simulation", Z), ("EOT20", R)):
    both = ok[:, 1:] & ok[:, :-1]
    h = F.real
    df = abs(h[:, 1:] - h[:, :-1])[both]
    sh = np.minimum(dep[:, 1:], dep[:, :-1])[both] < 200
    print(f"  {label}: all {100 * (df > .5).mean():.2f} %, in water under 200 m {100 * (df[sh] > .5).mean():.2f} %, over 200 m {100 * (df[~sh] > .5).mean():.3f} %")
a = 2 * abs(np.where(ok, Z, 0))
w = d["wet"] * np.cos(np.radians(np.linspace(-89.75, 89.75, Z.shape[0])))[:, None]
for lo_, hi_ in ((0, 200), (200, 1000), (1000, 9000)):
    m = ok & (dep >= lo_) & (dep < hi_)
    q = lambda F: np.sqrt((w[m] * abs(F[m]) ** 2).sum() / w[m].sum()) * 200
    print(f"  depth {lo_}-{hi_} m: rms range sim {q(Z):.0f} cm, EOT20 {q(R):.0f} cm")
