import { isDaily } from "./chart2.js";
import { labelOf } from "./indicators.js";
import { candles, chart } from "./main-chart.js";
import { $, LW, css } from "../core/dom.js";
import { el, fmt } from "../core/format.js";
import { store } from "../core/storage.js";
import { MINUTES } from "../live.js";
import { renderAutoLines } from "../panels/lines-list.js";
import { lines } from "../panels/research.js";
import { heldOf } from "../side/holdings.js";
import { on, state } from "../state.js";

// ── 자동으로 그은 선 (지지/저항 · 추세선 후보 · 채널) ──
// 가독성 원칙: 가격축 라벨은 현재가 + 가장 가까운 지지/저항 1개씩 + 평단 + 지금 고른 선만.
// 나머지 선은 라벨 없이 얇고 흐리게. 이름은 범례·오른쪽 목록에서.
// (별점 신뢰도는 뺐다: 백테스트에서 별이 많은 선이 더 잘 지켜지지 않았음 — research/results/summary.md)
export const faded = (hex, strong) => hex + (strong ? "" : "8c");

export const kindColor = (k) => css(k === "support" ? "--support" : "--resistance");

// 추세선은 수평선과 색을 달리한다 (상승 추세선과 지지선이 같은 청록이라 구분이 안 됐다): 저점선 = 연두, 고점선 = 분홍
export const trendColor = (k) => css(k === "support" ? "--trend-support" : "--trend-resistance");

export const CHANNEL_COLOR = "#74c0fc";

export const itemColor = (it) => (it.group === "channel" ? CHANNEL_COLOR : it.group === "trend" ? trendColor(it.kind) : kindColor(it.kind));

export const PATTERN_COLOR = "#ffd43b";


// 화면에 그릴 수 있는 자동 선 전체 목록. visible 기본값: 각 레이어의 1등만
export function autoItems() {
  const d = state.data;
  if (!d) return [];
  const items = [];
  const count = state.layers.levels?.count ?? 1;
  for (const kind of ["resistance", "support"]) {
    d.levels[kind].forEach((lv, i) => items.push({
      id: `lv-${kind}-${lv.price}`, group: "level", layer: "levels", kind, rank: i + 1,
      name: kind === "support" ? "지지선" : "저항선", why: lv.why, now: lv.price, price: lv.price,
      touch_points: lv.touch_points, defaultVisible: i < count, nearest: i === 0, atPrice: lv.at_price,
    }));
  }
  for (const kind of ["resistance", "support"]) {
    (d.trend_candidates?.[kind] || []).forEach((tl) => items.push({
      id: tl.id, group: "trend", layer: "trend", kind, rank: tl.rank, name: tl.label, why: tl.why,
      now: tl.price, points: tl.points, touch_points: tl.touch_points, defaultVisible: tl.rank === 1,
      tentative: tl.tentative, log: tl.log,
    }));
  }
  // 최근에 깨진 추세선: 말없이 사라지지 않게 흐리게 남긴다 (알림·신호·내 규칙에는 안 쓰인다)
  for (const tl of d.broken_trendlines || []) items.push({
    id: tl.id, group: "trend", layer: "trend", kind: tl.kind, rank: 1, name: tl.label, why: tl.why,
    now: tl.price, points: tl.points, touch_points: tl.touch_points, defaultVisible: true, broken: true, reclaimed: tl.reclaimed,
  });
  if (d.channel) {
    const ch = d.channel;
    const side = ch.other_kind === "resistance" ? "천장" : "바닥";
    items.push({
      id: "channel", group: "channel", layer: "channel", kind: ch.base_kind, rank: 1, name: ch.label,
      why: `${ch.why}. 지금 채널 안 ${ch.position_pct.toFixed(0)}% 위치 (0%=바닥, 100%=천장)`
        + (ch.other_far ? `. ${side}(${fmt(ch.other_price)})은 현재가에서 ${Math.abs(ch.other_distance_pct).toFixed(0)}% 떨어져 있어서 이 줄을 골랐을 때만 그려요` : ""),
      now: ch.base_kind === "support" ? ch.lower : ch.upper, channel: ch, touch_points: ch.touch_points, defaultVisible: true,
    });
  }
  return items;
}


export const isVisible = (it) => on(it.layer) && (state.vis[it.id] ?? it.defaultVisible);


export const FIB_COLOR = "#fab005";

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];


