import { isDaily } from "./chart2.js";
import { FIB_MODES, currentFib, fibManualOf, fibWhere, renderLegend, renderLevels, renderTrendlines, setFibManual, trendColor } from "./lines.js";
import { load } from "./loader.js";
import { baseOptions, chart, volume } from "./main-chart.js";
import { renderMarkers } from "./markers.js";
import { $, LW, css } from "../core/dom.js";
import { el, fmt, toPoints } from "../core/format.js";
import { renderAutoLines, renderSide } from "../panels/lines-list.js";
import { refineNews } from "../panels/news.js";
import { pick } from "../search.js";
import { LAYERS, on, saveIndicators, saveLayers, state } from "../state.js";
import { INDICATORS, PALETTE, PARAM_LABELS, rsiTrendlines } from "../domain/indicators.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 보조지표 ──
export function clearIndicators() {
  state.indSeries.forEach((s) => chart.removeSeries(s));
  state.indSeries = [];
  state.panes.forEach((p) => { p.chart.remove(); p.div.remove(); });
  state.panes = [];
  state.indLive = [];
}


// 실시간 체결로 마지막 봉이 바뀌면 지표의 마지막 값만 다시 계산해 덮어쓴다 (전체 다시 그리기 X)
export let indTimer = null;

export function refreshIndicatorsLive() {
  if (indTimer || !state.indLive?.length) return;
  indTimer = setTimeout(() => {                 // 체결이 몰려도 0.25초에 한 번
    indTimer = null;
    const cs = state.data.candles, i = cs.length - 1;
    const outs = new Map();
    for (const e of state.indLive) {
      if (!outs.has(e.ind)) outs.set(e.ind, e.def.calc(cs, e.ind.params));
      const v = outs.get(e.ind).lines[e.lineIdx].data[i];
      if (v == null || Number.isNaN(v)) continue;
      const pt = { time: cs[i].time, value: v };
      if (e.hist) pt.color = (v >= 0 ? css("--up") : css("--down")) + "99";
      e.series.update(pt);
    }
  }, 250);
}


export function renderIndicators() {
  clearIndicators();
  renderIndicatorChips();
  if (!state.data) return;
  state.indLive = [];
  let colorIdx = 0;
  const nextColor = () => PALETTE[colorIdx++ % PALETTE.length];
  for (const ind of state.indicators) {
    const def = INDICATORS[ind.key];
    if (!def) continue;
    const out = def.calc(state.data.candles, ind.params);
    ind.colors = [];
    let target = chart;
    let first = null;
    // 아래 칸 지표는 칸이 따로라 색이 겹칠 일이 없다 → 칸마다 첫 색(보라)부터.
    // (차트 위 지표와 순서를 같이 세면, 이동평균선 3줄 뒤에 넣은 이격도·RSI 가 회색으로 나온다)
    let paneIdx = 0;
    const pickColor = def.type === "pane" ? () => PALETTE[paneIdx++ % PALETTE.length] : nextColor;
    if (def.type === "pane") {
      const div = el("div", { class: "pane" }, el("span", { class: "pane-label" }, labelOf(ind)));
      $("#panes").append(div);
      // 아래 칸에도 날짜 눈금 (마우스를 올린 봉의 날짜가 칸 아래에 보이게)
      target = LW.createChart(div, { ...baseOptions(), timeScale: { borderColor: css("--line"), timeVisible: !!state.data.intraday, secondsVisible: false } });
      state.panes.push({ chart: target, div });
    }
    for (const [li, ln] of out.lines.entries()) {
      // 사용자가 고른 색(ind.color)이 있으면 첫 줄에, 볼린저밴드처럼 같은 계열 선들(상단·중심·하단)엔 전부
      // 볼린저밴드는 세 줄(상단·중심·하단)을 한 색으로: 하단이 다른 선들 사이에서 '띠'로 읽히게
      const auto = ind.key === "bb" ? (li === 0 ? pickColor() : ind.colors[0]) : pickColor();
      const color = ind.color && (li === 0 || ind.key === "bb") ? ind.color : auto;
      ind.colors.push(color);
      // 차트 위 지표는 가격축 라벨 대신 범례로 (가격축이 복잡해지지 않게)
      const common = { priceLineVisible: false, lastValueVisible: def.type === "pane", title: "" };
      const s = ln.type === "histogram"
        ? target.addHistogramSeries({ ...common })
        : target.addLineSeries({ ...common, color, lineWidth: ind.key === "bb" && !ln.dashed ? 1.5 : 2,
            lineStyle: ln.dashed ? LW.LineStyle.Dashed : LW.LineStyle.Solid, crosshairMarkerVisible: false });
      const pts = toPoints(ln.data);
      if (ln.type === "histogram") pts.forEach((p) => p.value != null && (p.color = (p.value >= 0 ? css("--up") : css("--down")) + "99"));
      s.setData(pts);
      if (def.type === "overlay") state.indSeries.push(s);
      state.indLive.push({ ind, def, lineIdx: out.lines.indexOf(ln), series: s, hist: ln.type === "histogram" });
      first ??= s;
    }
    if (ind.key === "rsi") drawRsiTrendlines(target, out.lines[0].data);
    (out.bands || []).forEach((b) => first.createPriceLine({ price: b.price, color: css("--muted"), lineStyle: LW.LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: b.label }));
  }
  const r = chart.timeScale().getVisibleLogicalRange();
  if (r) state.panes.forEach((p) => p.chart.timeScale().setVisibleLogicalRange(r));
  renderIndicatorChips();
  renderLegend();          // 범례 색·이름도 새 지표 상태로
}


