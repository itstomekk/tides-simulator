"""Global ocean tides from first principles: linear shallow water equations on a rotating sphere, one per tide,
coupled through friction on the sea bed (every tide feels the currents of all the others).

    i w u - f k x u + g grad( Z - Z_eq - Z_sal ) + r u = 0
    i w Z + div( H u ) = 0

Fields are complex amplitudes: height(t) = Re( Z exp(i w t) ), with w t the astronomical argument at Greenwich, so
amplitude = |Z| and Greenwich phase lag = -arg Z. Nothing in here reads tide measurements or EOT20.

Grid: Arakawa C on a latitude-longitude grid whose poles are moved to Greenland (75N 40W) and Antarctica
(75S 140E), so there is no pole in the water. The unknowns are scaled so that the system matrix is
i w I + S + R with S real skew-symmetric (Coriolis + gravity waves) and R >= 0 diagonal (drag): the discrete
model conserves energy exactly apart from drag.
"""
import ctypes
import os
import sys
import time

for _v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_v, "4")

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from scipy.sparse.csgraph import connected_components

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw")

A_EARTH = 6.371e6            # m
GRAV = 9.81                  # m/s2
OMEGA = 7.292115e-5          # rad/s, Earth rotation
# name: frequency rad/s, equilibrium amplitude m, 1 + k - h (the solid Earth gives way to the same pull), cycles per day
TIDES = {"M2": (1.405189e-4, 0.242334, 0.693, 2), "S2": (1.454441e-4, 0.112841, 0.693, 2),
         "N2": (1.378797e-4, 0.046398, 0.693, 2), "K2": (1.458423e-4, 0.030704, 0.693, 2),
         "K1": (7.292117e-5, 0.141565, 0.736, 1), "O1": (6.759774e-5, 0.100514, 0.695, 1),
         "P1": (7.252295e-5, 0.046843, 0.706, 1), "Q1": (6.495854e-5, 0.019256, 0.695, 1)}
W_M2 = TIDES["M2"][0]
# Air pressure also rises and falls twice a day under the Sun: 1.16 hPa cos^3(lat) sin(2 t_local + 158 deg)
# (Haurwitz and Cowley 1973). It presses on the sea at exactly the S2 rhythm.
AIR_S2_PA, AIR_S2_DEG = 116.0, 158.0
RHO_W, RHO_E = 1035.0, 5517.0
CD = 0.0025                  # bottom drag, textbook value
KAPPA = 2 * np.pi / 10e3     # 1/m, internal-tide drag wavenumber (Jayne & St. Laurent 2001 use 2 pi / 10 km)
N0, N_SCALE = 5.24e-3, 1300.0  # stratification at the sea bed: N0 exp(-depth / N_SCALE)
POLE_LAT, POLE_LON = 75.0, -40.0
MIN_DEPTH = 10.0


def low_priority():
    if sys.platform == "win32":
        k = ctypes.windll.kernel32
        k.GetCurrentProcess.restype = ctypes.c_void_p
        k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x4000)  # BELOW_NORMAL_PRIORITY_CLASS
    else:
        os.nice(10)


def rot_to_geo(lat, lon, plat=POLE_LAT, plon=POLE_LON):
    """Rotated-grid coordinates (degrees) to geographic latitude and longitude (degrees)."""
    la, lo = np.radians(lat), np.radians(lon)
    x, y, z = np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)
    t, p = np.radians(90 - plat), np.radians(plon)
    x1, z1 = np.cos(t) * x + np.sin(t) * z, -np.sin(t) * x + np.cos(t) * z
    gx, gy = np.cos(p) * x1 - np.sin(p) * y, np.sin(p) * x1 + np.cos(p) * y
    return np.degrees(np.arcsin(np.clip(z1, -1, 1))), np.degrees(np.arctan2(gy, gx))


def geo_to_rot(lat, lon, plat=POLE_LAT, plon=POLE_LON):
    la, lo = np.radians(lat), np.radians(np.asarray(lon) - plon)
    x, y, z = np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)
    t = np.radians(90 - plat)
    x1, z1 = np.cos(t) * x - np.sin(t) * z, np.sin(t) * x + np.cos(t) * z
    return np.degrees(np.arcsin(np.clip(z1, -1, 1))), np.degrees(np.arctan2(y, x1))