// 최근 bars 봉에서 고점·저점과 그 사이 되돌림 가격. key = 축에 라벨을 붙일 주요 선 (38.2·50·61.8%)
// mode: up = 상승분 되돌림 (최고가와 그 전 최저가, 고점에서 아래로) / down = 하락분 회복 (최저가와 그 전 최고가, 저점에서 위로)
//       auto = 최고가·최저가 중 나중에 나온 쪽으로. 서버 analysis.fib_levels 와 같은 규칙
export const FIB_MODES = { auto: "자동", up: "상승분 되돌림", down: "하락분 회복" };

export function fibLevels(cs, bars, mode = "auto") {
  const n = cs.length;
  if (n < 10) return null;
  let start = Math.max(0, n - bars), hi = start, lo = start;
  for (let i = start; i < n; i++) { if (cs[i].high > cs[hi].high) hi = i; if (cs[i].low < cs[lo].low) lo = i; }
  if (mode === "auto") mode = lo < hi ? "up" : "down";
  const last = cs[n - 1].close;
  const minLow = (a, b) => { let k = a; for (let i = a; i <= b; i++) if (cs[i].low < cs[k].low) k = i; return k; };
  const maxHigh = (a, b) => { let k = a; for (let i = a; i <= b; i++) if (cs[i].high > cs[k].high) k = i; return k; };
  // 기준 저점(고점)이 이미 깨졌으면(되돌림 100% 넘음) 그 파동은 의미가 없다 → 20봉씩 앞으로 넓혀 더 큰 파동으로
  let extended = false;
  // 넓힐 땐 현재가 아래 저점을 찾은 뒤에도, 20봉 더 넓혀 더 낮은 저점이 안 나올 때까지 간다 (그 상승이 시작된 바닥까지)
  if (mode === "up") {
    lo = minLow(start, hi);
    while (cs[lo].low > last && start > 0) { start = Math.max(0, start - 20); lo = minLow(start, hi); extended = true; }
    while (extended && start > 0 && cs[minLow(Math.max(0, start - 20), hi)].low < cs[lo].low) { start = Math.max(0, start - 20); lo = minLow(start, hi); }
  } else {
    hi = maxHigh(start, lo);
    while (cs[hi].high < last && start > 0) { start = Math.max(0, start - 20); hi = maxHigh(start, lo); extended = true; }
    while (extended && start > 0 && cs[maxHigh(Math.max(0, start - 20), lo)].high > cs[hi].high) { start = Math.max(0, start - 20); hi = maxHigh(start, lo); }
  }
  return fibFrom({ time: cs[lo].time, price: cs[lo].low }, { time: cs[hi].time, price: cs[hi].high }, mode === "up", last, extended);
}


// 저점·고점 두 점으로 되돌림 선. up = 저점이 먼저(오른 뒤 되돌림, 고점에서 아래로) / 아니면 저점에서 위로
export function fibFrom(low, high, up, last, extended = false) {
  const H = high.price, L = low.price;
  if (!(H > L) || low.time === high.time) return null;    // 그 방향 파동이 없다 (최저가가 기간 맨 앞 등)
  const levels = FIB_RATIOS.map((r) => ({
    r, price: up ? H - (H - L) * r : L + (H - L) * r,
    label: `${(r * 100).toFixed(r === 0.236 || r === 0.382 || r === 0.618 || r === 0.786 ? 1 : 0)}%`,
    key: r === 0.382 || r === 0.5 || r === 0.618,
  }));
  const nowPct = ((up ? H - last : last - L) / (H - L)) * 100;
  return { up, mode: up ? "up" : "down", nowPct, extended, high, low, levels };
}


// 직접 그린 피보나치 (종목마다 브라우저에 기억, 일봉 날짜 기준): { 종목: { a: {time, price}, b: {time, price} } }
export const fibManualAll = () => store.load("stocking.fibManual", {});

export const fibManualOf = (symbol) => fibManualAll()[symbol] || null;

export function setFibManual(symbol, pts) {
  const all = fibManualAll();
  if (pts) all[symbol] = pts; else delete all[symbol];
  store.save("stocking.fibManual", all);
}

// 지금 그릴 피보나치: 직접 그린 게 있으면(일봉) 그것, 아니면 자동
export function currentFib() {
  const d = state.data;
  if (!d || !on("fib")) return null;
  const m = isDaily() && fibManualOf(d.symbol);
  if (m) {
    const [low, high] = m.a.price < m.b.price ? [m.a, m.b] : [m.b, m.a];
    return { ...fibFrom(low, high, low.time < high.time, d.candles.at(-1).close), manual: true };
  }
  return fibLevels(d.candles, state.layers.fib.bars, state.layers.fib.mode);
}


