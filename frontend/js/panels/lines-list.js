import { isDaily } from "../chart/chart2.js";
import { saveDrawings } from "../chart/drawing.js";
import { toggleLayer } from "../chart/indicators.js";
import { autoItems, isVisible, itemColor, renderLevels, renderTrendlines, setFocus } from "../chart/lines.js";
import { chart } from "../chart/main-chart.js";
import { $ } from "../core/dom.js";
import { el, fmt } from "../core/format.js";
import { store } from "../core/storage.js";
import { toast } from "../side/alerts.js";
import { heldOf, money, pct, qty } from "../side/holdings.js";
import { on, state } from "../state.js";
import { loadAiStatus } from "../status.js";

// ── 사이드 패널 ──
export function renderSide() {
  const d = state.data;
  const cards = [...d.insights];
  const held = heldOf(d.symbol);
  if (held) {
    const near = d.levels.support[0];
    cards.unshift({
      kind: "holding",
      title: `내 평단 ${money(held.avg_price, held.currency)} · ${pct(held.pl_rate)}`,
      body: `${qty(held.quantity)}주 보유, 평가금액 ${money(held.market_value, held.currency)}.`
        + (near ? ` 가장 가까운 지지선(${fmt(near.price)})은 평단 대비 ${pct((near.price / held.avg_price - 1) * 100)} 위치예요.` : ""),
    });
  }
  // 차트에 꺼둔 레이어의 설명 카드는 숨긴다 (추세/RSI 요약은 항상)
  const layerOf = { support: "levels", resistance: "levels", alert: "levels", trendline: "trend", broken: "trend", channel: "channel", holding: "avg" };   // 52주 최고·최저 카드는 항상
  const visible = cards.filter((c) => !layerOf[c.kind] || on(layerOf[c.kind]));
  $("#insights").replaceChildren(...visible.map((i) =>
    el("div", { class: `card ${i.kind}` }, el("b", {}, i.title), el("p", {}, i.body))));
}


// ── 오른쪽 '자동으로 그은 선' 목록: 후보 보기 · 근거 보기 · 내 선으로 쓰기 ──
export const AUTO_GROUPS = [
  ["level", "수평 지지/저항선", "levels"],
  ["trend", "추세선 (후보 중 고르기)", "trend"],
  ["channel", "추세 채널", "channel"],
];


export function renderAutoLines() {
  const box = $("#auto-lines");
  if (!state.data) return box.replaceChildren();
  const items = autoItems();
  const last = state.data.candles.at(-1).close;
  const sections = [];
  for (const [group, title, layer] of AUTO_GROUPS) {
    const list = items.filter((x) => x.group === group);
    const head = el("div", { class: "al-head" }, el("span", {}, title));
    if (!on(layer)) {
      const btn = el("button", { class: "ghost small" }, "차트에 켜기");
      btn.addEventListener("click", () => toggleLayer(layer));
      head.append(btn);
      sections.push(head);
      continue;
    }
    sections.push(head);
    if (!list.length) { sections.push(el("p", { class: "muted hint" }, "뚜렷한 선을 못 찾았어요")); continue; }
    for (const it of list) {
      const shown = isVisible(it), focused = state.focus === it.id;
      const color = itemColor(it);
      const eye = el("button", { class: `ghost small eye${shown ? " on" : ""}`, title: shown ? "차트에서 숨기기" : "차트에 보이기" }, shown ? "보임" : "숨김");
      eye.addEventListener("click", (e) => {
        e.stopPropagation();
        state.vis[it.id] = !shown;
        if (shown && state.focus === it.id) state.focus = null;
        renderLevels(); renderTrendlines(); renderAutoLines();
      });
      const use = el("button", { class: "ghost small", title: "내가 그은 선으로 저장 → 관심종목이면 닿을 때 알림" }, "이 선 쓰기");
      use.addEventListener("click", (e) => { e.stopPropagation(); adopt(it); });
      const dist = ((it.now / last - 1) * 100);
      const row = el("li", { class: `al${focused ? " focus" : ""}${shown ? "" : " off"}` },
        el("div", { class: "al-main" },
          el("i", { style: `background:${color}` }),
          el("span", { class: "nm" }, it.name, it.rank > 1 ? el("span", { class: "rk" }, `후보${it.rank}`) : "",
            it.tentative ? el("span", { class: "rk", title: "두 점만 이은 선. 세 번째로 닿아야 확인된 추세선으로 봐요" }, "임시") : "",
            it.broken ? el("span", { class: "rk", title: "최근에 종가가 이 선을 넘었어요. 참고용으로만 흐리게 남겨 둔 선이에요" }, it.reclaimed ? "깨졌다 회복" : "최근 깨짐") : "",
            it.channel?.other_far ? el("span", { class: "rk", title: "채널 반대편 선이 현재가에서 너무 멀어요. 이 줄을 고르면 그려요" }, "반대편 멂") : "",
            it.atPrice ? el("span", { class: "rk", title: "현재가가 이 가격대에 걸쳐 있어요. 종가가 허용폭 넘게 벗어나야 뚫린 걸로 봐요" }, "걸쳐 있음") : ""),
          el("span", { class: "px" }, `${fmt(it.now)} ${dist >= 0 ? "+" : ""}${dist.toFixed(1)}%`)),
        focused ? el("p", { class: "why" }, `차트의 점들이 이 선이 닿은 곳이에요. ${it.why}`) : "",
        el("div", { class: "al-act" }, eye, use));
      row.addEventListener("click", () => setFocus(it.id));
      sections.push(row);
    }
  }
  box.replaceChildren(el("ul", {}, ...sections.map((s) => (s.tagName === "LI" ? s : el("li", { class: "al-sec" }, s)))));
}


