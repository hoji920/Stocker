import { INTERVALS, loadChart } from "./loader.js";
import { baseOptions, priceFormatOf } from "./main-chart.js";
import { $, LW, css } from "../core/dom.js";
import { el, fmt, fmtIn } from "../core/format.js";
import { store } from "../core/storage.js";
import { krw } from "../side/holdings.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 두 번째 차트: 위 차트와 다른 종목을 골라서 (예: 위 QQQ, 아래 나스닥100 선물). 캔들·거래량·옛 봉만 (선·신호·지표는 위 차트에만) ──
// 켜짐·봉 단위·종목은 브라우저에 기억 (stocking.chart2 = 봉 단위, null 이면 꺼짐 / stocking.chart2.sym = 종목)
export const c2 = { iv: store.load("stocking.chart2", null), sym: store.load("stocking.chart2.sym", "NQ=F"),
  chart: null, candles: null, volume: null, data: null, seq: 0 };

export function ensureChart2() {
  if (c2.chart) return;
  c2.chart = LW.createChart($("#chart2"), baseOptions());
  c2.candles = c2.chart.addCandlestickSeries({ upColor: css("--up"), downColor: css("--down"), borderVisible: false,
    wickUpColor: css("--up"), wickDownColor: css("--down"), priceLineWidth: 2, priceLineStyle: LW.LineStyle.LargeDashed });
  c2.volume = c2.chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
  c2.chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
  c2.candles.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.26 } });
}

export function setChart2Bars(d) {
  c2.candles.setData(d.candles.map((c) => ({ ...c })));
  c2.volume.setData(d.candles.map((c) => ({ time: c.time, value: c.volume, color: (c.close >= c.open ? css("--up") : css("--down")) + "55" })));
}

export function renderChart2Bar(shown = c2.data?.interval || c2.iv) {
  $("#chart2-intervals").replaceChildren(...INTERVALS.map(([iv, label]) => {
    const b = el("button", { class: `iv${iv === shown ? " on" : ""}${iv === "1d" ? " sep" : ""}` }, label);
    b.addEventListener("click", () => {
      if (iv === c2.iv) return;
      c2.iv = iv;
      store.save("stocking.chart2", iv);
      renderChart2Bar(iv);
      loadChart2();
    });
    return b;
  }));
}

// 고르기 목록: 자주 보는 지수·선물 + 보유·관심종목 (치는 중엔 검색 결과로 바꾼다)
export const C2_QUICK = [["NQ=F", "나스닥100 선물"], ["ES=F", "S&P500 선물"], ["^IXIC", "나스닥 종합"], ["^GSPC", "S&P 500"]];

export function fillChart2List(items) {
  const list = items || [...C2_QUICK, ...state.holdings.map((h) => [h.symbol, h.name || ""]), ...state.watchlist.map((s) => [s, ""])];
  const seen = new Set();
  $("#chart2-list").replaceChildren(...list.filter(([s]) => !seen.has(s) && seen.add(s)).map(([s, n]) => el("option", { value: s }, n)));
}

