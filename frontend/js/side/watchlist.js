import { load } from "../chart/loader.js";
import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { store } from "../core/storage.js";
import { updateLiveSubscription } from "../live.js";
import { cls, logo, money, pct } from "./holdings.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 관심종목 ──
export async function saveWatchlist(symbols) {
  const res = await http.fetch("/api/watchlist", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbols }) });
  setWatch(await res.json());
  renderWatchlist();
  loadWatchSummary();
  updateLiveSubscription();
}


export let summaryReq = 0;

export async function loadWatchSummary() {
  const req = ++summaryReq;
  const res = await http.fetch("/api/watchlist/summary");
  if (!res.ok || req !== summaryReq) return;
  state.watchSummary = Object.fromEntries((await res.json()).items.map((i) => [i.symbol, i]));
  renderWatchlist();
}


// ── 관심종목 카테고리 ── (서버 watch_groups.json: 카테고리 이름 순서 + 종목 → 카테고리, 없으면 '미분류')
// 옮기기: 줄의 카테고리 고르기, 또는 줄을 끌어서 다른 카테고리 머리/줄에 놓기. 접은 카테고리는 브라우저에 기억
export function setWatch(body) {
  state.watchlist = body.symbols;
  if (body.groups) state.watchGroups = { groups: body.groups, of: body.of || {} };
}

export const watchCollapsed = new Set(store.load("stocking.watchCollapsed", []));

export const groupOf = (s) => { const g = state.watchGroups.of[s]; return g && state.watchGroups.groups.includes(g) ? g : ""; };

export async function saveGroups(groups, of) {
  const res = await http.fetch("/api/watchlist/groups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups, of }) });
  if (res.ok) state.watchGroups = await res.json();
  renderWatchlist();
}

export const moveToGroup = (s, g) => saveGroups(state.watchGroups.groups, { ...state.watchGroups.of, [s]: g });

// 카테고리 이름 칸 (새로 만들기·이름 바꾸기 공용): Enter 저장, Esc·바깥 누르면 취소
export function nameInput(initial, onDone) {
  const inp = el("input", { class: "wg-name", value: initial, maxlength: "20", placeholder: "카테고리 이름 (예: 반도체)" });
  let done = false;
  const finish = (v) => { if (done) return; done = true; onDone(v); };
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(inp.value.trim());
    else if (e.key === "Escape") finish(null);
  });
  inp.addEventListener("blur", () => finish(null));
  inp.addEventListener("click", (e) => e.stopPropagation());
  setTimeout(() => { inp.focus(); inp.select(); });
  return inp;
}

export function addGroup(then) {
  const bar = $("#wg-bar");
  bar.replaceChildren(nameInput("", (name) => {
    renderWatchBar();
    if (!name || state.watchGroups.groups.includes(name)) return;
    saveGroups([...state.watchGroups.groups, name], state.watchGroups.of).then(() => then?.(name));
  }));
}

export function renderWatchBar() {
  const b = el("button", { class: "ghost small", title: "관심종목을 묶을 카테고리 만들기" }, "+ 카테고리");
  b.addEventListener("click", () => addGroup());
  $("#wg-bar").replaceChildren(b);
}

export let dragSym = null;

export function dropOn(li, g, before) {
  li.addEventListener("dragover", (e) => { if (dragSym) { e.preventDefault(); li.classList.add("drop"); } });
  li.addEventListener("dragleave", () => li.classList.remove("drop"));
  li.addEventListener("drop", async (e) => {
    e.preventDefault();
    li.classList.remove("drop");
    const s = dragSym;
    dragSym = null;
    if (!s || s === before) return;
    if (before) {                                   // 줄 위에 놓으면 그 줄 앞으로 순서도 옮긴다
      const rest = state.watchlist.filter((w) => w !== s);
      rest.splice(rest.indexOf(before), 0, s);
      await saveWatchlist(rest);
    }
    if (groupOf(s) !== g) moveToGroup(s, g);
  });
}

export function groupHead(g, n) {
  const closed = watchCollapsed.has(g);
  const name = el("span", { class: "wg-title" }, `${closed ? "▸" : "▾"} ${g || "미분류"}`, el("span", { class: "wg-n" }, String(n)));
  const li = el("li", { class: "wg-head" }, name);
  name.addEventListener("click", () => {
    closed ? watchCollapsed.delete(g) : watchCollapsed.add(g);
    store.save("stocking.watchCollapsed", [...watchCollapsed]);
    renderWatchlist();
  });
  if (g) {
    const gs = state.watchGroups.groups, i = gs.indexOf(g);
    const btn = (label, title, fn) => { const b = el("button", { class: "ghost small", title }, label); b.addEventListener("click", (e) => { e.stopPropagation(); fn(); }); return b; };
    const acts = el("span", { class: "wg-acts" },
      i > 0 ? btn("↑", "카테고리를 위로", () => { const a = [...gs]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; saveGroups(a, state.watchGroups.of); }) : "",
      btn("이름", "카테고리 이름 바꾸기", () => name.replaceChildren(nameInput(g, (v) => {
        if (!v || v === g || gs.includes(v)) return renderWatchlist();
        const of = Object.fromEntries(Object.entries(state.watchGroups.of).map(([s, x]) => [s, x === g ? v : x]));
        saveGroups(gs.map((x) => (x === g ? v : x)), of);
      }))),
      btn("×", "카테고리 지우기 (종목은 미분류로, 관심종목에서 빠지지 않아요)", () => saveGroups(gs.filter((x) => x !== g), state.watchGroups.of)));
    li.append(acts);
  }
  dropOn(li, g, null);
  return li;
}

