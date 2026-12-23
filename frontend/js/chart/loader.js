import { isDaily, loadChart2, renderIntervalBar, renderPrice } from "./chart2.js";
import { demoText, renderChannelHint, renderDrawings, setDrawMode } from "./drawing.js";
import { loadFibUnderlying, renderIndicators, toggleLayer } from "./indicators.js";
import { candles, chart, priceFormatOf, volume } from "./main-chart.js";
import { renderMarkers } from "./markers.js";
import { $, LW, css } from "../core/dom.js";
import { banner, el } from "../core/format.js";
import { store } from "../core/storage.js";
import { isPhone, setCollapsed } from "../layout.js";
import { updateLiveSubscription } from "../live.js";
import { renderChatContext } from "../panels/chat.js";
import { loadJudgments } from "../panels/judgments.js";
import { renderAutoLines, renderSide } from "../panels/lines-list.js";
import { refineNews, showNews } from "../panels/news.js";
import { loadCompany, loadOptions, loadReading, loadThesis, renderPeersBox } from "../panels/research.js";
import { loadRulesCheck } from "../panels/rules.js";
import { renderPatterns, renderSignals } from "../panels/signals.js";
import { rememberRecent } from "../search.js";
import { renderHoldings } from "../side/holdings.js";
import { renderWatchlist } from "../side/watchlist.js";
import { on, state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 로드 ──
// 봉 단위. 토스 API 는 1분·일봉만 주고 나머지는 서버가 묶어서 만든다
export const INTERVALS = [
  ["1m", "1분"], ["3m", "3분"], ["5m", "5분"], ["15m", "15분"], ["30m", "30분"], ["60m", "1시간"], ["240m", "4시간"],
  ["1d", "일"], ["1w", "주"], ["1M", "월"], ["1y", "년"],
];

// 차트만 다시 (봉 단위 바꿀 때). 뉴스는 그대로 둔다
export async function loadChart(symbol) {
  banner("불러오는 중...");
  const want = state.interval;
  const res = await http.fetch(`/api/chart/${encodeURIComponent(symbol)}?interval=${want}`);
  const d = await res.json();
  if (want !== state.interval) return loadChart(symbol);   // 받는 사이에 봉 단위를 바꿨으면 (첫 화면 로딩 중 클릭) 새 단위로 다시
  if (!res.ok) return banner(d.detail || "불러오기 실패", "error");
  if (state.data && state.data.symbol !== symbol && state.loading !== symbol) return;
  state.data = d;
  state.lastShown = null;
  state.vis = {};
  state.focus = null;
  state.patFocus = null;
  banner(d.demo ? demoText : "");
  renderIntervalBar();                       // 야후 지표는 분봉을 골라도 일봉이 온다 → 실제 봉 단위에 불을 켠다
  loadFibUnderlying();                       // 피보나치를 켜 둔 레버리지 ETF 면 기초자산 기준 위치도

  chart.applyOptions({ timeScale: { timeVisible: d.intraday, secondsVisible: false } });
  state.panes.forEach((p) => p.chart.applyOptions({ timeScale: { timeVisible: d.intraday } }));
  candles.applyOptions({ priceFormat: priceFormatOf(d.currency) });
  // 로그: 가격축을 로그 눈금으로 (같은 % 움직임이 같은 높이). 서버도 추세선·채널을 로그 가격에서 그어서, 두 점을 이은 선이 화면에서 곧게 보인다
  candles.priceScale().applyOptions({ mode: d.log_scale ? LW.PriceScaleMode.Logarithmic : LW.PriceScaleMode.Normal });
  $("#log-scale").classList.toggle("on", !!d.log_scale);
  setBars(d);
  renderPrice(d.candles.at(-1).close);
  renderSide();
  renderIndicators();
  renderDrawings();
  renderChannelHint();
  renderMarkers();
  renderSignals();
  renderAutoLines();
  renderPatterns();
  loadReading();                              // 구조 읽기: 오늘 이미 만든 게 있으면 보여주고, 없으면 버튼만 (늘 일봉 기준)
  loadCompany();
  loadOptions();
  renderPeersBox();
  if (state.stockTab === "thesis") loadThesis();
  $("#daily-only").hidden = isDaily();
  // 지수·선물·금리(야후)는 관심종목/이유찾기 대상이 아니고 토스 실시간도 없음
  $("#watch-toggle").hidden = $("#why-row").hidden = $("#live-dot").hidden = !!d.macro;
  ["#draw-trend", "#draw-hline", "#draw-channel", "#fib-draw"].forEach((id) => ($(id).disabled = !isDaily()));
  // autoSize 가 첫 레이아웃 후에 폭을 잡기 때문에 한 프레임 뒤에 범위를 지정해야 안 찌그러진다
  // 처음 보여줄 봉 수: 분봉은 적게 (일봉처럼 150개를 넣으면 너무 촘촘하다)
  const show = { "1m": 120, "3m": 100, "5m": 90, "15m": 90, "30m": 90, "60m": 90, "240m": 80 }[d.interval] || 150;
  requestAnimationFrame(() => setTimeout(() =>
    chart.timeScale().setVisibleLogicalRange({ from: d.candles.length - show, to: d.candles.length + 12 }), 50));   // 오른쪽에 늘린 선이 조금 보이게
  if (d.interval !== "1y" && !d.demo) loadOlder(d);           // 년봉은 처음부터 상장 이후 전부
}


export function setBars(d) {
  // lightweight-charts 는 넘긴 객체의 time 을 자기 형식으로 바꿔버려서, 원본(날짜 문자열 비교에 씀) 대신 복사본을 준다
  candles.setData(d.candles.map((c) => ({ ...c })));
  volume.setData(d.candles.map((c) => ({ time: c.time, value: c.volume, color: (c.close >= c.open ? css("--up") : css("--down")) + "55" })));
}


// 차트의 왼쪽: 서버가 분석에 쓰는 봉보다 앞선 봉(일·주·월봉은 상장 이후 전부, 분봉은 5일~6주)을 뒤따라 받아 붙인다.
// 선·신호는 그대로고(최근 봉으로 계산한 것), 차트와 보조지표만 길어진다. 보고 있던 자리는 그대로 둔다
export async function loadOlder(d) {
  const first = d.candles[0].time;
  const res = await http.fetch(`/api/chart/${encodeURIComponent(d.symbol)}/older?interval=${d.interval}&before=${first}`).catch(() => null);
  if (!res?.ok || state.data !== d) return;
  const body = await res.json();
  const older = body.candles;
  // 마지막 옛 봉이 첫 봉과 같은 기간이면 그걸로 바꿔 낀다 (첫 봉은 받은 범위 시작에서 잘려 덜 찬 봉일 수 있다)
  const swap = !!body.replace_first;
  if (!older.length || state.data !== d || (swap && older.length === 1)) return;
  const r = chart.timeScale().getVisibleLogicalRange();
  const added = older.length - (swap ? 1 : 0);
  d.candles = [...older, ...d.candles.slice(swap ? 1 : 0)];
  setBars(d);
  renderIndicators();
  renderDrawings();
  renderMarkers();
  if (r) chart.timeScale().setVisibleLogicalRange({ from: r.from + added, to: r.to + added });
}


// push: 종목을 바꿀 때 브라우저 기록에 한 칸 쌓는다 → 뒤로가기로 이전 종목. 처음 열 때·뒤로가기로 올 때는 안 쌓는다
export async function load(symbol, { push = true } = {}) {
  symbol = symbol.trim().toUpperCase();
  if (!symbol) return;
  if (state.drawMode) setDrawMode(null);
  $("#symbol").value = symbol;
  const here = new URLSearchParams(location.search).get("s");
  if (push && here && here.toUpperCase() !== symbol) history.pushState({ s: symbol }, "", `?s=${symbol}`);
  else history.replaceState({ s: symbol }, "", `?s=${symbol}`);
  state.loading = symbol;
  if (symbol !== state.data?.symbol) $("#why-box").replaceChildren();   // 이전 종목의 '왜 움직였지?' 결과 지우기
  const dres = await http.fetch(`/api/drawings/${encodeURIComponent(symbol)}`);
  state.drawings = dres.ok ? (await dres.json()).items : [];
  state.news = [];
  await loadChart(symbol);
  if (state.data?.symbol !== symbol) return;
  $("#name").textContent = `${state.data.name} (${symbol})`;
  rememberRecent(symbol, state.data.name);
  if (isPhone()) setCollapsed(true);          // 폰: 목록에서 종목을 고르면 차트로 돌아감
  loadRulesCheck();                           // '내 규칙' 탭이 열려 있을 때만 (계산만, AI 아님)
  loadJudgments();                            // '판단 기록' 탭이 열려 있을 때만
  renderChatContext();
  renderWatchlist();
  renderHoldings();
  updateLiveSubscription();

  $("#news").replaceChildren(el("li", { class: "muted" }, "뉴스 불러오는 중..."));
  $("#news-summary").replaceChildren();
  state.newsPayload = null;
  const nres = await http.fetch(`/api/news/${encodeURIComponent(symbol)}`);
  if (state.data?.symbol !== symbol) return;               // 그 사이 다른 종목 눌렀으면 무시
  if (!nres.ok) return $("#news").replaceChildren(el("li", { class: "muted" }, "뉴스를 불러오지 못했어요"));
  showNews(await nres.json());
  refineNews();
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  state.interval = store.load("stocking.interval", "1d");

  // 로그 버튼: 서버 설정을 바꾼다 (신호·알림·내 규칙도 같은 추세선을 쓰게) → 차트를 다시 받아 그린다
  // 피보나치 되돌림: 궁금할 때만 버튼으로 켜고 끈다 (+ 추가 메뉴에는 넣지 않는다)
  $("#fib-toggle").addEventListener("click", () => toggleLayer("fib"));
  $("#fib-draw").addEventListener("click", () => setDrawMode("fib"));
  $("#fib-toggle").classList.toggle("on", on("fib"));

  $("#log-scale").addEventListener("click", async () => {
    const res = await http.fetch("/api/settings/scale", { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ log: !state.data?.log_scale }) });
    if (!res.ok || !state.data) return;
    await loadChart(state.data.symbol);
    loadChart2();                               // 아래 차트도 로그 눈금 맞춤
    loadRulesCheck();
  });

}
