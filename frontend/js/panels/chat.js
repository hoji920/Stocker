import { renderDrawings } from "../chart/drawing.js";
import { toggleLayer } from "../chart/indicators.js";
import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { store } from "../core/storage.js";
import { isPhone, setTab } from "../layout.js";
import { updateLiveSubscription } from "../live.js";
import { VIEW_NAMES } from "./judgments.js";
import { loadRulesCheck } from "./rules.js";
import { loadConditions } from "../side/alerts.js";
import { loadWatchSummary, renderWatchlist, setWatch } from "../side/watchlist.js";
import { on, state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// AI 답은 **굵게** 와 '- 목록' 정도만 쓴다 → 그것만 안전하게 그린다 (HTML 로 넣지 않는다)
export function richText(text) {
  return text.split("\n").filter((l) => l.trim()).map((line) => {
    const item = /^\s*[-•]\s+/.test(line);
    const node = el("div", { class: item ? "chat-li" : "" });
    line.replace(/^\s*[-•]\s+/, "").split("**").forEach((part, i) => part && node.append(i % 2 ? el("b", {}, part) : part));
    return node;
  });
}


// 대화는 이 브라우저에 저장해서 새로고침해도 이어진다 (서버엔 안 남는다). '새 대화'를 누르면 지운다. 최근 50개까지만
export const CHAT_KEY = "stocking.chat";

export const saveChat = () => store.save(CHAT_KEY, state.chat.slice(-50));

export const CHAT_STARTERS = ["지금 내 규칙으로 어때?", "관심종목 중 내 규칙에 맞는 건?", "내 규칙이 이 종목 과거엔 어땠어?", "내 계좌 비중 정리해줘",
  "오늘 왜 움직였어?", "목표가에 알림 걸어줘"];

export function renderChat(pending) {
  saveChat();                                                     // 대화·확인 버튼 상태가 바뀔 때마다 여기를 지난다
  const log = $("#chat-log");
  log.hidden = !state.chat.length && !pending;
  log.replaceChildren(...state.chat.map((m) => el("div", { class: `chat-msg ${m.role}` },
    ...(m.role === "user" ? [m.content] : richText(m.content)),
    ...(m.actions || []).map(actionCard),
    m.meta ? el("div", { class: "chat-meta" }, m.meta) : "")),
    pending ? el("div", { class: "chat-msg assistant pending" }, el("i", {}), el("i", {}), el("i", {})) : "");
  $("#chat-starters").hidden = state.chat.length > 0;          // 대화가 시작되면 추천 질문은 접는다
  $("#chat-send").disabled = !!pending;
  log.lastElementChild?.scrollIntoView({ block: "nearest" });
}

// AI 가 '대신 해줄 일'은 여기 버튼으로만 실행된다 (관심종목·수평선 알림·내 규칙). 누르기 전에는 아무것도 바뀌지 않는다
export function actionCard(a) {
  if (a.state === "done") return el("div", { class: "chat-action done" }, `✓ ${a.label}`);
  if (a.state === "cancelled") return el("div", { class: "chat-action cancelled" }, `취소함 · ${a.label}`);
  const ok = el("button", { type: "button", class: "small" }, a.state === "busy" ? "실행 중…" : "확인");
  const no = el("button", { type: "button", class: "ghost small" }, "취소");
  ok.disabled = no.disabled = a.state === "busy";
  ok.addEventListener("click", () => runAction(a));
  no.addEventListener("click", () => { a.state = "cancelled"; renderChat(); });
  return el("div", { class: "chat-action" }, el("div", { class: "chat-action-label" }, a.label),
    a.error ? el("div", { class: "chat-action-error" }, a.error) : "", el("div", { class: "chat-action-btns" }, ok, no));
}


export async function runAction(a) {
  a.state = "busy"; a.error = "";
  renderChat();
  try {
    const res = await http.fetch("/api/agent/act", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: a.kind, symbol: a.symbol, price: a.price, changes: a.changes }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "실행하지 못했어요");
    a.state = "done";
    if (a.kind === "alert_zone" || a.kind === "alert_rsi") loadConditions();
    // 바뀐 것을 화면에 반영: 관심종목 / 지금 보는 종목의 선 / 내 규칙 카드
    if (a.kind !== "rules_update") {
      setWatch(await (await http.fetch("/api/watchlist")).json());
      renderWatchlist();
      loadWatchSummary();
      updateLiveSubscription();
    }
    if (a.kind === "alert_line" && a.symbol === state.data?.symbol) {
      state.drawings = (await (await http.fetch(`/api/drawings/${encodeURIComponent(a.symbol)}`)).json()).items;
      if (!on("drawings")) toggleLayer("drawings");
      renderDrawings();
    }
    if (a.kind === "rules_update") loadRulesCheck();
  } catch (error) {
    a.state = ""; a.error = error.message;
  }
  renderChat();
}


// 종목을 말하지 않고 물으면 '지금 보고 있는 종목' 얘기로 알아듣는다 → 그게 뭔지 보여준다
export function renderChatContext() {
  const d = state.data;
  $("#chat-context").replaceChildren(...(d && !d.macro
    ? [el("span", { class: "muted" }, "지금 보는 종목"), el("b", {}, `${d.name} (${d.symbol})`)]
    : [el("span", { class: "muted" }, "지금은 종목 없이 물어봐요 (종목 이름을 같이 말해주세요)")]));
}

export function openChat() {
  setTab("ask");
  if (!isPhone()) $("#chat-input").focus();
}

export async function askAgent(text) {
  if (!text || state.chatBusy) return;
  state.chatBusy = true;
  state.chat.push({ role: "user", content: text });
  renderChat(true);
  try {
    const res = await http.fetch("/api/agent/chat", { method: "POST", headers: { "Content-Type": "application/json" },
      // 오류 안내는 대화가 아니라서 AI 에 안 보낸다
      body: JSON.stringify({ messages: state.chat.filter((m) => m.meta !== "오류").map(({ role, content }) => ({ role, content })),
        symbol: state.data?.macro ? null : state.data?.symbol }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "답을 받지 못했어요");
    const views = (body.views || []).map((v) => `판단 기록: ${v.symbol} ${VIEW_NAMES[v.view]}${v.counted ? "" : " (오늘 처음 것만 채점)"}`);
    state.chat.push({ role: "assistant", content: body.answer, actions: body.actions || [],
      meta: [body.steps.length ? `찾아본 것: ${body.steps.join(" → ")}` : "", ...views, `토큰 ${body.tokens.toLocaleString()}`].filter(Boolean).join(" · ") });
  } catch (error) {
    state.chat.push({ role: "assistant", content: error.message, meta: "오류" });
  } finally {
    state.chatBusy = false;
    renderChat();
  }
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  state.chat = store.load(CHAT_KEY, []).map((m) => ({ ...m, actions: (m.actions || []).map((a) => (a.state === "busy" ? { ...a, state: "" } : a)) }));
  $("#ask-open").addEventListener("click", openChat);
  $("#chat-clear").addEventListener("click", () => { state.chat = []; renderChat(); });
  $("#chat-starters").replaceChildren(...CHAT_STARTERS.map((q) => {
    const b = el("button", { type: "button", class: "chip" }, q);
    b.addEventListener("click", () => askAgent(q));
    return b;
  }));
  renderChat();

  $("#chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#chat-input");
    const text = input.value.trim();
    input.value = "";
    askAgent(text);
  });

}
