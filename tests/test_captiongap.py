#!/usr/bin/env python3
"""CaptionGap checks — the shipped page, exercised in Chromium.

    LD_LIBRARY_PATH=/workspace/syslibs/usr/lib/x86_64-linux-gnu \
    PLAYWRIGHT_BROWSERS_PATH=/workspace/.pw-browsers python3 tests/test_captiongap.py

Assertions are invariants and arithmetic a reader can check by hand, not values copied
from the code's own output: characters are never lost, the order stays ascending,
CPS is characters divided by seconds, and a cue is only reported fixed when it is.
"""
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

FAILS = []


def check(name, cond, detail=""):
    print(("  ok   " if cond else "  FAIL ") + name + (("  — " + str(detail)) if (detail and not cond) else ""))
    if not cond:
        FAILS.append(name)


SRT = """1
00:00:01,000 --> 00:00:03,000
짧은 자막입니다

2
00:00:03,000 --> 00:00:04,000
이 문장은 일 초 동안 화면에 머무는데 글자가 너무 많아서 읽을 수가 없습니다

3
00:00:04,000 --> 00:00:05,000
겹치는 자막

4
00:00:04,500 --> 00:00:06,000
앞 자막과 시간이 겹칩니다

5
00:00:09,000 --> 00:00:09,100
짧음
"""

VTT = """WEBVTT

00:01.000 --> 00:03.000
VTT 형식도 읽습니다

00:03.000 --> 00:05.000
시(hour) 없는 시각 표시
"""


