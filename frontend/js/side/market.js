import { load } from "../chart/loader.js";
import { $, css } from "../core/dom.js";
import { el, fmtIn } from "../core/format.js";
import { store } from "../core/storage.js";
import { updateLiveSubscription } from "../live.js";
import { cls, pct } from "./holdings.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 시장 탭 (지수·선물·국채·원자재·환율·코인) ──
export function sparkline(values, up) {
  const w = 64, h = 22, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / span) * h}`).join(" ");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("class", "spark");
  const pl = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  pl.setAttribute("points", pts);
  pl.setAttribute("fill", "none");
  pl.setAttribute("stroke", up ? css("--up") : css("--down"));
  pl.setAttribute("stroke-width", "1.5");
  svg.append(pl);
  return svg;
}


export const MACRO_CUR = { pt: "PT", pct: "PCT", usd: "USD", krw: "KRW" };

export let marketTimer = null, marketRenderQueued = false;

export async function loadMarket() {
  const box = $("#market-list");
  if (!state.market.length) box.replaceChildren(el("p", { class: "muted" }, "불러오는 중…"));
  const res = await http.fetch("/api/macro");
  const body = await res.json();
  if (!res.ok) return box.replaceChildren(el("p", { class: "muted" }, body.detail || "불러오기 실패"));
  state.market = body.groups;
  renderMarket();
  loadMarketBrief();
  updateLiveSubscription();                    // 실시간 ETF 를 토스 체결로 받기
  clearTimeout(marketTimer);
  marketTimer = setTimeout(() => state.tab === "market" && !$("#app").classList.contains("collapsed") && loadMarket(), 60000);
}


export let briefAt = 0, briefBusy = false;


export async function loadMarketBrief(refresh = false) {
  if (briefBusy || (!refresh && Date.now() - briefAt < 15 * 60000)) return;
  briefAt = Date.now();
  briefBusy = true;
  if (!state.brief || refresh) renderMarketBrief("시장 요약을 만드는 중… (20초쯤 걸려요)");
  try {
    const res = await http.fetch(`/api/macro/summary${refresh ? "?refresh=1" : ""}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "시장 요약을 불러오지 못했어요");
    if (!body.enabled) return ($("#market-brief").hidden = true);       // OPENAI_API_KEY 가 없으면 카드 자체를 안 보인다
    state.brief = body.summary;
    renderMarketBrief();
  } catch (error) {
    briefAt = 0;                                                         // 실패했으면 다음 갱신 때 다시 시도
    renderMarketBrief(state.brief ? undefined : error.message);
  } finally {
    briefBusy = false;
  }
}


