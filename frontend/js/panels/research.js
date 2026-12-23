import { load } from "../chart/loader.js";
import { $ } from "../core/dom.js";
import { el, fmt } from "../core/format.js";
import { cls, pct } from "../side/holdings.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 회사 정보 (한눈에 보기 맨 위): 어떤 섹터·업종의 어떤 회사(ETF)인지. 야후 프로필 + AI 한국어 요약, 서버가 30일 저장 ──
export const bigUsd = (v) => (v >= 1e12 ? `${(v / 1e12).toFixed(2)}조 달러` : `${Math.round(v / 1e8).toLocaleString()}억 달러`);

export const bigKrw = (v) => (v >= 1e14 ? `${Math.round(v / 1e12).toLocaleString()}조 원` : v >= 1e12 ? `${(v / 1e12).toFixed(1)}조 원` : `${Math.round(v / 1e8).toLocaleString()}억 원`);


export async function loadCompany() {
  const d = state.data, box = $("#company-box");
  if (state.company?.symbol !== d?.symbol) box.replaceChildren();
  if (!d || d.macro || d.market === "KR") return;
  if (state.company?.symbol === d.symbol) return;               // 봉 단위만 바꿨으면 그대로
  const res = await http.fetch(`/api/company/${encodeURIComponent(d.symbol)}`).catch(() => null);
  if (!res?.ok || state.data?.symbol !== d.symbol) return;
  const c = (await res.json()).company;
  if (!c) return;
  state.company = { symbol: d.symbol, c };
  const etf = c.type === "ETF";
  const facts = etf
    ? ["ETF", c.fund_family, c.fund_category, c.expense_ratio != null ? `보수 ${(c.expense_ratio * 100).toFixed(2)}%` : null]
    : [[c.sector_ko, c.industry_ko || c.industry].filter(Boolean).join(" › "),
       c.country === "United States" ? "미국" : c.country,
       c.employees ? `직원 ${c.employees.toLocaleString()}명` : null,
       c.market_cap ? `시총 ${bigUsd(c.market_cap)}${state.fx ? ` (약 ${bigKrw(c.market_cap * state.fx.usd_krw)})` : ""}` : null];
  box.replaceChildren(el("div", { class: "company" },
    el("div", { class: "company-facts" }, ...facts.filter(Boolean).map((t) => el("span", {}, t))),
    c.summary ? el("p", {}, c.summary) : c.summary_en ? el("p", { class: "muted" }, c.summary_en.slice(0, 300) + "…") : "",
    el("div", { id: "short-line" }),
    el("p", { class: "muted hint" }, "야후 파이낸스 프로필 · 설명은 AI 가 한국어로 줄인 것",
      c.website ? el("a", { href: c.website, target: "_blank", rel: "noopener" }, " · 홈페이지") : "")));
  loadShort(d.symbol);
}