def main() -> int:
    url = (ROOT / "dist" / "index.html").as_uri()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 1000})
        net = []
        page.on("request", lambda r: net.append(r.url) if r.url.startswith("http") else None)
        page.goto(url)
        page.wait_for_function("window.CG && window.CGApp")

        m = page.evaluate("""({srt, vtt}) => {
          const out = {};
          const ts = (t) => CG.parseTimestamp(t);
          out.tsFull = ts('01:02:03,004');
          out.tsNoHour = ts('00:02.500');
          out.fmt = CG.formatTimestamp(out.tsFull, ',');

          const p = CG.parse(srt);
          out.srtCues = p.cues.length;
          out.problems = p.problems.length;
          out.order = p.cues.every((c, i) => i === 0 || c.start >= p.cues[i-1].start);
          out.firstText = p.cues[0].text;

          // CPS: 글자수 ÷ 초
          const chars = CG.visibleChars('가나다 라마');
          out.charsNoSpace = chars;

          const a = CG.audit(p.cues, {});
          out.overBefore = a.totals.overCps;
          out.overlapsBefore = a.totals.overlaps;
          out.tooShortBefore = a.totals.tooShort;
          out.avg = a.totals.avgCps;
          out.sumChars = a.rows.reduce((x, r) => x + r.chars, 0);
          out.sumDur = a.rows.reduce((x, r) => x + r.dur, 0);

          const f = CG.fix(p.cues, {});
          const b = CG.audit(f, {});
          out.fixedCues = f.length;
          out.overlapsAfter = b.totals.overlaps;
          out.longLinesAfter = b.totals.longLines;
          out.orderAfter = f.every((c, i) => i === 0 || c.start >= f[i-1].start);
          out.charIn = CG.fingerprint(p.cues);
          out.charOut = CG.fingerprint(f);
          out.unresolved = CG.unresolved(f, {}).length;
          out.maxLinesAfter = Math.max.apply(null, b.rows.map(r => r.lines));

          // 속도가 한계 안인 긴 자막은 두 개로 나뉘어야 한다
          const longOk = CG.fix([{index:1,start:0,end:6000,text:'가나다 라마바 사아자 차카타 파하가 나다라 마바사 아자차 카타파 하가나 다라마 바사아 자차카 타파하 가나다'}], {});
          out.longOkSplit = longOk.length;

          // 글자 손실 없이 나뉘는지: 나눠도 글자 총합 동일
          out.splitKeep = CG.fingerprint(longOk) === CG.fingerprint([{text:'가나다 라마바 사아자 차카타 파하가 나다라 마바사 아자차 카타파 하가나 다라마 바사아 자차카 타파하 가나다'}]);

          // VTT 파싱
          const v = CG.parse(vtt);
          out.vttCues = v.cues.length;
          out.vttFirstStart = v.cues[0] && v.cues[0].start;

          // 왕복 직렬화
          const ser = CG.serialize(p.cues, 'srt');
          const re = CG.parse(ser);
          out.roundTrip = re.cues.length === p.cues.length && re.cues[0].text === p.cues[0].text;

          // 빈 입력
          out.empty = CG.parse('').cues.length;
          return out;
        }""", {"srt": SRT, "vtt": VTT})

        print("core")
        check("시:분:초,밀리초 타임코드", m["tsFull"] == 3723004, m["tsFull"])
        check("시 없는 VTT 시각(00:02.500)", m["tsNoHour"] == 2500, m["tsNoHour"])
        check("타임코드 왕복", m["fmt"] == "01:02:03,004", m["fmt"])
        check("SRT 5개 큐를 읽는다", m["srtCues"] == 5, m["srtCues"])
        check("형식 오류 0건", m["problems"] == 0, m["problems"])
        check("시작 시간 오름차순", m["order"] is True)
        check("공백 제외 글자수 (가나다라마 = 5)", m["charsNoSpace"] == 5, m["charsNoSpace"])
        check("겹침 1건을 찾아낸다", m["overlapsBefore"] == 1, m["overlapsBefore"])
        check("짧은 자막 1건을 찾아낸다", m["tooShortBefore"] >= 1, m["tooShortBefore"])
        check("속도 초과를 찾아낸다", m["overBefore"] >= 1, m["overBefore"])
        check("평균 속도 = 총 글자수 ÷ 총 시간",
              abs(m["avg"] - m["sumChars"] / m["sumDur"]) < 0.01,
              (m["avg"], m["sumChars"] / m["sumDur"]))
        check("수정 후 겹침 0건", m["overlapsAfter"] == 0, m["overlapsAfter"])
        check("수정 후 긴 줄 0건", m["longLinesAfter"] == 0, m["longLinesAfter"])
        check("수정 후에도 시작 순서 유지", m["orderAfter"] is True)
        check("수정이 글자를 잃지 않는다", m["charIn"] == m["charOut"], (m["charIn"], m["charOut"]))
        check("손실 없이 나누기 (긴 문장)", m["splitKeep"] is True)
        check("속도 안인 긴 자막은 나눈다", m["longOkSplit"] >= 2, m["longOkSplit"])
        check("VTT 2개 큐", m["vttCues"] == 2, m["vttCues"])
        check("VTT 첫 큐 시작 1초", m["vttFirstStart"] == 1000, m["vttFirstStart"])
        check("직렬화 왕복 보존", m["roundTrip"] is True)
        check("빈 입력은 0개 큐", m["empty"] == 0, m["empty"])

        print("page")
        page.fill("#input", SRT)
        page.dispatch_event("#input", "input")
        page.wait_for_timeout(200)
        check("붙여 넣으면 바로 진단한다", "고칠 것이 있습니다" in page.inner_text("#verdict"), page.inner_text("#verdict"))
        check("진단 타일 4개", page.locator("#tiles .tile").count() == 4)
        check("문제 자막 표에 겹침이 보인다", page.locator("#worst tbody tr").count() >= 2)

        page.click("#fixBtn")
        page.wait_for_timeout(250)
        check("고친 뒤 카드가 열린다", page.locator("#after.show").count() == 1)
        check("글자 보존이 보고서에 적힌다", "손실 없음" in page.inner_text("#report"), page.inner_text("#report"))
        check("내려받기 버튼이 살아난다", page.is_enabled("#dlSrt"))

        page.click("#sampleBtn")
        page.wait_for_timeout(200)
        check("예시 자막이 들어간다", page.input_value("#input").startswith("1\n00:00:01,000"))

        painted = page.evaluate("""() => {
          const c = document.getElementById('strip');
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0; for (let i = 3; i < d.length; i += 4) { if (d[i] > 0) n++; }
          return n / (d.length / 4);
        }""")
        check("타임라인이 실제로 그려진다", painted > 0.01, painted)

        labels = page.evaluate("""() => ['cps','lineChars','maxLines','minDur','input']
          .filter(id => !document.querySelector('label[for="' + id + '"]'))""")
        check("모든 입력에 label이 있다", labels == [], labels)

        net_count = page.evaluate("() => performance.getEntriesByType('resource').filter(r => r.name.startsWith('http')).length")
        check("네트워크 요청 0건", net_count == 0 and len(net) == 0, (net_count, net[:3]))

        browser.close()

    print("build")
    dist = ROOT / "dist" / "index.html"
    size_kb = dist.stat().st_size / 1024
    text = dist.read_text(encoding="utf-8")
    import re
    urls = [u for u in set(re.findall(r"https?://[^\"' )]+", text)) if not u.startswith("http://www.w3.org/")]
    check("단일 파일 140KB 이하", size_kb < 140, size_kb)
    check("외부 스크립트·폰트·이미지 없음", urls == [], urls)
    check("코어와 앱이 인라인됨", "CG.fix" in text and "CaptionGap" in text)

    print()
    if FAILS:
        print("%d check(s) failed: %s" % (len(FAILS), ", ".join(FAILS)))
        return 1
    print("all checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