export function renderMarketBrief(notice) {
  const box = $("#market-brief");
  box.hidden = false;
  const b = state.brief;
  const fold = el("button", { class: "fold", title: state.briefFolded ? "펼치기" : "접기" }, state.briefFolded ? "▸" : "▾");
  fold.addEventListener("click", () => {
    state.briefFolded = !state.briefFolded;
    store.save("stocking.briefFolded", state.briefFolded);
    renderMarketBrief(notice);
  });
  const moodClass = { "위험 선호": "up", "위험 회피": "down" }[b?.mood] || "flat";
  const head = el("div", { class: "brief-head" }, el("span", { class: "brief-title" }, fold, "미국 시장 요약"),
    b ? el("span", { class: `brief-mood ${moodClass}` }, b.mood) : "");
  box.classList.toggle("folded", state.briefFolded);
  if (state.briefFolded) return box.replaceChildren(head);
  if (!b || notice) return box.replaceChildren(head, el("p", { class: "muted" }, notice || ""));
  const again = el("button", { class: "brief-again", title: "지금 소식으로 다시 만들어요 (AI 를 한 번 더 불러요)" }, "다시 만들기");
  again.addEventListener("click", () => loadMarketBrief(true));
  // 먼저 '어떤 소식이 시장을 움직였나'(근거 기사 링크), 그 아래 지표 3줄
  const drivers = (b.drivers || []).map((d) => el("li", {},
    d.after_close ? el("span", { class: "brief-tag", title: "미국 지수 기준일 장이 끝난 뒤에 나온 소식 (아직 지수에 반영 안 됨)" }, "마감 뒤") : "",
    el("b", {}, d.what), d.effect ? ` ${d.effect}` : "",
    el("div", { class: "brief-src" }, ...d.sources.map((s) =>
      el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", title: s.title }, s.source)))));
  box.replaceChildren(head,
    el("p", { class: "brief-headline" }, b.headline),
    el("div", { class: "brief-sub" }, "시장을 움직인 소식"),
    drivers.length ? el("ol", {}, ...drivers) : el("p", { class: "muted" }, "이 움직임을 설명하는 기사를 찾지 못했어요."),
    el("div", { class: "brief-sub" }, "지표"),
    el("ul", { class: "brief-nums" }, ...b.lines.map((l) => el("li", {}, l))),
    el("p", { class: "muted brief-meta" }, `${b.as_of ? `미국 지수 ${b.as_of} 종가 기준 · ` : ""}야후 파이낸스 · AI 요약`),
    el("p", { class: "muted brief-meta" }, `${b.made_at ? `${b.made_at} 작성 · ` : ""}하루 한 번 만들어요 · `, again));
}


export function marketRow(it) {
  if (it.error) return el("li", { class: "muted" }, `${it.name}: 데이터 없음`);
  const up = it.change >= 0;
  // 금리는 % 가 아니라 bp(0.01%p) 로: '10년 금리 +5bp'
  const chg = it.unit === "pct" ? `${up ? "+" : ""}${it.change_bp.toFixed(1)}bp` : pct(it.change_pct);
  const name = el("span", { class: "nm" }, it.name);
  const li = el("li", { class: `mk${it.symbol === state.data?.symbol ? " active" : ""}`,
                        title: `${it.name} (${it.symbol}) · ${it.live ? "토스 실시간" : `${it.date} 기준, 야후 파이낸스`}` },
    // 실시간 줄은 이름 앞 초록 점 (묶음 제목에 '토스 실시간'), 나머지는 표시 없음
    el("span", { class: "nmw" }, it.live ? el("span", { class: "rt-dot", title: "토스 실시간" }, "●") : "", name),
    sparkline(it.spark, up),
    el("span", { class: "amt" }, fmtIn(it.last, MACRO_CUR[it.unit])),
    el("span", { class: `chg ${cls(it.change)}` }, chg));
  li.addEventListener("click", () => load(it.symbol));
  return li;
}


// 실시간 체결이 여러 개 와도 한 화면 그리기(프레임)에 한 번만 다시 그린다
export function queueMarketRender() {
  if (marketRenderQueued) return;
  marketRenderQueued = true;
  requestAnimationFrame(() => { marketRenderQueued = false; renderMarket(); });
}


export function renderMarket() {
  const tabs = ["전체", ...state.market.map((g) => g.group)];
  if (!tabs.includes(state.marketTab)) state.marketTab = "전체";
  const chips = el("div", { class: "mk-tabs" }, ...tabs.map((t) => {
    const b = el("button", { class: t === state.marketTab ? "on" : "" }, t);
    b.addEventListener("click", () => { state.marketTab = t; store.save("stocking.marketTab", t); renderMarket(); });
    return b;
  }));
  const groups = state.market.filter((g) => state.marketTab === "전체" || g.group === state.marketTab);
  $("#market-list").replaceChildren(chips, ...groups.flatMap((g) => [
    el("div", { class: "mk-group" }, g.group, el("span", { class: g.live ? "rt" : "delay" }, g.live ? "토스 실시간" : "야후 파이낸스")),
    el("ul", { class: "stock-list" }, ...g.items.map(marketRow)),
  ]));
}


export const marketLiveSymbols = () => (state.tab === "market" ? state.market.filter((g) => g.live).flatMap((g) => g.items.map((i) => i.symbol)) : []);


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  state.market = [];
  state.marketTab = store.load("stocking.marketTab", "전체");

  // 미국 시장 요약: 시장을 움직인 소식 + 지표 3줄. 서버가 하루에 한 번만 만들어 저장해 둔다 (그날 처음 열 때 20초쯤 걸림).
  // 여기서는 15분마다 다시 물어보기만 한다 (날이 바뀌었으면 새 요약이 온다). refresh = '다시 만들기'를 눌렀을 때
  state.brief = null;
  state.briefFolded = store.load("stocking.briefFolded", false);
}
