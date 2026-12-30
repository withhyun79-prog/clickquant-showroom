/* 클릭퀀트 수익분석 ↔ 시뮬레이터 — 계산 코어 (순수 JS · 외부 요청 0 · 의존성 0)
 *
 * 클릭퀀트 쇼룸의 수익분석 화면(ui-demo/pnl.html)에서 쓰는 로컬 계산 모듈.
 *   · 수익분석: 확장 KPI · MAE/MFE · 시간대/요일/세션 히트맵 · 언더워터/롤링 · 수익 분포 · 3중 비용
 *   · 시뮬레이터: 실측 vs 모의 오버레이 · 워크포워드(OOS) · 몬테카를로 1,000회 · 민감도 · 스트레스
 *   · T-068: 투자 설정 기본값(추천값) 없음 — 모든 파라미터는 호출자가 직접 넣은 값만 쓴다.
 *           비어 있으면( null · '' · NaN ) 계산을 막고 이유를 돌려준다.
 *
 * 브라우저에서는 globalThis.PnlSimCore 로 붙는다(CommonJS 로도 내보낸다).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PnlSimCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';

  /* ─────────────────────────────────────────────────────────────
   * 0. 기본 상수 · 유틸
   * ───────────────────────────────────────────────────────────── */
  var KST_OFF_MS = 9 * 3600 * 1000;
  var DOW_LABELS = ['월', '화', '수', '목', '금', '토', '일'];
  var SESSION_KEYS = ['regular', 'after', 'night'];
  var SESSION_LABELS = {
    regular: '정규장 09:00~15:30',
    after: '시간외 15:30~18:00',
    night: '야간 18:00~09:00',
    unknown: '시각 미상'
  };
  var SESSION_SHORT = { regular: '정규장', after: '시간외', night: '야간', unknown: '시각 미상' };

  /* T-068: 기본값 없음 — 빈 문자열·null·NaN 은 모두 "미입력"이다. */
  var BLANK = null;

  function isBlank(v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ||
      (typeof v === 'number' && !isFinite(v));
  }

  /* 입력칸 문자열 → 숫자 또는 null(미입력). 0 은 사용자가 직접 넣은 값이므로 그대로 0. */
  function parseNumberInput(raw) {
    if (raw === null || raw === undefined) return null;
    var s = String(raw).replace(/,/g, '').trim();
    if (!s) return null;
    var x = Number(s);
    return isFinite(x) ? x : null;
  }

  function numOrNull(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).replace(/,/g, '').trim();
    if (!s) return null;
    var x = Number(s);
    return isFinite(x) ? x : null;
  }

  function sum(arr) {
    var t = 0;
    for (var i = 0; i < arr.length; i++) if (typeof arr[i] === 'number' && isFinite(arr[i])) t += arr[i];
    return t;
  }

  function mean(arr) {
    var a = arr.filter(function (v) { return typeof v === 'number' && isFinite(v); });
    if (!a.length) return null;
    return sum(a) / a.length;
  }

  function stdev(arr) {
    var a = arr.filter(function (v) { return typeof v === 'number' && isFinite(v); });
    var n = a.length;
    if (n < 2) return null;
    var m = sum(a) / n;
    var ss = 0;
    for (var i = 0; i < n; i++) { var d = a[i] - m; ss += d * d; }
    return Math.sqrt(ss / (n - 1));
  }

  function round(v, nd) {
    if (v === null || v === undefined || !isFinite(v)) return null;
    var k = Math.pow(10, nd == null ? 4 : nd);
    return Math.round(v * k) / k;
  }

  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function quantile(sorted, q) {
    if (!sorted || !sorted.length) return null;
    var pos = (sorted.length - 1) * q;
    var lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  /* ─────────────────────────────────────────────────────────────
   * 1. CSV 파서 · 생성
   * ───────────────────────────────────────────────────────────── */
  function parseCsv(text) {
    var s = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var rows = [], row = [], cell = '', inQ = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (inQ) {
        if (c === '"') {
          if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else { inQ = false; }
        } else cell += c;
      } else if (c === '"') {
        inQ = true;
      } else if (c === ',') {
        row.push(cell); cell = '';
      } else if (c === '\n') {
        row.push(cell); rows.push(row); row = []; cell = '';
      } else if (c === '\r') {
        /* CRLF 의 CR 은 버린다 */
      } else cell += c;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    rows = rows.filter(function (r) {
      return r.some(function (x) { return String(x).trim() !== ''; });
    });
    if (!rows.length) return { headers: [], rows: [] };
    var headers = rows.shift().map(function (h) { return String(h).trim(); });
    var out = rows.map(function (r) {
      var o = {};
      for (var j = 0; j < headers.length; j++) o[headers[j]] = r[j] === undefined ? '' : String(r[j]).trim();
      return o;
    });
    return { headers: headers, rows: out };
  }

  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsvText(headers, rows) {
    var lines = [headers.map(csvCell).join(',')];
    for (var i = 0; i < rows.length; i++) {
      lines.push(headers.map(function (h) { return csvCell(rows[i][h]); }).join(','));
    }
    return lines.join('\n') + '\n';
  }

  /* ─────────────────────────────────────────────────────────────
   * 2. 시간(KST 고정 +09:00) · 세션
   * ───────────────────────────────────────────────────────────── */
  function parseKstTimestamp(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return null;
    if (/^\d{13}$/.test(s)) return Number(s);
    if (/^\d{10}$/.test(s)) return Number(s) * 1000;
    if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s)) {
      var t = Date.parse(s.replace(' ', 'T'));
      return isNaN(t) ? null : t;
    }
    var m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T](\d{1,2}):?(\d{2})?(?::?(\d{2}))?)?/);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var h = m[4] ? +m[4] : 0, mi = m[5] ? +m[5] : 0, se = m[6] ? +m[6] : 0;
    return Date.UTC(y, mo - 1, d, h, mi, se) - KST_OFF_MS;
  }

  function kstParts(ms) {
    var d = new Date(ms + KST_OFF_MS);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), dow0: d.getUTCDay() };
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtKstDateTime(ms) {
    if (ms === null || ms === undefined) return '';
    var p = kstParts(ms);
    return p.y + '-' + pad2(p.mo) + '-' + pad2(p.d) + ' ' + pad2(p.h) + ':' + pad2(p.mi) + ':' + pad2(p.s);
  }

  function sessionKeyOf(ms) {
    if (ms === null || ms === undefined) return 'unknown';
    var p = kstParts(ms);
    var mins = p.h * 60 + p.mi;
    if (mins >= 9 * 60 && mins < 15 * 60 + 30) return 'regular';
    if (mins >= 15 * 60 + 30 && mins < 18 * 60) return 'after';
    return 'night';
  }

  /* ─────────────────────────────────────────────────────────────
   * 3. 체결 CSV → 거래 목록
   * ───────────────────────────────────────────────────────────── */
  var ALIASES = {
    entryTs: ['entrytskst', 'entryts', 'entrytime', 'entrydatetime', '진입시각', '진입일시', '진입시간'],
    exitTs: ['exittskst', 'exitts', 'exittime', 'exitdatetime', '청산시각', '청산일시', '청산시간'],
    symbol: ['symbol', 'pair', 'ticker', '종목', '종목명', '종목코드'],
    side: ['side', 'direction', '방향', '구분', '포지션'],
    qty: ['qty', 'quantity', '수량'],
    entryPrice: ['entryprice', 'entrypx', '진입가', '진입단가'],
    exitPrice: ['exitprice', 'exitpx', '청산가', '청산단가'],
    netPnl: ['netpnl', 'netpnlkrw', 'net', 'pnl', 'pnlkrw', '순손익', '순손익krw', '실현손익'],
    grossPnl: ['grosspnl', 'grosspnlkrw', 'gross', '총손익', '총손익krw'],
    commission: ['commission', 'commissionkrw', 'fee', 'feekrw', '수수료', '수수료krw'],
    slippage: ['slippage', 'slippagekrw', '슬리피지', '슬리피지krw'],
    funding: ['funding', 'fundingkrw', 'fundingfee', '펀딩비', '펀딩', '펀딩비krw'],
    mae: ['mae', 'maepnl', 'maekrw', '최대역행', '최대역행폭'],
    mfe: ['mfe', 'mfepnl', 'mfekrw', '최대유리', '최대유리폭'],
    oneWayFail: ['onewayfail', 'oneway', '원웨이실패', '단측실패'],
    session: ['session', '세션'],
    notional: ['notionalkrw', 'notional', '명목금액', '명목'],
    note: ['note', 'memo', '메모', '비고']
  };

  function normHeader(h) { return String(h == null ? '' : h).toLowerCase().replace(/[\s_\-()/]+/g, ''); }

  function pickByAliases(normRow, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = normRow[keys[i]];
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
    return null;
  }

  function normSide(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return '';
    if (s.indexOf('short') >= 0 || s.indexOf('sell') >= 0 || s.indexOf('숏') >= 0 || s.indexOf('매도') >= 0) return 'SHORT';
    if (s.indexOf('long') >= 0 || s.indexOf('buy') >= 0 || s.indexOf('롱') >= 0 || s.indexOf('매수') >= 0) return 'LONG';
    return '';
  }

  function truthyFlag(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    return s === '1' || s === 'true' || s === 'y' || s === 'yes' || s === '예' || s === '실패' || s === '원웨이';
  }

  function deriveTrades(parsed) {
    var headers = parsed.headers || [], rows = parsed.rows || [];
    var warnings = [];
    var trades = [];
    var skipped = 0;
    if (!headers.length) return { trades: [], rowsTotal: 0, skipped: 0, headers: [], warnings: ['CSV 헤더가 없습니다.'] };

    var normHeaders = headers.map(normHeader);
    var hasAnyPnl = normHeaders.some(function (h) { return ALIASES.netPnl.indexOf(h) >= 0 || ALIASES.grossPnl.indexOf(h) >= 0; });
    if (!hasAnyPnl) warnings.push('손익 열(net_pnl / gross_pnl 등)을 찾지 못했습니다.');

    for (var r = 0; r < rows.length; r++) {
      var raw = rows[r];
      var nrow = {};
      for (var k in raw) if (Object.prototype.hasOwnProperty.call(raw, k)) nrow[normHeader(k)] = raw[k];

      var entryTs = parseKstTimestamp(pickByAliases(nrow, ALIASES.entryTs));
      var exitTs = parseKstTimestamp(pickByAliases(nrow, ALIASES.exitTs));
      var symbol = String(pickByAliases(nrow, ALIASES.symbol) || '').trim() || ('#' + (trades.length + 1));
      var side = normSide(pickByAliases(nrow, ALIASES.side));
      var qty = numOrNull(pickByAliases(nrow, ALIASES.qty));
      var entryPrice = numOrNull(pickByAliases(nrow, ALIASES.entryPrice));
      var exitPrice = numOrNull(pickByAliases(nrow, ALIASES.exitPrice));
      var net = numOrNull(pickByAliases(nrow, ALIASES.netPnl));
      var gross = numOrNull(pickByAliases(nrow, ALIASES.grossPnl));
      var commission = numOrNull(pickByAliases(nrow, ALIASES.commission));
      var slippage = numOrNull(pickByAliases(nrow, ALIASES.slippage));
      var funding = numOrNull(pickByAliases(nrow, ALIASES.funding));
      var mae = numOrNull(pickByAliases(nrow, ALIASES.mae));
      var mfe = numOrNull(pickByAliases(nrow, ALIASES.mfe));
      var oneWay = truthyFlag(pickByAliases(nrow, ALIASES.oneWayFail));
      var sessionRaw = String(pickByAliases(nrow, ALIASES.session) || '').trim();
      var notional = numOrNull(pickByAliases(nrow, ALIASES.notional));
      var note = String(pickByAliases(nrow, ALIASES.note) || '').trim();

      var c0 = commission || 0, s0 = slippage || 0, f0 = funding || 0;
      if (gross === null && net === null && entryPrice !== null && exitPrice !== null && qty !== null) {
        gross = (exitPrice - entryPrice) * qty * (side === 'SHORT' ? -1 : 1);
      }
      if (net === null && gross !== null) net = gross - c0 - s0 - f0;
      if (gross === null && net !== null) gross = net + c0 + s0 + f0;
      if (net === null) {
        skipped++;
        warnings.push((r + 2) + '행: 손익을 계산할 수 없어 건너뜀');
        continue;
      }
      if (notional === null && entryPrice !== null && qty !== null) notional = entryPrice * qty;

      var tsForBucket = entryTs !== null ? entryTs : exitTs;
      var kp = tsForBucket !== null ? kstParts(tsForBucket) : null;
      trades.push({
        idx: trades.length + 1,
        symbol: symbol,
        side: side,
        qty: qty,
        entryPrice: entryPrice,
        exitPrice: exitPrice,
        notional: notional,
        grossPnl: gross,
        commission: commission,
        slippage: slippage,
        funding: funding,
        netPnl: net,
        mae: mae,
        mfe: mfe,
        oneWayFail: oneWay,
        note: note,
        entryTs: entryTs,
        exitTs: exitTs,
        sessionKey: sessionRaw || sessionKeyOf(tsForBucket),
        hour: kp ? kp.h : null,
        dow: kp ? ((kp.dow0 + 6) % 7) : null
      });
    }
    trades.sort(function (a, b) {
      var ta = a.exitTs !== null ? a.exitTs : (a.entryTs !== null ? a.entryTs : 0);
      var tb = b.exitTs !== null ? b.exitTs : (b.entryTs !== null ? b.entryTs : 0);
      return ta - tb || a.idx - b.idx;
    });
    return { trades: trades, rowsTotal: rows.length, skipped: skipped, headers: headers, warnings: warnings };
  }

  function parseTrades(text) { return deriveTrades(parseCsv(text)); }

  /* ─────────────────────────────────────────────────────────────
   * 4. 수익분석 계산
   * ───────────────────────────────────────────────────────────── */
  function orderedTrades(trades) {
    return (trades || []).slice().sort(function (a, b) {
      var ta = a.exitTs !== null && a.exitTs !== undefined ? a.exitTs : (a.entryTs !== null && a.entryTs !== undefined ? a.entryTs : 0);
      var tb = b.exitTs !== null && b.exitTs !== undefined ? b.exitTs : (b.entryTs !== null && b.entryTs !== undefined ? b.entryTs : 0);
      return ta - tb || (a.idx || 0) - (b.idx || 0);
    });
  }

  function drawdownOf(pnls, initialCapital) {
    var start = initialCapital && initialCapital > 0 ? initialCapital : 0;
    var equity = start, peak = start, maxDD = 0, maxDDPct = null;
    var curve = [];
    for (var i = 0; i < pnls.length; i++) {
      equity += pnls[i];
      if (equity > peak) peak = equity;
      var dd = peak - equity;
      if (dd > maxDD) maxDD = dd;
      var ddPct = peak > 0 ? (dd / peak) * 100 : null;
      if (ddPct !== null && (maxDDPct === null || ddPct > maxDDPct)) maxDDPct = ddPct;
      curve.push({ i: i, equity: equity, peak: peak, dd: dd, ddPct: ddPct });
    }
    return { curve: curve, maxDD: maxDD, maxDDPct: maxDDPct, start: start };
  }

  function streaks(pnls) {
    var maxW = 0, maxL = 0, curW = 0, curL = 0;
    for (var i = 0; i < pnls.length; i++) {
      var v = pnls[i];
      if (v > 0) { curW++; curL = 0; }
      else if (v < 0) { curL++; curW = 0; }
      else { curW = 0; curL = 0; }
      if (curW > maxW) maxW = curW;
      if (curL > maxL) maxL = curL;
    }
    return { maxConsecWins: maxW, maxConsecLosses: maxL };
  }

  function profitFactorOf(pnls) {
    var w = 0, l = 0;
    for (var i = 0; i < pnls.length; i++) { if (pnls[i] > 0) w += pnls[i]; else if (pnls[i] < 0) l += pnls[i]; }
    if (l === 0) return w > 0 ? Infinity : null;
    return w / Math.abs(l);
  }

  /* 날짜별 PnL(연속 달력일, 거래 없는 날 0) → 연환산 샤프/소르티노용 */
  function dailySeries(trades) {
    var byDay = {}, dates = [];
    for (var i = 0; i < trades.length; i++) {
      var t = trades[i];
      var ts = t.exitTs !== null && t.exitTs !== undefined ? t.exitTs : t.entryTs;
      if (ts === null || ts === undefined) continue;
      var p = kstParts(ts);
      var day = Math.floor(Date.UTC(p.y, p.mo - 1, p.d) / 86400000);
      if (byDay[day] === undefined) { byDay[day] = 0; dates.push(day); }
      byDay[day] += t.netPnl;
    }
    if (!dates.length) return null;
    dates.sort(function (a, b) { return a - b; });
    var first = dates[0], last = dates[dates.length - 1];
    var span = last - first + 1;
    if (span > 2000) span = 2000; /* 비정상적으로 긴 구간은 앞 2000일만 */
    var series = [];
    for (var d = first; d < first + span; d++) series.push(byDay[d] || 0);
    return { days: span, series: series, distinctDays: dates.length, firstDay: first, lastDay: last };
  }

  function sharpeSortino(trades) {
    var pnls = trades.map(function (t) { return t.netPnl; });
    var ds = dailySeries(trades);
    if (ds && ds.series.length >= 2) {
      var s = ds.series;
      var m = mean(s);
      var sd = stdev(s);
      var sharpe = sd && sd > 0 ? (m / sd) * Math.sqrt(252) : null;
      var ss = 0;
      for (var i = 0; i < s.length; i++) { var neg = Math.min(0, s[i]); ss += neg * neg; }
      var dd = Math.sqrt(ss / s.length);
      var sortino = dd > 0 ? (m / dd) * Math.sqrt(252) : null;
      return { sharpe: round(sharpe, 4), sortino: round(sortino, 4), basis: 'daily_annualized', days: ds.days };
    }
    var m2 = mean(pnls), sd2 = stdev(pnls);
    if (sd2 && sd2 > 0) {
      var ss2 = 0;
      for (var j = 0; j < pnls.length; j++) { var n2 = Math.min(0, pnls[j]); ss2 += n2 * n2; }
      var dd2 = Math.sqrt(ss2 / pnls.length);
      return {
        sharpe: round(m2 / sd2, 4),
        sortino: dd2 > 0 ? round(m2 / dd2, 4) : null,
        basis: 'per_trade', days: null
      };
    }
    return { sharpe: null, sortino: null, basis: 'none', days: null };
  }

  function histogramOf(values, bins) {
    bins = bins || 20;
    var a = values.filter(function (v) { return typeof v === 'number' && isFinite(v); });
    if (!a.length) return [];
    var min = Math.min.apply(null, a), max = Math.max.apply(null, a);
    if (min === max) return [{ lo: min, hi: max, count: a.length }];
    var step = (max - min) / bins;
    var out = [];
    for (var i = 0; i < bins; i++) out.push({ lo: min + step * i, hi: min + step * (i + 1), count: 0 });
    for (var j = 0; j < a.length; j++) {
      var idx = Math.floor((a[j] - min) / step);
      if (idx === bins) idx = bins - 1;
      out[idx].count++;
    }
    return out;
  }

  function heatmapsOf(trades) {
    var byHour = [], byDow = [], i;
    for (i = 0; i < 24; i++) byHour.push({ hour: i, pnl: 0, count: 0, wins: 0 });
    for (i = 0; i < 7; i++) byDow.push({ dow: i, label: DOW_LABELS[i], pnl: 0, count: 0, wins: 0 });
    var bySession = {};
    SESSION_KEYS.forEach(function (k) { bySession[k] = { key: k, label: SESSION_LABELS[k], short: SESSION_SHORT[k], pnl: 0, count: 0, wins: 0 }; });
    bySession.unknown = { key: 'unknown', label: SESSION_LABELS.unknown, short: SESSION_SHORT.unknown, pnl: 0, count: 0, wins: 0 };

    for (var j = 0; j < trades.length; j++) {
      var t = trades[j];
      if (t.hour !== null && t.hour !== undefined && t.hour >= 0 && t.hour < 24) {
        var h = byHour[t.hour]; h.pnl += t.netPnl; h.count++; if (t.netPnl > 0) h.wins++;
      }
      if (t.dow !== null && t.dow !== undefined && t.dow >= 0 && t.dow < 7) {
        var d = byDow[t.dow]; d.pnl += t.netPnl; d.count++; if (t.netPnl > 0) d.wins++;
      }
      var sk = SESSION_KEYS.indexOf(t.sessionKey) >= 0 ? t.sessionKey : 'unknown';
      var se = bySession[sk]; se.pnl += t.netPnl; se.count++; if (t.netPnl > 0) se.wins++;
    }
    var sessions = SESSION_KEYS.concat(['unknown']).map(function (k) {
      var o = bySession[k];
      return { key: o.key, label: o.label, short: o.short, pnl: o.pnl, count: o.count, wins: o.wins, winRate: o.count ? o.wins / o.count : null };
    });
    [byHour, byDow].forEach(function (arr) {
      arr.forEach(function (o) { o.winRate = o.count ? o.wins / o.count : null; });
    });
    return { hour: byHour, dow: byDow, session: sessions };
  }

  function rollingOf(pnls, window) {
    var w = window || 0;
    if (!(w >= 2) || pnls.length < w) return [];
    var out = [];
    for (var i = w - 1; i < pnls.length; i++) {
      var slice = pnls.slice(i - w + 1, i + 1);
      var wins = 0;
      for (var j = 0; j < slice.length; j++) if (slice[j] > 0) wins++;
      var m = mean(slice), sd = stdev(slice);
      out.push({
        i: i,
        winRate: wins / slice.length,
        sharpe: sd && sd > 0 ? m / sd : null,
        mean: m
      });
    }
    return out;
  }

  function computeAnalytics(trades, opts) {
    opts = opts || {};
    var list = orderedTrades(trades || []);
    var n = list.length;
    var initialCapital = numOrNull(opts.initialCapital);
    var pnls = list.map(function (t) { return t.netPnl; });
    var wins = list.filter(function (t) { return t.netPnl > 0; });
    var losses = list.filter(function (t) { return t.netPnl < 0; });
    var netPnl = sum(pnls);
    var winSum = sum(wins.map(function (t) { return t.netPnl; }));
    var lossSum = sum(losses.map(function (t) { return t.netPnl; }));
    var avgWin = wins.length ? winSum / wins.length : null;
    var avgLoss = losses.length ? lossSum / losses.length : null;
    var commission = sum(list.map(function (t) { return t.commission || 0; }));
    var slippage = sum(list.map(function (t) { return t.slippage || 0; }));
    var funding = sum(list.map(function (t) { return t.funding || 0; }));
    var totalCost = commission + slippage + funding;
    var grossPnl = sum(list.map(function (t) { return t.grossPnl !== null && t.grossPnl !== undefined ? t.grossPnl : (t.netPnl + (t.commission || 0) + (t.slippage || 0) + (t.funding || 0)); }));
    var dd = drawdownOf(pnls, initialCapital);
    var st = streaks(pnls);
    var ss = sharpeSortino(list);

    var firstTs = null, lastTs = null;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      var a = t.entryTs !== null && t.entryTs !== undefined ? t.entryTs : t.exitTs;
      var b = t.exitTs !== null && t.exitTs !== undefined ? t.exitTs : t.entryTs;
      if (a !== null && a !== undefined && (firstTs === null || a < firstTs)) firstTs = a;
      if (b !== null && b !== undefined && (lastTs === null || b > lastTs)) lastTs = b;
    }
    var spanDays = firstTs !== null && lastTs !== null ? Math.max(0, (lastTs - firstTs) / 86400000) : null;

    var calmar = null;
    if (initialCapital !== null && initialCapital > 0 && spanDays !== null && spanDays >= 1 && dd.maxDDPct && dd.maxDDPct > 0) {
      var annualReturnPct = (netPnl / initialCapital) * (365.25 / spanDays) * 100;
      calmar = round(annualReturnPct / dd.maxDDPct, 4);
    }
    var recoveryFactor = dd.maxDD > 0 ? round(netPnl / dd.maxDD, 4) : null;

    var totalReturnPct = initialCapital !== null && initialCapital > 0 ? round((netPnl / initialCapital) * 100, 4) : null;

    /* 보유 시간 */
    var holds = [];
    for (var h = 0; h < list.length; h++) {
      var tr = list[h];
      if (tr.entryTs !== null && tr.entryTs !== undefined && tr.exitTs !== null && tr.exitTs !== undefined && tr.exitTs >= tr.entryTs) {
        holds.push((tr.exitTs - tr.entryTs) / 1000);
      }
    }

    var maeMfe = [];
    for (var m = 0; m < list.length; m++) {
      var tm = list[m];
      if (tm.mae !== null && tm.mae !== undefined && tm.mfe !== null && tm.mfe !== undefined) {
        maeMfe.push({ idx: tm.idx, symbol: tm.symbol, mae: tm.mae, mfe: tm.mfe, netPnl: tm.netPnl, win: tm.netPnl > 0 });
      }
    }

    var oneWay = list.filter(function (t) { return t.oneWayFail === true; });

    var ordered = dd.curve.map(function (c, i) {
      var t = list[i];
      return {
        i: i, ts: t.exitTs !== null && t.exitTs !== undefined ? t.exitTs : t.entryTs,
        equity: c.equity, peak: c.peak, dd: c.dd, ddPct: c.ddPct, netPnl: t.netPnl
      };
    });

    return {
      count: n,
      wins: wins.length,
      losses: losses.length,
      winRate: n ? wins.length / n : null,
      netPnl: netPnl,
      grossPnl: grossPnl,
      totalCost: totalCost,
      commission: commission,
      slippage: slippage,
      funding: funding,
      profitFactor: profitFactorOf(pnls),
      expectancy: n ? netPnl / n : null,
      payoffRatio: avgWin !== null && avgLoss !== null && avgLoss !== 0 ? avgWin / Math.abs(avgLoss) : null,
      avgWin: avgWin,
      avgLoss: avgLoss,
      largestWin: wins.length ? Math.max.apply(null, wins.map(function (t) { return t.netPnl; })) : null,
      largestLoss: losses.length ? Math.min.apply(null, losses.map(function (t) { return t.netPnl; })) : null,
      sharpe: ss.sharpe,
      sortino: ss.sortino,
      sharpeBasis: ss.basis,
      calmar: calmar,
      recoveryFactor: recoveryFactor,
      maxDrawdown: dd.maxDD,
      maxDrawdownPct: dd.maxDDPct,
      maxConsecWins: st.maxConsecWins,
      maxConsecLosses: st.maxConsecLosses,
      avgHoldSec: holds.length ? sum(holds) / holds.length : null,
      totalReturnPct: totalReturnPct,
      initialCapital: initialCapital,
      spanDays: spanDays,
      firstTs: firstTs,
      lastTs: lastTs,
      equityCurve: ordered,
      histogram: histogramOf(pnls, 20),
      maeMfe: maeMfe,
      heatmap: heatmapsOf(list),
      rolling: rollingOf(pnls, numOrNull(opts.rollingWindow)),
      oneWayFailCount: oneWay.length,
      oneWayFailPnl: sum(oneWay.map(function (t) { return t.netPnl; }))
    };
  }

  function filterTrades(trades, opts) {
    opts = opts || {};
    var mode = opts.oneWay || 'all'; /* all | only | exclude */
    if (mode === 'only') return trades.filter(function (t) { return t.oneWayFail === true; });
    if (mode === 'exclude') return trades.filter(function (t) { return t.oneWayFail !== true; });
    return trades.slice();
  }

  /* ─────────────────────────────────────────────────────────────
   * 5. 시뮬레이터 계산
   * ───────────────────────────────────────────────────────────── */
  function requireParams(params, keys) {
    var missing = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (isBlank(params ? params[k] : undefined)) missing.push(k);
      else if (numOrNull(params[k]) === null) missing.push(k);
      else if (numOrNull(params[k]) < 0) missing.push(k);
    }
    return missing;
  }

  function quickSummary(pnls) {
    var n = pnls.length;
    var wins = 0, wsum = 0, lsum = 0;
    for (var i = 0; i < n; i++) { if (pnls[i] > 0) { wins++; wsum += pnls[i]; } else if (pnls[i] < 0) lsum += pnls[i]; }
    return {
      count: n,
      netPnl: sum(pnls),
      winRate: n ? wins / n : null,
      profitFactor: lsum === 0 ? (wsum > 0 ? Infinity : null) : wsum / Math.abs(lsum),
      maxDrawdown: drawdownOf(pnls, null).maxDD
    };
  }

  function simulateWithCosts(trades, params) {
    params = params || {};
    var req = requireParams(params, ['feeBp', 'slipBp', 'fundingBp']);
    if (req.length) return { ready: false, reason: '수수료·슬리피지·펀딩비(bp)를 직접 입력하세요.', missing: req };
    var feeBp = numOrNull(params.feeBp), slipBp = numOrNull(params.slipBp), fundingBp = numOrNull(params.fundingBp);
    var list = orderedTrades(trades || []);
    if (!list.length) return { ready: false, reason: '불러온 거래가 없습니다.', missing: [] };
    var rows = [], actualCurve = [], simCurve = [], actualPnls = [], simPnls = [];
    var ca = 0, cs = 0, missingNotional = 0;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      var gross = t.grossPnl !== null && t.grossPnl !== undefined ? t.grossPnl : (t.netPnl + (t.commission || 0) + (t.slippage || 0) + (t.funding || 0));
      var simCost;
      if (t.notional !== null && t.notional !== undefined && t.notional > 0) {
        simCost = t.notional * (feeBp + slipBp + fundingBp) / 10000;
      } else {
        missingNotional++;
        simCost = (t.commission || 0) + (t.slippage || 0) + (t.funding || 0);
      }
      var simNet = gross - simCost;
      ca += t.netPnl; cs += simNet;
      actualCurve.push(ca); simCurve.push(cs);
      actualPnls.push(t.netPnl); simPnls.push(simNet);
      rows.push({
        i: i, idx: t.idx, symbol: t.symbol, entryTs: t.entryTs, exitTs: t.exitTs,
        notional: t.notional, grossPnl: gross, actualNet: t.netPnl, simCost: simCost, simNet: simNet,
        usedRecordedCost: !(t.notional !== null && t.notional !== undefined && t.notional > 0)
      });
    }
    return {
      ready: true,
      params: { feeBp: feeBp, slipBp: slipBp, fundingBp: fundingBp },
      rows: rows,
      actualCurve: actualCurve,
      simCurve: simCurve,
      summary: { actual: quickSummary(actualPnls), simulated: quickSummary(simPnls) },
      missingNotional: missingNotional
    };
  }

  function walkForward(trades, opts) {
    opts = opts || {};
    var list = orderedTrades(trades || []);
    var n = list.length;
    if (n < 2) return { ready: false, reason: '워크포워드에는 거래가 2건 이상 필요합니다.' };
    var ratio = numOrNull(opts.splitRatio);
    if (isBlank(ratio) || ratio === null || !(ratio > 0 && ratio < 1)) {
      return { ready: false, reason: '분할 비율(안쪽/바깥쪽)을 선택하세요.', missing: ['splitRatio'] };
    }
    var cut = Math.max(1, Math.min(n - 1, Math.floor(n * ratio)));
    var inSample = list.slice(0, cut), oos = list.slice(cut);
    var a = computeAnalytics(inSample, {});
    var b = computeAnalytics(oos, {});
    return {
      ready: true,
      splitRatio: ratio,
      cut: cut,
      inSample: {
        count: a.count, netPnl: a.netPnl, winRate: a.winRate, profitFactor: a.profitFactor,
        payoffRatio: a.payoffRatio, maxDrawdown: a.maxDrawdown, sharpe: a.sharpe,
        fromTs: a.firstTs, toTs: a.lastTs
      },
      outOfSample: {
        count: b.count, netPnl: b.netPnl, winRate: b.winRate, profitFactor: b.profitFactor,
        payoffRatio: b.payoffRatio, maxDrawdown: b.maxDrawdown, sharpe: b.sharpe,
        fromTs: b.firstTs, toTs: b.lastTs
      }
    };
  }

  function monteCarlo(trades, opts) {
    opts = opts || {};
    var list = orderedTrades(trades || []);
    if (!list.length) return { ready: false, reason: '불러온 거래가 없습니다.' };
    var initialCapital = numOrNull(opts.initialCapital);
    if (initialCapital === null || initialCapital <= 0) {
      return { ready: false, reason: '초기 자본(원)을 직접 입력하세요.', missing: ['initialCapital'] };
    }
    var runs = opts.runs ? Math.floor(numOrNull(opts.runs) || 0) : 1000;
    if (!(runs >= 1)) runs = 1000;
    var seed = opts.seed !== undefined && opts.seed !== null ? (numOrNull(opts.seed) || 0) : 20261223;
    var ruinLevel = numOrNull(opts.ruinLevel);
    var pnls = list.map(function (t) { return t.netPnl; });
    var n = pnls.length;
    var rng = mulberry32(seed);
    var mdds = [], mddPcts = [], terminals = [], streaksL = [];
    var ruins = 0;
    var worstRun = null;
    for (var r = 0; r < runs; r++) {
      var arr = pnls.slice();
      for (var i = n - 1; i > 0; i--) {
        var j = Math.floor(rng() * (i + 1));
        var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      }
      var eq = initialCapital, peak = initialCapital, mdd = 0, mddPct = 0;
      var curL = 0, maxL = 0, ruined = false;
      for (var k = 0; k < n; k++) {
        eq += arr[k];
        if (arr[k] < 0) { curL++; if (curL > maxL) maxL = curL; } else curL = 0;
        if (eq > peak) peak = eq;
        var dd = peak - eq;
        if (dd > mdd) mdd = dd;
        if (peak > 0) { var dp = (dd / peak) * 100; if (dp > mddPct) mddPct = dp; }
        if (ruinLevel !== null && eq <= ruinLevel) ruined = true;
      }
      mdds.push(mdd); mddPcts.push(mddPct); terminals.push(eq - initialCapital); streaksL.push(maxL);
      if (ruined) ruins++;
      if (!worstRun || mdd > worstRun.mdd) worstRun = { run: r + 1, mdd: mdd, mddPct: mddPct, terminal: eq - initialCapital };
    }
    var sm = mdds.slice().sort(function (a, b) { return a - b; });
    var sp = mddPcts.slice().sort(function (a, b) { return a - b; });
    var st = terminals.slice().sort(function (a, b) { return a - b; });
    var sl = streaksL.slice().sort(function (a, b) { return a - b; });
    return {
      ready: true,
      runs: runs,
      seed: seed,
      initialCapital: initialCapital,
      ruinLevel: ruinLevel,
      terminal: {
        min: st[0], p05: quantile(st, 0.05), p50: quantile(st, 0.5), p95: quantile(st, 0.95), max: st[st.length - 1],
        mean: sum(st) / st.length
      },
      mdd: {
        median: quantile(sm, 0.5),
        worstMdd95: quantile(sm, 0.95),
        worstMdd99: quantile(sm, 0.99),
        max: sm[sm.length - 1]
      },
      mddPct: {
        median: quantile(sp, 0.5),
        worstMddPct95: quantile(sp, 0.95),
        worstMddPct99: quantile(sp, 0.99),
        max: sp[sp.length - 1]
      },
      ruinProbability: ruinLevel !== null ? ruins / runs : null,
      ruinRuns: ruinLevel !== null ? ruins : null,
      streakLoss: { median: quantile(sl, 0.5), p95: quantile(sl, 0.95), p99: quantile(sl, 0.99), max: sl[sl.length - 1] },
      worstRun: worstRun
    };
  }

  var SENSITIVITY_MULTIPLIERS = [0.5, 1, 1.5, 2, 3];

  function sensitivityGrid(trades, opts) {
    opts = opts || {};
    var req = requireParams(opts, ['feeBp', 'slipBp']);
    if (req.length) return { ready: false, reason: '기준 수수료·슬리피지(bp)를 직접 입력하세요.', missing: req };
    var list = orderedTrades(trades || []).filter(function (t) {
      return t.notional !== null && t.notional !== undefined && t.notional > 0 && t.grossPnl !== null && t.grossPnl !== undefined;
    });
    if (!list.length) return { ready: false, reason: '명목금액이 있는 거래가 없어 민감도를 계산할 수 없습니다.' };
    var feeBp = numOrNull(opts.feeBp), slipBp = numOrNull(opts.slipBp), fundingBp = numOrNull(opts.fundingBp) || 0;
    var mults = opts.multipliers || SENSITIVITY_MULTIPLIERS;
    var cells = [];
    var maxAbs = 0;
    for (var fi = 0; fi < mults.length; fi++) {
      var row = [];
      for (var si = 0; si < mults.length; si++) {
        var f = feeBp * mults[fi], s = slipBp * mults[si];
        var pnls = list.map(function (t) { return t.grossPnl - t.notional * (f + s + fundingBp) / 10000; });
        var net = sum(pnls);
        var q = quickSummary(pnls);
        if (Math.abs(net) > maxAbs) maxAbs = Math.abs(net);
        row.push({ feeMult: mults[fi], slipMult: mults[si], feeBp: f, slipBp: s, netPnl: net, winRate: q.winRate, profitFactor: q.profitFactor });
      }
      cells.push(row);
    }
    return {
      ready: true, feeBp: feeBp, slipBp: slipBp, fundingBp: fundingBp,
      multipliers: mults.slice(), cells: cells, maxAbs: maxAbs, usedTrades: list.length,
      skippedTrades: orderedTrades(trades || []).length - list.length
    };
  }

  function stressTest(trades, opts) {
    opts = opts || {};
    var req = requireParams(opts, ['feeBp', 'slipBp', 'fundingBp']);
    if (req.length) return { ready: false, reason: '수수료·슬리피지·펀딩비(bp)를 직접 입력하세요.', missing: req };
    var list = orderedTrades(trades || []);
    if (!list.length) return { ready: false, reason: '불러온 거래가 없습니다.' };
    var feeBp = numOrNull(opts.feeBp), slipBp = numOrNull(opts.slipBp), fundingBp = numOrNull(opts.fundingBp);
    var fm = numOrNull(opts.feeMult); if (fm === null) fm = 1;
    var sm = numOrNull(opts.slipMult); if (sm === null) sm = 1;
    var um = numOrNull(opts.fundMult); if (um === null) um = 1;
    var initialCapital = numOrNull(opts.initialCapital);
    function run(mF, mS, mU) {
      return list.map(function (t) {
        var gross = t.grossPnl !== null && t.grossPnl !== undefined ? t.grossPnl : (t.netPnl + (t.commission || 0) + (t.slippage || 0) + (t.funding || 0));
        var cost = (t.notional !== null && t.notional !== undefined && t.notional > 0)
          ? t.notional * (feeBp * mF + slipBp * mS + fundingBp * mU) / 10000
          : ((t.commission || 0) + (t.slippage || 0) + (t.funding || 0));
        return gross - cost;
      });
    }
    var base = run(1, 1, 1), stressed = run(fm, sm, um);
    var dd = drawdownOf(stressed, initialCapital);
    var baseDd = drawdownOf(base, initialCapital);
    return {
      ready: true,
      mults: { feeMult: fm, slipMult: sm, fundMult: um },
      baseNetPnl: sum(base),
      stressedNetPnl: sum(stressed),
      delta: sum(stressed) - sum(base),
      baseMaxDrawdown: baseDd.maxDD,
      stressedMaxDrawdown: dd.maxDD,
      stressedMaxDrawdownPct: dd.maxDDPct,
      stressedSummary: quickSummary(stressed),
      stressedCurve: dd.curve.map(function (c) { return c.equity; }),
      baseCurve: baseDd.curve.map(function (c) { return c.equity; })
    };
  }

  /* ─────────────────────────────────────────────────────────────
   * 6. 샘플(가상 예시) — 버튼을 눌렀을 때만 쓰는 가상 데이터
   * ───────────────────────────────────────────────────────────── */
  var SAMPLE_VALUES = { initialCapital: 10000000, feeBp: 3, slipBp: 2, fundingBp: 0.5 };
  var SAMPLE_HEADERS = ['entry_ts_kst', 'exit_ts_kst', 'symbol', 'side', 'qty', 'entry_price', 'exit_price',
    'gross_pnl', 'commission', 'slippage', 'funding', 'net_pnl', 'mae', 'mfe', 'one_way_fail', 'note'];

  function buildSampleCsv() {
    var rng = mulberry32(20261222);
    var symbols = [
      { code: '005930', px: 73400 }, { code: '000660', px: 192000 }, { code: '005380', px: 241000 },
      { code: '035420', px: 185000 }, { code: '000270', px: 102000 }
    ];
    var rows = [], idx = 0;
    var start = Date.UTC(2026, 10, 2, 0, 0, 0); /* 2026-11-02 00:00 UTC */
    for (var day = 0; day < 15; day++) {
      var d = new Date(start + day * 86400000);
      var dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      var perDay = 3 + Math.floor(rng() * 3);
      for (var k = 0; k < perDay; k++) {
        idx++;
        var sym = symbols[Math.floor(rng() * symbols.length)];
        var side = rng() < 0.5 ? 'LONG' : 'SHORT';
        var qty = 10 * (1 + Math.floor(rng() * 3));
        var entryPrice = Math.round(sym.px * (0.97 + rng() * 0.06));
        var moveBp = (rng() - 0.45) * 90; /* 대략 -40 ~ +50 bp */
        var exitPrice = Math.round(entryPrice * (1 + (side === 'LONG' ? 1 : -1) * moveBp / 10000));
        var gross = (exitPrice - entryPrice) * qty * (side === 'SHORT' ? -1 : 1);
        var notional = entryPrice * qty;
        var commission = Math.round(notional * 0.0003);
        var slippage = Math.round(notional * 0.0002);
        var funding = Math.round(notional * 0.00005);
        var net = gross - commission - slippage - funding;
        var hh = 9 + Math.floor(rng() * 7);
        var mm = Math.floor(rng() * 60);
        var holdMin = 5 + Math.floor(rng() * 90);
        var eMs = Date.UTC(2026, 10, 2 + day, hh - 9, mm, 0);
        var xMs = eMs + holdMin * 60000;
        var mae = -Math.round(Math.abs(gross) * (0.3 + rng() * 1.6) + 1000);
        var mfe = Math.round(Math.abs(gross) * (0.2 + rng() * 1.8) + 1000);
        var oneWay = rng() < 0.08 ? '1' : '0';
        rows.push({
          entry_ts_kst: fmtKstDateTime(eMs), exit_ts_kst: fmtKstDateTime(xMs), symbol: sym.code,
          side: side, qty: qty, entry_price: entryPrice, exit_price: exitPrice,
          gross_pnl: Math.round(gross), commission: commission, slippage: slippage, funding: funding,
          net_pnl: Math.round(net), mae: mae, mfe: mfe, one_way_fail: oneWay,
          note: oneWay === '1' ? '가상 예시 · 원웨이 실패' : '가상 예시'
        });
      }
    }
    return toCsvText(SAMPLE_HEADERS, rows);
  }

  function buildTemplateCsv() {
    return SAMPLE_HEADERS.join(',') + '\n' +
      '2026-01-05 09:05:00,2026-01-05 09:35:00,SYMBOL,LONG,1,0,0,0,0,0,0,0,0,0,0,메모\n';
  }

  /* ─────────────────────────────────────────────────────────────
   * 7. 운용보드(monitor.js) 장부 체결 → 수익분석 거래
   *    장부 키: clickquant.paper.account.v2.input.<기관>.<시장>
   *    orders[]: {id, time:'HH:MM:SS', symbol, side:'매수'|'매도', type,
   *               qty, price, fill: 체결가|null, state}  (최신순 저장)
   *    fill 이 있는 주문만 체결로 본다. 매수→매도를 평균단가로 짝지어
   *    실현 거래로 만들고(운용보드 실현손익과 같은 방식), 아직 안 판
   *    보유분은 손익에 넣지 않고 보유 건수·수량으로만 돌려준다.
   *    수수료는 운용보드 장부 기준 0이다.
   *    시장별 가격 단위·승수는 monitor.js markets 규격을 따른다:
   *      국내주식·KRW 현물: 원, 승수 1
   *      국내선물옵션: 가격 ×100 저장, 승수 1,000원
   *      해외주식: 센트 저장(달러), 승수 1
   *      해외선물: 센트 저장(달러), 승수 5
   *    여러 기관·시장은 같은 통화 단위(원/달러)끼리 합친다. 원과 달러가
   *    섞이면 환산 기준이 없으므로 실현 거래가 많은 단위만 쓰고(동률이면
   *    원), 제외한 쪽은 excluded 로 돌려줘 화면에 표시할 수 있게 한다.
   * ───────────────────────────────────────────────────────────── */
  var LEDGER_KEY_PREFIX = 'clickquant.paper.account.v2.input.';
  var LEDGER_MARKETS = {
    '국내주식': { unit: '원', point: 1, priceScale: 1 },
    '국내선물옵션': { unit: '원', point: 1000, priceScale: 100 },
    '해외주식': { unit: '달러', point: 1, priceScale: 100 },
    '해외선물': { unit: '달러', point: 5, priceScale: 100 },
    'KRW 현물': { unit: '원', point: 1, priceScale: 1 }
  };

  function parseLedgerKey(key) {
    var s = String(key == null ? '' : key);
    if (s.indexOf(LEDGER_KEY_PREFIX) !== 0) return null;
    var rest = s.slice(LEDGER_KEY_PREFIX.length);
    var dot = rest.lastIndexOf('.');
    if (dot <= 0 || dot === rest.length - 1) return null;
    return { venue: rest.slice(0, dot), market: rest.slice(dot + 1) };
  }

  /* 장부 시각은 'HH:MM:SS'만 있다. 날짜는 호출자가 준 dateMs(KST 자정
   * epoch ms)에 붙인다. dateMs 가 없거나 시각이 깨졌으면 null. */
  function ledgerTimeMs(time, dateMs) {
    if (dateMs === null || dateMs === undefined || !isFinite(dateMs)) return null;
    var m = String(time == null ? '' : time).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    var h = +m[1], mi = +m[2], se = m[3] ? +m[3] : 0;
    if (h > 23 || mi > 59 || se > 59) return null;
    return dateMs + ((h * 60 + mi) * 60 + se) * 1000;
  }

  function ledgerToTrades(books, opts) {
    opts = opts || {};
    var dateMs = numOrNull(opts.dateMs);
    var positions = {};   /* 기관|시장|종목 → {qty, costFill, tsWeighted, tsQty} */
    var allTrades = [];
    var sources = [];
    var fillByUnit = { '원': 0, '달러': 0 };
    var totalFillCount = 0;
    var skipped = 0;
    var unmatchedSellQty = 0;

    (books || []).forEach(function (book) {
      if (!book || !Array.isArray(book.orders)) return;
      var venue = String(book.venue || '').trim();
      var market = String(book.market || '').trim();
      var spec = LEDGER_MARKETS[market];
      var fills = [];
      book.orders.forEach(function (o, i) {
        if (!o || o.fill === null || o.fill === undefined) return; /* 미체결·취소·정정 */
        var fill = numOrNull(o.fill);
        var qty = numOrNull(o.qty);
        var symbol = String(o.symbol || '').trim();
        if (!spec || fill === null || !(fill > 0) || qty === null || !(qty > 0) ||
            (o.side !== '매수' && o.side !== '매도') || !symbol) { skipped++; return; }
        fills.push({ o: o, i: i, fill: fill, qty: qty, symbol: symbol });
      });
      if (!fills.length) return;
      /* 시간순: id(seq)가 있으면 id 오름차순, 없으면 저장 역순(최신순 저장) */
      fills.sort(function (a, b) {
        var ai = numOrNull(a.o.id), bi = numOrNull(b.o.id);
        if (ai !== null && bi !== null && ai !== bi) return ai - bi;
        return b.i - a.i;
      });
      var src = { venue: venue, market: market, unit: spec.unit, fillCount: fills.length, tradeCount: 0 };
      sources.push(src);
      totalFillCount += fills.length;
      fillByUnit[spec.unit] += fills.length;

      fills.forEach(function (f) {
        var key = venue + '|' + market + '|' + f.symbol;
        var ts = ledgerTimeMs(f.o.time, dateMs);
        if (f.o.side === '매수') {
          var pos = positions[key] || (positions[key] = { qty: 0, costFill: 0, tsWeighted: 0, tsQty: 0, unit: spec.unit, venue: venue, market: market, symbol: f.symbol });
          pos.qty += f.qty;
          pos.costFill += f.fill * f.qty;
          if (ts !== null) { pos.tsWeighted += ts * f.qty; pos.tsQty += f.qty; }
          return;
        }
        var open = positions[key];
        if (!open || !(open.qty > 0)) { unmatchedSellQty += f.qty; return; }
        var sellQty = Math.min(f.qty, open.qty);
        if (f.qty > sellQty) unmatchedSellQty += f.qty - sellQty;
        var avgBuyFill = open.costFill / open.qty;
        var pnlLedger = (f.fill - avgBuyFill) * spec.point * sellQty;
        var pnl = spec.unit === '달러' ? round(pnlLedger / 100, 2) : round(pnlLedger, 0);
        var entryPrice = round(avgBuyFill / spec.priceScale, 4);
        var exitPrice = round(f.fill / spec.priceScale, 4);
        var entryTs = open.tsQty > 0 ? Math.round(open.tsWeighted / open.tsQty) : null;
        var kp = entryTs !== null ? kstParts(entryTs) : null;
        allTrades.push({
          idx: allTrades.length + 1,
          symbol: f.symbol,
          side: 'LONG',
          qty: sellQty,
          entryPrice: entryPrice,
          exitPrice: exitPrice,
          notional: round(entryPrice * sellQty * spec.point, 2),
          grossPnl: pnl,
          commission: 0,
          slippage: 0,
          funding: 0,
          netPnl: pnl,
          mae: null,
          mfe: null,
          oneWayFail: false,
          note: venue + ' · ' + market,
          entryTs: entryTs,
          exitTs: ts,
          sessionKey: sessionKeyOf(entryTs),
          hour: kp ? kp.h : null,
          dow: kp ? ((kp.dow0 + 6) % 7) : null,
          venue: venue,
          market: market,
          unit: spec.unit
        });
        src.tradeCount++;
        var remainRatio = (open.qty - sellQty) / open.qty;
        open.costFill -= avgBuyFill * sellQty;
        open.tsWeighted *= remainRatio;
        open.tsQty *= remainRatio;
        open.qty -= sellQty;
        if (!(open.qty > 0)) delete positions[key];
      });
    });

    /* 통화 단위 선택: 실현 거래 많은 쪽, 동률이면 원. 실현 거래가 없으면 체결 많은 쪽. */
    var tradesByUnit = { '원': 0, '달러': 0 };
    allTrades.forEach(function (t) { tradesByUnit[t.unit]++; });
    var unit;
    if (tradesByUnit['원'] || tradesByUnit['달러']) {
      unit = tradesByUnit['달러'] > tradesByUnit['원'] ? '달러' : '원';
    } else {
      unit = fillByUnit['달러'] > fillByUnit['원'] ? '달러' : '원';
    }
    var otherUnit = unit === '원' ? '달러' : '원';
    var trades = allTrades.filter(function (t) { return t.unit === unit; });
    trades.sort(function (a, b) {
      var ta = a.exitTs !== null ? a.exitTs : (a.entryTs !== null ? a.entryTs : 0);
      var tb = b.exitTs !== null ? b.exitTs : (b.entryTs !== null ? b.entryTs : 0);
      return ta - tb || a.idx - b.idx;
    });
    trades.forEach(function (t, i) { t.idx = i + 1; });

    var openCount = 0, openQty = 0, openExcludedCount = 0;
    Object.keys(positions).forEach(function (k) {
      var p = positions[k];
      if (!(p.qty > 0)) return;
      if (p.unit === unit) { openCount++; openQty += p.qty; }
      else openExcludedCount++;
    });

    var includedSources = sources.filter(function (s) { return s.unit === unit; });
    var excludedSources = sources.filter(function (s) { return s.unit !== unit; });
    return {
      trades: trades,
      unit: unit,
      fillCount: fillByUnit[unit],
      totalFillCount: totalFillCount,
      tradeCount: trades.length,
      openCount: openCount,
      openQty: openQty,
      unmatchedSellQty: unmatchedSellQty,
      skipped: skipped,
      sources: includedSources,
      excluded: excludedSources.length ? {
        unit: otherUnit,
        fillCount: fillByUnit[otherUnit],
        tradeCount: tradesByUnit[otherUnit],
        openCount: openExcludedCount,
        sources: excludedSources
      } : null
    };
  }

  return {
    VERSION: VERSION,
    BLANK: BLANK,
    DOW_LABELS: DOW_LABELS,
    SESSION_KEYS: SESSION_KEYS,
    SESSION_LABELS: SESSION_LABELS,
    SESSION_SHORT: SESSION_SHORT,
    SAMPLE_VALUES: SAMPLE_VALUES,
    SAMPLE_HEADERS: SAMPLE_HEADERS,
    isBlank: isBlank,
    parseNumberInput: parseNumberInput,
    numOrNull: numOrNull,
    sum: sum,
    mean: mean,
    stdev: stdev,
    quantile: quantile,
    round: round,
    mulberry32: mulberry32,
    parseCsv: parseCsv,
    toCsvText: toCsvText,
    parseKstTimestamp: parseKstTimestamp,
    kstParts: kstParts,
    fmtKstDateTime: fmtKstDateTime,
    sessionKeyOf: sessionKeyOf,
    parseTrades: parseTrades,
    deriveTrades: deriveTrades,
    filterTrades: filterTrades,
    computeAnalytics: computeAnalytics,
    simulateWithCosts: simulateWithCosts,
    walkForward: walkForward,
    monteCarlo: monteCarlo,
    sensitivityGrid: sensitivityGrid,
    stressTest: stressTest,
    buildSampleCsv: buildSampleCsv,
    buildTemplateCsv: buildTemplateCsv,
    LEDGER_KEY_PREFIX: LEDGER_KEY_PREFIX,
    LEDGER_MARKETS: LEDGER_MARKETS,
    parseLedgerKey: parseLedgerKey,
    ledgerToTrades: ledgerToTrades,
    SENSITIVITY_MULTIPLIERS: SENSITIVITY_MULTIPLIERS
  };
});