// RSI 칸의 자동 추세선 (indicators.js 의 rsiTrendlines). 두 점 시작 → 마지막 봉까지 늘인 점선, 오른쪽 축에 지금 값
export function drawRsiTrendlines(target, values) {
  const cs = state.data.candles, last = cs.length - 1;
  for (const t of rsiTrendlines(values)) {
    const s = target.addLineSeries({ color: trendColor(t.kind), lineWidth: 1.5, lineStyle: LW.LineStyle.Dashed,
      priceLineVisible: false, crosshairMarkerVisible: false, lastValueVisible: true,
      title: t.kind === "support" ? "지지선" : "저항선", autoscaleInfoProvider: () => null });
    s.setData([{ time: cs[t.a].time, value: values[t.a] }, { time: cs[last].time, value: t.now }]);
  }
}


// <input type=color> 는 #rrggbb 만 받는다 (#abc, 투명도 붙은 값 정리)
export function toHex(c) {
  if (/^#[0-9a-f]{3}$/i.test(c)) return "#" + [...c.slice(1)].map((x) => x + x).join("");
  return /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) : "#be4bdb";
}


export function labelOf(ind) {
  const def = INDICATORS[ind.key];
  const ps = Object.values(ind.params);
  return `${def.name.split(" (")[0]}${ps.length ? ` (${ps.join(", ")})` : ""}`;
}


// 레이어 하나 켜고/끄고 → 해당 그림만 다시
export function applyLayers() {
  saveLayers();
  $("#fib-toggle")?.classList.toggle("on", on("fib"));
  if (on("fib") && state.data) loadFibUnderlying();
  volume.applyOptions({ visible: on("volume") });
  renderLevels();
  renderTrendlines();
  renderMarkers();
  if (state.data) { renderSide(); renderAutoLines(); }
  renderIndicatorChips();
  buildIndicatorMenu();
}


export function toggleLayer(key) {
  if (on(key)) delete state.layers[key];
  else state.layers[key] = { ...(LAYERS[key].params || {}) };
  applyLayers();
  if (key === "news" && on("news")) refineNews();      // 뉴스 마커의 호재/악재 색은 AI 정리가 끝나야 나온다
}


export function layerChips() {
  return Object.keys(LAYERS).filter(on).map((key) => {
    const def = LAYERS[key];
    const inputs = Object.entries(state.layers[key]).filter(([, v]) => typeof v === "number").map(([k, v]) => {
      const [lo, hi] = def.paramRange?.[k] || [1, 3];
      const input = el("input", { type: "number", min: String(lo), max: String(hi), value: String(v), title: def.paramLabel?.[k] || k });
      input.addEventListener("change", () => {
        const num = Math.round(Number(input.value));
        if (num >= lo && num <= hi) { state.layers[key][k] = num; applyLayers(); }
      });
      return input;
    });
    const x = el("span", { class: "x", title: "빼기" }, "×");
    x.addEventListener("click", () => toggleLayer(key));
    if (key === "fib") inputs.push(...fibChipParts());
    return el("span", { class: `ind-chip layer${key === "fib" ? " fib-chip" : ""}`, title: def.desc }, def.name, ...inputs, x);
  });
}


