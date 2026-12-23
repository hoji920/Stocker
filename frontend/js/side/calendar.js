import { load } from "../chart/loader.js";
import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { store } from "../core/storage.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 증권 달력 (오른쪽 '달력' 탭): 미국 경제지표 발표 + 실적 발표 ──
// 거르기: 지표는 '중요한 것만(CPI·고용·FOMC …)' / '전체', 실적은 '내 종목만' / '주요 종목 포함'. 고른 건 브라우저에 기억
export const calFilter = { econ: store.load("stocking.cal.econ", "major"), earn: store.load("stocking.cal.earn", "all") };

export let calLoaded = 0;


// 달마다 따로 받는다 (state.calMonths["2026-09"]). 지난 달도 넘겨 보면 그때 받아온다
export async function loadCalendar(force = false) {
  const box = $("#cal-list");
  if (!force && state.calendar && Date.now() - calLoaded < 30 * 60000) return renderCalendar();
  if (force || Date.now() - calLoaded >= 30 * 60000) state.calMonths = {};
  const kst = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
  state.calMonth ??= kst;
  if (!state.calendar) box.replaceChildren(el("p", { class: "muted" }, "달력 불러오는 중… (처음엔 10초쯤)"));
  if (!(await fetchCalMonth(state.calMonth))) return box.replaceChildren(el("p", { class: "muted" }, "달력을 불러오지 못했어요"));
  calLoaded = Date.now();
  renderCalendar();
}


export async function fetchCalMonth(month) {
  state.calMonths ??= {};
  if (state.calMonths[month]) return true;
  const res = await http.fetch(`/api/calendar?month=${month}`).catch(() => null);
  if (!res?.ok) {
    state.calMonths[month] = { failed: (await res?.json().catch(() => null))?.detail || "못 받았어요", days: [] };
    return !!state.calendar;
  }
  const c = await res.json();
  state.calMonths[month] = c;
  state.calendar = { today: c.today, errors: c.errors };
  return true;
}