export async function loadChart2() {
  $("#chart2-box").hidden = !c2.iv;
  $("#chart2-toggle").classList.toggle("on", !!c2.iv);
  if (!c2.iv) return;
  ensureChart2();
  const seq = ++c2.seq, iv = c2.iv, symbol = c2.sym;
  $("#chart2-symbol").value = symbol;
  $("#chart2-title").textContent = "";
  const msg = $("#chart2-msg");
  msg.hidden = false; msg.textContent = "불러오는 중...";
  if (c2.data && c2.data.symbol !== symbol) { c2.candles.setData([]); c2.volume.setData([]); }   // 다른 종목 받는 동안 옛 종목 봉을 남기지 않는다
  const res = await http.fetch(`/api/chart/${encodeURIComponent(symbol)}?interval=${iv}`).catch(() => null);
  const d = res ? await res.json().catch(() => ({})) : {};
  if (seq !== c2.seq) return;                       // 받는 사이에 종목·봉을 또 바꿨으면 버린다
  if (!res?.ok) { msg.textContent = d.detail || "불러오기 실패"; c2.candles.setData([]); c2.volume.setData([]); c2.data = null; return; }
  msg.hidden = true;
  c2.data = d;
  $("#chart2-title").textContent = `${d.name} ${fmtIn(d.candles.at(-1).close, d.currency)}`;
  renderChart2Bar(d.interval);                      // 야후 지표는 분봉을 골라도 일봉이 온다
  c2.chart.applyOptions({ timeScale: { timeVisible: d.intraday, secondsVisible: false } });
  c2.candles.applyOptions({ priceFormat: priceFormatOf(d.currency) });
  c2.candles.priceScale().applyOptions({ mode: d.log_scale ? LW.PriceScaleMode.Logarithmic : LW.PriceScaleMode.Normal });
  setChart2Bars(d);
  const show = { "1m": 120, "3m": 100, "5m": 90, "15m": 90, "30m": 90, "60m": 90, "240m": 80 }[d.interval] || 150;
  requestAnimationFrame(() => setTimeout(() =>
    c2.chart.timeScale().setVisibleLogicalRange({ from: d.candles.length - show, to: d.candles.length + 5 }), 50));
  if (d.interval === "1y" || d.demo || d.macro_minutes) return;
  // 옛 봉 (위 차트의 loadOlder 와 같은 방식)
  const r2 = await http.fetch(`/api/chart/${encodeURIComponent(symbol)}/older?interval=${d.interval}&before=${d.candles[0].time}`).catch(() => null);
  if (!r2?.ok || seq !== c2.seq) return;
  const body = await r2.json();
  const swap = !!body.replace_first;
  if (!body.candles.length || seq !== c2.seq || (swap && body.candles.length === 1)) return;
  const r = c2.chart.timeScale().getVisibleLogicalRange();
  const added = body.candles.length - (swap ? 1 : 0);
  d.candles = [...body.candles, ...d.candles.slice(swap ? 1 : 0)];
  setChart2Bars(d);
  if (r) c2.chart.timeScale().setVisibleLogicalRange({ from: r.from + added, to: r.to + added });
}

// 코드를 그대로 쳤으면 그대로, 이름으로 쳤으면 검색해서 첫 결과의 코드로
export async function pickChart2(q) {
  q = q.trim();
  if (!q) return;
  let symbol = q.toUpperCase();
  const known = C2_QUICK.some(([s]) => s === symbol) || [...$("#chart2-list").options].some((o) => o.value === q);
  if (!known) {
    const res = await http.fetch(`/api/search?q=${encodeURIComponent(q)}&limit=1`).catch(() => null);
    const hit = res?.ok ? (await res.json()).items[0] : null;
    if (hit) symbol = hit.symbol;
  }
  c2.sym = symbol;
  store.save("stocking.chart2.sym", symbol);
  $("#chart2-symbol").blur();
  loadChart2();
}

export let c2Timer;

// 실제로 보이는 봉 단위: 야후 지표(비트코인·지수 등)는 분봉을 골라도 서버가 일봉을 준다 → 응답의 interval 을 따른다.
// 고른 봉 단위(state.interval)는 그대로 두어서 다른 종목으로 가면 다시 분봉
export const shownInterval = () => state.data?.interval || state.interval;

export const isDaily = () => shownInterval() === "1d";


export function renderIntervalBar(shown = shownInterval()) {
  $("#intervals").replaceChildren(...INTERVALS.map(([iv, label], i) => {
    const b = el("button", { class: `iv${iv === shown ? " on" : ""}${iv === "1d" ? " sep" : ""}`,
      ...(state.data?.macro && !state.data?.macro_minutes && /^\d+m$/.test(iv) ? { title: "이 지표는 분봉이 없어서 일봉으로 보여줘요" } : {}) }, label);
    b.addEventListener("click", () => {
      if (iv === state.interval) return;
      state.interval = iv;
      store.save("stocking.interval", iv);
      renderIntervalBar(iv);
      if (state.data) loadChart(state.data.symbol);
    });
    return b;
  }));
}


// 현재가를 원화로 볼지 (브라우저에 기억)
export let priceInKrw = false;