// 지금 위치를 말로: '상승분의 98% 되돌림 (78.6% 아래)' — 어느 두 선 사이인지까지
export function fibWhere(f) {
  const p = f.nowPct ?? f.now_pct;
  const word = (f.up ?? f.mode === "up") ? "상승분의" : "하락분의";
  const verb = (f.up ?? f.mode === "up") ? "되돌림" : "회복";
  const marks = [0, 23.6, 38.2, 50, 61.8, 78.6, 100];
  const below = marks.filter((m) => m <= p).at(-1), above = marks.find((m) => m > p);
  const band = p < 0 ? "0% 밖" : above == null ? "100% 넘음" : `${below}~${above}% 사이`;
  return `${word} ${p.toFixed(0)}% ${verb} (${band})`;
}


export function renderLevels() {
  state.priceLines.forEach((l) => candles.removePriceLine(l));
  state.priceLines = [];
  if (!state.data) return;
  for (const it of autoItems().filter((x) => x.group === "level" && isVisible(x))) {
    const focused = state.focus === it.id;
    const label = focused || it.nearest;
    state.priceLines.push(candles.createPriceLine({
      price: it.price,
      // 반투명: 현재가·캔들이 선 위에서 또렷하게 보이도록 (가장 가까운 선 ~65%, 나머지 ~35%, 고른 선만 불투명)
      color: kindColor(it.kind) + (focused ? "" : it.nearest ? "a6" : "59"),
      lineWidth: focused ? 4 : it.nearest ? 3 : 1,
      lineStyle: focused || it.nearest ? LW.LineStyle.Solid : LW.LineStyle.Dashed,
      axisLabelVisible: label,
      axisLabelColor: kindColor(it.kind),          // 가격 라벨은 진하게 그대로
      axisLabelTextColor: "#111",
      title: label ? (it.kind === "support" ? "지지" : "저항") : "",
    }));
  }
  // 피보나치 되돌림: 최근 N봉의 고점·저점 사이. 저점이 먼저면(오른 뒤) 고점에서 아래로, 고점이 먼저면(내린 뒤) 저점에서 위로 잰다
  const fib = currentFib();
  // 라벨: 주요 선(38.2·50·61.8%)과 구간의 시작·끝(0%·100% = 그 파동의 저점·고점). 시작선이 다른 선에 묻혀 헷갈리지 않게
  if (fib?.levels) for (const lv of fib.levels) {
    const edge = lv.r === 0 || lv.r === 1;
    const edgeWord = edge ? ((lv.r === 0) === fib.up ? "고점" : "저점") : "";   // 상승분 되돌림은 0% = 고점, 하락분 회복은 0% = 저점
    state.priceLines.push(candles.createPriceLine({
      price: lv.price, color: FIB_COLOR + (lv.key || edge ? "cc" : "66"), lineWidth: 1,
      lineStyle: edge ? LW.LineStyle.Solid : LW.LineStyle.Dotted,
      axisLabelVisible: lv.key || edge, axisLabelColor: FIB_COLOR, axisLabelTextColor: "#111",
      title: lv.key ? `피보 ${lv.label}` : edge ? `피보 ${lv.label} ${edgeWord}` : "",
    }));
  }
  // 52주(또는 보고 있는 기간) 최고·최저: 회색 점선
  const ex = state.data.extremes;
  if (ex && on("extremes")) for (const [side, word] of [["high", "최고"], ["low", "최저"]]) state.priceLines.push(candles.createPriceLine({
    price: ex[side].price, color: "#adb5bd", lineWidth: 1, lineStyle: LW.LineStyle.LargeDashed, axisLabelVisible: true,
    title: `${ex.label} ${word}`,
  }));
  // 보유 중이면 내 평단
  const held = heldOf(state.data.symbol);
  if (held && on("avg")) state.priceLines.push(candles.createPriceLine({
    // 흰색 점선 (라이트 모드에선 글자색을 따라 검정 계열 → 배경에 묻히지 않게)
    price: held.avg_price, color: css("--text"), lineWidth: 2, lineStyle: LW.LineStyle.Dashed, axisLabelVisible: true,
    title: `내 평단 ${held.pl_rate >= 0 ? "+" : ""}${held.pl_rate.toFixed(1)}%`,
  }));
  // 내가 그은 수평선
  if (on("drawings")) state.drawings.filter((d) => d.type === "horizontal").forEach((d) => state.priceLines.push(candles.createPriceLine({
    price: d.p1.price, color: css("--accent"), lineWidth: 2, lineStyle: LW.LineStyle.Solid, axisLabelVisible: true, title: "내 선",
  })));
}


