import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { setStockTab } from "../layout.js";
import { sourceLinks } from "../side/alerts.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  // ── 왜 움직였지? (최근 뉴스로 오늘 등락 이유 찾기) ──
  $("#why-btn").addEventListener("click", async () => {
    const sym = state.data?.symbol;
    if (!sym) return;
    setStockTab("news");
    const box = $("#why-box");
    box.replaceChildren(el("div", { class: "card why" }, el("b", {}, "오늘 움직임 이유 찾는 중…"),
      el("p", {}, "최근 뉴스와 시장 전체 움직임을 보고 있어요 (몇 초 걸려요)")));
    const res = await http.fetch(`/api/why/${encodeURIComponent(sym)}`);
    const w = await res.json();
    if (state.data?.symbol !== sym) return;
    if (!res.ok) return box.replaceChildren(el("div", { class: "card why" }, el("b", {}, "이유를 찾지 못했어요"), el("p", {}, w.detail || "")));
    const mkt = w.market_change_pct != null ? ` · ${w.market_label} ${w.market_change_pct >= 0 ? "+" : ""}${w.market_change_pct.toFixed(2)}%` : "";
    const close = el("span", { class: "x", title: "닫기" }, "×");
    close.addEventListener("click", () => box.replaceChildren());
    box.replaceChildren(el("div", { class: `card why ${w.change_pct >= 0 ? "up-b" : "down-b"}` },
      el("b", {}, `오늘 ${w.change_pct >= 0 ? "+" : ""}${w.change_pct.toFixed(2)}%${mkt}`, close),
      w.underlying ? el("p", { class: "und" }, `기초자산: ${w.underlying.label} ${w.underlying.change_pct == null ? "-" : `${w.underlying.change_pct >= 0 ? "+" : ""}${w.underlying.change_pct.toFixed(2)}%`}`
        + ` · ${w.underlying.describe}${w.underlying.note ? ` · ${w.underlying.note}` : ""}`) : "",
      el("p", {}, w.reason),
      sourceLinks(w.sources, w.found ? "근거 기사" : "참고 기사"),
      el("p", { class: "muted hint" }, "주어진 기사 안에서만 이유를 찾아요. 기사로 설명이 안 되면 못 찾았다고 말해요.")));
  });

}