// 월간 달력 (한국 날짜). 칸마다 중요 지표 짧은 이름 + 실적 수, 누른 날의 상세는 아래에
export function renderCalendar() {
  const c = state.calendar;
  if (!c) return;
  const cur = state.calMonths?.[state.calMonth];
  const loading = !cur;
  const chip = (group, value, label) => {
    const b = el("button", { class: calFilter[group] === value ? "on" : "" }, label);
    b.addEventListener("click", () => { calFilter[group] = value; store.save(`stocking.cal.${group}`, value); renderCalendar(); });
    return b;
  };
  $("#cal-filters").replaceChildren(chip("econ", "major", "중요 지표만"), chip("econ", "all", "지표 전체"),
    chip("earn", "all", "실적: 주요 종목 포함"), chip("earn", "mine", "실적: 내 종목만"));
  const allDays = Object.values(state.calMonths || {}).flatMap((x) => x.days);
  const byDate = Object.fromEntries(allDays.map((d) => [d.date, {
    ...d, econ: d.econ.filter((e) => calFilter.econ === "all" || e.level === 2), earnings: d.earnings.filter((e) => calFilter.earn === "all" || e.mine),
  }]));
  state.calSel ??= c.today;
  const [y, m] = state.calMonth.split("-").map(Number);
  const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  const first = new Date(y, m - 1, 1), startPad = first.getDay();               // 일요일 시작
  const daysIn = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push(el("div", { class: "cal-cell blank" }));
  for (let day = 1; day <= daysIn; day++) {
    const ds = iso(new Date(y, m - 1, day)), d = byDate[ds];
    const shorts = d ? [...new Set(d.econ.filter((e) => e.level === 2).map((e) => e.short))] : [];
    const minor = d ? d.econ.filter((e) => e.level !== 2).length : 0;
    const mine = d ? d.earnings.filter((e) => e.mine).map((e) => e.symbol) : [];
    const others = d ? d.earnings.length - mine.length : 0;
    const cell = el("button", { class: `cal-cell${ds === c.today ? " today" : ""}${ds === state.calSel ? " sel" : ""}${d ? "" : " nodata"}${ds < c.today ? " past" : ""}`,
      title: d ? "" : "자료 범위 밖" },
      el("span", { class: "cal-num" }, String(day)),
      ...shorts.slice(0, 3).map((s) => el("span", { class: "cal-tag econ" }, s)),
      minor && calFilter.econ === "all" && !shorts.length ? el("span", { class: "cal-tag minor" }, `지표 ${minor}`) : "",
      ...mine.slice(0, 3).map((s) => el("span", { class: "cal-tag mine" }, s)),
      others ? el("span", { class: "cal-tag earn" }, `실적 ${others}`) : "");
    if (d) cell.addEventListener("click", () => { state.calSel = ds; renderCalendar(); });
    cells.push(cell);
  }
  const move = async (k) => {
    const dt = new Date(y, m - 1 + k, 1);
    state.calMonth = iso(dt).slice(0, 7);
    renderCalendar();
    if (!state.calMonths?.[state.calMonth]) { await fetchCalMonth(state.calMonth); renderCalendar(); }
  };
  const prev = el("button", { class: "ghost small" }, "‹"), next = el("button", { class: "ghost small" }, "›");
  prev.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  const head = el("div", { class: "cal-head" }, prev, el("b", {}, `${y}년 ${m}월`), next, el("span", { class: "muted" }, loading ? "불러오는 중…" : cur.failed ? cur.failed : "한국 시간"));
  const week = el("div", { class: "cal-grid cal-week" }, ..."일월화수목금토".split("").map((w, i) => el("span", { class: i === 0 ? "sun" : i === 6 ? "sat" : "" }, w)));
  const grid = el("div", { class: "cal-grid" }, ...cells);

  // 고른 날의 상세
  const d = byDate[state.calSel];
  const value = (v) => [v.actual ? `발표 ${v.actual}` : "", v.consensus ? `예상 ${v.consensus}` : "", v.previous ? `이전 ${v.previous}` : ""]
    .filter(Boolean).join(" · ");
  const items = d ? [
    ...d.econ.map((e) => el("li", { class: `cal-ev${e.level === 2 ? " major" : ""}` },
      el("span", { class: "cal-time" }, e.kst_time || "–"),
      el("div", {}, el("b", {}, e.name), ...e.values.map((v) => el("div", { class: "cal-val" }, value(v))).filter((x) => x.textContent)))),
    ...d.earnings.map((e) => {
      const li = el("li", { class: `cal-earn${e.mine ? " mine" : ""}`, title: "누르면 차트로" },
        el("span", { class: "cal-time" }, e.when === "장 후" ? "새벽" : e.when === "장 전" ? "밤" : "실적"),
        el("div", {}, el("b", {}, e.symbol), e.mine ? el("span", { class: "rk" }, "내 종목") : "",
          el("span", { class: "muted" }, ` ${e.quarter} 실적 · ${e.kst_note}`),
          e.eps_estimate != null ? el("div", { class: "cal-val" },
            `EPS 예상 ${e.eps_estimate.toFixed(2)}${e.eps_actual != null ? ` · 발표 ${e.eps_actual.toFixed(2)}` : ""}`) : ""));
      li.addEventListener("click", () => load(e.symbol));
      return li;
    }),
  ] : [];
  const [sy, sm, sd] = state.calSel.split("-").map(Number);
  const detail = el("section", { class: "cal-day" },
    el("div", { class: "cal-date" }, `${sm}월 ${sd}일 (${"일월화수목금토"[new Date(sy, sm - 1, sd).getDay()]})${state.calSel === c.today ? " · 오늘" : ""}`),
    items.length ? el("ul", {}, ...items) : el("p", { class: "muted hint" }, d ? "고른 조건의 일정이 없어요" : "달력에서 날짜를 눌러 보세요 (2년 전 ~ 6달 뒤)"));
  const errs = cur?.errors?.length ? el("p", { class: "muted hint" }, `일부를 못 받았어요: ${cur.errors.join(", ")}`) : "";
  $("#cal-list").replaceChildren(head, week, grid, detail, errs);
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
}