// ── 추세선 (자동 + 내가 그은 것) ──
// 내가 그은 선 → [{ label, points, now }]. 채널은 기준선 + 평행선 두 줄. (서버 analysis.drawing_values 와 같은 계산)
export function drawingLines(d) {
  const times = state.data.candles.map((c) => c.time);
  if (d.type === "horizontal") return [{ label: "수평선", points: null, now: d.p1.price }];
  const i1 = times.indexOf(d.p1.time), i2 = times.indexOf(d.p2.time);
  if (i1 < 0 || i2 < 0 || i1 === i2) return [];
  const slope = (d.p2.price - d.p1.price) / (i2 - i1);
  const last = times.length - 1;
  const seg = (offset) => [{ time: times[i1], value: d.p1.price + offset }, { time: times[last], value: d.p1.price + offset + slope * (last - i1) }];
  if (d.type === "trend") return [{ label: "추세선", points: seg(0), now: seg(0)[1].value }];
  const i3 = times.indexOf(d.p3?.time);
  const offset = i3 < 0 ? 0 : d.p3.price - (d.p1.price + slope * (i3 - i1));
  return [{ label: "채널 기준선", points: seg(0), now: seg(0)[1].value },
          { label: "채널 평행선", points: seg(offset), now: seg(offset)[1].value }];
}


// 층 채널: 기준선(p1→p2)과 평행선(p3) 사이 폭을 그대로 위아래로 복사하고, 층마다 4등분 점선을 넣는다.
// 반환: { layer(현재가가 있는 층: 0 = 기준선~평행선), pos(그 층 안 위치 0~1), lines: [{ points, quarter }] } — 기준선·평행선 자체는 뺀 나머지
export const MAX_LAYERS = 8;      // 가격이 지나간 범위가 이보다 많은 층에 걸치면(=폭이 너무 좁으면) 층을 쌓지 않는다

export function channelLayers(d) {
  const cs = state.data.candles, times = cs.map((c) => c.time);
  const i1 = times.indexOf(d.p1.time), i2 = times.indexOf(d.p2?.time), i3 = times.indexOf(d.p3?.time);
  if (i1 < 0 || i2 < 0 || i3 < 0 || i1 === i2) return null;
  const slope = (d.p2.price - d.p1.price) / (i2 - i1);
  const at = (i) => d.p1.price + slope * (i - i1);
  const off = d.p3.price - at(i3);
  if (Math.abs(off) < 1e-9) return null;
  const last = cs.length - 1;
  let lo = 0, hi = 1;                                   // 가격이 지나간 범위 (층 단위)
  for (let i = i1; i <= last; i++) for (const v of [cs[i].low, cs[i].high]) {
    const u = (v - at(i)) / off;
    lo = Math.min(lo, u); hi = Math.max(hi, u);
  }
  const u = (cs[last].close - at(last)) / off;
  const k0 = Math.floor(lo), k1 = Math.ceil(hi);
  // 폭이 좁은 채널은 층을 쌓으면 선 수십 개가 차트를 덮는다 → 기준선·평행선만 그린다
  if (k1 - k0 > MAX_LAYERS) return { layer: Math.floor(u), pos: u - Math.floor(u), lines: [], narrow: true };
  const seg = (k) => [{ time: times[i1], value: at(i1) + k * off }, { time: times[last], value: at(last) + k * off }];
  const lines = [];
  for (let k = k0; k <= k1; k++) {
    if (k !== 0 && k !== 1) lines.push({ points: seg(k), quarter: false });
    if (k < k1) for (const q of k1 - k0 > 5 ? [0.5] : [0.25, 0.5, 0.75]) lines.push({ points: seg(k + q), quarter: true });   // 층이 많으면 가운데 선만
  }
  return { layer: Math.floor(u), pos: u - Math.floor(u), lines: lines.filter((ln) => ln.points.every((pt) => pt.value > 0)) };
}


