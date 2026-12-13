/* CaptionGap UI */
(function () {
  'use strict';

  var SAMPLE = window.CG_SAMPLE || null;
  var state = { parsed: null, audit: null, fixed: null, fixedAudit: null };

  function $(id) { return document.getElementById(id); }
  function fmt(x, d) { return (x === null || typeof x === 'undefined' || !isFinite(x)) ? '—' : Number(x).toFixed(d); }

  function options() {
    return {
      cpsLimit: Number($('cps').value) || 15,
      lineChars: Number($('lineChars').value) || 16,
      maxLines: Number($('maxLines').value) || 2,
      minDurationMs: (Number($('minDur').value) || 0.833) * 1000
    };
  }

  function timecode(ms) { return CG.formatTimestamp(ms, ',').slice(3); }

  function analyze() {
    var text = $('input').value;
    var empty = !text.trim();
    $('fixBtn').disabled = empty;
    if (empty) {
      $('tiles').innerHTML = '';
      $('worst').innerHTML = '';
      $('strip').getContext('2d').clearRect(0, 0, 999, 999);
      $('verdict').textContent = '자막 파일을 붙여 넣으면 바로 진단합니다.';
      return;
    }
    var parsed = CG.parse(text);
    var audit = CG.audit(parsed.cues, options());
    state.parsed = parsed;
    state.audit = audit;
    renderVerdict(parsed, audit);
    renderTiles(parsed, audit);
    renderWorst(audit);
    drawStrip(audit);
    $('after').classList.remove('show');
  }

  function renderVerdict(parsed, audit) {
    var t = audit.totals;
    var parts = [];
    if (!parsed.cues.length) {
      $('verdict').textContent = '자막을 하나도 읽지 못했습니다. SRT나 VTT 형식인지 확인해 주세요.';
      return;
    }
    if (t.overCps) { parts.push('읽기 속도를 넘는 자막 ' + t.overCps + '개'); }
    if (t.overlaps) { parts.push('시간이 겹치는 자막 ' + t.overlaps + '개'); }
    if (t.tooShort) { parts.push('너무 짧은 자막 ' + t.tooShort + '개'); }
    if (t.longLines) { parts.push('한 줄이 긴 자막 ' + t.longLines + '개'); }
    if (parsed.problems.length) { parts.push('형식이 깨진 블록 ' + parsed.problems.length + '개'); }
    $('verdict').textContent = parts.length
      ? '고칠 것이 있습니다 — ' + parts.join(', ') + '.'
      : '읽기 속도와 줄 길이 모두 기준 안에 있습니다.';
  }

  function renderTiles(parsed, audit) {
    var t = audit.totals;
    var over = Math.round(t.overPct * 100);
    $('tiles').innerHTML = [
      tile('자막 수', parsed.cues.length, '개', false),
      tile('평균 읽기 속도', fmt(t.avgCps, 1), '자/초', t.avgCps > audit.opts.cpsLimit),
      tile('기준 초과', over, '%', t.overCps > 0),
      tile('최대 속도', fmt(maxCps(audit), 1), '자/초', true)
    ].join('');
  }

  function tile(label, value, unit, bad) {
    return '<dl class="tile' + (bad && Number(value) > 0 ? ' bad' : '') + '"><dt>' + label + '</dt><dd>' +
      value + '<span>' + unit + '</span></dd></dl>';
  }

  function maxCps(audit) {
    return audit.rows.reduce(function (m, r) { return Math.max(m, r.cps); }, 0);
  }

  function renderWorst(audit) {
    var rows = audit.rows.filter(function (r) { return r.overCps || r.tooShort || r.overlap > 0; })
      .sort(function (a, b) { return b.cps - a.cps; }).slice(0, 8);
    if (!rows.length) {
      $('worst').innerHTML = '<p class="hint">기준을 넘는 자막이 없습니다.</p>';
      return;
    }
    var html = '<table><caption class="sr-only">기준을 넘는 자막 목록</caption><thead><tr>' +
      '<th class="mono">#</th><th class="mono">구간</th><th>자막</th><th class="mono">글자</th><th class="mono">자/초</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var cls = r.overCps ? 'over' : 'warn';
      html += '<tr class="' + cls + '"><td class="mono">' + r.index + '</td><td class="mono">' +
        timecode(r.start) + '–' + timecode(r.end) + '</td><td>' + escapeHtml(r.text).replace(/\n/g, ' / ') +
        '</td><td class="mono">' + r.chars + '</td><td class="mono">' + fmt(r.cps, 1) + '</td></tr>';
    });
    html += '</tbody></table>';
    $('worst').innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  /* 타임라인: 자막 하나 = 막대 하나. 높이는 읽기 속도, 색은 판정 */
  function drawStrip(audit) {
    var canvas = $('strip');
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || 520, h = 92;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var rows = audit.rows;
    if (!rows.length) { return; }
    var span = rows[rows.length - 1].end - rows[0].start || 1;
    var maxCps = Math.max(audit.opts.cpsLimit * 1.6, maxCpsOf(rows));
    var padB = 16;

    rows.forEach(function (r) {
      var x = (r.start - rows[0].start) / span * (w - 4) + 2;
      var width = Math.max(1.5, (r.end - r.start) / span * (w - 4));
      var height = Math.max(3, (r.cps / maxCps) * (h - padB - 8));
      ctx.fillStyle = r.overCps ? '#a3271b' : (r.tooShort ? '#8a4b00' : '#0a6b5f');
      ctx.globalAlpha = r.overCps ? 0.9 : 0.75;
      ctx.fillRect(x, h - padB - height, width, height);
    });
    ctx.globalAlpha = 1;

    /* 기준선 */
    var limitY = h - padB - (audit.opts.cpsLimit / maxCps) * (h - padB - 8);
    ctx.strokeStyle = '#14181b';
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(0, limitY); ctx.lineTo(w, limitY); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#566067';
    ctx.font = '10.5px ui-monospace, monospace';
    ctx.fillText(audit.opts.cpsLimit + '자/초 기준', 4, limitY - 4);
    ctx.fillText(Math.round(span / 1000) + '초 구간', w - 62, h - 3);
  }

  function maxCpsOf(rows) {
    return rows.reduce(function (m, r) { return Math.max(m, r.cps); }, 0);
  }

  function runFix() {
    if (!state.parsed || !state.parsed.cues.length) { return; }
    var opts = options();
    var fixed = CG.fix(state.parsed.cues, opts);
    var audit = CG.audit(fixed, opts);
    state.fixed = fixed;
    state.fixedAudit = audit;

    var before = state.audit.totals, after = audit.totals;
    $('after').classList.add('show');
    $('afterTiles').innerHTML = [
      tile('기준 초과', after.overCps + ' / ' + before.overCps, '개', after.overCps > 0),
      tile('겹침', after.overlaps + ' / ' + before.overlaps, '개', after.overlaps > 0),
      tile('긴 줄', after.longLines + ' / ' + before.longLines, '개', after.longLines > 0),
      tile('평균 속도', fmt(before.avgCps, 1) + '→' + fmt(after.avgCps, 1), '자/초', false)
    ].join('');

    var lost = CG.fingerprint(state.parsed.cues) - CG.fingerprint(fixed);
    var unres = CG.unresolved(fixed, opts);
    var notes = [];
    notes.push('<li><strong>글자 수 보존:</strong> 수정 전 ' + CG.fingerprint(state.parsed.cues) +
      '자 → 수정 후 ' + CG.fingerprint(fixed) + '자 (' + (lost === 0 ? '손실 없음' : lost + '자 손실') + ')</li>');
    notes.push('<li><strong>큐 수:</strong> ' + state.parsed.cues.length + ' → ' + fixed.length + '개</li>');
    if (unres.length) {
      notes.push('<li><strong>시간이 모자란 자막 ' + unres.length + '개</strong> — 글자를 줄이거나 구간을 늘려야 합니다. ' +
        unres.slice(0, 3).map(function (u) {
          return '#' + u.index + ' ' + u.shortSec.toFixed(2) + '초 부족';
        }).join(', ') + (unres.length > 3 ? ' 외' : '') + '</li>');
    } else {
      notes.push('<li><strong>시간이 모자란 자막 없음</strong> — 모든 자막이 기준 안에 들어왔습니다.</li>');
    }
    var long = audit.rows.filter(function (r) { return r.lines > opts.maxLines; });
    if (long.length) {
      notes.push('<li><strong>' + long.length + '개는 ' + opts.maxLines + '줄을 넘습니다</strong> — 속도가 아니라 분량 문제입니다. 이 자막은 사람이 줄여야 합니다.</li>');
    }
    $('report').innerHTML = '<ul class="detail">' + notes.join('') + '</ul>';

    $('dlSrt').disabled = false;
    $('dlReport').disabled = false;
  }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function init() {
    $('cps').addEventListener('input', analyze);
    $('lineChars').addEventListener('input', analyze);
    $('maxLines').addEventListener('input', analyze);
    $('minDur').addEventListener('input', analyze);
    $('input').addEventListener('input', analyze);

    $('sampleBtn').addEventListener('click', function () {
      $('input').value = $('input').value.trim() ? $('input').value : (SAMPLE || '');
      analyze();
    });

    $('clearBtn').addEventListener('click', function () {
      $('input').value = '';
      analyze();
      $('input').focus();
    });

    $('file').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) { return; }
      var reader = new FileReader();
      reader.onload = function () { $('input').value = String(reader.result || ''); analyze(); };
      reader.readAsText(file, 'utf-8');
    });

    $('fixBtn').addEventListener('click', runFix);

    $('dlSrt').addEventListener('click', function () {
      if (!state.fixed) { return; }
      download('fixed.srt', CG.serialize(state.fixed, 'srt'));
    });

    $('dlReport').addEventListener('click', function () {
      if (!state.fixedAudit) { return; }
      var lines = ['CaptionGap 진단 보고서', ''];
      lines.push('자막 수: ' + state.parsed.cues.length + ' → ' + state.fixed.length);
      lines.push('기준: ' + options().cpsLimit + '자/초, 한 줄 ' + options().lineChars + '자, 최대 ' +
        options().maxLines + '줄, 최소 ' + (options().minDurationMs / 1000).toFixed(3) + '초');
      lines.push('글자 수: ' + CG.fingerprint(state.parsed.cues) + ' → ' + CG.fingerprint(state.fixed));
      lines.push('');
      CG.unresolved(state.fixed, options()).forEach(function (u) {
        lines.push('#' + u.index + '  ' + u.shortSec.toFixed(2) + '초 부족 (' + u.cps.toFixed(1) + '자/초)');
      });
      download('caption-report.txt', lines.join('\n'));
    });

    window.addEventListener('resize', function () { if (state.audit) { drawStrip(state.audit); } });

    analyze();
  }

  window.CGApp = {
    analyze: analyze, runFix: runFix, options: options, state: state,
    setSample: function (s) { SAMPLE = s; }
  };
  document.addEventListener('DOMContentLoaded', init);
})();
