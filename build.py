#!/usr/bin/env python3
"""Build dist/index.html for CaptionGap: inline the core, the sample and the UI.

    python3 build.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BUDGET_KB = 140


def main() -> int:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    core = (ROOT / "src" / "caption.js").read_text(encoding="utf-8")
    app = (ROOT / "src" / "app.js").read_text(encoding="utf-8")
    sample = (ROOT / "data" / "sample-ko.srt").read_text(encoding="utf-8")

    out = html.replace("/*__CSS__*/", css)
    out = out.replace("/*__MODEL__*/", core)
    out = out.replace("/*__SAMPLE__*/", "window.CG_SAMPLE = " + js_string(sample) + ";")
    out = out.replace("/*__APP__*/", app)

    left = re.findall(r"/\*__(?:CSS|MODEL|SAMPLE|APP)__\*/", out)
    if left:
        print("build failed: placeholder left behind: %s" % left, file=sys.stderr)
        return 1

    urls = [u for u in re.findall(r'(?:src|href)="(https?://[^"]+)"', out)
            if "github.com/jin010511" not in u]
    if urls:
        print("build failed: external reference(s): %s" % urls, file=sys.stderr)
        return 1

    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    target = dist / "index.html"
    target.write_text(out, encoding="utf-8")

    size_kb = target.stat().st_size / 1024
    if size_kb > BUDGET_KB:
        print("build failed: %.1f KB over %d KB" % (size_kb, BUDGET_KB), file=sys.stderr)
        return 1

    print("built dist/index.html — %.1f KB, 0 external references" % size_kb)
    return 0


def js_string(text: str) -> str:
    import json
    return json.dumps(text, ensure_ascii=False)


if __name__ == "__main__":
    raise SystemExit(main())
