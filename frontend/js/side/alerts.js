import { load } from "../chart/loader.js";
import { $ } from "../core/dom.js";
import { banner, el } from "../core/format.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 알림 ──
export const timeOf = (iso) => iso.slice(5, 16).replace("T", " ");


// 급등락 알림 등에 붙는 근거 기사 링크 (클릭해도 종목 이동은 안 함)
export function sourceLinks(sources, label = "근거 기사") {
  if (!sources?.length) return "";
  return el("div", { class: "srcs" }, el("span", { class: "muted" }, `${label} `),
    ...sources.map((s, i) => {
      const a = el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", title: `${s.date} · ${s.source}` }, `[${i + 1}] ${s.title}`);
      a.addEventListener("click", (e) => e.stopPropagation());
      return a;
    }));
}


export function alertItem(ev) {
  const li = el("li", { class: `ev-${ev.type}` },
    el("b", {}, ev.title, el("span", { class: "t" }, timeOf(ev.at))),
    el("p", {}, ev.body), sourceLinks(ev.sources, ev.found === false ? "참고 기사" : "근거 기사"));
  li.addEventListener("click", () => load(ev.symbol));
  return li;
}


export function toast(ev) {
  const card = el("div", { class: `card ev-${ev.type}` }, el("b", {}, ev.title), el("p", {}, ev.body),
    sourceLinks(ev.sources, ev.found === false ? "참고 기사" : "근거 기사"));
  card.addEventListener("click", () => { if (ev.symbol) load(ev.symbol); card.remove(); });
  $("#toasts").prepend(card);
  setTimeout(() => card.remove(), 12000);
  if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
    const n = new Notification(ev.title, { body: ev.body, tag: ev.key });
    n.onclick = () => { window.focus(); load(ev.symbol); };
  }
}


export function onAlert(ev) {
  $("#alerts").querySelector(".muted")?.remove();
  $("#alerts").prepend(alertItem(ev));
  if (state.tab !== "alerts" || $("#app").classList.contains("collapsed")) $("#alert-badge").hidden = false;
  toast(ev);
  if (ev.kind === "condition") loadConditions();          // 꺾임·돌파가 나면 그 조건은 끝 → 목록에서 빠진다
  if (ev.symbol === state.data?.symbol) $("#chart").animate([{ outline: "2px solid var(--resistance)" }, { outline: "none" }], 1500);
}


// 지켜보는 조건 (질문 탭에서 '그때 알려줘'로 만든 것): 구간 도착·꺾임·돌파, RSI 위로·꺾임
export async function loadConditions() {
  const res = await http.fetch("/api/conditions").catch(() => null);
  if (!res?.ok) return;
  const { active } = await res.json();
  const box = $("#cond-box");
  if (!active.length) return box.replaceChildren();
  box.replaceChildren(el("div", { class: "brief-sub" }, `지켜보는 조건 ${active.length}개`),
    el("ul", { class: "cond-list" }, ...active.map((c) => {
      const x = el("button", { class: "ghost small", title: "이 조건 알림 지우기" }, "지우기");
      x.addEventListener("click", async () => { await http.fetch(`/api/conditions/${c.id}`, { method: "DELETE" }); loadConditions(); });
      const seen = c.state?.reached ? " · 구간 도착함" : c.state?.peak != null ? ` · RSI 최고 ${c.state.peak}` : "";
      const name = el("b", {}, `${c.name} (${c.symbol})`);
      name.addEventListener("click", () => load(c.symbol));
      return el("li", {}, el("div", {}, name, el("span", { class: "muted" }, ` ${c.text}${seen} · ${c.created}부터`)), x);
    })));
}


export async function initAlerts() {
  const status = await (await http.fetch("/api/status")).json();
  const a = status.alert;
  $("#alert-status").textContent = status.toss
    ? `관심종목을 ${a.poll_sec}초마다 확인해요. 지지/저항선·추세선·내가 그은 선까지 ${a.near_pct}% 이내로 오거나 넘으면, `
      + "그리고 장 마감 후 차트 신호가 확정되면 알려줘요."
      + (status.telegram ? " 텔레그램 전송 켜짐." : "")
    : "토스 API 키가 있어야 알림이 동작해요.";
  const items = (await (await http.fetch("/api/alerts?limit=30")).json()).items;
  $("#alerts").replaceChildren(...(items.length ? items.map(alertItem) : [el("li", { class: "muted" }, "아직 알림이 없어요")]));

  loadConditions();
  const es = new EventSource("/api/alerts/stream");
  es.onmessage = (m) => onAlert(JSON.parse(m.data));

  const btn = $("#notify-btn");
  if (!("Notification" in window) || Notification.permission === "granted") btn.hidden = true;
  btn.addEventListener("click", async () => { if ((await Notification.requestPermission()) === "granted") btn.hidden = true; });
  $("#check-btn").addEventListener("click", async () => {
    const res = await http.fetch("/api/alerts/check", { method: "POST" });
    const body = await res.json();
    if (!res.ok) return banner(body.detail, "error");
    if (!body.new.length) toast({ type: "info", title: "새 알림 없음", body: "관심종목 모두 선 근처가 아니거나, 오늘 이미 알린 선이에요.", key: "none" });
  });
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
}
