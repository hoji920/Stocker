import { c2, loadChart2, renderPrice, setChart2Bars } from "./chart/chart2.js";
import { refreshIndicatorsLive, renderIndicators } from "./chart/indicators.js";
import { loadChart, setBars } from "./chart/loader.js";
import { candles, chart, volume } from "./chart/main-chart.js";
import { renderMarkers } from "./chart/markers.js";
import { $ } from "./core/dom.js";
import { loadRulesCheck } from "./panels/rules.js";
import { heldOf, renderHoldings } from "./side/holdings.js";
import { marketLiveSymbols, queueMarketRender } from "./side/market.js";
import { renderWatchlist } from "./side/watchlist.js";
import { state } from "./state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 실시간 시세 (서버가 토스 WebSocket 을 중계한 SSE) ──
export let liveSource = null, liveKey = "", listRenderQueued = false;


// 브라우저는 한 서버에 연결을 6개까지만 연다. 탭마다 실시간(SSE)·알림(SSE)이 하나씩 붙들고 있어서 탭을 여러 개 열면
// 나머지 요청(판단 기록, 차트 …)이 줄을 서서 안 뜨거나 한참 걸렸다 → 안 보이는 탭은 실시간 연결을 닫는다 (알림은 둔다: 백그라운드 알림용)
// 탭을 내려둔 사이 실시간이 끊겨서 그동안의 봉이 비고(돌아오면 마지막 봉 다음에 지금 봉이 바로 붙음), 체결로 만든 봉은 거래량도 0이다
// → 30초 넘게 안 보였으면 돌아올 때 최근 봉을 서버에서 다시 받아 바꿔 낀다 (보던 자리·선·신호는 그대로)
export let hiddenAt = 0;

// 최근 봉만 다시 받아 차트의 뒷부분을 바꾼다. 받은 첫 봉은 범위 시작에서 잘린 덜 찬 봉일 수 있어서 버리고,
// 그 기간까지는 가진 봉을 쓴다 (앞에 붙여 둔 옛 봉도 그대로)
export async function refreshRecent(d, current, apply, tchart, after, reload) {
  if (!d || d.demo) return;
  const res = await http.fetch(`/api/chart/${encodeURIComponent(d.symbol)}?interval=${d.interval}`).catch(() => null);
  if (!res?.ok || current() !== d) return;
  const fresh = (await res.json()).candles;
  if (current() !== d || !fresh || fresh.length < 2) return;
  if (d.candles.at(-1).time < fresh[0].time) return reload?.();   // 너무 오래 내려둬서 받은 범위와 이어지지 않으면 통째로 다시
  const cut = fresh[1].time;
  const r = tchart.timeScale().getVisibleLogicalRange();
  const before = d.candles.length;
  d.candles = [...d.candles.filter((c) => c.time < cut), ...fresh.slice(1)];
  apply(d);
  after?.();
  const added = d.candles.length - before;
  if (r) tchart.timeScale().setVisibleLogicalRange({ from: r.from + added, to: r.to + added });
}


export function updateLiveSubscription() {
  if (!state.toss || document.hidden) return;
  const cur = state.data?.macro ? null : state.data?.symbol;      // 지표(야후)는 토스 실시간이 없음
  const symbols = [...new Set([cur, ...state.watchlist, ...state.holdings.map((h) => h.symbol), ...marketLiveSymbols()].filter(Boolean))].slice(0, 50);
  const key = symbols.slice().sort().join(",");
  if (key === liveKey) return;
  liveKey = key;
  liveSource?.close();
  if (!symbols.length) return;
  liveSource = new EventSource(`/api/live?symbols=${encodeURIComponent(symbols.join(","))}`);
  liveSource.onmessage = (m) => Object.entries(JSON.parse(m.data)).forEach(([s, tick]) => onTick(s, tick));
  liveSource.onopen = () => $("#live-dot").classList.add("on");
  liveSource.onerror = () => $("#live-dot").classList.remove("on");
}


export const marketTz = (market) => (market === "US" ? "America/New_York" : "Asia/Seoul");

export const dayIn = (tz, epochSec) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(epochSec * 1000));

export const mondayOf = (day) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

