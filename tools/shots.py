#!/usr/bin/env python3
"""Screenshots for the CaptionGap Devpost gallery."""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
syslibs = "/workspace/syslibs/usr/lib/x86_64-linux-gnu"
if Path(syslibs).exists():
    prev = os.environ.get("LD_LIBRARY_PATH") or ""
    os.environ["LD_LIBRARY_PATH"] = syslibs + (":" + prev if prev else "")
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/workspace/.pw-browsers")

from playwright.sync_api import sync_playwright  # noqa: E402

SHOTS = ROOT / "screens"


def main():
    SHOTS.mkdir(exist_ok=True)
    url = (ROOT / "dist" / "index.html").as_uri()
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        page = b.new_page(viewport={"width": 1320, "height": 1050}, device_scale_factor=2)
        page.goto(url)
        page.wait_for_function("window.CGApp")
        page.click("#sampleBtn")
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOTS / "01-diagnosis.png"), full_page=True)

        page.click("#fixBtn")
        page.wait_for_timeout(350)
        page.screenshot(path=str(SHOTS / "02-after-fix.png"), full_page=True)

        page.locator("#worst").screenshot(path=str(SHOTS / "03-worst-cues.png"))
        page.locator("#after").screenshot(path=str(SHOTS / "04-report.png"))

        page.set_viewport_size({"width": 1200, "height": 800})
        page.evaluate("window.scrollTo(0,0)")
        page.wait_for_timeout(250)
        page.screenshot(path=str(SHOTS / "thumbnail-3x2.png"))

        phone = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True)
        phone.goto(url)
        phone.wait_for_function("window.CGApp")
        phone.click("#sampleBtn")
        phone.wait_for_timeout(300)
        phone.screenshot(path=str(SHOTS / "05-phone.png"))

        b.close()
    for f in sorted(SHOTS.glob("*.png")):
        print(f.relative_to(ROOT), "%.0f KB" % (f.stat().st_size / 1024))


if __name__ == "__main__":
    main()
