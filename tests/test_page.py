"""Browser checks. python tests/test_page.py <folder for screenshots> [url, default docs/index.html]"""
import os
import sys

import numpy as np
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.environ.get("TIDE_RES", "0.5")
shots = sys.argv[1]
url = sys.argv[2] if len(sys.argv) > 2 else "file:///" + os.path.join(ROOT, "docs", "index.html").replace(os.sep, "/")
os.makedirs(shots, exist_ok=True)
NAMES = ("M2", "S2", "N2", "K2", "K1", "O1", "P1", "Q1")
d = {c: dict(np.load(os.path.join(ROOT, "data", f"{c.lower()}_{RES}deg.npz"))) for c in NAMES}
bad = 0
PIX = """()=>[...document.querySelectorAll('[data-globe]')].map(c=>{const n=c.width,b=c.getContext('2d').getImageData(0,0,n,n).data;
 const s=new Set();let h=0;for(let i=0;i<b.length;i+=404){s.add((b[i]>>3)<<10|(b[i+1]>>3)<<5|b[i+2]>>3);h=(h*31+b[i]*7+b[i+1]*3+b[i+2])>>>0}return [s.size,h]})"""


def check(name, ok, info=""):
    global bad
    bad += not ok
    print("PASS" if ok else "FAIL", name, info, flush=True)