export async function adopt(it) {
  const d = state.data;
  const lastTime = d.candles.at(-1).time;
  const id = Date.now().toString(36);
  let drawing;
  if (it.group === "level") {
    drawing = { id, type: "horizontal", p1: { time: String(lastTime), price: it.price } };
  } else if (!isDaily()) {
    return toast({ type: "info", title: "일봉에서 쓸 수 있어요", body: "비스듬한 선은 날짜 기준으로 저장돼서 '일' 봉에서 '이 선 쓰기'를 눌러주세요." });
  } else if (it.group === "trend") {
    drawing = { id, type: "trend", p1: { time: it.points[0].time, price: it.points[0].value }, p2: { time: it.points[1].time, price: it.points[1].value } };
  } else {
    const ch = it.channel;
    drawing = { id, type: "channel", p1: { time: ch.base[0].time, price: ch.base[0].value },
      p2: { time: ch.base[1].time, price: ch.base[1].value }, p3: { time: ch.other[0].time, price: ch.other[0].value } };
  }
  if (!on("drawings")) toggleLayer("drawings");
  await saveDrawings([...state.drawings, drawing]);
  const watched = state.watchlist.includes(d.symbol);
  toast({ type: "info", title: "내 선에 추가했어요", body: watched ? "이 선에 닿거나 넘으면 알림이 와요." : "관심종목(☆)에 넣으면 이 선에 닿을 때 알림이 와요." });
}


export function renderNews(payload) {
  const box = $("#news-summary");
  box.replaceChildren();
  if (!payload.source_enabled) {
    const key = state.data.market === "KR" ? "네이버 검색 API 키(NAVER_CLIENT_ID/SECRET)" : "FINNHUB_API_KEY";
    box.append(el("p", { class: "muted" }, `.env 에 ${key}를 넣으면 뉴스가 나와요.`));
  }
  if (payload.summary?.error) {                // 요약 실패는 '중립'이 아니다 → 분위기를 쓰지 않고 이유만
    box.append(el("p", { class: "muted" }, `AI 요약을 못 만들었어요. ${payload.summary.error}. 아래 기사 목록은 그대로 볼 수 있어요.`));
    loadAiStatus();
  } else if (payload.summary) {
    box.append(el("b", {}, `전반적 분위기: ${payload.summary.tone}`),
      el("ol", {}, ...payload.summary.lines.map((l) => el("li", {}, l))));
  } else if (payload.ai_pending) {
    box.append(el("p", { class: "muted" }, state.newsRefining === state.data.symbol
      ? "AI 가 이 종목과 무관한 기사를 거르고 요약하는 중…" : "아직 AI 로 정리하지 않은 기사 목록이에요."));
  } else if (payload.items.length && !payload.summary_enabled) {
    box.append(el("p", { class: "muted" }, "OPENAI_API_KEY 를 넣으면 3줄 요약과 호재/악재 태그가 붙어요."));
  }
  // 미국 종목은 한국어 기사(네이버)와 영어 기사를 탭으로 나눈다. 고른 탭은 기억해둔다
  const count = (lang) => payload.items.filter((n) => n.lang === lang).length;
  const split = state.data.market !== "KR" && payload.items.length > 0;
  let lang = store.load("stocking.newsLang", "ko");
  if (split && !count(lang)) lang = lang === "ko" ? "en" : "ko";      // 고른 쪽이 비어 있으면 있는 쪽을 보여준다
  if (split) {
    box.append(el("div", { class: "seg news-seg" }, ...[["ko", "한국 뉴스"], ["en", "미국 뉴스"]].map(([id, label]) => {
      const b = el("button", { class: id === lang ? "on" : "" }, `${label} ${count(id)}`);
      b.addEventListener("click", () => { store.save("stocking.newsLang", id); renderNews(payload); });
      return b;
    })));
  }
  const items = split ? payload.items.filter((n) => n.lang === lang) : payload.items;
  $("#news").replaceChildren(...items.map((n) => {
    const li = el("li", {},
      payload.ai_pending ? "" : el("span", { class: `tag ${n.sentiment}` }, n.sentiment),     // 호재/악재는 AI 가 정리한 뒤에
      el("a", { href: n.url, target: "_blank", rel: "noopener noreferrer" }, n.title),
      el("div", { class: "meta" }, `${n.date} · ${n.source}`));
    li.addEventListener("click", (e) => { if (e.target.tagName !== "A") focusDate(n.date); });
    return li;
  }));
  if (!payload.items.length && payload.source_enabled) $("#news").append(el("li", { class: "muted" }, "최근 뉴스가 없어요"));
}


export function focusDate(date) {
  const days = state.data.candles.map((c) => c.time);
  const idx = days.findIndex((d) => d >= date);
  if (idx < 0) return;
  chart.timeScale().setVisibleLogicalRange({ from: idx - 30, to: idx + 15 });
}