class Bathymetry:
    """ETOPO 2022 at 5 arc-minutes, plus sea-bed roughness in half-degree boxes."""

    def __init__(self):
        d = np.load(os.path.join(RAW, "etopo2022_5min.npz"))
        self.z, self.lat0, self.lon0 = d["z"].astype("f4"), float(d["lat"][0]), float(d["lon"][0])
        self.step = float(d["lat"][1] - d["lat"][0])
        ny, nx = self.z.shape
        b = 6
        q = self.z.reshape(ny // b, b, nx // b, b).transpose(0, 2, 1, 3)
        wet = q < 0
        t = np.arange(b) - (b - 1) / 2
        s2 = (t ** 2).sum() * b
        res = q - q.mean((2, 3), keepdims=True)
        res = res - (res * t[:, None]).sum((2, 3), keepdims=True) / s2 * t[:, None] \
            - (res * t).sum((2, 3), keepdims=True) / s2 * t
        self.rough = np.where(wet.all((2, 3)), (res ** 2).mean((2, 3)), 0.0)  # m2, plane removed
        self.b = b

    def _idx(self, lat, lon):
        j = np.clip(np.rint((lat - self.lat0) / self.step).astype(int), 0, self.z.shape[0] - 1)
        i = np.rint(((lon - self.lon0) % 360) / self.step).astype(int) % self.z.shape[1]
        return j, i

    def elevation(self, lat, lon):
        return self.z[self._idx(lat, lon)]

    def roughness(self, lat, lon):
        j, i = self._idx(lat, lon)
        return self.rough[j // self.b, i // self.b]


class Grid:
    """Rotated C-grid. elevation/roughness are functions of geographic (lat, lon) in degrees."""

    def __init__(self, res, elevation, roughness=None, pole=(POLE_LAT, POLE_LON), porous=True):
        self.res, self.pole = res, pole
        ny, nx = self.shape = (round(180 / res), round(360 / res))
        n = max(2, 2 * round(res * 12 / 2))  # sub-points per cell side, even, about 5 arc-minutes apart
        s = res / n
        la = -90 + s * (np.arange(ny * n) + 0.5)
        lo = -180 + s * (np.arange(nx * n) + 0.5)
        glat, glon = rot_to_geo(la[:, None], lo[None, :], *pole)
        z = elevation(glat, glon)
        dep = np.where(z < 0, np.maximum(-z, MIN_DEPTH), 0.0).astype("f8")
        cells = dep.reshape(ny, n, nx, n)
        self.wet = (cells > 0).mean((1, 3))
        self.depth = np.where(self.wet > 0, cells.sum((1, 3)) / np.maximum((cells > 0).sum((1, 3)), 1), 0.0)

        # Water depth at a cell face. Along the flow the water columns act in series (harmonic mean, land
        # closes the path), across the flow they act in parallel (plain mean). This keeps narrow straits
        # and island chains at their real openness instead of all-or-nothing.
        inv = np.where(dep > 0, 1 / np.maximum(dep, 1e-9), np.inf)
        h = n // 2
        if porous:
            e = np.roll(inv, -h, axis=1).reshape(ny, n, nx, n).mean(3)
            self.hu = np.where(np.isfinite(e), 1 / e, 0).mean(1)                   # face between i and i+1
            m = inv[h:-h].reshape(ny - 1, n, nx, n).mean(1)
            self.hv = np.where(np.isfinite(m), 1 / m, 0).mean(2)                   # face between j and j+1
        else:
            o = self.wet > 0.5
            d2 = np.where(o, self.depth, 0)
            self.hu = np.where(o & np.roll(o, -1, 1), 0.5 * (d2 + np.roll(d2, -1, 1)), 0)
            self.hv = np.where(o[1:] & o[:-1], 0.5 * (d2[1:] + d2[:-1]), 0)

        rad = np.pi / 180
        self.lat = -90 + res * (np.arange(ny) + 0.5)
        self.lon = -180 + res * (np.arange(nx) + 0.5)
        latv = self.lat[:-1] + res / 2
        self.area = A_EARTH ** 2 * rad * res * (np.sin((self.lat + res / 2) * rad) - np.sin((self.lat - res / 2) * rad))
        self.dy = A_EARTH * rad * res
        self.dxu = A_EARTH * rad * res * np.cos(self.lat * rad)
        self.dxv = A_EARTH * rad * res * np.cos(latv * rad)
        self.glat, self.glon = rot_to_geo(self.lat[:, None], self.lon[None, :], *pole)
        self.ulat = rot_to_geo(self.lat[:, None], self.lon[None, :] + res / 2, *pole)[0]
        self.vlat = rot_to_geo(latv[:, None], self.lon[None, :], *pole)[0]

        ocean = self.wet > (0.25 if porous else 0.5)
        self.hu[~(ocean & np.roll(ocean, -1, 1))] = 0
        self.hv[~(ocean[1:] & ocean[:-1])] = 0
        self.hu[self.hu < 1] = 0
        self.hv[self.hv < 1] = 0
        # keep only the connected world ocean
        idx = np.arange(ny * nx).reshape(ny, nx)
        ju, iu = np.nonzero(self.hu)
        jv, iv = np.nonzero(self.hv)
        a = np.r_[idx[ju, iu], idx[jv, iv]]
        b = np.r_[idx[ju, (iu + 1) % nx], idx[jv + 1, iv]]
        lab = connected_components(sp.coo_matrix((np.ones(len(a)), (a, b)), (ny * nx,) * 2), directed=False)[1]
        w = np.bincount(lab, weights=(ocean * self.area[:, None]).ravel())
        self.ocean = ocean & (lab.reshape(ny, nx) == w.argmax())
        self.hu[~self.ocean] = 0
        self.hv[~self.ocean[:-1]] = 0
        if not porous:
            self.wet = self.ocean.astype("f8")
        self.warea = np.where(self.ocean, self.area[:, None] * self.wet, 0.0)
        r = roughness(glat[::3, ::3], glon[::3, ::3]) if roughness and n % 3 == 0 else \
            roughness(glat, glon) if roughness else np.zeros((ny, nx))
        k = r.shape[0] // ny
        self.rough = r.reshape(ny, k, nx, k).mean((1, 3))


class SAL:
    """Self-attraction and loading: the tide's own gravity and the sea bed sagging under its weight.
    Spherical-harmonic convolution; isotropic, so it can be done directly in the rotated frame."""

    def __init__(self, grid, nmax=None):
        ny, nx = grid.shape
        nmax = self.nmax = nmax or min(120, ny // 2)
        t = np.sin(np.radians(grid.lat))
        c = np.cos(np.radians(grid.lat))
        P = np.zeros((nmax + 1, nmax + 1, ny))  # [m, n], orthonormal over the sphere
        P[0, 0] = np.sqrt(1 / (4 * np.pi))
        for m in range(nmax + 1):
            if m:
                P[m, m] = np.sqrt((2 * m + 1) / (2 * m)) * c * P[m - 1, m - 1]
            if m < nmax:
                P[m, m + 1] = np.sqrt(2 * m + 3) * t * P[m, m]
            for n in range(m + 2, nmax + 1):
                al = np.sqrt((4 * n * n - 1) / (n * n - m * m))
                be = np.sqrt(((n - 1) ** 2 - m * m) / (4 * (n - 1) ** 2 - 1))
                P[m, n] = al * (t * P[m, n - 1] - be * P[m, n - 2])
        self.P, self.nx = P, nx
        self.w = grid.area / A_EARTH ** 2  # solid angle per cell
        love = np.loadtxt(os.path.join(RAW, "han-wahr-lln.txt"))[:nmax + 1]
        n = np.arange(nmax + 1)
        self.coef = 3 * RHO_W / RHO_E / (2 * n + 1) * (1 + love[:, 2] - love[:, 1])
        self.coef[0] = 0.0

    def __call__(self, load):
        F = np.fft.fft(load * self.w[:, None], axis=1)
        out = np.zeros_like(F)
        for m in range(self.nmax + 1):
            p = self.P[m, m:]
            K = p.T @ (self.coef[m:, None] * p)
            out[:, m] = K @ F[:, m]
            if m:
                out[:, -m] = K @ F[:, -m]
        return np.fft.ifft(out, axis=1) * self.nx


class Model:
    def __init__(self, grid, tide="M2", beta=0.09, rotation=OMEGA, air=True):
        g = self.grid = grid
        self.tide, self.beta = tide, beta
        self.w, amp, gamma, species = TIDES[tide]
        ny, nx = g.shape
        rad = np.pi / 180
        G = GRAV * (1 - beta)
        self.iz = np.full(g.shape, -1)
        self.iz[g.ocean] = np.arange(g.ocean.sum())
        self.ju, self.iu = np.nonzero(g.hu)
        self.jv, self.iv = np.nonzero(g.hv)
        nz, nu, nv = int(g.ocean.sum()), len(self.ju), len(self.jv)
        self.n = nz, nu, nv
        self.hu, self.hv = g.hu[self.ju, self.iu], g.hv[self.jv, self.iv]
        lu, lv = np.full(nu, g.dy), g.dxv[self.jv]   # face lengths
        du, dv = g.dxu[self.ju], np.full(nv, g.dy)                                     # centre distances
        self.mu, self.mv = self.hu * lu * du, self.hv * lv * dv                        # face water volumes
        self.sz = np.sqrt(G * g.warea[g.ocean])
        self.su, self.sv = np.sqrt(self.mu), np.sqrt(self.mv)
        # gravity-wave coupling: B maps scaled height to scaled minus-pressure-force, -B^T is the divergence
        a = self.iz[self.ju, self.iu], self.iz[self.ju, (self.iu + 1) % nx]
        b = self.iz[self.jv, self.iv], self.iz[self.jv + 1, self.iv]
        ru, rv = np.arange(nu), np.arange(nv)
        cu, cv = G * self.su / du, G * self.sv / dv
        self.Bu = sp.csr_matrix((np.r_[cu, -cu], (np.r_[ru, ru], np.r_[a[1], a[0]])), (nu, nz)) @ sp.diags(1 / self.sz)
        self.Bv = sp.csr_matrix((np.r_[cv, -cv], (np.r_[rv, rv], np.r_[b[1], b[0]])), (nv, nz)) @ sp.diags(1 / self.sz)
        # Coriolis: each u face sees its four v neighbours; the transpose is used for v, so it does no work
        kv = np.full((ny + 1, nx), -1)
        kv[self.jv + 1, self.iv] = rv  # kv[j] is the south face of row j
        fu, fv = 2 * rotation * np.sin(g.ulat * rad), 2 * rotation * np.sin(g.vlat * rad)
        r, c, x = [], [], []
        for dj in (0, 1):
            for di in (0, 1):
                k = kv[self.ju + dj, (self.iu + di) % nx]
                ok = k >= 0
                r.append(ru[ok]); c.append(k[ok])
                x.append(0.125 * (fu[self.ju, self.iu][ok] + fv[self.jv[k[ok]], self.iv[k[ok]]]))
        self.C = sp.csr_matrix((np.concatenate(x), (np.concatenate(r), np.concatenate(c))), (nu, nv))
        self.avg = (abs(self.C) > 0).astype("f8") if rotation else None
        self.skew = sp.bmat([[None, self.Bu.T * -1, self.Bv.T * -1],
                             [self.Bu, None, -self.C],
                             [self.Bv, self.C.T, None]], format="csc")
        shape = np.cos(g.glat * rad) ** 2 if species == 2 else np.sin(2 * g.glat * rad)
        self.eq = gamma * amp * shape * np.exp(1j * species * g.glon * rad)
        self.head = self.eq
        if tide == "S2" and air:  # high pressure pushes the sea down
            self.head = self.eq - AIR_S2_PA / (RHO_W * GRAV) * np.cos(g.glat * rad) ** 3 \
                * np.exp(1j * (2 * g.glon + AIR_S2_DEG - 90) * rad)

    def pressure_force(self, head):
        """Scaled forcing on the faces from an equilibrium-type head (m) given on cells."""
        x = head[self.grid.ocean] * self.sz / (1 - self.beta)
        return np.r_[np.zeros(self.n[0]), self.Bu @ x, self.Bv @ x]

    def split(self, x):
        nz, nu, _ = self.n
        Z = np.zeros(self.grid.shape, complex)
        Z[self.grid.ocean] = x[:nz] / self.sz
        return Z, x[nz:nz + nu] / self.su, x[nz + nu:] / self.sv

    def drag(self, u, v, cd, kappa):
        """Linear drag rates (1/s) on u and v faces for this tide alone: bed friction (linearised quadratic) and
        internal tides."""
        g, nx = self.grid, self.grid.shape[1]
        cu = np.asarray((self.avg != 0).sum(1)).ravel()
        cv = np.asarray((self.avg != 0).sum(0)).ravel()
        v2 = (self.avg @ abs(v) ** 2) / np.maximum(cu, 1)
        u2 = (self.avg.T @ abs(u) ** 2) / np.maximum(cv, 1)
        k = cd * 8 / (3 * np.pi)
        bu, bv = k * np.sqrt(abs(u) ** 2 + v2) / self.hu, k * np.sqrt(abs(v) ** 2 + u2) / self.hv
        return (bu, bv) + self.wave_drag(kappa)

    def wave_drag(self, kappa):
        g, nx = self.grid, self.grid.shape[1]
        h2u = 0.5 * (g.rough[self.ju, self.iu] + g.rough[self.ju, (self.iu + 1) % nx])
        h2v = 0.5 * (g.rough[self.jv, self.iv] + g.rough[self.jv + 1, self.iv])

        def wave(h2, H, lat):
            f = 2 * OMEGA * np.sin(np.radians(lat))
            free = np.sqrt(np.clip(1 - (f / self.w) ** 2, 0, None))  # no freely travelling internal tide past 74.5 deg (M2) or about 30 deg (daily tides)
            return np.where(H > 500, 0.5 * kappa * h2 * N0 * np.exp(-H / N_SCALE) * free / H, 0.0)

        return wave(h2u, self.hu, g.ulat[self.ju, self.iu]), wave(h2v, self.hv, g.vlat[self.jv, self.iv])

    def respond_all(self, parts, sal, Z, tol):
        """Heights and currents for given drag rates, self-attraction included. Z is only a first guess."""
        nz, nu, nv = self.n
        ident = sp.identity(nz + nu + nv, format="csc")
        r = np.r_[np.zeros(nz), parts[0] + parts[2], parts[1] + parts[3]]
        lu = spla.splu((1j * self.w * ident + self.skew + sp.diags(r)).tocsc(), permc_spec="MMD_AT_PLUS_A",
                       diag_pivot_thresh=0.0, options=dict(SymmetricMode=True))
        oc = self.grid.ocean

        def respond(field, moon):
            """Height answer of the ocean to the self-attraction of `field`, plus the Moon if asked."""
            extra = sal(field * self.grid.wet) - self.beta * field if sal is not None else 0 * field
            return lu.solve(self.pressure_force((self.head if moon else 0) + extra))

        if sal is not None:
            # height = moon + S(height) is linear, with S not a contraction: solve it by GMRES
            def op(q):
                F = np.zeros(self.grid.shape, complex)
                F[oc] = q / self.sz
                return q - respond(F, False)[:nz]
            c = respond(0 * Z, True)[:nz]
            q, info = spla.gmres(spla.LinearOperator((nz, nz), op, dtype=complex), c, x0=Z[oc] * self.sz,
                                 rtol=0.1 * tol, restart=40, maxiter=3)
            if info:
                raise RuntimeError("self-attraction solve did not converge")
            Z = np.zeros(self.grid.shape, complex)
            Z[oc] = q / self.sz
        return self.split(respond(Z, True))

    def solve(self, cd=CD, kappa=KAPPA, sal=None, tol=1e-3, maxit=30, log=print, fixed_drag=None, start=None):
        """Periodic state of one tide on its own. Iterates because the drag depends on the answer."""
        nz, nu, nv = self.n
        Z, u, v = start or (np.zeros(self.grid.shape, complex), np.full(nu, 0.02 + 0j), np.full(nv, 0.02 + 0j))
        area = self.grid.warea
        self.history, last = [], 0
        for it in range(maxit):
            t0 = time.time()
            if fixed_drag is not None:
                ru = np.full(nu, fixed_drag); rv = np.full(nv, fixed_drag)
                parts = (ru, rv, 0 * ru, 0 * rv)
            else:
                new = self.drag(u, v, cd, kappa)
                parts = new if it < 2 else tuple(0.5 * (a + b) for a, b in zip(new, parts))
            Z, u, v = self.respond_all(parts, sal, Z, tol)
            step = np.sqrt((area * abs(Z - last) ** 2).sum() / (area * abs(Z) ** 2).sum())
            last = Z
            self.history.append(step)
            if log:
                log(f"  iteration {it + 1}: change {step:.2e}, {time.time() - t0:.1f} s")
            if step < tol or (fixed_drag is not None and sal is None):
                break
        self.Z, self.u, self.v, self.parts = Z, u, v, parts
        return Z

    def currents(self):
        """Depth-mean current at cell centres, (east, north), complex amplitudes in m/s.
        Taken from the flow of water through opposite faces divided by the depth of the cell."""
        g = self.grid
        ny, nx = g.shape
        qu, qv = np.zeros(g.shape, complex), np.zeros((ny + 1, nx), complex)
        qu[self.ju, self.iu] = self.hu * self.u
        qv[self.jv + 1, self.iv] = self.hv * self.v
        H = np.maximum(g.depth * g.wet, 1)
        x, y = 0.5 * (qu + np.roll(qu, 1, 1)) / H, 0.5 * (qv[1:] + qv[:-1]) / H
        h = 0.01  # direction of the grid's x axis in (east, north), from a small step along it
        a, b = (rot_to_geo(g.lat[:, None], g.lon[None, :] + s, *g.pole) for s in (-h, h))
        ex, ey = ((b[1] - a[1] + 180) % 360 - 180) * np.cos(np.radians(g.glat)), b[0] - a[0]
        n = np.hypot(ex, ey)
        ex, ey = ex / n, ey / n
        return np.where(g.ocean, ex * x - ey * y, 0), np.where(g.ocean, ey * x + ex * y, 0)

    def energy(self):
        """Time-mean budget in terawatts: work done by the Moon's pull against the two sinks."""
        Du = 0.5 * RHO_W * self.mu * abs(self.u) ** 2
        Dv = 0.5 * RHO_W * self.mv * abs(self.v) ** 2
        bed = (self.parts[0] * Du).sum() + (self.parts[1] * Dv).sum()
        wave = (self.parts[2] * Du).sum() + (self.parts[3] * Dv).sum()
        # work = g rho < Z_eq dZ/dt >
        work = 0.5 * RHO_W * GRAV * (self.grid.warea * np.real(self.head * np.conj(1j * self.w * self.Z))).sum()
        return dict(pull_work_TW=work / 1e12, bed_friction_TW=bed / 1e12, internal_tide_TW=wave / 1e12)


def shared_friction(models, U, V, cd, draws=24, phases=6, seed=0):
    """Bed friction rate for every tide when all of them flow at once.

    Friction goes with speed times current, |U| U, and the speed belongs to the sum of all tides. For each tide the
    part of |U| U that repeats in its own rhythm is found by sampling: random phases for the others, evenly spaced
    phases for itself. The rate is the one that takes the right power out of that tide. A weak tide riding on a
    strong one ends up with 1.5 times the strong tide's own rate, as theory says."""
    m0 = models[0]
    cu = np.maximum(np.asarray((m0.avg != 0).sum(1)).ravel(), 1)
    cv = np.maximum(np.asarray((m0.avg != 0).sum(0)).ravel(), 1)
    A = np.array(U).astype("c8"), np.array([m0.avg @ v / cu for v in V]).astype("c8")
    B = np.array(V).astype("c8"), np.array([m0.avg.T @ u / cv for u in U]).astype("c8")
    rng, n, out = np.random.default_rng(seed), len(models), []
    turn = np.exp(1j * rng.uniform(0, 2 * np.pi, (draws, n))).astype("c8")
    own = np.exp(2j * np.pi * np.arange(phases) / phases).astype("c8")
    for a, b in (A, B):
        power = np.zeros(a.shape, "f8")
        for e in turn:
            x, y = np.tensordot(e, a, 1).real, np.tensordot(e, b, 1).real
            for c in range(n):
                xo, yo = x - (e[c] * a[c]).real, y - (e[c] * b[c]).real
                for q in own:
                    xc, yc = (q * a[c]).real, (q * b[c]).real
                    xs, ys = xo + xc, yo + yc
                    power[c] += np.sqrt(xs * xs + ys * ys) * (xs * xc + ys * yc)
        power /= draws * phases
        out.append(cd * power / np.maximum(0.5 * (abs(a) ** 2 + abs(b) ** 2), 1e-16))
    return [(out[0][c] / models[c].hu, out[1][c] / models[c].hv) for c in range(n)]


def solve_together(models, sal, cd=CD, kappa=KAPPA, tol=2e-3, maxit=15, log=print, start=None):
    """All tides at once, coupled by the friction they share. start: {tide: (Z, u, v)}."""
    state = [start[m.tide] if start else (np.zeros(m.grid.shape, complex), np.full(m.n[1], 0.02 + 0j), np.full(m.n[2], 0.02 + 0j)) for m in models]
    wave = [m.wave_drag(kappa) for m in models]
    area, bed = models[0].grid.warea, None
    for it in range(maxit):
        t0 = time.time()
        new = shared_friction(models, [s[1] for s in state], [s[2] for s in state], cd)
        bed = new if it < 2 or bed is None else [tuple(0.5 * (p + q) for p, q in zip(a, b)) for a, b in zip(new, bed)]
        steps = []
        for k, m in enumerate(models):
            m.parts = bed[k] + wave[k]
            old = state[k][0]
            state[k] = m.Z, m.u, m.v = m.respond_all(m.parts, sal, old, tol)
            steps.append(np.sqrt((area * abs(m.Z - old) ** 2).sum() / (area * abs(m.Z) ** 2).sum()))
        if log:
            log(f"  iteration {it + 1}: change " + " ".join(f"{m.tide} {s:.1e}" for m, s in zip(models, steps)) + f", {time.time() - t0:.0f} s", flush=True)
        if max(steps) < tol:
            break
    return steps, it + 1


def reference_on(grid, tide="M2", chord=8):
    """One EOT20 tide averaged onto the model cells, complex, metres; NaN where EOT20 has no value."""
    import netCDF4
    with netCDF4.Dataset(os.path.join(RAW, f"{tide}_ocean_eot20.nc")) as nc:
        lat, lon = np.asarray(nc["lat"][:]), np.asarray(nc["lon"][:])
        amp = np.ma.filled(nc["amplitude"][:].astype("f8"), np.nan) / 100
        pha = np.ma.filled(nc["phase"][:].astype("f8"), np.nan)
    ref = amp * np.exp(-1j * np.radians(pha))
    n = max(2, round(grid.res * chord))
    s = grid.res / n
    ny, nx = grid.shape
    la, lo = -90 + s * (np.arange(ny * n) + 0.5), -180 + s * (np.arange(nx * n) + 0.5)
    glat, glon = rot_to_geo(la[:, None], lo[None, :], *grid.pole)
    j = np.clip(np.rint((glat - lat[0]) / (lat[1] - lat[0])).astype(int), 0, len(lat) - 1)
    i = np.rint(((glon - lon[0]) % 360) / (lon[1] - lon[0])).astype(int) % round(360 / (lon[1] - lon[0]))
    q = ref[j, i].reshape(ny, n, nx, n)
    good = np.isfinite(q)
    cnt = good.sum((1, 3))
    return np.where(cnt > 0, np.where(good, q, 0).sum((1, 3)) / np.maximum(cnt, 1), np.nan + 0j)


def score(grid, Z, ref):
    """Area-weighted error against the reference. rms is over the whole tidal cycle: sqrt(mean |dZ|^2 / 2)."""
    out = {}
    ok = grid.ocean & np.isfinite(ref)
    deep = ok & (grid.depth > 1000) & (abs(grid.glat) < 66)
    for name, m in (("all", ok), ("deep", deep), ("shallow", ok & (grid.depth <= 1000))):
        w = grid.warea[m] / grid.warea[m].sum()
        d, r = Z[m] - ref[m], ref[m]
        out[name] = dict(rms_cm=100 * np.sqrt((w * abs(d) ** 2).sum() / 2),
                         signal_cm=100 * np.sqrt((w * abs(r) ** 2).sum() / 2),
                         explained_pct=100 * (1 - (w * abs(d) ** 2).sum() / (w * abs(r) ** 2).sum()),
                         cells=int(m.sum()), area_Mkm2=grid.warea[m].sum() / 1e12)
    return out
