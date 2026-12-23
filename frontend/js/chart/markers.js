import { isDaily } from "./chart2.js";
import { candles, chart } from "./main-chart.js";
import { $, css } from "../core/dom.js";
import { el } from "../core/format.js";
import { on, state } from "../state.js";

// ── 차트 마커 (뉴스 + 차트 신호) ──
export function newsMarkers() {
  if (!on("news") || !state.news.length || !isDaily()) return [];
  const days = state.data.candles.map((c) => c.time);
  const color = { 호재: css("--up"), 악재: css("--down"), 중립: "#8b95a1" };
  const byDay = new Map();
  for (const n of state.news) {
    const day = days.find((d) => d >= n.date);          // 휴일 뉴스는 다음 거래일에
    if (!day) continue;
    (byDay.get(day) || byDay.set(day, []).get(day)).push(n);
  }
  state.newsByDay = byDay;          // 마우스 올렸을 때 설명 상자용
  // 글자는 기사 수만 (선과 겹쳐도 읽기 쉽게). 제목은 마우스를 올리면
  return [...byDay.entries()].map(([time, list]) => {
    const tone = list.some((n) => n.sentiment === "악재") ? "악재" : list.some((n) => n.sentiment === "호재") ? "호재" : "중립";
    return { time, position: "aboveBar", shape: "circle", color: color[tone], size: 0.6, text: list.length > 1 ? `${list.length}` : "" };
  });
}


export const shownSignals = () => (state.data?.signals?.events || []).filter((e) => state.sigShow.includes(e.type));


export function signalMarkers() {
  if (!on("signals") || !isDaily()) return [];
  // 같은 날 여러 신호는 한 마커로 묶는다 (상승 쪽은 봉 아래, 하락 쪽은 봉 위)
  const groups = new Map();
  for (const e of shownSignals()) {
    const dir = e.dir === "info" ? (e.up_candle ? "bull" : "bear") : e.dir;
    const k = `${e.time}|${dir}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(e);
  }
  // 글자는 가장 최근 신호가 난 3일에만. 나머지는 화살표만 (글자가 겹쳐 차트를 가렸다) — 자세한 건 마우스를 올리면 설명 상자에
  const named = new Set([...new Set([...groups.keys()].map((k) => k.split("|")[0]))].sort().slice(-3));
  return [...groups.entries()].map(([k, list]) => {
    const [time, dir] = k.split("|");
    const bull = dir === "bull";
    const text = !named.has(time) ? "" : list.length > 1 ? `${list[0].short} +${list.length - 1}` : list[0].short;
    return { time, position: bull ? "belowBar" : "aboveBar", shape: bull ? "arrowUp" : "arrowDown",
             color: bull ? css("--up") : css("--down"), size: text ? 0.9 : 0.6, text };
  });
}


export function renderMarkers() {
  if (!state.data) return candles.setMarkers([]);
  const all = [...newsMarkers(), ...signalMarkers()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  candles.setMarkers(all);
}


// 마커가 있는 날에 마우스를 올리면: 그날 신호·뉴스를 풀어서 보여주는 작은 상자
export const timeKey = (t) => (typeof t === "object" && t ? `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}` : t);

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  chart.subscribeCrosshairMove((p) => {
    const tip = $("#tip");
    if (!p.time || !p.point || !state.data || !isDaily()) return (tip.hidden = true);
    const day = timeKey(p.time);
    const sigs = on("signals") ? shownSignals().filter((e) => e.time === day) : [];
    const news = on("news") ? state.newsByDay?.get(day) || [] : [];
    if (!sigs.length && !news.length) return (tip.hidden = true);
    tip.replaceChildren(el("div", { class: "tip-day" }, day),
      ...sigs.map((e) => el("div", { class: `tip-sig ${e.dir}` }, `${e.dir === "bear" ? "▼" : "▲"} ${e.name}${e.note ? ` · ${e.note}` : ""}`)),
      ...(news.length ? [el("div", { class: "tip-news" }, `뉴스 ${news.length}건`),
        ...news.slice(0, 3).map((n) => el("div", { class: "tip-nt" }, `[${n.sentiment}] ${n.title}`))] : []));
    tip.hidden = false;
    const wrap = $(".chart-wrap").getBoundingClientRect();
    const x = Math.min(p.point.x + 14, wrap.width - tip.offsetWidth - 8);
    const y = Math.max(8, Math.min(p.point.y + 14, wrap.height - tip.offsetHeight - 8));
    tip.style.transform = `translate(${x}px, ${y}px)`;
  });

}
