"""Pictures for the README and link previews, taken from docs/index.html on a fixed date."""
import io
import os

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(ROOT, ".github", "readme")
os.makedirs(out, exist_ok=True)
with sync_playwright() as p:
    args = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
    try:
        br = p.chromium.launch(args=args)
    except Exception:
        br = p.chromium.launch(channel="msedge", args=args)
    pg = br.new_page(viewport=dict(width=1200, height=705), device_scale_factor=1.5, timezone_id="America/Costa_Rica")
    pg.goto("file:///" + os.path.join(ROOT, "docs", "index.html").replace(os.sep, "/"))
    pg.wait_for_function("window.__app")
    pg.evaluate("__app.S.fast=1;__app.step(3)")
    pg.screenshot(path=os.path.join(out, "tour.jpg"), type="jpeg", quality=88)
    pg.evaluate("__app.step(7);__app.setPlay(false);__app.S.now+=2.6*36e5;__app.draw()")
    pg.locator(".globes").screenshot(path=os.path.join(out, "currents.jpg"), type="jpeg", quality=88)
    pg.evaluate("__app.explore();__app.S.lat=10;__app.S.lon=-50;__app.go(Date.UTC(2027,2,22,15,0))")
    pg.locator("#spot").screenshot(path=os.path.join(out, "place.jpg"), type="jpeg", quality=88)
    pg.add_style_tag(content=".card,.foot,.tools,.mode,.time,.scale,#scaleNote,.when{display:none!important}main{padding-top:56px!important}.lab{margin-top:36px}"
                             "h1{font-size:3.4rem!important}.sub{font-size:1.4rem!important;margin-bottom:28px!important}")
    pg.set_viewport_size(dict(width=1200, height=630))
    pg.evaluate("scrollTo(0,0);__app.draw()")
    pg.screenshot(path=os.path.join(ROOT, "docs", "preview.jpg"), type="jpeg", quality=86)
    # Moving hero: textbook next to simulation over one lunar day (24 h 50 min), so the loop closes.
    pg = br.new_page(viewport=dict(width=932, height=900), timezone_id="America/Costa_Rica")
    pg.goto("file:///" + os.path.join(ROOT, "docs", "index.html").replace(os.sep, "/"))
    pg.wait_for_function("window.__app")
    pg.add_style_tag(content="body.tour .lab{display:block!important}figcaption{font-size:1.25rem}figcaption span{font-size:1rem}")
    pg.evaluate("__app.S.fast=1;__app.step(2);__app.setPlay(false)")
    t0, n, frames = pg.evaluate("__app.S.now"), 40, []
    for k in range(n):
        pg.evaluate(f"__app.S.now={t0}+{k / n}*2*2*Math.PI/TIDE.tides[0].w*1000;__app.draw()")
        frames.append(Image.open(io.BytesIO(pg.locator(".globes").screenshot())).convert("RGB"))
    frames[0].save(os.path.join(out, "hero.webp"), save_all=True, append_images=frames[1:], duration=110, loop=0, quality=72, method=6)
    br.close()
