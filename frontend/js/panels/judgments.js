import { load } from "../chart/loader.js";
import { $ } from "../core/dom.js";
import { el, fmt } from "../core/format.js";
import { lines } from "./research.js";
import { toast } from "../side/alerts.js";
import { cls } from "../side/holdings.js";
import { state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 판단 기록 ──
// AI 의 판단을 미리 적어 두고 기간이 지나면 시세로 채점한다 (서버 judgments.py). 채점이 쌓이기 전의 판단은 근거 없는 의견이라
// 종목별 판단은 접어 두고, 성적표를 먼저 보여준다.
export const ARM_NAMES = { news: "숫자 + 기사 (W42)", nonews: "숫자만", fund: "숫자 + 펀더멘탈", fund_news: "숫자 + 펀더멘탈 + 기사",
  news_r: "숫자 + 기사 (다시 물음)", nonews_r: "숫자만 (다시 물음)", fund_news_r: "숫자 + 펀더멘탈 + 기사 (다시 물음)", asked: "질문 종합 검토" };

export const VIEW_NAMES = { strong: "강함", neutral: "중립", weak: "약함" };

export const DIR_NAMES = { outperform: "시장보다 강함", neutral: "중립 (시장과 비슷)", underperform: "시장보다 약함" };   // 중립은 맞음·틀림을 세지 않는다

export let judgePoll = null;


export async function loadJudgments() {
  if (state.stockTab !== "judge") return;
  const symbol = state.data?.symbol;
  const sym = state.data && !state.data.macro ? `?symbol=${encodeURIComponent(symbol)}` : "";
  if (!state.judge) $("#judge-status").replaceChildren(el("p", { class: "muted" }, "판단 기록을 불러오는 중…"));
  if (state.judge && state.judge.symbol !== symbol) $("#judge-symbol").replaceChildren();     // 앞 종목의 판단이 잠깐 남지 않게
  const res = await http.fetch(`/api/judgments${sym}`).catch(() => null);
  if (state.stockTab !== "judge" || state.data?.symbol !== symbol) return;      // 기다리는 사이 탭이나 종목이 바뀌었다
  if (!res?.ok) return $("#judge-status").replaceChildren(el("p", { class: "muted" }, "판단 기록을 불러오지 못했어요"));
  const j = await res.json();
  j.symbol = symbol;
  state.judge = j;
  renderJudgments();
  clearTimeout(judgePoll);
  if (j.state.running) judgePoll = setTimeout(loadJudgments, 3000);       // 남기는 중이면 진행 상황을 따라간다
}


// 결과 한눈에: 표 대신 '골라내는 힘' 막대 하나로. 0 = 못 고름, 회색 선 = 모멘텀(AI 없이 최근 20일 잘 오른 종목 = 강함)
export const SET_NAMES = { fixed: "미국 중형·고변동 100", ndx: "나스닥 100", kr: "코스피 100" };

export const SHORT_ARM = { news: "숫자+기사(W42)", nonews: "숫자만", fund: "+재무", fund_news: "+재무+기사" };

export const shortModel = (m) => (m.includes("mini") ? "mini" : m.replace("gpt-", ""));

export let judgeH = null;


export function judgeOverview(j) {
  const sets = { fixed: j.fixed, ndx: j.ndx || [], kr: j.kr || [] };
  const has = (h) => Object.values(sets).some((rows) => rows.some((r) => r.horizon === h && r.spread_pct != null));
  judgeH ??= has(20) ? 20 : 5;
  if (!has(5) && !has(20)) return [];
  const sg = (v, d = 1) => (v == null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%p`);
  const weekly = j.weekly || [];

  const chip = (h) => {
    const b = el("button", { class: judgeH === h ? "on" : "", ...(has(h) ? {} : { disabled: "" }) }, `${h}거래일 뒤${has(h) ? "" : " (아직 없음)"}`);
    b.addEventListener("click", () => { judgeH = h; renderJudgments(); });
    return b;
  };
  const verdict = (r) => {
    if (r.spread_pct == null) return ["", "–"];
    if (r.spread_pct <= 0) return ["bad", "못 골라냄"];
    if (r.momo_spread_pct == null) return ["", "골라냄"];
    const d = r.spread_pct - r.momo_spread_pct;
    return d > 1 ? ["good", "모멘텀보다 나음"] : d < -1 ? ["meh", "모멘텀보다 못함"] : ["meh", "모멘텀과 비슷"];
  };

  const cards = Object.entries(sets).map(([key, rows]) => {
    const rs = rows.filter((r) => r.horizon === judgeH && r.spread_pct != null && SHORT_ARM[r.arm]);
    if (!rs.length) return "";
    const scale = Math.max(5, ...rs.flatMap((r) => [Math.abs(r.spread_pct), Math.abs(r.momo_spread_pct ?? 0)]));
    const pos = (v) => `${50 + (v / scale) * 50}%`;
    const weeksOf = (r) => weekly.filter((w) => w.set === key).map((w) => {
      const x = w.rows.find((y) => y.model === r.model && y.arm === r.arm && y.horizon === judgeH);
      return x && x.spread_pct != null ? `${w.week.slice(5)} ${sg(x.spread_pct)}` : null;
    }).filter(Boolean);
    const nWeeks = new Set(weekly.filter((w) => w.set === key && w.rows.some((y) => y.horizon === judgeH && y.spread_pct != null)).map((w) => w.week)).size;
    return el("div", { class: "jo-card" },
      el("div", { class: "jo-head" }, el("b", {}, SET_NAMES[key]), el("span", { class: "muted" }, `채점된 주 ${nWeeks}개`)),
      ...rs.map((r) => {
        const [cls, word] = verdict(r);
        const lo = Math.min(r.spread_pct, 0), hi = Math.max(r.spread_pct, 0);
        // 맞힌 비율 옆에는 '같은 종목을 전부 한쪽으로 찍었을 때' 중 더 잘 맞는 쪽을 둔다
        const up = r.always_up_calls_hit_rate_pct, base = up == null ? null : Math.max(up, 100 - up);
        return el("div", { class: "jo-row" },
          el("div", { class: "jo-label" }, `${shortModel(r.model)} · ${SHORT_ARM[r.arm]}`),
          el("div", { class: "jo-bar", title: `강함이라 한 종목 평균 − 약함이라 한 종목 평균 = ${sg(r.spread_pct, 2)} · 모멘텀 ${sg(r.momo_spread_pct, 2)}` },
            el("i", { class: "jo-zero" }),
            el("i", { class: `jo-fill ${r.spread_pct >= 0 ? "up" : "down"}`, style: `left:${pos(lo)};width:${(hi - lo) / scale * 50}%` }),
            r.momo_spread_pct != null ? el("i", { class: "jo-momo", style: `left:${pos(r.momo_spread_pct)}` }) : ""),
          el("div", { class: "jo-num" }, sg(r.spread_pct), el("span", { class: "muted" }, ` 모멘텀 ${sg(r.momo_spread_pct)}`)),
          el("span", { class: `jo-tag ${cls}` }, word),
          el("div", { class: "jo-sub muted" },
            `맞힌 비율 ${r.hit_rate_pct?.toFixed(0) ?? "–"}% (한쪽으로만 찍으면 ${base?.toFixed(0) ?? "–"}%) · ${r.calls}건`
            + (weeksOf(r).length > 1 ? ` · 주별 ${weeksOf(r).join(" / ")}` : "")));
      }));
  });

  // 지금까지의 요약 (미국 중형 100 기준, 같은 기간): 숫자로 바로 말할 수 있는 것만
  const fx = sets.fixed.filter((r) => r.horizon === judgeH && r.spread_pct != null);
  const notes = [];
  const best = fx.slice().sort((a, b) => b.spread_pct - a.spread_pct)[0];
  if (best) notes.push(`가장 잘 골라낸 조건: ${shortModel(best.model)} · ${SHORT_ARM[best.arm]} (${sg(best.spread_pct)}, 모멘텀 ${sg(best.momo_spread_pct)})`);
  const avg = (m) => { const xs = fx.filter((r) => r.model.includes(m) && r.arm !== "news").map((r) => r.spread_pct); return xs.length ? xs.reduce((a, b) => a + b) / xs.length : null; };
  if (avg("mini") != null && avg("5.5") != null) notes.push(`모델: mini 평균 ${sg(avg("mini"))} · 5.5 평균 ${sg(avg("5.5"))} (5.5 는 W44 전까지 30종목뿐)`);
  const f = fx.find((r) => r.model.includes("mini") && r.arm === "fund"), fn = fx.find((r) => r.model.includes("mini") && r.arm === "fund_news");
  if (f && fn) notes.push(`기사를 더하면 (mini): +재무 ${sg(f.spread_pct)} → +재무+기사 ${sg(fn.spread_pct)}`);

  return [
    el("div", { class: "brief-sub" }, "결과 한눈에"),
    el("div", { class: "jo-help" },
      el("div", {}, el("b", {}, "골라내는 힘"), " = AI 가 ‘시장보다 강함’이라 한 종목이 ‘약함’이라 한 종목보다 실제로 몇 %p 더 올랐나."),
      el("div", {}, "0 이하면 못 고른 것. ", el("i", { class: "jo-momo-key" }), " 회색 선 = 모멘텀: AI 없이 ‘최근 20일 시장보다 잘 오른 종목 = 강함’으로만 골랐을 때. 이 선보다 오른쪽이어야 AI 가 한 일이 있는 것."),
      el("div", { class: "muted" }, "한 주는 사실상 표본 하나예요. 여러 주가 쌓이기 전까지는 방향만 보세요.")),
    el("div", { class: "seg jo-h" }, chip(5), chip(20)),
    notes.length ? el("ul", { class: "judge-facts jo-notes" }, ...notes.map((t) => el("li", {}, t))) : "",
    ...cards,
  ];
}


// 종목별 결과: 주 하나를 골라 종목마다 실제 결과(지수 대비)와 AI 판단·맞음 여부. 펼칠 때만 받아온다
export const judgeStocks = { open: false, week: null, set: "fixed", data: null, loading: false };

export const DIR_SHORT = { outperform: "강", neutral: "중", underperform: "약" };


export async function loadJudgeStocks() {
  const key = `${judgeStocks.week}:${judgeH}`;
  if (judgeStocks.data?.key === key || judgeStocks.loading) return;
  judgeStocks.loading = true;
  renderJudgeStocks();
  const res = await http.fetch(`/api/judgments/stocks?week=${judgeStocks.week}&h=${judgeH}`).catch(() => null);
  judgeStocks.loading = false;
  judgeStocks.data = res?.ok ? { key, ...(await res.json()) } : { key, rows: [], error: true };
  renderJudgeStocks();
}


export function judgeStocksSection(j) {
  const scoredWeeks = [...new Set((j.weekly || []).filter((w) => w.rows.some((r) => r.horizon === judgeH && r.scored)).map((w) => w.week))];
  if (!scoredWeeks.length) return "";
  if (!scoredWeeks.includes(judgeStocks.week)) judgeStocks.week = scoredWeeks[scoredWeeks.length - 1];
  const d = el("details", { class: "jo-detail", id: "judge-stocks" });
  if (judgeStocks.open) d.open = true;
  d.append(el("summary", {}, `종목별 결과 보기 (${judgeH}거래일 뒤)`),
    el("div", { class: "js-controls" },
      el("div", { class: "seg" }, ...scoredWeeks.map((w) => {
        const b = el("button", { class: w === judgeStocks.week ? "on" : "" }, w.slice(5));
        b.addEventListener("click", () => { judgeStocks.week = w; loadJudgeStocks(); renderJudgeStocks(); });
        return b;
      })),
      el("div", { class: "seg" }, ...Object.entries({ fixed: "미국 중형 100", ndx: "나스닥 100", kr: "코스피 100", mine: "내 종목" }).map(([k, label]) => {
        const b = el("button", { class: k === judgeStocks.set ? "on" : "" }, label);
        b.addEventListener("click", () => { judgeStocks.set = k; renderJudgeStocks(); });
        return b;
      }))),
    el("div", { id: "judge-stocks-body" }));
  d.addEventListener("toggle", () => { judgeStocks.open = d.open; if (d.open) loadJudgeStocks(); });
  if (judgeStocks.open) setTimeout(() => { renderJudgeStocks(); loadJudgeStocks(); });      // 다시 그려도 펼친 채로 (기간을 바꿨으면 새로 받는다)
  return d;
}


export function renderJudgeStocks() {
  const box = $("#judge-stocks-body");
  if (!box) return;
  $("#judge-stocks")?.querySelectorAll(".js-controls .seg").forEach((seg, i) => seg.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("on", i === 0 ? b.textContent === judgeStocks.week?.slice(5) : b.textContent.startsWith(
      { fixed: "미국", ndx: "나스닥", kr: "코스피", mine: "내 종목" }[judgeStocks.set]));
  }));
  const data = judgeStocks.data;
  if (judgeStocks.loading || !data || data.key !== `${judgeStocks.week}:${judgeH}`) return box.replaceChildren(el("p", { class: "muted" }, "불러오는 중… (처음엔 10초쯤)"));
  if (data.error) return box.replaceChildren(el("p", { class: "muted" }, "불러오지 못했어요"));
  const rows = data.rows.filter((r) => r.set === judgeStocks.set);
  if (!rows.length) return box.replaceChildren(el("p", { class: "muted" }, "이 주에는 이 종목군 기록이 없어요"));
  // 열: 그 주에 나온 (모델, 조건) 전부 — mini 먼저, 조건 순서대로
  const order = ["news", "nonews", "fund", "fund_news"];
  const cols = [...new Map(rows.flatMap((r) => r.calls).map((c) => [`${c.model}|${c.arm}`, c])).values()]
    .sort((a, b) => (a.model.includes("mini") ? 0 : 1) - (b.model.includes("mini") ? 0 : 1) || order.indexOf(a.arm) - order.indexOf(b.arm));
  const bench = judgeStocks.set === "kr" ? "KODEX 200" : "SPY";
  const cell = (c) => {
    if (!c) return el("td", { class: "muted" }, "·");
    const mark = c.hit == null ? "" : c.hit ? " ✓" : " ✗";
    return el("td", { class: `js-d ${c.d}${c.hit === false ? " miss" : ""}`, title: `${c.model} · ${ARM_NAMES[c.arm]} · 확신 ${c.c}\n${c.reason}` }, DIR_SHORT[c.d] + mark);
  };
  const head = el("tr", {}, el("th", {}, "종목"), el("th", {}, `실제 (${bench} 대비)`),
    ...cols.map((c) => el("th", {}, `${shortModel(c.model)}`, el("br"), SHORT_ARM[c.arm])), el("th", {}, "모멘텀"));
  const body = rows.map((r) => {
    const name = el("td", { class: "js-name" }, el("b", {}, r.name), el("span", { class: "muted" }, ` ${r.symbol}`));
    name.addEventListener("click", () => load(r.symbol));
    const ex = r.excess == null ? el("td", { class: "muted" }, "채점 전")
      : el("td", { class: `js-ex ${r.excess >= 0 ? "up" : "down"}` }, `${r.excess >= 0 ? "+" : ""}${r.excess.toFixed(1)}%p`);
    return el("tr", {}, name, ex, ...cols.map((c) => cell(r.calls.find((x) => x.model === c.model && x.arm === c.arm))),
      r.momo ? el("td", { class: `js-d ${r.momo}` }, DIR_SHORT[r.momo]) : el("td", { class: "muted" }, "·"));
  });
  box.replaceChildren(
    el("p", { class: "muted hint" }, `강·중·약 = AI 가 '${bench}보다 강함·중립·약함'이라고 한 것, ✓ 맞음 ✗ 틀림 (중립은 채점 안 함). 칸에 마우스를 올리면 이유. 종목을 누르면 차트로. 실제 결과가 좋은 순.`),
    el("div", { class: "judge-scroll" }, el("table", { class: "judge-table js-table" }, head, ...body)));
}


export function renderJudgments() {
  const j = state.judge, st = j.state, p = j.protocol;
  const left = j.left;
  const run = $("#judge-run");
  run.hidden = st.running || left <= 0;
  run.textContent = `이번 주 판단 남기기 · AI ${left.toLocaleString()}번 호출`;   // 누르면 AI 를 그만큼 부른다는 걸 버튼에 바로
  // 비용은 거의 전부 두 번째(비싼) 모델에서 나온다 → 모델별 건수를 같이 보여준다
  const perModel = p.models.map((m) => `${m} ${j.by_model[m].toLocaleString()}건`).join(", ");
  run.title = `AI 를 ${left.toLocaleString()}번 불러요 (한 주 전체: ${perModel}). 한 건에 약 1,200 토큰이에요.`;
  const models = p.models.map((m, i) => (i === 0 ? `${m}(전 종목)` : p.bridge_now ? `${m}(전 종목 · 모델 비교 ${p.bridge.join("~")})` : `${m}(고정 ${p.premium}종목만)`)).join(", ");
  const lines = [
    `이번 주(${j.week}) ${j.recorded_this_week.toLocaleString()}건 기록` + (left <= 0 ? " · 이번 주는 끝났어요" : ` · ${left.toLocaleString()}건 남음` + (j.due ? "" : " · 월요일 아침 6시 이후에 남겨요")),
    `이번 주 종목 ${p.symbols}개 (중형·고변동성 ${p.universe} + 내 종목` + (j.week >= p.ndx_from ? ` + 나스닥 100 중 ${p.ndx}, 겹치는 종목은 한 번만` : `. 나스닥 100 중 ${p.ndx}개는 ${p.ndx_from}부터`)
      + (j.week >= p.kr_from ? ` + 코스피 ${p.kr}` : `. 코스피 ${p.kr}개는 ${p.kr_from}부터 (KODEX 200 대비)`) + `) · 모델 ${models}`,
    `조건 ${p.arms.length}가지(${p.arms.map((a) => ARM_NAMES[a]).join(" / ")}) · 채점 ${p.horizons.join("·")}거래일 뒤 (미국 ${p.bench}, 코스피 KODEX 200 대비)`,
    p.auto ? "주 1회 자동으로 남겨요." : "자동 기록은 꺼져 있어요. 버튼을 눌러야 남겨요.",
  ];
  const status = [el("ul", { class: "judge-facts" }, ...lines.map((t) => el("li", {}, t)))];
  if (st.running) status.push(el("p", { class: "judge-run" }, `남기는 중… ${st.done} / ${st.total}건 · 토큰 ${st.tokens.toLocaleString()}`));
  else if (st.finished && st.total) status.push(el("p", { class: "muted" }, `마지막 실행: ${st.done} / ${st.total}건 · 토큰 ${st.tokens.toLocaleString()}`
    + (st.errors.length ? ` · 실패 ${st.errors.length}건 (${st.errors.slice(0, 3).join(" / ")})` : "")));
  $("#judge-status").replaceChildren(...status);

  // 성적표: 주된 판정은 20거래일·고정 100종목
  const pc = (v) => (v == null ? "–" : `${v.toFixed(1)}%`);
  const sg = (v) => (v == null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%p`);
  // 출발 가격: W43 부터와 질문 탭 의견은 '판단 뒤 미국 정규장 첫 30분 평균'(한국 시간으로 표시), W42 는 기록된 그 시각 가격
  const start = (r) => !r.entry_rule ? `기준 ${r.as_of} ${fmt(r.price)}`
    : r.entry ? `출발 ${fmt(r.entry.price)} (${r.entry.t0 ? `한국 ${r.entry.t0.slice(5, 16).replace("T", " ")}부터 정규장 30분 평균` : r.entry.fallback})`
    : "출발 가격 대기 (판단 뒤 미국 정규장 첫 30분 평균)";
  const table = (rows, caption) => {
    if (!rows.length) return [];
    const body = rows.map((r) => el("tr", { class: r.primary ? "primary" : "" },
      el("td", {}, `${r.model} · ${ARM_NAMES[r.arm]}`), el("td", {}, `${r.horizon}일`),
      el("td", {}, `${r.scored} / ${r.recorded}`), el("td", {}, r.calls ? `${pc(r.hit_rate_pct)} (${r.calls}건)` : "–"),
      el("td", {}, sg(r.mean_signed_excess_pct)), el("td", {}, r.scored ? `${pc(r.always_up_hit_rate_pct)} · ${sg(r.always_up_mean_excess_pct)}` : "–"),
      // 같은 기준선을 모델이 방향을 고른 기록에서만: '맞힌 비율'과 같은 묶음이라 이쪽과 비교하는 게 공정하다
      el("td", {}, r.calls ? `${pc(r.always_up_calls_hit_rate_pct)} · ${sg(r.always_up_calls_mean_excess_pct)}` : "–"),
      // 보조: 종목이 원래 시장보다 크게(베타) 움직인 몫을 뺀 초과수익. 모델 / 같은 종목 전부 '강함'
      el("td", {}, r.beta_calls ? `${pc(r.hit_rate_beta_pct)} · ${sg(r.mean_signed_excess_beta_pct)} / ${pc(r.always_up_calls_hit_rate_beta_pct)} · ${sg(r.always_up_calls_mean_excess_beta_pct)}` : "–"),
      // 참고: 강함이라 한 종목 평균 − 약함이라 한 종목 평균 (전부 약함으로 맞히는 몫과 상관없이 갈라낸 정도)
      el("td", {}, sg(r.spread_pct)),
      // 참고: 모멘텀 — AI 없이 같은 숫자(20일 지수 대비 수익률)로 위 1/3 강함 · 아래 1/3 약함. 모델이 이것보다 나아야 의미가 있다
      el("td", {}, r.momo_calls ? `${pc(r.momo_hit_rate_pct)} · 차이 ${sg(r.momo_spread_pct)} · 같은 방향 ${pc(r.agree_momo_pct)}` : "–")));
    return [el("div", { class: "brief-sub" }, caption), el("div", { class: "judge-scroll" }, el("table", { class: "judge-table" },
      el("tr", {}, ...["모델 · 조건", "기간", "채점 / 기록", "맞힌 비율", "방향대로 초과수익", "전부 '강함'으로 찍으면", "같은 종목만 '강함'으로 찍으면", "베타 반영 (모델 / 같은 종목 '강함')", "강함−약함 차이", "모멘텀 (맞힌 비율 · 강함−약함 · 모델과 같은 방향)"].map((h) => el("th", {}, h))), ...body))];
  };
  const anyScored = j.fixed.some((r) => r.scored);
  $("#judge-board").replaceChildren(
    ...judgeOverview(j),
    judgeStocksSection(j),
    anyScored ? el("details", { class: "jo-detail" }, el("summary", {}, "자세한 표 (모든 지표 · 기준선 · 베타 반영)"),
      ...table(j.fixed, "중형·고변동성 100종목 성적 (주된 판정은 20일)"),
      ...table(j.ndx || [], "나스닥 100 성적"),
      ...table(j.paired || [], "모델 비교: 두 모델이 모두 판단한 종목·주만"),
      ...table(j.kr || [], "코스피 100 성적 (KODEX 200 대비, 미국과 따로)"),
      ...table(j.kr_paired || [], "코스피 모델 비교: 두 모델이 모두 판단한 종목·주만"),
      ...table(j.mine, "내 종목 성적 (참고)")) : "",
    ...table(j.asked || [], "내가 물어본 판단 (질문 탭의 종합 의견, 종목·날짜마다 처음 것만)"),
    ...((j.asked_records || []).length ? [el("details", {}, el("summary", {}, `질문 탭에서 남긴 의견 최근 ${j.asked_records.length}건`),
      ...j.asked_records.slice().reverse().map((r) => {
        const s = r.scored[20];
        return el("div", { class: "judge-rec" },
          el("div", { class: "judge-rec-head" }, `${r.asked_at.slice(0, 16).replace("T", " ")} · ${r.name} (${r.symbol}) · ${start(r)}`),
          el("div", {}, `20일: ${VIEW_NAMES[r.view]} (확신 ${r.c20})${s ? ` → 초과 ${sg(s.excess)} ${s.hit == null ? "" : s.hit ? "✓" : "✗"}` : " → 채점 대기"}`),
          el("div", { class: "muted" }, r.reason), el("div", { class: "muted" }, `틀렸다고 볼 조건: ${r.invalid_if}`));
      }))] : []),
    j.fixed.length && !anyScored ? el("p", { class: "muted hint" }, "아직 채점된 판단이 없어요. 5거래일 뒤에 첫 채점이, 20거래일 뒤에 주된 채점이 나와요.") : "",
    // 같은 입력을 한 번 더 물었을 때 판단이 얼마나 같았나 (성적과는 별개: 판단이 얼마나 흔들리는지)
    ...((j.consistency || []).length ? [el("div", { class: "brief-sub" }, "같은 입력에 다시 물었을 때"),
      el("ul", { class: "judge-facts" }, ...j.consistency.map((c) => el("li", {},
        `${c.model} · ${ARM_NAMES[c.arm]} (${c.pairs}쌍): 방향이 같았던 비율 5일 ${pc(c.same_d5_pct)} · 20일 ${pc(c.same_d20_pct)}`
        + ` / 강함↔약함으로 뒤집힌 비율 5일 ${pc(c.opposite_d5_pct)} · 20일 ${pc(c.opposite_d20_pct)}`)))] : []),
    j.weeks.length ? el("p", { class: "muted hint" }, "쓴 토큰: " + j.weeks.map((w) => `${w.week} ${w.model} ${w.records}건 ${w.tokens.toLocaleString()}`).join(" · ")) : "");

  // 지금 보는 종목의 판단: 접어 둔다 (채점 전 의견이 매매 판단에 섞이지 않게)
  const recs = j.symbol_records || [];
  const box = $("#judge-symbol");
  if (!recs.length) return box.replaceChildren();
  const d = el("details", {}, el("summary", {}, `${state.data.name}에 대한 판단 ${recs.length}건 보기 (채점 전에는 근거 없는 의견이에요)`),
    ...recs.slice().reverse().map((r) => {
      const res = (h) => { const s = r.scored[h]; return s ? ` → 초과 ${sg(s.excess)} ${s.hit == null ? "" : s.hit ? "✓" : "✗"}` : " → 채점 대기"; };
      return el("div", { class: "judge-rec" },
        el("div", { class: "judge-rec-head" }, `${r.week} · ${r.model} · ${ARM_NAMES[r.arm]} · ${start(r)}`),
        el("div", {}, `5일: ${DIR_NAMES[r.d5]} (확신 ${r.c5})${res(5)}`), el("div", {}, `20일: ${DIR_NAMES[r.d20]} (확신 ${r.c20})${res(20)}`),
        el("div", { class: "muted" }, r.reason), el("div", { class: "muted" }, `틀렸다고 볼 조건: ${r.invalid_if}`));
    }));
  box.replaceChildren(d);
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#judge-run").addEventListener("click", async () => {
    $("#judge-run").hidden = true;
    const res = await http.fetch("/api/judgments/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (!res.ok) toast({ type: "info", title: "판단 남기기 실패", body: (await res.json()).detail || "" });
    setTimeout(loadJudgments, 1500);
  });

}
