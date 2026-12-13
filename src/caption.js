/* CaptionGap — 자막 속도 측정·수정 코어
 * 입력: SRT / VTT 텍스트. 출력: 큐 목록, 진단, 수정본.
 * 원칙: 글자는 지우지 않는다. 시간이 모자라면 시간을 벌거나 큐를 나누고,
 * 그래도 안 되면 '부족하다'고 보고한다. 자르는 판단은 사람이 한다.
 */
(function (global) {
  'use strict';

  var DEFAULTS = {
    cpsLimit: 15,        /* 초당 글자수 상한 (공백 제외) */
    lineChars: 16,       /* 한 줄 글자수 */
    maxLines: 2,
    minDurationMs: 833,  /* 최소 노출 시간 */
    gapMs: 80,           /* 큐 사이 최소 간격 */
    maxExtendMs: 2000    /* 이웃 큐를 밀지 않고 늘릴 수 있는 최대 시간 */
  };

  function pad(n, w) { var s = String(n); while (s.length < w) { s = '0' + s; } return s; }

  function toMs(h, m, s, ms) {
    return ((Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000) + Number(ms);
  }

  function parseTimestamp(raw) {
    var t = raw.trim().replace(',', '.');
    var m = t.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
    if (!m) { return null; }
    var ms = m[4] ? Number((m[4] + '00').slice(0, 3)) : 0;
    return toMs(m[1] || 0, m[2], m[3], ms);
  }

  function formatTimestamp(ms, sep) {
    ms = Math.max(0, Math.round(ms));
    var h = Math.floor(ms / 3600000);
    var m = Math.floor((ms % 3600000) / 60000);
    var s = Math.floor((ms % 60000) / 1000);
    var rest = ms % 1000;
    return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(s, 2) + (sep || ',') + pad(rest, 3);
  }

  function stripTags(text) {
    return text.replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '');
  }

  /* SRT / VTT 파서. 형식이 깨진 블록은 버리지 않고 problems에 남긴다. */
  function parse(input) {
    var text = String(input || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = text.split('\n');
    var cues = [];
    var problems = [];
    var i = 0;

    if (/^\s*WEBVTT/.test(lines[0] || '')) {
      while (i < lines.length && lines[i].trim() !== '') { i++; }
    }

    while (i < lines.length) {
      while (i < lines.length && lines[i].trim() === '') { i++; }
      if (i >= lines.length) { break; }

      var block = [];
      while (i < lines.length && lines[i].trim() !== '') { block.push(lines[i]); i++; }
      if (!block.length) { continue; }

      var timeIdx = -1;
      for (var b = 0; b < block.length; b++) {
        if (block[b].indexOf('-->') >= 0) { timeIdx = b; break; }
      }
      if (timeIdx < 0) {
        problems.push({ line: block[0], reason: '시간 표시가 없는 블록' });
        continue;
      }

      var parts = block[timeIdx].split('-->');
      var start = parseTimestamp(parts[0]);
      var endRaw = (parts[1] || '').trim().split(/\s+/)[0];
      var end = parseTimestamp(endRaw);
      if (start === null || end === null) {
        problems.push({ line: block[timeIdx], reason: '시간 표시를 읽지 못함' });
        continue;
      }
      if (end <= start) {
        problems.push({ line: block[timeIdx], reason: '끝이 시작보다 빠르거나 같음', start: start, end: end });
        end = start + DEFAULTS.minDurationMs;
      }

      var body = block.slice(timeIdx + 1).join('\n');
      cues.push({
        index: cues.length + 1,
        start: start,
        end: end,
        text: body,
        origin: body
      });
    }

    cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    cues.forEach(function (c, n) { c.index = n + 1; });
    return { cues: cues, problems: problems, format: /^\s*WEBVTT/.test(text) ? 'vtt' : 'srt' };
  }

  function visibleChars(text) {
    return stripTags(text).replace(/\s+/g, '').length;
  }

  function linesOf(text) {
    return stripTags(text).split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  }

  function audit(cues, opts) {
    var o = Object.assign({}, DEFAULTS, opts || {});
    var rows = [];
    var totals = { cues: cues.length, overCps: 0, tooShort: 0, tooManyLines: 0, longLines: 0, overlaps: 0 };
    var sumChars = 0, sumDur = 0;

    for (var i = 0; i < cues.length; i++) {
      var c = cues[i];
      var dur = (c.end - c.start) / 1000;
      var chars = visibleChars(c.text);
      var cps = dur > 0 ? chars / dur : Infinity;
      var lines = linesOf(c.text);
      var longest = lines.reduce(function (m, l) { return Math.max(m, l.length); }, 0);
      var neighbours = cues[i + 1] ? cues[i + 1].start : null;
      var overlap = neighbours !== null ? Math.max(0, c.end - neighbours) : 0;
      var row = {
        index: c.index, start: c.start, end: c.end, dur: dur, chars: chars, cps: cps,
        lines: lines.length, longest: longest, overlap: overlap,
        overCps: cps > o.cpsLimit + 1e-9,
        tooShort: dur * 1000 < o.minDurationMs - 0.5,
        tooManyLines: lines.length > o.maxLines,
        longLines: longest > o.lineChars,
        text: c.text
      };
      if (row.overCps) { totals.overCps++; }
      if (row.tooShort) { totals.tooShort++; }
      if (row.tooManyLines) { totals.tooManyLines++; }
      if (row.longLines) { totals.longLines++; }
      if (overlap > 0) { totals.overlaps++; }
      sumChars += chars; sumDur += dur;
      rows.push(row);
    }

    totals.avgCps = sumDur > 0 ? sumChars / sumDur : 0;
    totals.overPct = cues.length ? totals.overCps / cues.length : 0;
    return { rows: rows, totals: totals, opts: o };
  }

  /* 문장부호·공백에서 나눌 자리를 찾는다. 없으면 가장 가까운 공백, 그것도 없으면 -1 */
  function splitPoint(text, target) {
    var s = stripTags(text);
    var best = -1, bestScore = Infinity;
    for (var i = 1; i < s.length - 1; i++) {
      var ch = s[i];
      var isBoundary = /[.!?。？！]/.test(ch) || /\s/.test(ch) || /[,、·]/.test(ch);
      if (!isBoundary) { continue; }
      var score = Math.abs(i - target) + (/\s/.test(ch) ? 0 : -0.5);
      if (score < bestScore) { bestScore = score; best = i; }
    }
    return best;
  }

  function splitCue(cue, o, depth) {
    var text = cue.text;
    var chars = visibleChars(text);
    var dur = cue.end - cue.start;
    var needed = chars / o.cpsLimit * 1000;
    if (needed <= dur + 1) { return [cue]; }
    if (depth > 3) { return [cue]; }

    var raw = stripTags(text);
    var point = splitPoint(raw, Math.floor(raw.length / 2));
    if (point <= 0) { return [cue]; }
    var leftText = raw.slice(0, point).trim();
    var rightText = raw.slice(point).trim();
    if (!leftText || !rightText) { return [cue]; }

    var leftChars = visibleChars(leftText);
    var ratio = leftChars / Math.max(1, chars);
    var splitAt = cue.start + Math.max(o.minDurationMs, dur * ratio);
    var first = { start: cue.start, end: Math.min(cue.end - o.minDurationMs, splitAt), text: leftText, index: cue.index };
    var second = { start: first.end, end: cue.end, text: rightText, index: cue.index };
    if (first.end <= first.start || second.end <= second.start) { return [cue]; }

    return splitCue(first, o, depth + 1).concat(splitCue(second, o, depth + 1));
  }

  /* 수정: 겹침 정리 → 빈 시간으로 늘리기 → 줄바꿈·큐 나누기 → 최소 노출 보정 */
  function fix(cues, opts) {
    var o = Object.assign({}, DEFAULTS, opts || {});
    var work = cues.map(function (c) {
      return { start: c.start, end: c.end, text: stripTags(c.text).replace(/\s+/g, ' ').trim() };
    }).sort(function (a, b) { return a.start - b.start || a.end - b.end; });

    /* 1) 겹침 제거: 앞 큐의 끝을 다음 시작 - 간격으로 자른다 */
    for (var i = 0; i < work.length - 1; i++) {
      var limit = work[i + 1].start - o.gapMs;
      if (work[i].end > limit) { work[i].end = Math.max(work[i].start + 1, limit); }
    }

    /* 2) 이웃과 겹치지 않는 빈 시간으로 노출 시간을 늘린다. 뒤쪽 빈틈을 먼저 쓰고, 모자라면 앞쪽도 당긴다. */
    for (var j = 0; j < work.length; j++) {
      var cue = work[j];
      var need = visibleChars(cue.text) / o.cpsLimit * 1000;
      var dur = cue.end - cue.start;
      if (dur >= need) { continue; }
      var afterEdge = work[j + 1] ? work[j + 1].start - o.gapMs : cue.end + o.maxExtendMs;
      var takeAfter = Math.min(Math.max(0, afterEdge - cue.end), need - dur, o.maxExtendMs);
      cue.end += takeAfter;
      dur = cue.end - cue.start;
      if (dur >= need) { continue; }
      var beforeEdge = work[j - 1] ? work[j - 1].end + o.gapMs : cue.start - o.maxExtendMs;
      var takeBefore = Math.min(Math.max(0, cue.start - beforeEdge), need - dur, o.maxExtendMs);
      cue.start -= takeBefore;
    }

    /* 3) 한 줄 글자수에 맞춰 접고, 최대 줄수를 넘으면 큐를 나눈다 */
    var out = [];
    work.forEach(function (cue) {
      var text = cue.text;
      var lines = wrapLines(text, o.lineChars);
      if (lines.length <= o.maxLines) {
        out.push({ start: cue.start, end: cue.end, text: lines.join('\n') });
        return;
      }
      /* 속도가 이미 한계 이하일 때만 나눈다. 한계를 넘는 큐를 나누면 같은 속도의 큐가 두 개 생길 뿐이다. */
      var cps = visibleChars(text) / Math.max(0.001, (cue.end - cue.start) / 1000);
      if (cps > o.cpsLimit) {
        out.push({ start: cue.start, end: cue.end, text: lines.join('\n') });
        return;
      }
      /* 줄 수가 홀수면 글자 수가 균형을 이루는 자리에서 나눈다. 마지막 줄만 떼어 내면 그 조각이 너무 짧아진다. */
      var splitAt = Math.ceil(lines.length / 2);
      var bestGap = Infinity;
      for (var cand = 1; cand < lines.length; cand++) {
        var leftChars = visibleChars(lines.slice(0, cand).join(''));
        var rightChars = visibleChars(lines.slice(cand).join(''));
        var gap = Math.abs(leftChars - rightChars);
        if (gap < bestGap) { bestGap = gap; splitAt = cand; }
      }
      var groups = [lines.slice(0, splitAt).join('\n'), lines.slice(splitAt).join('\n')];
      var counts = groups.map(function (t) { return visibleChars(t); });
      var totalChars = counts.reduce(function (a, b) { return a + b; }, 0) || 1;
      var span = cue.end - cue.start;
      var shortest = Math.min.apply(null, counts.map(function (n) { return span * n / totalChars; }));
      if (shortest < o.minDurationMs) {
        /* 나누면 한 조각이 너무 짧아진다. 세 줄로 두고 보고한다. */
        out.push({ start: cue.start, end: cue.end, text: lines.join('\n') });
        return;
      }
      var cursor = cue.start;
      groups.forEach(function (t, k) {
        var share = span * counts[k] / totalChars;
        var pieceEnd = k === groups.length - 1 ? cue.end : cursor + share;
        out.push({ start: cursor, end: pieceEnd, text: t });
        cursor = pieceEnd;
      });
    });

    /* 4) 최소 노출 시간 보정 (다음 큐를 밀지 않는 범위에서) */
    for (var k2 = 0; k2 < out.length; k2++) {
      var c2 = out[k2];
      if (c2.end - c2.start >= o.minDurationMs) { continue; }
      var nextStart = out[k2 + 1] ? out[k2 + 1].start - o.gapMs : c2.end + o.maxExtendMs;
      var room = nextStart - c2.end;
      if (room > 0) { c2.end += Math.min(room, o.minDurationMs - (c2.end - c2.start)); }
    }

    out.sort(function (a, b) { return a.start - b.start; });
    out.forEach(function (c, n) { c.index = n + 1; });
    return out;
  }

  function wrapLines(text, limit) {
    var words = String(text).split(' ').filter(Boolean);
    var lines = [], current = '';
    words.forEach(function (w) {
      if (!current) { current = w; return; }
      if ((current + ' ' + w).length <= limit) { current += ' ' + w; }
      else { lines.push(current); current = w; }
    });
    if (current) { lines.push(current); }
    return lines.length ? lines : [''];
  }

  function serialize(cues, format) {
    var sep = format === 'vtt' ? '.' : ',';
    var out = format === 'vtt' ? 'WEBVTT\n\n' : '';
    cues.forEach(function (c, n) {
      out += (n + 1) + '\n' + formatTimestamp(c.start, sep) + ' --> ' + formatTimestamp(c.end, sep) + '\n' + c.text + '\n\n';
    });
    return out;
  }

  /* 수정이 글자를 잃지 않았는지 확인하는 데 쓰는 지문 */
  function fingerprint(cues) {
    return cues.map(function (c) { return visibleChars(c.text); })
      .reduce(function (a, b) { return a + b; }, 0);
  }

  function unresolved(cues, opts) {
    var o = Object.assign({}, DEFAULTS, opts || {});
    var out = [];
    cues.forEach(function (c) {
      var dur = (c.end - c.start) / 1000;
      var chars = visibleChars(c.text);
      var need = chars / o.cpsLimit;
      if (dur + 1e-6 < need) {
        out.push({ index: c.index, start: c.start, needSec: need, haveSec: dur, shortSec: need - dur,
                   cps: chars / Math.max(dur, 1e-6), text: c.text });
      }
    });
    return out;
  }

  global.CG = {
    DEFAULTS: DEFAULTS,
    parse: parse,
    audit: audit,
    fix: fix,
    serialize: serialize,
    visibleChars: visibleChars,
    formatTimestamp: formatTimestamp,
    parseTimestamp: parseTimestamp,
    fingerprint: fingerprint,
    unresolved: unresolved
  };
})(typeof window !== 'undefined' ? window : globalThis);
