"""Checks of the solver against things known without any tide data. Run: python tests/test_solver.py"""
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "model"))
import tide as T

T.low_priority()
fails = 0


def check(name, value, limit):
    global fails
    ok = value < limit
    fails += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {name}: {value:.2e} (limit {limit:.0e})", flush=True)


def flat(depth):
    return lambda la, lo: np.full(np.broadcast(la, lo).shape, -float(depth))


def rel(grid, a, b):
    w = grid.area[:, None]
    return np.sqrt((w * abs(a - b) ** 2).sum() / (w * abs(b) ** 2).sum())


# 1. Water-covered, non-rotating Earth: exact answer Z = Z_eq * c / (c - w^2), c = 6 g H / a^2
for res in (4, 2):
    g = T.Grid(res, flat(4000))
    m = T.Model(g, beta=0.0, rotation=0.0)
    Z = m.solve(fixed_drag=0.0, log=None)
    c = 6 * T.GRAV * 4000 / T.A_EARTH ** 2
    check(f"non-rotating aquaplanet vs exact, {res} deg", rel(g, Z, m.eq * c / (c - T.W_M2 ** 2)), 0.03 / (4 / res) ** 1.5)

    e, n = m.currents()  # exact: i w u = -g grad(Z - Z_eq)
    k = T.GRAV * T.W_M2 ** 2 / (c - T.W_M2 ** 2) / T.A_EARTH / T.W_M2
    la = np.radians(g.glat)
    exact = -2 * k * m.eq / np.cos(la), -2j * k * np.tan(la) * m.eq
    w = g.area[:, None]
    err = np.sqrt((w * (abs(e - exact[0]) ** 2 + abs(n - exact[1]) ** 2)).sum() / (w * (abs(exact[0]) ** 2 + abs(exact[1]) ** 2)).sum())
    check(f"currents, east and north, vs exact, {res} deg", err, 0.08 / (4 / res) ** 1.5)

# 2. Self-attraction: a pure degree-2 pattern must come back multiplied by its own coefficient
sal = T.SAL(g)
check("self-attraction of a degree-2 field", rel(g, sal(m.eq), sal.coef[2] * m.eq), 2e-3)

# 3. Rotating aquaplanet, solved on two grids with different poles: same physics, so same answer
g1, g2 = T.Grid(2, flat(4000)), T.Grid(2, flat(4000), pole=(40.0, 100.0))
z = [T.Model(g, beta=0.0).solve(fixed_drag=2e-5, log=None) for g in (g1, g2)]
la, lo = T.geo_to_rot(g1.glat, g1.glon, *g2.pole)
fj, fi = np.clip((la - g2.lat[0]) / 2, 0, 88.999), ((lo - g2.lon[0]) % 360) / 2
j, i = fj.astype(int), fi.astype(int)
a, b = fj - j, fi - i
i, i1 = i % 180, (i + 1) % 180
back = (1 - a) * ((1 - b) * z[1][j, i] + b * z[1][j, i1]) + a * ((1 - b) * z[1][j + 1, i] + b * z[1][j + 1, i1])
check("rotating aquaplanet, two different grid poles", rel(g1, back, z[0]), 0.02)

# 3b. Shared friction against what theory gives: one tide alone 8/(3 pi) a; a weak tide on a strong one 4/pi a
class Fake:
    avg = T.sp.csr_matrix((1, 1))
    hu = hv = np.ones(1)


one = T.shared_friction([Fake()], [np.array([1 + 0j])], [np.array([0j])], 1.0)[0][0][0]
check("friction of one tide vs 8/(3 pi)", abs(one - 8 / (3 * np.pi)), 0.02)
two = T.shared_friction([Fake(), Fake()], [np.array([1 + 0j]), np.array([0.01j])], [np.array([0j])] * 2, 1.0, draws=4000)
check("friction of a weak tide on a strong one vs 4/pi", abs(two[1][0][0] - 4 / np.pi), 0.03)

# 4. Real sea bed, coarse grid: energy closes, and stepping the equations through time gives the same tide
bat = T.Bathymetry()
g = T.Grid(3, bat.elevation, bat.roughness)
m = T.Model(g, beta=0.0)
m.solve(log=None, tol=1e-4)
e = m.energy()
check("energy in = energy out", abs(e["pull_work_TW"] - e["bed_friction_TW"] - e["internal_tide_TW"]) / e["pull_work_TW"], 1e-6)

nz, nu, nv = m.n
rate = np.r_[m.parts[0] + m.parts[2], m.parts[1] + m.parts[3]]
force = m.pressure_force(m.eq)[nz:]
steps = 1200
dt = 2 * np.pi / T.W_M2 / steps
eta, vel, t0 = np.zeros(nz), np.zeros(nu + nv), time.time()
B = T.sp.vstack([m.Bu, m.Bv]).tocsr()
Bt = B.T.tocsr()
C = T.sp.bmat([[None, -m.C], [m.C.T, None]]).tocsr()
days, acc, old = 60, 0, np.zeros(nu + nv)
total = int(days * 86400 / dt // steps) * steps
for n in range(total):  # forward-backward gravity waves, Adams-Bashforth Coriolis, implicit drag, from rest
    cor = C @ vel
    f = (force * np.exp(1j * T.W_M2 * (n + 0.5) * dt)).real
    vel = (vel + dt * (f - B @ eta - 1.6 * cor + 0.6 * old)) / (1 + dt * rate)
    old = cor
    eta = eta + dt * (Bt @ vel)
    if n >= total - steps:
        acc = acc + eta * np.exp(-1j * T.W_M2 * (n + 1) * dt) * 2 / steps
Zt = np.zeros(g.shape, complex)
Zt[g.ocean] = acc / m.sz
w = g.warea
check(f"{days} days of time stepping from rest vs periodic solution",
      np.sqrt((w * abs(Zt - m.Z) ** 2).sum() / (w * abs(m.Z) ** 2).sum()), 0.03)
print(f"      ({total} steps, {time.time() - t0:.0f} s)")
sys.exit(1 if fails else 0)
