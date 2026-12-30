"""Solve the eight main tides together and score each against EOT20.
python model/run_all.py --res 0.5 --save     also: --tides M2 S2, --alone (no shared friction), --no-air, --start 1"""
import argparse
import json
import os
import time

import tide as T
import numpy as np

p = argparse.ArgumentParser()
p.add_argument("--res", type=float, default=1.0)
p.add_argument("--tides", nargs="*", default=list(T.TIDES))
p.add_argument("--alone", action="store_true", help="each tide feels only its own friction")
p.add_argument("--no-air", action="store_true", help="leave out the twice-daily air pressure on S2")
p.add_argument("--save", action="store_true")
a = p.parse_args()
T.low_priority()
bat, t0 = T.Bathymetry(), time.time()
g = T.Grid(a.res, bat.elevation, bat.roughness)
sal = T.SAL(g)
models = [T.Model(g, c, air=not a.no_air) for c in a.tides]
print(f"grid {a.res} deg, {sum(models[0].n)} unknowns per tide, setup {time.time() - t0:.0f} s", flush=True)
if a.alone:
    for m in models:
        m.solve(sal=sal, log=None, tol=2e-3)
    steps, its = [m.history[-1] for m in models], max(len(m.history) for m in models)
else:
    steps, its = T.solve_together(models, sal)
res, tot = {}, {k: [0, 0, 0] for k in ("deep", "all")}
for m in models:
    ref = T.reference_on(g, m.tide)
    s, b, e = T.score(g, m.Z, ref), T.score(g, m.eq, ref), m.energy()
    res[m.tide] = dict(model=s, textbook=b, energy=e)
    for k in tot:
        tot[k] = [x + y ** 2 for x, y in zip(tot[k], (s[k]["rms_cm"], s[k]["signal_cm"], b[k]["rms_cm"]))]
    print(f"{m.tide}: deep {s['deep']['rms_cm']:5.2f} of {s['deep']['signal_cm']:5.2f} cm, explained {s['deep']['explained_pct']:5.1f} % | "
          f"all {s['all']['rms_cm']:5.2f} cm, {s['all']['explained_pct']:5.1f} % | textbook {b['deep']['rms_cm']:.2f} | "
          + ", ".join(f"{q} {v:.3f}" for q, v in e.items()), flush=True)
    east, north = m.currents()
    if a.save:
        np.savez_compressed(os.path.join(T.ROOT, "data", f"{m.tide.lower()}_{a.res:g}deg.npz"), Z=m.Z, ref=ref, eq=m.eq,
                            east=east.astype("c8"), north=north.astype("c8"),
                            ocean=g.ocean, wet=g.wet, depth=g.depth, glat=g.glat, glon=g.glon)
both = {k: dict(rms_cm=v[0] ** .5, signal_cm=v[1] ** .5, textbook_cm=v[2] ** .5, explained_pct=100 * (1 - v[0] / v[1])) for k, v in tot.items()}
print("together:", {k: {q: round(x, 2) for q, x in v.items()} for k, v in both.items()}, f"| {its} iterations, last change {max(steps):.1e}, {time.time() - t0:.0f} s")
if a.save:
    json.dump(dict(res=a.res, unknowns=sum(m.n), iterations=its, last_change=max(steps), cd=T.CD, tides=res, together=both),
              open(os.path.join(T.ROOT, "data", f"scores_{a.res:g}deg.json"), "w"), indent=1)