// '채널 긋기' 클릭을 가까운 봉의 고가·저가에 붙인다 (초보자가 꼬리 끝을 정확히 찍기 어렵다)
export function snapToBar(idx, price, x, y) {
  const cs = state.data.candles;
  let best = null;
  for (let i = Math.max(0, idx - 3); i <= Math.min(cs.length - 1, idx + 3); i++) for (const v of [cs[i].high, cs[i].low]) {
    const px = chart.timeScale().logicalToCoordinate(i), py = candles.priceToCoordinate(v);
    if (px == null || py == null) continue;
    const dist = Math.hypot(px - x, py - y);
    if (dist <= 16 && (!best || dist < best.dist)) best = { dist, idx: i, price: v };
  }
  return best || { idx, price };
}


// ── 비스듬한 선을 마지막 봉 뒤로 늘리기 ──
// 선이 현재 봉에서 딱 끊기면 '앞으로 어디쯤 지나가는지'가 안 보인다 → EXTEND 봉만큼 같은 기울기로 늘려 흐린 점선으로 그린다.
// 시간축은 데이터가 있는 시각에만 칸을 만들어서, 늘린 구간의 봉 시각을 하나하나 만들어 넣어야 기울기가 맞게 그려진다
export const EXTEND = 20;

export function futureTimes(n) {
  const d = state.data, last = d.candles.at(-1).time, out = [];
  if (d.intraday) {
    const step = MINUTES[d.interval] * 60;
    for (let k = 1; k <= n; k++) out.push(last + step * k);
    return out;
  }
  const dt = new Date(`${last}T00:00:00Z`);
  while (out.length < n) {
    if (d.interval === "1w") dt.setUTCDate(dt.getUTCDate() + 7);
    else if (d.interval === "1M") { dt.setUTCDate(1); dt.setUTCMonth(dt.getUTCMonth() + 1); }
    else if (d.interval === "1y") { dt.setUTCMonth(0, 1); dt.setUTCFullYear(dt.getUTCFullYear() + 1); }
    else {                                                    // 일봉: 주말은 건너뛴다 (휴장일까지는 모른다)
      dt.setUTCDate(dt.getUTCDate() + 1);
      if (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) continue;
    }
    out.push(dt.toISOString().slice(0, 10));
  }
  return out;
}


// points = [시작점, …, 끝점] (끝점 = 선을 계산한 마지막 봉). 끝점에서 마지막 봉까지 + 그 뒤 EXTEND 봉. 로그 선은 같은 비율로
export function extension(points, log = false) {
  if (!state.data || !points || points.length < 2) return null;
  const times = state.data.candles.map((c) => c.time);
  const first = points[0], end = points.at(-1);
  const a = times.indexOf(first.time), e = times.indexOf(end.time), last = times.length - 1;
  if (a < 0 || e <= a || (log && (first.value <= 0 || end.value <= 0))) return null;
  const f = log ? Math.log : (v) => v, g = log ? Math.exp : (v) => v;
  const step = (f(end.value) - f(first.value)) / (e - a);
  const at = (i) => g(f(end.value) + step * (i - e));
  const out = [{ time: end.time, value: end.value }];
  for (let i = e + 1; i <= last; i++) out.push({ time: times[i], value: at(i) });
  futureTimes(EXTEND).forEach((t, k) => out.push({ time: t, value: at(last + 1 + k) }));
  return out.filter((p) => p.value > 0).length > 1 ? out.filter((p) => p.value > 0) : null;
}


