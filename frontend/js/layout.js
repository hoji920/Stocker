import { $ } from "./core/dom.js";
import { store } from "./core/storage.js";
import { updateLiveSubscription } from "./live.js";
import { loadJudgments } from "./panels/judgments.js";
import { refineNews } from "./panels/news.js";
import { loadThesis } from "./panels/research.js";
import { loadRulesCheck } from "./panels/rules.js";
import { renderRecent } from "./search.js";
import { loadCalendar } from "./side/calendar.js";
import { loadMarket } from "./side/market.js";
import { state } from "./state.js";

// ── 오른쪽 아이콘 탭 (내 투자 / 관심 / 최근 본 / 알림) ──
export const SIDE_TITLES = { holdings: "내 투자", watch: "관심종목", recent: "최근 본 종목", market: "시장 한눈에", calendar: "증권 달력", alerts: "알림", ask: "질문" };

export function setTab(tab) {
  state.tab = tab;
  store.save("stocking.tab", tab);
  document.querySelectorAll(".rail-btn[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  document.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== tab));
  $("#side-title").textContent = SIDE_TITLES[tab];
  $("#list-refresh").hidden = !["holdings", "watch"].includes(tab);
  $("#chat-clear").hidden = tab !== "ask";
  if (tab === "alerts") $("#alert-badge").hidden = true;
  if (tab === "recent") renderRecent();
  if (tab === "market") loadMarket();
  else updateLiveSubscription();
  if (tab === "calendar") loadCalendar();
  setCollapsed(false);
}

export const isPhone = () => matchMedia("(max-width: 700px)").matches;


// 오른쪽 패널 넓이: 왼쪽 끝을 끌어서 바꾸고 브라우저에 기억 (모든 탭 공통). 두 번 누르면 기본 340px
export const SIDE_W = { min: 260, def: 340 };

export const sideMax = () => Math.max(SIDE_W.min, Math.min(1000, window.innerWidth - 420));     // 차트 칸은 최소 350px 남긴다

export function setSideWidth(w, save = true) {
  const px = Math.round(Math.max(SIDE_W.min, Math.min(sideMax(), w)));
  document.documentElement.style.setProperty("--side-w", `${px}px`);
  if (save) store.save("stocking.sideWidth", px);
}

export function setCollapsed(c) {
  $("#app").classList.toggle("collapsed", c);
  $("#rail-collapse").textContent = c ? "«" : "»";
  // 폰에선 '차트'가 열린 탭처럼 보이게, 목록 탭 강조는 목록이 열렸을 때만
  $("#rail-chart").classList.toggle("on", c);
  document.querySelectorAll(".rail-btn[data-tab]").forEach((b) => b.classList.toggle("on", !c && b.dataset.tab === state.tab));
  if (!isPhone()) store.save("stocking.sideCollapsed", c);      // 폰에서 접은 상태는 PC 설정에 안 남김
}

// ── 종목 정보 탭 (한눈에 / 자동 선 / 신호 / 뉴스 / 내 선) ──
export function setStockTab(t) {
  state.stockTab = t;
  store.save("stocking.stockTab", t);
  document.querySelectorAll(".stab").forEach((b) => b.classList.toggle("on", b.dataset.st === t));
  document.querySelectorAll("[data-stpanel]").forEach((p) => (p.hidden = p.dataset.stpanel !== t));
  if (t === "news") refineNews();              // 뉴스 탭을 열 때 AI 정리 (함수 선언이라 아래에 있어도 된다)
  if (t === "ask") loadRulesCheck();
  if (t === "judge") loadJudgments();
  if (t === "thesis") loadThesis();
}

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  document.querySelectorAll(".rail-btn[data-tab]").forEach((b) => b.addEventListener("click", () => {
    // 이미 열린 탭을 다시 누르면 패널 접기 (토스처럼)
    if (state.tab === b.dataset.tab && !$("#app").classList.contains("collapsed")) return setCollapsed(true);
    setTab(b.dataset.tab);
  }));
  setSideWidth(store.load("stocking.sideWidth", SIDE_W.def), false);
  $("#side-resize").addEventListener("pointerdown", (e) => {
    if (isPhone()) return;
    e.preventDefault();
    const handle = e.currentTarget, railW = $("#rail").getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("on");
    document.body.classList.add("resizing");
    const move = (ev) => setSideWidth(window.innerWidth - railW - ev.clientX, false);
    const up = (ev) => {
      setSideWidth(window.innerWidth - railW - ev.clientX);
      handle.classList.remove("on");
      document.body.classList.remove("resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
  $("#side-resize").addEventListener("dblclick", () => setSideWidth(SIDE_W.def));
  window.addEventListener("resize", () => setSideWidth(store.load("stocking.sideWidth", SIDE_W.def), false));   // 창이 커지면 원래 고른 넓이로

  $("#rail-collapse").addEventListener("click", () => setCollapsed(!$("#app").classList.contains("collapsed")));
  $("#rail-chart").addEventListener("click", () => setCollapsed(true));

  document.querySelectorAll(".stab").forEach((b) => b.addEventListener("click", () => setStockTab(b.dataset.st)));
  setStockTab(store.load("stocking.stockTab", "overview"));

}
