"""Fetch the inputs, no account needed.  python tools/fetch_data.py [etopo] [eot20] [love]

data/raw/*_ocean_eot20.nc     EOT20 tides (DOI 10.17882/79489), used only for scoring. The archive is 2.33 GB and holds
                             a zip inside a zip, so it is streamed once and cut after the last wanted tide (about 1 GB).
data/raw/etopo2022_5min.npz   ETOPO 2022 surface elevation, every 5th point of the 1 arc-minute grid.
data/raw/han-wahr-lln.txt     load Love numbers (Han and Wahr), from the pyTMD repository.
"""
import os
import struct
import sys
import time
import urllib.request
import zipfile
import zlib
import io
from http.client import HTTPException

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw")
UA = {"User-Agent": "Mozilla/5.0"}
EOT_URL = "https://www.seanoe.org/data/00683/79489/data/85762.zip"
TIDES = ("M2", "S2", "N2", "K2", "K1", "O1", "P1", "Q1")
LOVE_URL = "https://raw.githubusercontent.com/pyTMD/pyTMD/main/pyTMD/data/han-wahr-lln.txt"
ETOPO_URL = ("https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.nc"
             "?z%%5B%d:5:%d%%5D%%5B0:5:21599%%5D")


def get_range(url, a, b):
    """Bytes a..b inclusive and the total size. The server drops connections at random, so retry."""
    for attempt in range(8):
        try:
            req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={a}-{b}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read(), int(r.headers["Content-Range"].split("/")[1])
        except (OSError, HTTPException) as e:
            print("  retry:", e, flush=True)
            time.sleep(2 * (attempt + 1))
    raise SystemExit("server keeps refusing range requests")


class RangeFile(io.RawIOBase):
    """Seekable read-only view of a remote file, using HTTP range requests."""

    def __init__(self, url):
        self.url, self.pos = url, 0
        self.size = get_range(url, 0, 0)[1]

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = {0: off, 1: self.pos + off, 2: self.size + off}[whence]
        return self.pos

    def readinto(self, buf):
        if self.pos >= self.size:
            return 0
        end = min(self.size, self.pos + len(buf)) - 1
        data = get_range(self.url, self.pos, end)[0]
        buf[:len(data)] = data
        self.pos += len(data)
        return len(data)


class OuterStream:
    """Decompressed bytes of one member of the outer zip, read in order, reconnecting when the link drops."""

    def __init__(self, url, member):
        rf = RangeFile(url)
        info = zipfile.ZipFile(io.BufferedReader(rf, 1 << 16)).getinfo(member)
        rf.seek(info.header_offset)
        head = b""
        while len(head) < 30:
            head += rf.read(30 - len(head))
        n, m = struct.unpack("<HH", head[26:30])
        self.url, self.at = url, info.header_offset + 30 + n + m
        self.end = self.at + info.compress_size
        self.inflate, self.buf, self.conn, self.downloaded = zlib.decompressobj(-15), bytearray(), None, 0

    def _chunk(self):
        for attempt in range(8):
            try:
                if self.conn is None:
                    req = urllib.request.Request(self.url, headers={**UA, "Range": f"bytes={self.at}-{self.end - 1}"})
                    self.conn = urllib.request.urlopen(req, timeout=60)
                data = self.conn.read(1 << 20)
                if data:
                    self.at += len(data)
                    self.downloaded += len(data)
                    return data
                raise OSError("empty read")
            except (OSError, HTTPException) as e:
                print("  reconnect:", e, flush=True)
                self.conn = None
                time.sleep(2 * (attempt + 1))
        raise SystemExit("EOT20 download failed after 8 tries")

    def read(self, n):
        while len(self.buf) < n:
            self.buf += self.inflate.decompress(self._chunk())
        out = bytes(self.buf[:n])
        del self.buf[:n]
        return out


