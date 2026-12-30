"""Pictures for the README and link previews, taken from docs/index.html on a fixed date."""
import os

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
    pg.evaluate("__app.S.lat=10;__app.S.lon=-50;__app.go(Date.UTC(2027,2,22,15,0))")
    pg.screenshot(path=os.path.join(out, "hero.jpg"), type="jpeg", quality=88)
    pg.locator(".card").first.screenshot(path=os.path.join(out, "place.jpg"), type="jpeg", quality=88)
    pg.add_style_tag(content=".card,.foot,.bar,.time,.scale,#scaleNote,.when{display:none!important}main{padding-top:56px!important}"
                             "h1{font-size:3.4rem!important}.sub{font-size:1.4rem!important;margin-bottom:28px!important}")
    pg.set_viewport_size(dict(width=1200, height=630))
    pg.evaluate("scrollTo(0,0);__app.draw()")
    pg.screenshot(path=os.path.join(ROOT, "docs", "preview.jpg"), type="jpeg", quality=86)
    br.close()