// 공매도 잔고 (회사 카드에 보여주는 참고 정보). 판단 기록 실험과는 상관없다 — 서버도 따로 받고(/api/short, company.short_interest)
// 따로 저장한다. 미국 거래소가 한 달에 두 번 공시 (2주쯤 늦음). 숫자를 일반인이 읽을 수 있는 말로 풀어서 보여준다
export async function loadShort(symbol) {
  const res = await http.fetch(`/api/short/${encodeURIComponent(symbol)}`).catch(() => null);
  const s = res?.ok ? (await res.json()).short : null;
  const box = $("#short-line");
  if (!s || !box || state.data?.symbol !== symbol) return;
  const man = (v) => (v >= 1e8 ? `${(v / 1e8).toFixed(2)}억` : `${Math.round(v / 1e4).toLocaleString()}만`);
  const pct = s.pct_float ?? s.pct_out;
  // 흔히 쓰는 대략적인 눈금: 5% 아래 낮음, 5~10% 보통, 10~20% 높음, 20% 넘으면 매우 높음
  const level = pct == null ? null : pct < 5 ? ["낮은 편", "low"] : pct < 10 ? ["보통", ""] : pct < 20 ? ["높은 편", "high"] : ["매우 높은 편", "high"];
  const lines = [];
  if (pct != null) {
    const n = Math.round(pct);
    lines.push(`이 회사 주식 100주 중 약 ${n < 1 ? "1주가 안 되는 양" : `${n}주`}를 누군가 빌려서 팔아 둔 상태예요. 주가가 내려야 돈을 버는 쪽이에요.`);
  }
  if (s.change_pct != null) {
    lines.push(s.change_pct > 5 ? `지난달보다 ${s.change_pct}% 늘었어요. 하락에 거는 사람이 늘었다는 뜻이에요.`
      : s.change_pct < -5 ? `지난달보다 ${Math.abs(s.change_pct)}% 줄었어요. 하락에 걸었던 사람들이 일부 정리했다는 뜻이에요.`
      : "지난달과 거의 비슷해요.");
  }
  if (s.days_to_cover != null) {
    lines.push(`이 사람들이 빌린 주식을 갚으려고 한꺼번에 되사면, 평소 거래량으로 약 ${s.days_to_cover}일이 걸려요. `
      + "이 날짜가 길수록, 주가가 갑자기 오를 때 되사려는 주문이 몰려 더 크게 뛸 수 있어요 (숏 스퀴즈).");
  }
  lines.push(`${s.date ? `${md(s.date)} 기준이라` : ""} 2주쯤 늦은 숫자예요. 공매도가 많다고 꼭 내리는 건 아니에요 (위험을 줄이려고 파는 거래도 섞여 있어요).`);
  box.replaceChildren(el("div", { class: "short-box" },
    el("div", { class: "short-line" },
      el("b", {}, "공매도"),
      el("span", {}, pct != null ? `유통 주식의 ${pct}%` : "비율 없음"),
      level ? el("span", { class: `short-level ${level[1]}` }, level[0]) : "",
      el("span", { class: "muted" }, `${man(s.shares)}주`)),
    el("ul", { class: "short-explain" }, ...lines.map((t) => el("li", {}, t)))));
}


// ── 옵션이 예상하는 움직임 (한눈에 보기): 등가격 스트래들 = 그 만기까지 ±몇 %. 야후 옵션, 서버 15분 캐시 ──
export const usStock = (d) => d && !d.macro && d.market !== "KR";

export const md = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;


export async function loadOptions() {
  const d = state.data, box = $("#options-box");
  if (state.options?.symbol !== d?.symbol) box.replaceChildren();
  if (!usStock(d)) return;
  const res = await http.fetch(`/api/options/${encodeURIComponent(d.symbol)}`).catch(() => null);
  if (state.data?.symbol !== d.symbol) return;
  if (!res?.ok) return box.replaceChildren();                       // 옵션이 없는 종목은 카드를 안 띄운다
  const o = await res.json();
  state.options = { symbol: d.symbol, o };
  const range = (x) => `${fmt(x.low)} ~ ${fmt(x.high)}`;
  const rows = o.expiries.map((x) => el("li", {},
    el("span", { class: "opt-exp" }, `${md(x.expiry)} 만기`, el("span", { class: "muted" }, ` (${x.days}일)`)),
    el("b", {}, `±${x.move_pct}%`), el("span", { class: "muted" }, ` ${range(x)}`)));
  const e = o.earnings;
  const first = o.expiries[0];
  // 콜·풋 비중 막대: 거래량(오늘) / 미결제약정(쌓여 있는 계약). 많은 쪽이 이긴다는 뜻은 아니다
  const n = (v) => v.toLocaleString();
  const bar = (label, callPct, c, p) => callPct == null ? "" : el("div", { class: "opt-flow" },
    el("span", { class: "opt-flow-label" }, label),
    el("div", { class: "opt-bar", title: `콜 ${n(c)} · 풋 ${n(p)} 계약` },
      el("span", { class: "call", style: `width:${callPct}%` }, callPct >= 15 ? `콜 ${callPct}%` : ""),
      el("span", { class: "put", style: `width:${100 - callPct}%` }, 100 - callPct >= 15 ? `풋 ${100 - callPct}%` : "")));
  const f = o.flow || {};
  box.replaceChildren(el("div", { class: "opt-card" },
    el("div", { class: "reading-head" }, el("b", {}, "옵션이 예상하는 움직임"),
      el("span", { class: "muted" }, first?.atm_iv_pct != null ? `내재변동성 ${first.atm_iv_pct}%` : "")),
    e ? el("p", { class: "opt-earn" }, `실적 ${md(e.date)} → ${md(e.expiry)} 만기까지 `, el("b", {}, `±${e.move_pct}%`), ` (${range(e)})`,
      e.earnings_only_pct ? el("span", { class: "muted" }, ` · 그중 실적 몫 약 ±${e.earnings_only_pct}%`) : "") : "",
    el("ul", {}, ...rows),
    bar("거래량 (오늘)", f.call_volume_pct, f.call_volume, f.put_volume),
    f.oi_ok === false
      ? el("div", { class: "opt-flow" }, el("span", { class: "opt-flow-label" }, "쌓인 계약 (미결제)"),
        el("span", { class: "muted", title: `야후가 준 미결제약정: 콜 ${f.call_oi} · 풋 ${f.put_oi} 계약 (하루 거래량 ${(f.call_volume + f.put_volume).toLocaleString()}계약보다 터무니없이 적음)` },
          "오늘은 야후 데이터가 비어 있어서 못 보여줘요"))
      : bar("쌓인 계약 (미결제)", f.call_oi_pct, f.call_oi, f.put_oi),
    el("p", { class: "muted hint" }, `위 만기들을 합친 콜·풋 비중이에요. 많은 쪽이 이긴다는 뜻은 아니에요 (풋은 보험인 경우가 많아요). `
      + "예상 폭은 등가격 콜+풋 가격으로 본 거라 그 안에 머문다는 보장은 없어요. 야후 옵션, 장이 닫혀 있으면 마지막 호가 기준.")));
}