def extract(wanted):
    """Stream the zip inside the zip (outer member ocean_tides.zip) once and save every wanted member.
    wanted: {file name: destination}. The stream is cut as soon as the last one is out.
    Member sizes are unknown up front (data descriptors), so each deflate stream is inflated until it ends."""
    s, t0, left = OuterStream(EOT_URL, "ocean_tides.zip"), time.time(), dict(wanted)
    while left:
        h = s.read(30)
        if h[:4] != b"PK\x03\x04":
            raise SystemExit(f"stream ended after {s.downloaded / 1e6:.0f} MB, still missing: {sorted(left)}")
        flags, method = struct.unpack("<HH", h[6:10])
        csize = struct.unpack("<I", h[18:22])[0]
        n, m = struct.unpack("<HH", h[26:30])
        name = s.read(n).decode("utf8", "replace")
        s.read(m)
        dest = None if name.endswith("/") else left.pop(os.path.basename(name), None)
        out = []
        if flags & 8:
            d = zlib.decompressobj(-15)
            while not d.eof:
                piece = d.decompress(s.read(max(1, min(1 << 16, len(s.buf)))))
                if dest:
                    out.append(piece)
            s.buf[:0] = d.unused_data
            if s.read(4) != b"PK\x07\x08":
                raise SystemExit("data descriptor not where expected")
            s.read(12)
        else:
            todo, d = csize, zlib.decompressobj(-15) if method == 8 else None
            while todo:
                blk = s.read(min(todo, 1 << 20))
                todo -= len(blk)
                if dest:
                    out.append(d.decompress(blk) if d else blk)
        print(f"{name}: {s.downloaded / 1e6:.0f} MB so far, {time.time() - t0:.0f} s{', saved' if dest else ''}", flush=True)
        if dest:
            with open(dest + ".part", "wb") as f:
                f.writelines(out)
            os.replace(dest + ".part", dest)


def fetch_etopo(dest):
    """In 24 latitude bands, because the ERDDAP server cuts long transfers."""
    import netCDF4
    import numpy as np
    t0, z, lat, lon, total = time.time(), [], [], None, 0
    for i in range(0, 10800, 450):
        url = ETOPO_URL % (i, i + 449)
        for attempt in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                    data = r.read()
                break
            except (OSError, HTTPException) as e:
                print("  retry:", repr(e)[:100], flush=True)
                time.sleep(5 * (attempt + 1))
        else:
            raise SystemExit("ETOPO server keeps failing")
        total += len(data)
        with netCDF4.Dataset("band", memory=data) as nc:
            z.append(np.asarray(nc["z"][:], dtype="f4"))
            lat.append(np.asarray(nc["latitude"][:]))
            lon = np.asarray(nc["longitude"][:])
            title = nc.title
        print(f"  lat {lat[-1][0]:.1f}: {total / 1e6:.0f} MB, {time.time() - t0:.0f} s", flush=True)
    np.savez_compressed(dest, z=np.round(np.concatenate(z)).astype("i2"), lat=np.concatenate(lat), lon=lon, title=title)
    print(f"saved {dest} ({title})")


if __name__ == "__main__":
    os.makedirs(RAW, exist_ok=True)
    which = sys.argv[1:]
    if not which or "etopo" in which:
        path = os.path.join(RAW, "etopo2022_5min.npz")
        if not os.path.exists(path):
            fetch_etopo(path)
    love = os.path.join(RAW, "han-wahr-lln.txt")
    if (not which or "love" in which) and not os.path.exists(love):
        with urllib.request.urlopen(urllib.request.Request(LOVE_URL, headers=UA), timeout=60) as r, open(love, "wb") as f:
            f.write(r.read())
    todo = {f"{c}_ocean_eot20.nc": os.path.join(RAW, f"{c}_ocean_eot20.nc") for c in TIDES if not which or "eot20" in which}
    todo = {k: v for k, v in todo.items() if not os.path.exists(v)}
    if todo:
        extract(todo)
