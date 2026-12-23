import { renderIntervalBar } from "./chart/chart2.js";
import { buildIndicatorMenu, renderIndicatorChips } from "./chart/indicators.js";
import { load } from "./chart/loader.js";
import { volume } from "./chart/main-chart.js";
import { $ } from "./core/dom.js";
import { store } from "./core/storage.js";
import { isPhone, setCollapsed, setTab } from "./layout.js";
import { loadSignalSettings } from "./panels/signals.js";
import { submitSearch } from "./search.js";
import { initAlerts } from "./side/alerts.js";
import { loadHoldings } from "./side/holdings.js";
import { loadWatchSummary, renderWatchlist, setWatch } from "./side/watchlist.js";
import { on, state } from "./state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  // ── 시작 ──
  $("#search").addEventListener("submit", (e) => { e.preventDefault(); submitSearch(); });
  buildIndicatorMenu();
  renderIndicatorChips();
  volume.applyOptions({ visible: on("volume") });
  (async () => {
    setWatch(await (await http.fetch("/api/watchlist")).json());
    renderWatchlist();
    initAlerts();
    loadSignalSettings();
    state.toss = (await (await http.fetch("/api/status")).json()).toss;
    renderIntervalBar();
    await loadHoldings();
    setTab(store.load("stocking.tab", state.holdings.length ? "holdings" : "watch"));
    setCollapsed(isPhone() ? true : store.load("stocking.sideCollapsed", false));   // 폰은 차트부터
    loadWatchSummary();
    setInterval(loadWatchSummary, 60000);    // 실시간이 못 주는 등락률 기준값·지지/저항 거리 보정
    load(new URLSearchParams(location.search).get("s") || state.holdings[0]?.symbol || state.watchlist[0] || "AAPL", { push: false });
    // 뒤로가기·앞으로가기: 주소의 종목을 다시 연다 (기록은 더 쌓지 않는다)
    window.addEventListener("popstate", () => {
      const s = new URLSearchParams(location.search).get("s");
      if (s && s.toUpperCase() !== state.data?.symbol) load(s, { push: false });
    });
  })();

}