// 피보나치 칩: [자동 · 상승분 되돌림 · 하락분 회복] + 지금 위치. 레버리지·인버스 ETF 면 기초자산 기준 위치도 (일봉만)
export function fibChipParts() {
  const mode = state.layers.fib.mode || "auto";
  // 일봉은 'YYYY-MM-DD', 분봉은 한국 시간으로 옮긴 유닉스 초
  const day = (t) => typeof t === "number"
    ? (({ M, D, h, m }) => `${M}/${D} ${h}:${m}`)((() => { const x = new Date(t * 1000); return { M: x.getUTCMonth() + 1, D: x.getUTCDate(), h: String(x.getUTCHours()).padStart(2, "0"), m: String(x.getUTCMinutes()).padStart(2, "0") }; })())
    : `${+String(t).slice(5, 7)}/${+String(t).slice(8, 10)}`;
  const span = (f) => f.up ? `${day(f.low.time)} ${fmt(f.low.price)} → ${day(f.high.time)} ${fmt(f.high.price)}`
    : `${day(f.high.time)} ${fmt(f.high.price)} → ${day(f.low.time)} ${fmt(f.low.price)}`;
  const cur = currentFib();
  if (cur?.manual) {                                    // 직접 그린 구간: 방향·기간 칸 대신 구간과 '자동으로'
    const back = el("button", { class: "fib-back" }, "자동으로");
    back.addEventListener("click", (e) => { e.stopPropagation(); setFibManual(state.data.symbol, null); applyLayers(); });
    return [el("span", { class: "fib-now" }, `직접 그린 구간 ${span(cur)} · 지금 ${fibWhere(cur)}`), back];
  }
  const seg = el("span", { class: "fib-mode" }, ...Object.entries(FIB_MODES).map(([k, label]) => {
    const b = el("button", { class: k === mode ? "on" : "" }, label);
    b.addEventListener("click", (e) => { e.stopPropagation(); state.layers.fib.mode = k; applyLayers(); });
    return b;
  }));
  const parts = [seg];
  const f = cur;
  parts.push(el("span", { class: "fib-now" }, f ? `${span(f)} · 지금 ${fibWhere(f)}`
    : state.data ? `이 기간엔 ${FIB_MODES[mode]} 파동이 없어요 (기간을 늘려 보세요)` : ""));
  if (f?.extended) parts.push(el("span", { class: "fib-now", title: "되돌림이 100%를 넘으면(기준 저점·고점이 깨지면) 그 파동은 의미가 없어서, 기간을 앞으로 넓혀 더 큰 파동으로 다시 잡았어요." },
    "· 기준이 깨져서 더 큰 파동으로 다시 잡았어요"));
  const u = state.fibUnder;
  if (u?.key === fibUnderKey() && u.data?.underlying && !u.data.fib) {
    parts.push(el("span", { class: "fib-now" }, `기초자산 ${u.data.underlying.label}: 이 기간엔 그 방향 파동이 없어요`));
  }
  if (u?.key === fibUnderKey() && u.data?.fib) {
    const ul = u.data.underlying;
    const link = el("a", { href: "#", class: "fib-under" },
      `기초자산 ${ul.label} 기준: ${fibWhere(u.data.fib)}${ul.inverse ? " · 인버스라 반대로 움직여요" : ""}`);
    link.title = `${ul.label}(${ul.symbol})으로 같은 기간·같은 방향의 피보나치를 그렸을 때 지금 위치. `
      + `${ul.leverage}배 ETF 는 매일 재조정 때문에 기초자산보다 더 많이 반납해서, 되돌림 비율은 기초자산으로 보는 게 맞아요. 누르면 기초자산 차트로.`;
    link.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); load(ul.symbol); });
    parts.push(link);
  }
  return parts;
}


export const fibUnderKey = () => state.data && on("fib") && !(isDaily() && fibManualOf(state.data.symbol))
  ? `${state.data.symbol}:${state.layers.fib.bars}:${state.layers.fib.mode || "auto"}` : null;