export function renderPrice(price) {
  const d = state.data;
  // 미국 주식이 정규장 밖이면(애프터·주간거래·프리) 등락을 둘로: 시간외 = 현재가 ÷ 정규장 종가, 정규장 = 정규장 종가 ÷ 그 전 종가
  // (예전엔 현재가 ÷ 전일 종가 하나라 정규장 등락과 애프터 등락이 합쳐져 나왔다)
  const ses = d.session;
  const chg = ses ? (price / ses.regular_close - 1) * 100 : (price / d.prev_close - 1) * 100;
  const regChg = ses ? (ses.regular_close / ses.regular_prev - 1) * 100 : null;
  const sp = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
  const prev = state.lastShown;
  state.lastShown = price;
  const box = $("#price");
  // 미국 종목: '원으로' 버튼을 누르면 원화가 크게, 달러가 옆에 작게 (환율 = 토스 매매기준율)
  const usd = d.currency === "USD" && state.fx;
  $("#price-cur").hidden = !usd;
  const inKrw = usd && priceInKrw;
  $("#price-cur").querySelectorAll("span").forEach((s) => s.classList.toggle("on", (s.dataset.cur === "krw") === !!inKrw));
  const krw = usd ? `${Math.round(price * state.fx.usd_krw).toLocaleString()}원` : "";
  box.replaceChildren(inKrw ? krw : fmt(price),
    ses ? el("span", { class: "ses-label", title: `${ses.label}: 정규장 종가 ${fmt(ses.regular_close)} 대비` }, ses.label) : "",
    el("span", { class: `chg ${chg >= 0 ? "up" : "down"}` }, sp(chg)),
    ses ? el("span", { class: "ses-reg", title: `${ses.regular_date} 정규장 종가와 그 전 거래일 종가 대비 등락` },
      `정규장 ${fmt(ses.regular_close)} `, el("span", { class: regChg >= 0 ? "up" : "down" }, sp(regChg))) : "",
    usd ? el("span", { class: "krw", title: `${state.fx.source} ${state.fx.usd_krw.toLocaleString()}원 기준` }, `≈ ${inKrw ? fmt(price) : krw}`) : "");
  // 브라우저 탭 제목: 'Stocking' 대신 지금 보는 종목과 가격·등락 (미국은 티커, 국내·지표는 이름이 알아보기 쉽다)
  const label = d.market === "US" && !d.macro ? d.symbol : d.name || d.symbol;
  document.title = `${label} ${fmt(price)} ${ses ? `${ses.label} ` : ""}${sp(chg)}`;
  if (prev != null && prev !== price) {           // 토스처럼 바뀔 때 깜빡임
    box.classList.remove("flash-up", "flash-down");
    void box.offsetWidth;
    box.classList.add(price > prev ? "flash-up" : "flash-down");
  }
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#chart2-symbol").addEventListener("focus", () => { $("#chart2-symbol").select(); fillChart2List(); });
  $("#chart2-symbol").addEventListener("input", (e) => {
    const q = e.target.value.trim();
    if (e.inputType === "insertReplacementText" || (!e.inputType && [...$("#chart2-list").options].some((o) => o.value === q)))
      return pickChart2(q);                           // 목록에서 골랐으면 바로
    clearTimeout(c2Timer);
    if (!q) return fillChart2List();
    c2Timer = setTimeout(async () => {
      const res = await http.fetch(`/api/search?q=${encodeURIComponent(q)}&limit=10`).catch(() => null);
      if (!res?.ok || $("#chart2-symbol").value.trim() !== q) return;
      fillChart2List((await res.json()).items.map((it) => [it.symbol, it.name]));
    }, 150);
  });
  $("#chart2-symbol").addEventListener("keydown", (e) => { if (e.key === "Enter") pickChart2(e.target.value); });
  $("#chart2-symbol").addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== $("#chart2-symbol")) $("#chart2-symbol").value = c2.sym;   // 고르지 않고 나가면 원래대로
  }, 200));
  $("#chart2-toggle").addEventListener("click", () => {
    c2.iv = c2.iv ? null : state.interval;            // 처음 켜면 위와 같은 봉 단위로 (종목만 다르게)
    store.save("stocking.chart2", c2.iv);
    if (c2.iv) renderChart2Bar(c2.iv);
    loadChart2();
  });
  $("#chart2-close").addEventListener("click", () => { c2.iv = null; store.save("stocking.chart2", null); loadChart2(); });
  if (c2.iv) { renderChart2Bar(c2.iv); loadChart2(); }
  try { priceInKrw = localStorage.getItem("priceInKrw") === "1"; } catch {}
  $("#price-cur").addEventListener("click", () => {
    priceInKrw = !priceInKrw;
    try { localStorage.setItem("priceInKrw", priceInKrw ? "1" : "0"); } catch {}
    if (state.lastShown != null) renderPrice(state.lastShown);
  });

}
