import { $ } from "../core/dom.js";
import { el } from "../core/format.js";
import { cls } from "../side/holdings.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 내 규칙 (차트 아래 탭) + 질문 (오른쪽 탭) ──
// 내 규칙: 내가 정한 조건(지지 근처·채널 하단에서 매수, 저항이 목표)에 지금 가격이 해당하는지. 서버가 계산만 한다 (AI 아님, 토큰 0)
// 질문: 물어볼 때만 AI 가 차트·뉴스·시장·보유 종목을 찾아보고 답한다. 주문 기능은 없다
export async function loadRulesCheck() {
  const d = state.data;
  if (!d || state.stockTab !== "ask") return;
  const box = $("#rules-card");
  if (d.macro) return box.replaceChildren(el("p", { class: "muted" }, "지수·금리 같은 지표에는 매매 규칙을 대조하지 않아요."));
  if (state.rulesCheck?.symbol !== d.symbol) box.replaceChildren(el("p", { class: "muted" }, "규칙에 대조하는 중…"));
  // 화면에 떠 있는 실시간 가격으로 대조한다 (서버의 일봉은 몇 분씩 캐시돼서 헤더 가격과 어긋났다)
  const live = state.lastShown ? `?price=${state.lastShown}` : "";
  const res = await http.fetch(`/api/rules/check/${encodeURIComponent(d.symbol)}${live}`);
  if (state.data?.symbol !== d.symbol) return;
  const body = await res.json();
  if (!res.ok) return box.replaceChildren(el("p", { class: "muted" }, body.detail || "규칙을 대조하지 못했어요"));
  state.rulesCheck = body;
  renderRulesCard();
}


// 손절 ─ 지지 ─ 현재가 ─ 목표 를 한 줄 위에. 목표나 손절을 못 정했으면 그리지 않는다
export function ruleLadder(r) {
  if (!r.target || !r.stop) return "";
  const pts = [["stop", "손절", r.stop.price], ...(r.support ? [["support", "지지", r.support.price]] : []),
               ["now", "현재가", r.price], ["target", "목표", r.target.price]];
  const lo = Math.min(...pts.map((p) => p[2])), hi = Math.max(...pts.map((p) => p[2]));
  const at = (v) => (hi === lo ? 50 : ((v - lo) / (hi - lo)) * 100);
  return el("div", { class: "ladder" },
    el("div", { class: "ladder-track" },
      el("div", { class: "ladder-risk", style: `left:${at(r.stop.price)}%;width:${Math.max(0, at(r.price) - at(r.stop.price))}%` }),
      el("div", { class: "ladder-gain", style: `left:${at(r.price)}%;width:${Math.max(0, at(r.target.price) - at(r.price))}%` }),
      ...pts.map(([kind, , v]) => el("i", { class: `ladder-dot ${kind}`, style: `left:${at(v)}%` }))),
    el("div", { class: "ladder-labels" }, ...pts.map(([kind, label, v]) =>
      el("span", { class: kind, style: `left:${at(v)}%` }, label))));
}


export function renderRulesCard() {
  const r = state.rulesCheck;
  const sp = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
  const tile = (label, value, sub, kind = "") => el("div", { class: `rule-tile ${kind}` },
    el("span", { class: "rule-label" }, label), el("strong", {}, value), el("span", { class: "rule-sub" }, sub || ""));
  const tiles = [
    r.target ? tile(`매도 목표 · ${r.target.name}`, r.target.text, sp(r.target.pct), "target") : tile("매도 목표", "못 정함", "위에 저항선이 없어요"),
    r.stop ? tile("손절 기준", r.stop.text, sp(r.stop.pct), "stop") : tile("손절 기준", "못 정함", ""),
    tile("손익비", r.rr == null ? "-" : r.rr.toFixed(2), `내 기준 ${r.rules.min_rr} 이상`, r.rr != null && r.rr >= r.rules.min_rr ? "ok" : ""),
  ];
  const h = r.holding;
  const mine = h ? el("div", { class: "rule-mine" },
    el("span", {}, "내 평단 ", el("b", {}, h.avg_text)),
    el("span", { class: cls(h.pl_rate) }, `지금 ${sp(h.pl_rate)}`),
    h.target_from_avg_pct != null ? el("span", {}, `목표가면 ${sp(h.target_from_avg_pct)}`) : "",
    h.stop_from_avg_pct != null ? el("span", {}, `손절이면 ${sp(h.stop_from_avg_pct)}`) : "") : "";
  $("#rules-card").replaceChildren(
    el("div", { class: "rule-head" },
      el("div", {}, el("div", { class: "rule-name" }, r.name), el("div", { class: "rule-price" }, r.price_text)),
      el("span", { class: `rule-verdict ${r.tone}` }, r.verdict)),
    ruleLadder(r),
    el("div", { class: "rule-tiles" }, ...tiles),
    mine,
    el("ul", { class: "rule-checks" }, ...r.checks.map((c) => el("li", { class: c.ok ? "ok" : "" },
      el("i", {}, c.ok ? "✓" : "–"), el("b", {}, c.label), el("span", {}, c.text)))),
    el("p", { class: "rule-caution" }, r.caution));
}


export const RULE_FIELDS = [
  ["buy_support_atr", "지지 근처: 지지선에서 ATR 몇 배 이내", 0.1],
  ["buy_channel_pct", "채널 하단: 채널 아래에서 몇 % 이내", 1],
  ["target_near_atr", "목표 근처: 저항선에서 ATR 몇 배 이내", 0.1],
  ["stop_atr", "손절 기준: 지지선 아래로 ATR 몇 배", 0.1],
  ["min_rr", "최소 손익비 (목표 폭 ÷ 손절 폭)", 0.1],
  ["min_risk_atr", "손익비의 최소 위험: 손절이 너무 가까우면 ATR 몇 배로 볼지 (0 = 끔)", 0.1],
];

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#rules-edit-btn").addEventListener("click", async () => {
    const box = $("#rules-form");
    if (!box.hidden) return (box.hidden = true);
    const { rules, defaults } = await (await http.fetch("/api/rules")).json();
    const inputs = {};
    const fields = RULE_FIELDS.map(([key, label, step]) => {
      inputs[key] = el("input", { type: "number", step, value: rules[key] });
      return el("label", {}, el("span", {}, label), inputs[key]);
    });
    const note = el("textarea", { rows: 2, placeholder: "말로 적어두는 내 원칙 (예: 실적 발표 전 주에는 새로 안 산다). 질문할 때 AI 가 같이 읽어요." });
    note.value = rules.note;
    const save = async (values) => {
      const res = await http.fetch("/api/rules", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules: values }) });
      if (!res.ok) return;
      box.hidden = true;
      loadRulesCheck();
    };
    const ok = el("button", { class: "small" }, "저장");
    ok.addEventListener("click", () => save({ ...Object.fromEntries(RULE_FIELDS.map(([k]) => [k, inputs[k].value])), note: note.value }));
    const reset = el("button", { class: "ghost small" }, "기본값으로");
    reset.addEventListener("click", () => save({ ...defaults, note: note.value }));
    box.replaceChildren(
      el("p", { class: "muted hint" }, "ATR = 이 종목이 하루에 평균적으로 움직이는 폭. 종목마다 출렁임이 달라서 % 대신 ATR 배수로 정해요."),
      ...fields, el("label", {}, el("span", {}, "내 원칙 메모"), note), el("div", { class: "rule-actions" }, ok, reset));
    box.hidden = false;
  });

}