export const samePeriod = (a, b, iv) => (iv === "1w" ? mondayOf(a) === mondayOf(b) : iv === "1M" ? a.slice(0, 7) === b.slice(0, 7) : iv === "1y" ? a.slice(0, 4) === b.slice(0, 4) : a === b);

export const MINUTES = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "60m": 60, "240m": 240 };


// 체결 하나로 차트 마지막 봉을 갱신하거나 새 봉을 연다
export function updateLastBar(price, tsIso) {
  const d = state.data;
  const bars = d.candles, last = bars.at(-1);
  const epoch = Math.floor(Date.parse(tsIso) / 1000);
  let time, same;
  if (d.intraday) {
    const step = MINUTES[d.interval] * 60, t = epoch + 9 * 3600;   // 서버와 같은 한국 시간 축
    time = t - (t % step);
    if (time < last.time) return;
    same = time === last.time;
  } else {
    time = dayIn(marketTz(d.market), epoch);
    if (time < last.time) return;
    same = samePeriod(last.time, time, d.interval);
  }
  if (same) {
    last.high = Math.max(last.high, price);
    last.low = Math.min(last.low, price);
    last.close = price;
    candles.update({ ...last });
  } else {
    const bar = { time, open: price, high: price, low: price, close: price, volume: 0 };
    bars.push(bar);
    candles.update({ ...bar });
    volume.update({ time, value: 0 });
  }
  refreshIndicatorsLive();
}


// 가격이 움직이면 '내 규칙' 카드도 따라간다. 체결마다 다시 부르지 않고 5초에 한 번만 (탭이 열려 있을 때)
export let rulesRefresh = null;

export function queueRulesRefresh() {
  if (rulesRefresh || state.stockTab !== "ask") return;
  rulesRefresh = setTimeout(() => { rulesRefresh = null; loadRulesCheck(); }, 5000);
}


export function onTick(symbol, tick) {
  if (symbol === state.data?.symbol) {
    renderPrice(tick.price);
    updateLastBar(tick.price, tick.ts);
    queueRulesRefresh();
  }
  const w = state.watchSummary[symbol];
  if (w && !w.error) {
    if (w.ext) w.ext.change_pct = (tick.price / w.ext.ref - 1) * 100;     // 시간외: 정규장 등락은 그대로, 시간외 등락만
    else {
      w.prev ??= w.price / (1 + w.change_pct / 100);
      w.change_pct = (tick.price / w.prev - 1) * 100;
    }
    w.price = tick.price;
  }
  // 시장 탭의 실시간 ETF
  for (const g of state.market) {
    if (!g.live) continue;
    const it = g.items.find((i) => i.symbol === symbol && !i.error);
    if (!it) continue;
    it.last = tick.price;
    it.change = tick.price - it.prev;
    it.change_pct = (tick.price / it.prev - 1) * 100;
    if (state.tab === "market") queueMarketRender();
  }
  const h = heldOf(symbol);
  if (h) {
    const fx = h.currency === "USD" ? state.usdKrw || 0 : 1;
    h.last_price = tick.price;
    h.market_value = h.quantity * tick.price;
    h.market_value_krw = h.market_value * fx;
    h.pl_amount_krw = (tick.price - h.avg_price) * h.quantity * fx;
    h.pl_rate = (tick.price / h.avg_price - 1) * 100;
  }
  if ((w || h) && !listRenderQueued) {          // 목록은 한 프레임에 한 번만 다시 그림
    listRenderQueued = true;
    requestAnimationFrame(() => { listRenderQueued = false; renderWatchlist(); renderHoldings(); });
  }
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      liveSource?.close();
      liveSource = null;
      liveKey = "";
      $("#live-dot").classList.remove("on");
    } else {
      updateLiveSubscription();
      if (hiddenAt && Date.now() - hiddenAt > 30000) {
        refreshRecent(state.data, () => state.data, setBars, chart, () => { renderIndicators(); renderMarkers(); }, () => loadChart(state.data.symbol));
        if (c2.iv) refreshRecent(c2.data, () => c2.data, setChart2Bars, c2.chart, null, loadChart2);
      }
      hiddenAt = 0;
    }
  });

}