with sync_playwright() as p:
    args = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
    br = None
    for kw in (dict(args=args), dict(channel="msedge", args=args), dict(channel="chrome", args=args)):
        try:
            br = p.chromium.launch(**kw)
            break
        except Exception:
            pass
    if br is None:
        raise SystemExit("no browser")
    for w, h in ((1280, 900), (390, 844)):
        pg = br.new_page(viewport=dict(width=w, height=h), timezone_id="America/Costa_Rica")
        pg.set_default_timeout(90000)
        errs, reqs = [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("request", lambda r: reqs.append(r.url) if not r.url.startswith(("file:", "data:", "blob:")) and r.url.split("?")[0] != url.split("?")[0] else None)
        pg.goto(url, wait_until="domcontentloaded")
        pg.wait_for_function("window.__app")
        check(f"{w}: opens on the present moment", abs(pg.evaluate("Date.now()-__app.S.now")) < 120000)
        pg.evaluate("__app.go(Date.UTC(2027,5,20,18,0))")
        check(f"{w}: date box", pg.input_value("#date") == "2027-06-20", pg.inner_text("#clock"))
        if w == 1280:  # page values against the solver at 300 random sea cells, eight tides
            jj, ii = np.nonzero(d["M2"]["ocean"] & np.isfinite(d["M2"]["ref"]))
            k = np.random.default_rng(1).choice(len(jj), 300, replace=False)
            pts = [[float(d["M2"]["glat"][a, b]), float(d["M2"]["glon"][a, b])] for a, b in zip(jj[k], ii[k])]
            got = np.array(pg.evaluate("ps=>ps.map(p=>[0,1,2,3,4,5,6,7].flatMap(k=>[0,1,2].flatMap(f=>__app.at(p[0],p[1],k,f))))", pts))
            want = np.array([[v for c in NAMES for q in ("Z", "ref", "eq") for v in (d[c][q][a, b].real, d[c][q][a, b].imag)] for a, b in zip(jj[k], ii[k])])
            check("page values = solver values, 8 tides, 3 sources", abs(got - want).max() < 0.002, f"max diff {abs(got - want).max() * 1000:.2f} mm")
        # painted colour against the number behind it: the globe centre must follow the computed height
        r = pg.evaluate("""()=>{const A=__app,o=[];for(let n=0;n<13;n++){A.S.now=Date.UTC(2027,5,20,n);A.S.lat=0;A.S.lon=-25;A.draw();
            const c=document.querySelector('#g0'),q=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data;o.push([A.curve(0,-25,-1,0)(A.S.now),q[0]-q[2]])}return o}""")
        r = np.array(r)
        check(f"{w}: globe colour follows the height", np.corrcoef(r[:, 0], r[:, 1])[0, 1] > 0.9 and np.ptp(r[:, 0]) > 0.3, f"correlation {np.corrcoef(r[:, 0], r[:, 1])[0, 1]:.3f}")
        pg.evaluate("__app.S.lat=12;__app.S.lon=-65;__app.go(Date.UTC(2027,5,20,18,0))")
        box = pg.evaluate("[...document.querySelectorAll('[data-globe]')].map(c=>{const r=c.getBoundingClientRect();return [Math.round(r.top+scrollY),Math.round(r.bottom+scrollY)]})")
        check(f"{w}: four globes, {'one row' if w > 1100 else 'two rows'}, on the first screen", len(box) == 4 and len({b[0] for b in box}) == (1 if w > 1100 else 2) and max(b[1] for b in box) <= h, str(box))
        seen = 0
        for c in range(-1, 8):
            pg.select_option("#tide", str(c))
            check(f"{w}: lag button, tide {c}", pg.is_disabled("#vLag") == (c == -1)) if c < 1 else None
            for v in "012":
                if c == -1 and v == "2":
                    continue
                pg.click(f"[data-v='{v}']")
                q = pg.evaluate(PIX)
                ok = len({x[1] for x in q}) == 4 and min(x[0] for x in q) > 12
                seen += ok
                if not ok or c in (-1, 0, 4):
                    pg.locator(".globes").screenshot(path=os.path.join(shots, f"{w}_c{c}_v{v}.png"))
                if not ok:
                    print("     ", c, v, q)
        check(f"{w}: four different globes for every tide and view", seen == 26, f"{seen} of 26")
        pg.select_option("#tide", "0"); pg.click("[data-v='2']")
        check(f"{w}: lag legend is one full tide", pg.inner_text("#hi") == "12 h 25 min", pg.inner_text("#hi"))
        pg.select_option("#tide", "4")
        check(f"{w}: lag legend, daily tide", pg.inner_text("#hi") == "23 h 56 min", pg.inner_text("#hi"))
        pg.select_option("#tide", "-1")
        check(f"{w}: back to all tides leaves the lag view", pg.get_attribute("[data-v='0']", "aria-pressed") == "true")
        t0 = pg.evaluate("__app.S.now"); pg.click("#play"); pg.wait_for_timeout(1500); pg.click("#play")
        check(f"{w}: play moves time", pg.evaluate("__app.S.now") > t0)
        pg.fill("#date", "2030-12-24")
        check(f"{w}: picking a date", pg.inner_text("#clock").startswith("24 Dec 2030"), pg.inner_text("#clock"))
        lon = pg.evaluate("__app.S.lon")
        pg.locator("#g0").scroll_into_view_if_needed()
        bx = pg.locator("#g0").bounding_box()
        cx, cy = bx["x"] + bx["width"] / 2, bx["y"] + bx["height"] / 2
        pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx + 60, cy, steps=4); pg.mouse.up()
        check(f"{w}: drag turns the globes", pg.evaluate("__app.S.lon") != lon)
        pg.focus("#g0"); lon = pg.evaluate("__app.S.lon"); pg.keyboard.press("ArrowRight")
        check(f"{w}: arrow key turns the globes", pg.evaluate("__app.S.lon") != lon)
        pg.evaluate("__app.S.lat=0;__app.S.lon=-25;__app.draw()"); pg.mouse.click(cx, cy)
        check(f"{w}: tap picks a place", "0.0" in pg.inner_text("#where") and "Uvita" not in pg.inner_text("#where"), pg.inner_text("#where"))
        pg.evaluate("__app.go(Date.UTC(2027,5,20,18,0))")
        for b in pg.locator("#places button").all():
            b.click()
            print("     ", pg.inner_text("#where"), "|", pg.inner_text("#ptBody").replace("\t", " ").replace("\n", " / "), "|", pg.inner_text("#ptErr")[:62])
        pg.click("[data-days='30']")
        check(f"{w}: 30-day chart", pg.locator("#chart polyline").count() == 3 and pg.get_attribute("#time", "max") == "7200")
        pg.locator("#places button").first.click(); pg.click("[data-days='3']")
        for s in pg.locator("details").all():
            s.evaluate("e=>e.open=true")
        check(f"{w}: no sideways scroll", pg.evaluate("document.documentElement.scrollWidth") <= w)
        cut = pg.evaluate("[...document.querySelectorAll('.tbl')].map(e=>e.scrollWidth-e.clientWidth)")
        check(f"{w}: tables fit", max(cut) <= 1, str(cut))
        check(f"{w}: buttons at least 44 px", pg.evaluate("[...document.querySelectorAll('button,summary,select,input')].filter(e=>e.getBoundingClientRect().height<43.9).length") == 0)
        check(f"{w}: no empty or broken text", not any(x in pg.inner_text("main") for x in ("NaN", "undefined", "Infinity", "Loading")))
        pg.evaluate("scrollTo(0,0)")
        pg.screenshot(path=os.path.join(shots, f"{w}_page.png"), full_page=True)
        check(f"{w}: no errors, no requests", not errs and not reqs, str(errs + reqs)[:300])
        pg.close()
    br.close()
sys.exit(1 if bad else 0)
