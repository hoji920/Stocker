import { isDaily } from "../chart/chart2.js";
import { toggleLayer } from "../chart/indicators.js";
import { renderTrendlines } from "../chart/lines.js";
import { renderMarkers, shownSignals } from "../chart/markers.js";
import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { store } from "../core/storage.js";
import { focusDate } from "./lines-list.js";
import { on, state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 차트 패턴 탭 ──
export function evidenceText(ev, bear) {
  if (!ev || ev.n == null) return "아직 검증 숫자가 없어요 (python -m research.patterns_backtest).";
  const r = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
  const zero = ev.x20_lo <= 0 && ev.x20_hi >= 0;
  const word = bear ? "이탈" : "돌파";
  return `검증(80종목·약 8년, ${word} ${Math.round(ev.n).toLocaleString()}건): ${word} 후 20봉 수익이 그 종목 평소보다 ${r(ev.x20)} `
    + `(95% 구간 ${r(ev.x20_lo)} ~ ${r(ev.x20_hi)})${zero ? " — 아무 날 산 것과 차이가 없었어요." : "."}`
    + (ev.x60 != null ? ` 60봉 뒤 ${r(ev.x60)}.` : "");
}


export function renderPatterns() {
  const list = $("#pattern-list");
  if (!state.data) return list.replaceChildren();
  if (!isDaily()) return list.replaceChildren(el("li", { class: "muted" }, "차트 패턴은 '일' 봉에서 찾아요"));
  const pats = state.data.patterns || [];
  const evs = state.data.pattern_evidence || {};
  if (!pats.length) {
    return list.replaceChildren(el("li", { class: "muted" }, "지금 형성 중이거나 최근 10봉 안에 돌파·이탈한 패턴이 없어요. 과거 기록은 '차트 신호' 탭에 있어요."));
  }
  list.replaceChildren(...pats.map((p) => {
    const focused = state.patFocus === p.id;
    const bear = p.dir === "bear";
    const badge = el("span", { class: `pbadge ${p.status === "형성 중" ? "form" : p.status === "실패" ? "novol" : "brk"}` }, p.status);
    const side = el("span", { class: `pbadge ${bear ? "bear" : "bull"}` }, bear ? "하락형" : "상승형");
    const vol = p.volume_confirmed == null ? "" : el("span", { class: `pbadge ${p.volume_confirmed ? "vol" : "novol"}` },
      p.volume_confirmed ? "거래량 동반" : "거래량 부족");
    const li = el("li", { class: `pat${focused ? " focus" : ""}` },
      el("b", {}, p.name, side, badge, vol, el("span", { class: "t" }, p.break_time || `${p.start}~`)),
      el("p", {}, p.why),
      el("p", { class: "muted" }, p.desc),
      el("p", { class: "ev" }, evidenceText(evs[p.type], bear)));
    li.addEventListener("click", () => {
      state.patFocus = focused ? null : p.id;
      if (!on("patterns")) toggleLayer("patterns");
      renderTrendlines(); renderPatterns();
    });
    return li;
  }));
}


// ── 차트 신호 패널 ──
// 기준선(아무 날 샀을 때)을 같이 보여준다: 오르는 종목에선 하락 신호 뒤에도 평균이 +로 나오기 때문
export function statText(st, minSample = 5) {
  if (!st || !st.n20) return "이 종목에선 과거 기록이 부족해요.";
  if (st.n20 < minSample) return `이 종목에선 과거 ${st.n20}번뿐이라 숫자로 판단하기 어려워요.`;
  const r = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
  const base = st.base20 == null ? "" : ` (아무 날 샀을 때 ${r(st.base20)})`;
  return `과거 ${st.count}번 · 20거래일 뒤 평균 ${r(st.avg20)}${base} · 오른 경우 ${st.up20}/${st.n20}`;
}


export function renderSignals() {
  const list = $("#signals");
  const sig = state.data?.signals;
  if (!sig) {
    $("#sig-through").textContent = "";
    return list.replaceChildren(el("li", { class: "muted" }, "차트 신호는 장 마감 확정 일봉 기준이라 '일' 봉에서 보여요"));
  }
  $("#sig-through").textContent = sig.confirmed_through ? `${sig.confirmed_through.slice(5)} 종가까지 확정` : "";
  const items = shownSignals().slice(-10).reverse();
  if (!items.length) return list.replaceChildren(el("li", { class: "muted" }, "표시할 신호가 없어요 (설정에서 종류를 골라요)"));
  list.replaceChildren(...items.map((e) => {
    const cat = state.sigCatalog[e.type] || {};
    const isNew = e.time === sig.confirmed_through;
    const li = el("li", { class: e.dir },
      el("b", {}, e.name, isNew ? el("span", { class: "new" }, "최신") : "", el("span", { class: "t" }, e.time)),
      el("p", {}, `${e.note ? `${e.note}. ` : ""}${cat.desc || ""}`),
      el("p", { class: "stat" }, statText(sig.stats[e.type], sig.min_sample)));
    li.addEventListener("click", () => focusDate(e.time));
    return li;
  }));
}


export async function loadSignalSettings() {
  const res = await http.fetch("/api/signals/settings");
  if (!res.ok) return;
  const body = await res.json();
  state.sigCatalog = body.catalog;
  state.sigAlert = body.alert_types;
  renderSignalSettings();
}


export function renderSignalSettings() {
  const box = $("#sig-settings");
  const dirColor = { bull: "var(--up)", bear: "var(--down)", info: "#8b95a1" };
  const check = (checked, onChange) => {
    const cb = el("input", { type: "checkbox" });
    cb.checked = checked;
    cb.addEventListener("change", () => onChange(cb.checked));
    return cb;
  };
  const rows = Object.entries(state.sigCatalog).map(([id, cat]) => el("tr", { title: cat.desc },
    el("td", {}, el("span", { class: "dir", style: `background:${dirColor[cat.dir]}` }), cat.name),
    el("td", {}, check(state.sigShow.includes(id), (v) => {
      state.sigShow = v ? [...state.sigShow, id] : state.sigShow.filter((s) => s !== id);
      store.save("stocking.sigShow", state.sigShow);
      if (v && !on("signals")) toggleLayer("signals");     // '차트 신호' 표시가 꺼져 있으면 체크해도 아무것도 안 보인다
      renderMarkers();
      renderSignals();
    })),
    el("td", {}, check(state.sigAlert.includes(id), async (v) => {
      const types = v ? [...state.sigAlert, id] : state.sigAlert.filter((s) => s !== id);
      const res = await http.fetch("/api/signals/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alert_types: types }) });
      if (res.ok) state.sigAlert = (await res.json()).alert_types;
    }))));
  box.replaceChildren(
    el("p", { class: "muted hint" }, "빨강=상승 쪽, 파랑=하락 쪽 신호. 알림은 관심종목에서 장 마감 후 확정된 신호만 와요."),
    el("table", {}, el("tr", {}, el("th", {}, "신호"), el("th", {}, "차트"), el("th", {}, "알림")), ...rows));
}

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#sig-settings-btn").addEventListener("click", () => { $("#sig-settings").hidden = !$("#sig-settings").hidden; });

}
