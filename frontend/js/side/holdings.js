import { renderLevels } from "../chart/lines.js";
import { load } from "../chart/loader.js";
import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { store } from "../core/storage.js";
import { renderSide } from "../panels/lines-list.js";
import { loadWatchSummary } from "./watchlist.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 보유종목 ──
export const heldOf = (symbol) => state.holdings.find((h) => h.symbol === symbol);

export const qty = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 3 });   // 소수점 주식

export const pct = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;

export const money = (v, cur) => cur === "KRW" ? `${Math.round(v).toLocaleString("ko-KR")}원` : `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;


export async function loadHoldings() {
  const list = $("#holdings");
  const res = await http.fetch("/api/holdings");
  const body = await res.json();
  if (!res.ok) return list.replaceChildren(el("li", { class: "muted" }, body.detail || "불러오기 실패"));
  if (!body.enabled) return list.replaceChildren(el("li", { class: "muted" }, "토스 API 키가 있어야 보유종목을 불러와요."));
  state.holdings = body.items;
  state.acct = body.summary;
  state.usdKrw = body.usd_krw;
  renderHoldings();
  if (state.data) { renderLevels(); renderSide(); }
}


// 종목 로고 대신 이름 첫 글자 + 종목별 고정 색
export const LOGO_COLORS = ["#3182f6", "#f04452", "#12b886", "#7950f2", "#fd7e14", "#15aabf", "#e64980", "#495057"];

export function logo(symbol, name) {
  let h = 0;
  for (const ch of symbol) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return el("span", { class: "logo", style: `background:${LOGO_COLORS[h % LOGO_COLORS.length]}` }, (name || symbol).slice(0, 2));
}

export const cls = (v) => (v >= 0 ? "up" : "down");

export const krw = (v) => `${Math.round(v).toLocaleString("ko-KR")}원`;

export const signed = (v, f) => `${v >= 0 ? "+" : "-"}${f(Math.abs(v))}`;

export function renderAcct() {
  const a = state.acct;
  if (!a) return $("#acct").replaceChildren();
  const k = state.acctCur;
  const fmtA = (v) => (k === "krw" ? krw(v) : `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
  const seg = el("span", { class: "seg" }, ...[["usd", "$"], ["krw", "원"]].map(([c, label]) => {
    const btn = el("button", { class: c === k ? "on" : "" }, label);
    btn.addEventListener("click", () => { state.acctCur = c; store.save("stocking.acctCur", c); renderAcct(); });
    return btn;
  }));
  // 접기: 금액을 가리고 한 줄만 (화면 공유할 때 등). 상태 기억
  const fold = el("button", { class: "fold", title: state.acctFolded ? "펼치기" : "접기" }, state.acctFolded ? "▸" : "▾");
  fold.addEventListener("click", () => {
    state.acctFolded = !state.acctFolded;
    store.save("stocking.acctFolded", state.acctFolded);
    renderAcct();
  });
  const head = el("div", { class: "row", style: "margin-top:0" }, el("span", { class: "acct-title" }, fold, "총 평가금"),
    state.acctFolded ? el("span", { class: "muted" }, "접힘") : seg);
  $("#acct").classList.toggle("folded", state.acctFolded);
  if (state.acctFolded) return $("#acct").replaceChildren(head);
  $("#acct").replaceChildren(
    head,
    el("div", { class: "big" }, fmtA(a.market_value[k])),
    el("div", { class: "row" }, el("span", {}, "총 손익"),
      el("span", { class: cls(a.profit_rate) }, `${signed(a.profit[k], fmtA)} (${pct(a.profit_rate)})`)),
    el("div", { class: "row" }, el("span", {}, "오늘"),
      el("span", { class: cls(a.daily_rate) }, `${signed(a.daily[k], fmtA)} (${pct(a.daily_rate)})`)));
}


export function renderHoldings() {
  renderAcct();
  document.querySelectorAll("[data-hv]").forEach((b) => b.classList.toggle("on", b.dataset.hv === state.holdView));
  const list = $("#holdings");
  if (!state.holdings.length) return list.replaceChildren(el("li", { class: "muted" }, "보유 종목이 없어요"));
  list.replaceChildren(...state.holdings.map((h) => {
    // 토스처럼: 평가금 보기 = 원화 평가금 + 손익(원, %) / 현재가 보기 = 현재가 + 오늘 등락
    const right = state.holdView === "value"
      ? [el("span", { class: "amt" }, krw(h.market_value_krw)),
         el("span", { class: `sub r ${cls(h.pl_rate)}` }, `${signed(h.pl_amount_krw, krw)} (${Math.abs(h.pl_rate).toFixed(2)}%)`)]
      : [el("span", { class: "amt" }, money(h.last_price, h.currency)),
         el("span", { class: `sub r ${cls(h.daily_rate)}` }, `오늘 ${pct(h.daily_rate)}`)];
    const li = el("li", { class: `row2${h.symbol === state.data?.symbol ? " active" : ""}`, title: `평단 ${money(h.avg_price, h.currency)}` },
      logo(h.symbol, h.name), el("span", { class: "nm" }, h.name), right[0],
      el("span", { class: "sub" }, `${qty(h.quantity)}주`), right[1]);
    li.addEventListener("click", () => load(h.symbol));
    return li;
  }));
}

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  state.holdView = store.load("stocking.holdView", "value");      // 현재가 | 평가금
  state.acctCur = store.load("stocking.acctCur", "krw");          // 원 | $
  state.acctFolded = store.load("stocking.acctFolded", false);    // 계좌 요약 접기

  document.querySelectorAll("[data-hv]").forEach((b) => b.addEventListener("click", () => {
    state.holdView = b.dataset.hv;
    store.save("stocking.holdView", state.holdView);
    renderHoldings();
  }));

  $("#list-refresh").addEventListener("click", () => (state.tab === "watch" ? loadWatchSummary() : loadHoldings()));

}