export function renderTrendlines() {
  state.trendSeries.forEach((s) => chart.removeSeries(s));
  state.trendSeries = [];
  if (!state.data) return;
  // quiet: 가격축 자동 범위에 영향을 주지 않는 선 (층 선이 차트를 위아래로 벌려 놓지 않게)
  // extend: 마지막 봉 뒤로 늘린 부분을 같은 색의 흐린 점선으로 (가격축 범위는 안 건드린다)
  const line = (points, color, { width = 2, style = LW.LineStyle.Solid, title = "", quiet = false, extend = false, log = false } = {}) => {
    const s = chart.addLineSeries({ color, lineWidth: width, lineStyle: style, priceLineVisible: false,
      lastValueVisible: !!title, title, crosshairMarkerVisible: false, ...(quiet ? { autoscaleInfoProvider: () => null } : {}) });
    s.setData(points);
    state.trendSeries.push(s);
    const more = extend && extension(points, log);
    if (more) {
      const x = chart.addLineSeries({ color: color.length === 7 ? color + "80" : color, lineWidth: Math.max(1, width - 1),
        lineStyle: LW.LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null });
      x.setData(more);
      state.trendSeries.push(x);
    }
    return s;
  };
  const items = autoItems();
  const shownTrendIds = new Set();
  for (const it of items.filter((x) => x.group === "trend" && isVisible(x))) {
    const focused = state.focus === it.id;
    if (it.broken) {                                                // 깨진 선: 점선, 흐리게. 가격축 범위도 안 건드린다
      line(it.points, trendColor(it.kind) + (focused ? "" : "80"), {
        width: focused ? 3 : 2, style: LW.LineStyle.Dotted, title: focused ? it.name : "", quiet: true });
      continue;
    }
    line(it.points, faded(trendColor(it.kind), focused || it.rank === 1), {
      width: focused ? 3 : it.rank === 1 ? 2 : 1, style: focused ? LW.LineStyle.Solid : LW.LineStyle.LargeDashed,
      title: focused ? it.name : "", extend: true, log: it.log,
    });
    shownTrendIds.add(it.id);
  }
  const chItem = items.find((x) => x.group === "channel");
  if (chItem && isVisible(chItem)) {
    const ch = chItem.channel, focused = state.focus === "channel";
    const baseShown = shownTrendIds.has(`auto-${ch.base_kind}`);
    const color = baseShown ? trendColor(ch.base_kind) : CHANNEL_COLOR;
    // 기준 추세선이 이미 그려져 있으면 평행선만 같은 색 점선으로 → 어느 선의 짝인지 한눈에
    if (!baseShown) line(ch.base, color, { width: focused ? 3 : 2, extend: true, log: ch.log });
    // 반대편 선이 현재가에서 너무 멀면(넓은 채널) 차트가 위아래로 눌린다 → 채널을 골랐을 때만 그린다
    if (!ch.other_far || focused) line(ch.other, color, { width: focused ? 3 : 2, style: LW.LineStyle.Dotted, title: focused ? "평행선" : "",
      extend: true, log: ch.log });
  }
  // 차트 패턴 (노랑: 지표·지지저항 색과 안 겹침). 고른 패턴만 굵게, 아무것도 안 골랐으면 전부 보통
  if (on("patterns") && isDaily()) {
    for (const p of state.data.patterns || []) {
      if (state.patFocus && state.patFocus !== p.id) continue;
      for (const ln of p.lines) {
        const isBreak = /넥라인|저항선|지지선|테두리|윗선/.test(ln.label);
        const isInvalid = ln.label === "무효선";       // 종가가 이 선을 넘으면 깨진 모양
        line(ln.points, PATTERN_COLOR + (state.patFocus && !isInvalid ? "" : isInvalid ? "99" : "cc"), {
          width: isInvalid ? 1 : state.patFocus ? 3 : 2,
          style: isInvalid ? LW.LineStyle.Dotted : isBreak ? LW.LineStyle.Dashed : LW.LineStyle.Solid,
          title: !state.patFocus ? "" : isInvalid ? "무효선" : isBreak ? `${p.name} ${p.dir === "bear" ? "이탈선" : "돌파선"}` : "" });
      }
    }
  }
  // 고른 선이 실제로 닿은 지점 (근거)
  const f = items.find((x) => x.id === state.focus);
  if (f?.touch_points?.length && isVisible(f)) {
    const seen = new Set();
    const pts = f.touch_points.filter((p) => !seen.has(p.time) && seen.add(p.time))
      .sort((a, b) => (a.time < b.time ? -1 : 1));
    const dots = chart.addLineSeries({ color: itemColor(f), lineVisible: false,
      pointMarkersVisible: true, pointMarkersRadius: 5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    dots.setData(pts);
    state.trendSeries.push(dots);
  }
  if (!isDaily()) return renderLegend();                           // 비스듬한 선은 날짜로 저장돼서 일봉에서만
  const accent = css("--accent");
  const drawChannel = (d, strong) => {
    drawingLines(d).forEach((ln) => line(ln.points, accent + (strong ? "" : "b3"), { style: strong ? LW.LineStyle.Solid : LW.LineStyle.LargeDashed, extend: strong }));
    for (const ln of channelLayers(d)?.lines || []) line(ln.points, accent + (ln.quarter ? "40" : strong ? "a6" : "66"), {
      width: 1, style: ln.quarter ? LW.LineStyle.Dotted : LW.LineStyle.Solid, quiet: true });
  };
  if (on("drawings")) for (const d of state.drawings.filter((w) => w.type !== "horizontal")) {
    if (d.type === "channel") drawChannel(d, true);
    else drawingLines(d).forEach((ln) => line(ln.points, accent, { extend: true }));
  }
  // 채널 긋는 중: 추천 채널 미리보기 + 찍을 자리 ①②③
  const sg = state.drawMode === "channel" && state.hint;
  if (sg) {
    drawChannel({ type: "channel", ...sg }, false);
    [sg.p1, sg.p2, sg.p3].forEach((pt, i) => {
      const dot = chart.addLineSeries({ color: accent, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 6,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      dot.setData([{ time: pt.time, value: pt.price }]);
      dot.setMarkers([{ time: pt.time, position: "inBar", shape: "circle", color: accent, text: String(i + 1) }]);
      state.trendSeries.push(dot);
    });
  }
  renderLegend();
}


// 범례 맨 윗줄: 마우스를 올린 봉의 시가·고가·저가·종가 (안 올렸으면 마지막 봉). 등락은 바로 앞 봉 종가 대비
export function ohlcRow(param) {
  const cs = state.data.candles;
  const hover = param?.seriesData?.get(candles);
  let i = cs.length - 1;
  if (hover && param.time != null) {
    const key = typeof param.time === "object" ? `${param.time.year}-${String(param.time.month).padStart(2, "0")}-${String(param.time.day).padStart(2, "0")}` : param.time;
    const at = cs.findIndex((c) => c.time === key);
    if (at >= 0) i = at;
  }
  const c = cs[i], prev = cs[i - 1];
  const up = c.close >= (prev?.close ?? c.open);
  const tone = (v) => el("span", { class: `v ${v >= (prev?.close ?? c.open) ? "up" : "down"}` }, fmt(v));
  const when = state.data.intraday
    ? new Date(c.time * 1000).toISOString().slice(5, 16).replace("T", " ")       // 서버가 한국 시간으로 옮겨 둔 유닉스 초
    : String(c.time);
  return el("span", { class: "lg ohlc" },
    el("span", { class: "muted" }, when), " 시 ", tone(c.open), " 고 ", tone(c.high), " 저 ", tone(c.low), " 종 ", tone(c.close),
    prev ? el("span", { class: `v ${up ? "up" : "down"}` }, ` ${up ? "+" : ""}${((c.close / prev.close - 1) * 100).toFixed(2)}%`) : "");
}


// 차트 왼쪽 위 범례: 지금 차트에 보이는 선과 보조지표 이름·값 (가격축 라벨 대신)
export function renderLegend(param) {
  const box = $("#legend");
  if (!state.data) return box.replaceChildren();
  const rows = [ohlcRow(param)];
  for (const it of autoItems().filter(isVisible)) {
    if (it.group === "level" && !it.nearest && state.focus !== it.id) continue;    // 범례도 핵심만
    const color = itemColor(it);
    const row = el("span", { class: `lg${state.focus === it.id ? " on" : ""}`, title: it.why },
      el("i", { style: `background:${color}` }), `${it.name}${it.rank > 1 ? ` 후보${it.rank}` : ""} `,
      `${fmt(it.now)}`);
    row.addEventListener("click", () => setFocus(it.id));
    rows.push(row);
  }
  const seen = new Set();
  for (const e of state.indLive || []) {
    if (e.def.type !== "overlay" || seen.has(e.ind)) continue;
    seen.add(e.ind);
    const vals = state.indLive.filter((x) => x.ind === e.ind).map((x) => {
      const v = param?.seriesData?.get(x.series)?.value ?? x.series.data().at(-1)?.value;
      return v == null ? "-" : fmt(v);
    });
    rows.push(el("span", { class: "lg", title: e.def.desc },
      el("i", { style: `background:${e.ind.colors?.[0] || "var(--muted)"}` }), `${labelOf(e.ind)} `,
      el("span", { class: "v" }, vals.join(" / "))));
  }
  box.replaceChildren(...rows);
}

export function setFocus(id) {
  state.focus = state.focus === id ? null : id;
  if (state.focus) state.vis[state.focus] = true;     // 고르면 보이게
  renderLevels();
  renderTrendlines();
  renderAutoLines();
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  chart.subscribeCrosshairMove((p) => renderLegend(p.time ? p : undefined));

}