export function groupPick(s) {
  const sel = el("select", { class: "wg-pick", title: "카테고리 옮기기" },
    el("option", { value: "" }, "미분류"), ...state.watchGroups.groups.map((g) => el("option", { value: g }, g)), el("option", { value: "\u0000new" }, "+ 새 카테고리…"));
  sel.value = groupOf(s);
  sel.addEventListener("click", (e) => e.stopPropagation());
  sel.addEventListener("change", () => {
    sel.blur();                                     // 포커스가 남아 있으면 아래 저장 뒤 다시 그리기를 건너뛴다
    if (sel.value === "\u0000new") { sel.value = groupOf(s); return addGroup((name) => moveToGroup(s, name)); }
    moveToGroup(s, sel.value);
  });
  return sel;
}


export function renderWatchlist() {
  const cur = state.data?.symbol;
  $("#watch-count").textContent = state.watchlist.length || "";
  if (!$("#wg-bar").querySelector("input")) renderWatchBar();
  const list = $("#watch-list");
  // 이름을 치는 중이거나 카테고리 고르기를 연 채로 시세 갱신(1분마다)이 오면 다시 그리지 않는다 (닫혀 버림). 끝나면 다시 그린다
  const act = document.activeElement;
  if (list.contains(act) && (act.classList.contains("wg-name") || act.classList.contains("wg-pick"))) return;
  const row = (s) => {
    const info = state.watchSummary?.[s];
    const ok = info && !info.error;
    const x = el("span", { class: "x", title: "관심종목에서 빼기" }, "×");
    x.addEventListener("click", (e) => { e.stopPropagation(); saveWatchlist(state.watchlist.filter((w) => w !== s)); });
    const dist = ok ? [
      info.support_pct != null ? `지지 ${info.support_pct.toFixed(1)}%` : null,
      info.resistance_pct != null ? `저항 +${info.resistance_pct.toFixed(1)}%` : null,
    ].filter(Boolean).join(" · ") : "";
    const li = el("li", { class: `row2${s === cur ? " active" : ""}`, draggable: "true" },
      logo(s, info?.name), el("span", { class: "nm" }, info?.name || s),
      el("span", { class: "amt" }, ok ? money(info.price, info.currency) : info?.error ? "불러오기 실패" : "…", x),
      el("span", { class: "sub" }, `${s}${dist ? ` · ${dist}` : ""}`, groupPick(s)),
      el("span", { class: `sub r ${ok ? cls(info.change_pct) : ""}`, title: info?.ext ? `정규장 ${pct(info.change_pct)} · ${info.ext.label} ${pct(info.ext.change_pct)} (정규장 종가 대비)` : "" },
        ok ? pct(info.change_pct) : "",
        ok && info.ext ? el("span", { class: `ext ${cls(info.ext.change_pct)}` }, ` ${info.ext.label} ${pct(info.ext.change_pct)}`) : ""));
    li.addEventListener("click", () => load(s));
    li.addEventListener("dragstart", (e) => { dragSym = s; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", s); });
    li.addEventListener("dragend", () => { dragSym = null; });
    dropOn(li, groupOf(s), s);
    return li;
  };
  if (!state.watchlist.length) {
    list.replaceChildren(el("li", { class: "muted" }, "아직 관심종목이 없어요"));
  } else if (!state.watchGroups.groups.length) {
    list.replaceChildren(...state.watchlist.map(row));
  } else {
    const items = [];
    for (const g of [...state.watchGroups.groups, ""]) {
      const syms = state.watchlist.filter((s) => groupOf(s) === g);
      if (!g && !syms.length) continue;               // 미분류가 비었으면 머리도 숨김
      items.push(groupHead(g, syms.length));
      if (!watchCollapsed.has(g)) items.push(...(syms.length ? syms.map(row) : [el("li", { class: "muted wg-empty" }, "비어 있어요. 종목 줄의 카테고리를 고르거나 끌어다 놓기")]));
    }
    list.replaceChildren(...items);
  }
  const starred = state.watchlist.includes(cur);
  $("#watch-toggle").className = `ghost${starred ? " on" : ""}`;
  $("#watch-toggle").textContent = starred ? "★ 관심종목" : "☆ 관심종목";
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  state.watchGroups = { groups: [], of: {} };
  $("#watch-toggle").addEventListener("click", () => {
    const s = state.data?.symbol;
    if (!s) return;
    saveWatchlist(state.watchlist.includes(s) ? state.watchlist.filter((w) => w !== s) : [...state.watchlist, s]);
  });

}