// ── 경쟁사 비교 (한눈에 보기): 펼칠 때만 받는다 (처음엔 AI 가 비교 대상을 골라 몇 초 걸린다) ──
export function renderPeersBox() {
  const d = state.data, box = $("#peers-box");
  if (!usStock(d)) return box.replaceChildren();
  const det = el("details", { class: "peers" }, el("summary", {}, "경쟁사 비교"), el("p", { class: "muted" }, "불러오는 중… (처음엔 AI 가 비교할 회사를 골라 10초쯤)"));
  let loaded = false;
  const fill = async (refresh = false) => {
    const res = await http.fetch(`/api/peers/${encodeURIComponent(d.symbol)}${refresh ? "?refresh=1" : ""}`).catch(() => null);
    if (state.data?.symbol !== d.symbol) return;
    if (!res?.ok) return det.replaceChildren(det.firstChild, el("p", { class: "muted" }, "경쟁사 비교를 못 만들었어요"));
    const p = await res.json();
    const pct = (v) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v}%`);
    const num = (v) => (v == null ? "–" : String(v));
    const cls = (v) => (v == null ? "" : v >= 0 ? "up" : "down");
    const head = ["종목", "시총", "선행 PER", "매출 성장", "순이익률", "1개월", "3개월", "1년", "목표가 여력"];
    const rows = p.rows.map((r) => {
      const tr = el("tr", { class: r.self ? "self" : "", title: r.why || "" },
        el("td", {}, el("b", {}, r.symbol), el("div", { class: "muted peer-why" }, r.self ? "지금 보는 종목" : r.why || r.name)),
        el("td", {}, r.market_cap || "–"), el("td", {}, num(r.pe_forward)), el("td", {}, pct(r.revenue_growth)), el("td", {}, pct(r.net_margin)),
        ...["1m", "3m", "12m"].map((k) => el("td", { class: cls(r[k]) }, pct(r[k]))), el("td", {}, pct(r.target_upside)));
      if (!r.self) tr.addEventListener("click", () => load(r.symbol));
      return tr;
    });
    const again = el("button", { class: "ghost small" }, "다시 고르기");
    again.addEventListener("click", () => {
      det.replaceChildren(det.firstChild, el("p", { class: "muted" }, "AI 가 비교할 회사를 다시 고르는 중… (10초쯤)"));
      fill(true);
    });
    det.replaceChildren(det.firstChild,
      el("div", { class: "judge-scroll" }, el("table", { class: "peer-table" }, el("tr", {}, ...head.map((h) => el("th", {}, h))), ...rows)),
      el("div", { class: "th-btns" }, el("span", { class: "muted hint" }, `${p.source}. 줄을 누르면 그 종목 차트로 가요. 목표가 여력 = 애널리스트 평균 목표가 대비.`), again));
  };
  det.addEventListener("toggle", () => {
    if (!det.open || loaded) return;
    loaded = true;
    fill();
  });
  box.replaceChildren(det);
}


// ── 투자 논리 (종목 탭): 왜 샀나 → 기둥·틀린 조건·이벤트로 정리 → 저장 → 뉴스·실적이 나올 때마다 점검 ──
export const STATUS_CLS = { 유지: "ok", 약화: "warn", 깨짐: "bad", "판단 못함": "na", 흔들림: "warn" };

export const lines = (v) => (v || []).join("\n");


export async function loadThesis() {
  const d = state.data, box = $("#thesis-box");
  if (!usStock(d)) return box.replaceChildren(el("p", { class: "muted" }, "미국 종목·ETF 에서 쓸 수 있어요."));
  box.replaceChildren(el("p", { class: "muted" }, "불러오는 중…"));
  const res = await http.fetch(`/api/thesis/${encodeURIComponent(d.symbol)}`).catch(() => null);
  if (state.data?.symbol !== d.symbol) return;
  if (!res?.ok) return box.replaceChildren(el("p", { class: "muted" }, "투자 논리를 불러오지 못했어요"));
  const body = await res.json();
  body.thesis ? renderThesis(body.thesis, body.stale) : renderThesisForm(null);
}


export function renderThesisForm(t, note = "") {
  const d = state.data, box = $("#thesis-box");
  const why = el("textarea", { class: "th-why", rows: 3, placeholder: "왜 샀어요? 자유롭게 (예: AI 데이터센터 수요로 메모리 가격이 오르고, 이번 분기 실적에서 확인될 것 같아서)" });
  why.value = t?.why || "";
  const area = (label, key, ph) => {
    const ta = el("textarea", { rows: 3, placeholder: ph, "data-k": key });
    ta.value = lines(t?.[key]);
    return el("label", { class: "th-field" }, el("span", {}, label), ta);
  };
  const horizon = el("input", { class: "th-horizon", placeholder: "예: 3~6개월" });
  horizon.value = t?.horizon || "";
  const fields = el("div", { class: "th-fields" },
    area("논리 기둥 (한 줄에 하나, 이게 사실이어야 맞는 투자)", "pillars", "예: 데이터센터 매출이 분기마다 20% 넘게 늘어난다"),
    area("틀렸다고 볼 조건 (한 줄에 하나)", "invalid_if", "예: 다음 실적에서 가이던스를 낮춘다"),
    area("기다리는 이벤트 (한 줄에 하나)", "catalysts", "예: 10/29 실적 발표"),
    el("label", { class: "th-field" }, el("span", {}, "볼 기간"), horizon));
  const msg = el("p", { class: "muted hint" }, note);
  const draftBtn = el("button", { class: "ghost small" }, "AI 로 정리");
  draftBtn.addEventListener("click", async () => {
    draftBtn.disabled = true; msg.textContent = "AI 가 정리하는 중… (회사 자료·뉴스·실적일을 같이 봐요)";
    const res = await http.fetch(`/api/thesis/${encodeURIComponent(d.symbol)}/draft`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ why: why.value }) }).catch(() => null);
    draftBtn.disabled = false;
    if (!res?.ok) return (msg.textContent = "정리하지 못했어요");
    const dr = await res.json();
    fields.querySelectorAll("textarea").forEach((ta) => (ta.value = lines(dr[ta.dataset.k])));
    horizon.value = dr.horizon || horizon.value;
    msg.textContent = `AI 가 나눈 초안이에요. 고쳐서 저장하세요.${dr.why_note ? ` (${dr.why_note})` : ""}`;
  });
  const save = el("button", { class: "small" }, "저장");
  save.addEventListener("click", async () => {
    const val = (k) => fields.querySelector(`[data-k=${k}]`).value.split("\n");
    const res = await http.fetch(`/api/thesis/${encodeURIComponent(d.symbol)}`, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ why: why.value, pillars: val("pillars"), invalid_if: val("invalid_if"), catalysts: val("catalysts"), horizon: horizon.value }) });
    const b = await res.json();
    if (!res.ok) return (msg.textContent = b.detail || "저장하지 못했어요");
    renderThesis(b.thesis, b.stale);
  });
  const btns = [draftBtn, save];
  if (t) {
    const cancel = el("button", { class: "ghost small" }, "취소");
    cancel.addEventListener("click", loadThesis);
    btns.push(cancel);
  }
  box.replaceChildren(el("div", { class: "thesis" }, el("label", { class: "th-field" }, el("span", {}, "왜 샀나"), why), fields, msg,
    el("div", { class: "th-btns" }, ...btns)));
}


export function renderThesis(t, stale) {
  const d = state.data, box = $("#thesis-box");
  const last = (t.checks || []).at(-1);
  const now = state.lastShown ?? d.candles.at(-1).close;
  const since = t.entry_price ? (now / t.entry_price - 1) * 100 : null;
  const badge = (s) => el("span", { class: `th-badge ${STATUS_CLS[s] || "na"}` }, s);
  const statusOf = (text) => last?.pillars?.find((p) => p.text === text);
  const check = el("button", { class: "small" }, "지금 점검 (AI)");
  const msg = el("span", { class: "muted" }, "");
  check.addEventListener("click", async () => {
    check.disabled = true; msg.textContent = " 뉴스·실적·가격·옵션을 보고 점검하는 중… (20초쯤)";
    const res = await http.fetch(`/api/thesis/${encodeURIComponent(d.symbol)}/check`, { method: "POST" }).catch(() => null);
    if (state.data?.symbol !== d.symbol) return;
    check.disabled = false;
    if (!res?.ok) return (msg.textContent = " 점검하지 못했어요");
    const b = await res.json();
    renderThesis(b.thesis, b.stale);
  });
  const edit = el("button", { class: "ghost small" }, "고치기");
  edit.addEventListener("click", () => renderThesisForm(t));
  const del = el("button", { class: "ghost small" }, "지우기");
  del.addEventListener("click", async () => {
    if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "정말 지울까요? 한 번 더 누르세요"; return; }
    await http.fetch(`/api/thesis/${encodeURIComponent(d.symbol)}`, { method: "DELETE" });
    renderThesisForm(null, "지웠어요.");
  });
  const list = (title, items, render) => items?.length ? [el("div", { class: "brief-sub" }, title), el("ul", { class: "th-list" }, ...items.map(render))] : [];
  const history = (t.checks || []).slice(0, -1).reverse();
  box.replaceChildren(el("div", { class: "thesis" },
    el("div", { class: "th-head" },
      el("span", {}, `${t.created_at.slice(0, 10)} 저장 · 그때 ${fmt(t.entry_price)} → 지금 ${fmt(now)} `,
        since != null ? el("b", { class: since >= 0 ? "up" : "down" }, `${since >= 0 ? "+" : ""}${since.toFixed(1)}%`) : ""),
      stale ? el("span", { class: "th-badge warn" }, `점검 필요 · ${stale}`) : ""),
    t.why ? el("p", { class: "th-why-text" }, t.why) : "",
    ...list("논리 기둥", t.pillars, (p) => {
      const s = statusOf(p);
      return el("li", {}, s ? badge(s.status) : badge("판단 못함"), el("span", {}, ` ${p}`), s?.evidence ? el("div", { class: "muted th-ev" }, s.evidence) : "");
    }),
    ...list("틀렸다고 볼 조건", t.invalid_if, (x) => {
      const h = last?.invalid_if?.find((i) => i.text === x);
      return el("li", {}, h?.hit ? badge("깨짐") : el("span", { class: "th-badge na" }, "아직"), el("span", {}, ` ${x}`),
        h?.evidence ? el("div", { class: "muted th-ev" }, h.evidence) : "");
    }),
    ...list("기다리는 이벤트", t.catalysts, (x) => el("li", {}, x)),
    last ? el("div", { class: `th-check ${STATUS_CLS[last.overall] || ""}` },
      el("div", {}, el("b", {}, "마지막 점검 "), badge(last.overall), el("span", { class: "muted" }, ` ${last.at.slice(0, 16).replace("T", " ")} · 그때 ${fmt(last.price)}`)),
      el("p", {}, last.summary),
      last.watch_next?.length ? el("p", { class: "muted" }, `다음에 볼 것: ${last.watch_next.join(" · ")}`) : "") : el("p", { class: "muted" }, "아직 점검한 적이 없어요."),
    el("div", { class: "th-btns" }, check, edit, del, msg),
    history.length ? el("details", {}, el("summary", {}, `지난 점검 ${history.length}건`),
      ...history.map((c) => el("div", { class: "judge-rec" }, el("div", {}, badge(c.overall), el("span", { class: "muted" }, ` ${c.at.slice(0, 16).replace("T", " ")} · ${fmt(c.price)}`)),
        el("div", {}, c.summary)))) : "",
    el("p", { class: "muted hint" }, "점검은 코드가 모은 사실(가격, 뉴스, 펀더멘탈, 실적일, 옵션)만 보고 AI 가 써요. 이 PC 에만 저장돼요.")));
}


// ── 구조 읽기 (한눈에 보기 맨 위) ──
// 아래 카드들(지지선, 추세선, 채널 …)을 AI 가 한 덩어리로 풀어 쓴 것. 버튼을 눌렀을 때만 만들고, 그날 이미 만든 게 있으면 바로 보여준다
export async function loadReading(make = false) {
  const d = state.data, box = $("#reading-box");
  if (!d || d.macro) return box.replaceChildren();           // 서버가 늘 일봉으로 만들어서 주봉·분봉을 보고 있어도 띄운다
  if (make) box.replaceChildren(el("div", { class: "reading" }, el("div", { class: "reading-head" }, el("b", {}, "구조 읽기")),
    el("p", { class: "muted" }, "AI 가 선들을 묶어서 읽는 중…")));
  const q = make ? `?make=1${state.lastShown ? `&price=${state.lastShown}` : ""}` : "";
  const res = await http.fetch(`/api/reading/${encodeURIComponent(d.symbol)}${q}`);
  if (state.data?.symbol !== d.symbol) return;
  const body = await res.json();
  if (!res.ok) return box.replaceChildren(el("div", { class: "reading" }, el("p", { class: "muted" }, body.detail || "구조 읽기를 만들지 못했어요")));
  if (!body.enabled) return box.replaceChildren();
  const r = body.reading;
  if (!r) {
    const btn = el("button", { class: "ghost small" }, "AI 로 구조 읽기");
    btn.addEventListener("click", () => loadReading(true));
    return box.replaceChildren(el("div", { class: "reading empty" },
      el("span", { class: "muted" }, "아래 선들을 묶어서 '지금 어떤 모양의 어디쯤인지' 한 번에 읽어줘요."), btn));
  }
  box.replaceChildren(el("div", { class: "reading" },
    el("div", { class: "reading-head" }, el("b", {}, "구조 읽기"), el("span", { class: "muted" }, `일봉 ${r.as_of} · ${r.price} 기준 · AI`)),
    el("p", {}, r.structure, " ", el("b", { class: "reading-sum" }, r.summary)),
    el("ul", {}, ...r.below.map((t, i) => el("li", {}, el("b", {}, i ? "" : "아래쪽 "), t)),
      ...r.above.map((t, i) => el("li", {}, el("b", {}, i ? "" : "반대로 "), t))),
    r.note ? el("p", { class: "reading-note" }, el("b", {}, "참고 "), r.note) : "",
    r.unverified.length ? el("p", { class: "reading-warn" }, `확인 필요: 자료에 없는 숫자가 섞였어요 (${r.unverified.join(", ")})`) : "",
    el("p", { class: "muted hint" }, "지금까지의 움직임을 읽은 것이지 예측이 아니에요. 이 앱의 검증에서 자동 선은 무작위 선보다 잘 지켜지지 않았어요.")));
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
}