// 레버리지·인버스 ETF 의 기초자산 피보나치 위치 (일봉에서만, 같은 조건이면 다시 안 받는다)
export async function loadFibUnderlying() {
  const key = fibUnderKey();
  if (!key || !isDaily() || state.data.macro || state.data.market !== "US") return;
  if (state.fibUnder?.key === key) return;
  state.fibUnder = { key, data: null };
  const res = await http.fetch(`/api/fib_underlying/${encodeURIComponent(state.data.symbol)}?bars=${state.layers.fib.bars}&mode=${state.layers.fib.mode || "auto"}`).catch(() => null);
  if (state.fibUnder?.key !== key) return;
  state.fibUnder.data = res?.ok ? await res.json() : null;
  renderIndicatorChips();
}


export function renderIndicatorChips() {
  $("#ind-chips").replaceChildren(...layerChips(), ...state.indicators.map((ind) => {
    const def = INDICATORS[ind.key];
    const inputs = Object.entries(ind.params).map(([k, v]) => {
      const input = el("input", { type: "number", min: "1", max: "250", step: k === "mult" ? "0.5" : "1", value: String(v), title: PARAM_LABELS[k] || k });
      input.addEventListener("change", () => {
        const num = Number(input.value);
        if (!(num > 0)) return;
        ind.params[k] = num;
        saveIndicators();
        renderIndicators();
      });
      return input;
    });
    const x = el("span", { class: "x", title: "빼기" }, "×");
    x.addEventListener("click", () => {
      state.indicators = state.indicators.filter((i) => i !== ind);
      saveIndicators();
      renderIndicators();
      buildIndicatorMenu();
    });
    // 색 고르기: 칩의 색 막대를 누르면 색상 선택. 고르는 동안 바로 반영, 다 고르면 저장
    const pick = el("input", { type: "color", class: "sw-pick", title: "선 색 바꾸기", value: toHex(ind.colors?.[0] || PALETTE[0]) });
    pick.addEventListener("input", () => {
      state.indLive.filter((e) => e.ind === ind && !e.hist && (e.lineIdx === 0 || ind.key === "bb"))
        .forEach((e) => e.series.applyOptions({ color: pick.value }));
    });
    pick.addEventListener("change", () => {
      ind.color = pick.value;
      saveIndicators();
      renderIndicators();
    });
    return el("span", { class: "ind-chip", title: def.desc },
      pick, def.name.split(" (")[0], ...inputs, x);
  }));
}


export function buildIndicatorMenu() {
  const menu = $("#ind-menu");
  const layerItems = Object.entries(LAYERS).filter(([, def]) => !def.button).map(([key, def]) => {   // 버튼으로 켜는 레이어(피보나치)는 메뉴에 없음
    const item = el("div", { class: `item${on(key) ? " on" : ""}` },
      el("b", {}, def.name), el("span", { class: "kind" }, on(key) ? "켜짐 · 누르면 끔" : "누르면 켬"),
      el("p", {}, def.desc));
    item.addEventListener("click", (e) => { e.stopPropagation(); toggleLayer(key); });   // 여러 개 연달아 켤 수 있게 메뉴 유지
    return item;
  });
  const indItems = Object.entries(INDICATORS).map(([key, def]) => {
    const count = state.indicators.filter((i) => i.key === key).length;
    const item = el("div", { class: `item${count ? " on" : ""}` },
      el("b", {}, def.name),
      el("span", { class: "kind" }, `${def.type === "overlay" ? "차트 위" : "아래 칸"}${count ? ` · ${count}개 사용 중` : ""}`),
      el("p", {}, def.desc));
    item.addEventListener("click", () => {
      state.indicators.push({ id: Date.now().toString(36), key, params: { ...def.params } });
      saveIndicators();
      renderIndicators();
      buildIndicatorMenu();
      menu.hidden = true;
    });
    return item;
  });
  menu.replaceChildren(
    el("div", { class: "sec" }, "가격대 분석 — 누를 때마다 켜기/끄기"), ...layerItems,
    el("div", { class: "sec" }, "보조지표 — 누르면 추가 (기간 다르게 여러 개 가능), 빼기는 칩의 ×"), ...indItems);
}

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#add-ind").addEventListener("click", (e) => { e.stopPropagation(); $("#ind-menu").hidden = !$("#ind-menu").hidden; });
  document.addEventListener("click", (e) => { if (!e.target.closest(".dropdown")) $("#ind-menu").hidden = true; });

}
