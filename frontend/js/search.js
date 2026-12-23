import { load } from "./chart/loader.js";
import { $ } from "./core/dom.js";
import { el } from "./core/format.js";
import { store } from "./core/storage.js";
import { toast } from "./side/alerts.js";
import { heldOf, logo, money } from "./side/holdings.js";
import { saveWatchlist } from "./side/watchlist.js";
import { state } from "./state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 최근 본 종목 ──
export function rememberRecent(symbol, name) {
  const list = store.load("stocking.recent", []).filter((r) => r.symbol !== symbol);
  list.unshift({ symbol, name });
  store.save("stocking.recent", list.slice(0, 20));
  if (state.tab === "recent") renderRecent();
}

export function renderRecent() {
  const items = store.load("stocking.recent", []);
  const list = $("#recent-list");
  if (!items.length) return list.replaceChildren(el("li", { class: "muted" }, "아직 본 종목이 없어요"));
  list.replaceChildren(...items.map((r) => {
    const h = heldOf(r.symbol), w = state.watchSummary[r.symbol];
    const price = h ? money(h.last_price, h.currency) : w && !w.error ? money(w.price, w.currency) : "";
    const li = el("li", { class: `row2${r.symbol === state.data?.symbol ? " active" : ""}` },
      logo(r.symbol, r.name), el("span", { class: "nm" }, r.name), el("span", { class: "amt" }, price),
      el("span", { class: "sub" }, r.symbol + (h ? " · 보유" : "") + (state.watchlist.includes(r.symbol) ? " · 관심" : "")),
      el("span", { class: "sub r" }, ""));
    li.addEventListener("click", () => load(r.symbol));
    return li;
  }));
}

// ── 검색 자동완성 ──
export let suggestTimer = null, suggestSel = -1, suggestItems = [];


export function renderSuggest() {
  const box = $("#suggest");
  box.hidden = !suggestItems.length;
  box.replaceChildren(...suggestItems.map((s, i) => {
    const li = el("li", { class: i === suggestSel ? "sel" : "" }, el("span", {}, s.name), el("span", { class: "sym" }, `${s.symbol} · ${s.market}`));
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(s); });
    return li;
  }));
}


export function pick(s) {
  suggestItems = [];
  renderSuggest();
  load(s.symbol);
  $("#symbol").blur();
}


export async function submitSearch() {
  const q = $("#symbol").value.trim();
  if (!q) return;
  if (q.includes(",")) {                       // 여러 개 붙여넣기 → 관심종목에 추가
    const body = await (await http.fetch(`/api/resolve?q=${encodeURIComponent(q)}`)).json();
    const add = body.items.map((s) => s.symbol).filter((s) => !state.watchlist.includes(s));
    if (add.length) await saveWatchlist([...state.watchlist, ...add]);
    toast({ type: "info", title: `관심종목 ${add.length}개 추가`,
      body: (body.items.map((s) => `${s.name}(${s.symbol})`).join(", ") || "없음")
        + (body.missing.length ? ` · 못 찾음: ${body.missing.join(", ")}` : "") });
    $("#symbol").value = "";
    return;
  }
  if (suggestItems.length && suggestSel >= 0) return pick(suggestItems[suggestSel]);
  const res = await http.fetch(`/api/search?q=${encodeURIComponent(q)}&limit=1`);
  const hit = res.ok ? (await res.json()).items[0] : null;
  load(hit ? hit.symbol : q);
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#symbol").addEventListener("input", () => {
    clearTimeout(suggestTimer);
    const q = $("#symbol").value.trim();
    if (!q || q.includes(",")) { suggestItems = []; return renderSuggest(); }
    suggestTimer = setTimeout(async () => {
      const res = await http.fetch(`/api/search?q=${encodeURIComponent(q)}&limit=10`);
      if (!res.ok || $("#symbol").value.trim() !== q) return;
      suggestItems = (await res.json()).items;
      suggestSel = suggestItems.length ? 0 : -1;
      renderSuggest();
    }, 150);
  });
  $("#symbol").addEventListener("keydown", (e) => {
    if (!suggestItems.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      suggestSel = (suggestSel + (e.key === "ArrowDown" ? 1 : -1) + suggestItems.length) % suggestItems.length;
      renderSuggest();
    } else if (e.key === "Escape") { suggestItems = []; renderSuggest(); }
  });
  $("#symbol").addEventListener("blur", () => setTimeout(() => { suggestItems = []; renderSuggest(); }, 100));

}
