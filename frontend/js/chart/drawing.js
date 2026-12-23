import { isDaily } from "./chart2.js";
import { applyLayers, toggleLayer } from "./indicators.js";
import { channelLayers, drawingLines, renderLevels, renderTrendlines, setFibManual, snapToBar } from "./lines.js";
import { candles, chart } from "./main-chart.js";
import { $ } from "../core/dom.js";
import { banner, el, fmt } from "../core/format.js";
import { LAYERS, on, state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 선 긋기 ──
export function setDrawMode(mode) {
  state.drawMode = state.drawMode === mode ? null : mode;
  state.pending = null;
  $("#chart").classList.toggle("drawing", !!state.drawMode);
  $("#draw-trend").classList.toggle("on", state.drawMode === "trend");
  $("#draw-hline").classList.toggle("on", state.drawMode === "hline");
  $("#draw-channel").classList.toggle("on", state.drawMode === "channel");
  $("#fib-draw")?.classList.toggle("on", state.drawMode === "fib");
  banner({
    fib: "피보나치: 파동의 시작점과 끝점(저점과 고점)을 차례로 클릭하세요. 꼬리 끝에 달라붙어요. 저점을 먼저 찍든 고점을 먼저 찍든, 날짜가 이른 쪽이 시작이에요. Esc 취소",
    trend: "추세선 시작점을 클릭하세요 (Esc 취소)",
    hline: "선을 그을 가격을 클릭하세요 (Esc 취소)",
    channel: "채널: 기준선이 지날 저점(또는 고점) 두 곳을 차례로 클릭하세요 (1/3). 클릭은 가까운 꼬리 끝에 달라붙어요. Esc 취소",
  }[state.drawMode] || (state.data?.demo ? demoText : ""));
  renderChannelHint();
}


// '채널 긋기'를 누르면: 찍을 점 3개 추천을 차트에 미리 보여주고, 그대로 쓰거나 직접 찍게 한다
export function renderChannelHint() {
  const box = $("#channel-hint");
  const list = state.drawMode === "channel" && state.data && isDaily() ? state.data.channel_suggestions || [] : [];
  state.hintIdx = Math.min(state.hintIdx || 0, Math.max(list.length - 1, 0));
  state.hint = list[state.hintIdx] || null;
  box.hidden = state.drawMode !== "channel";
  if (box.hidden) { box.replaceChildren(); return renderTrendlines(); }
  if (!state.hint) {
    box.replaceChildren(el("span", { class: "muted" }, "이 차트에선 추천할 채널을 못 찾았어요. 저점 두 곳과 반대편 고점을 직접 찍어 보세요."));
    return renderTrendlines();
  }
  const sg = state.hint;
  const use = el("button", { class: "small" }, "추천대로 긋기");
  use.addEventListener("click", () => {
    if (!on("drawings")) toggleLayer("drawings");
    saveDrawings([...state.drawings, { id: Date.now().toString(36), type: "channel", p1: sg.p1, p2: sg.p2, p3: sg.p3 }]);
    setDrawMode(null);
  });
  const kids = [el("b", {}, `추천 채널 · ${sg.label}`),
    el("span", {}, `차트의 ①②가 기준선, ③이 폭이에요. ${sg.why}${sg.layers ? ` 지금까지 가격이 ${sg.layers}층에 걸쳐 움직였어요.` : ""}`), use];
  if (list.length > 1) {
    const other = list[(state.hintIdx + 1) % list.length];
    const swap = el("button", { class: "ghost small" }, `다른 추천: ${other.label}`);
    swap.addEventListener("click", () => { state.hintIdx = (state.hintIdx + 1) % list.length; renderChannelHint(); });
    kids.push(swap);
  }
  kids.push(el("span", { class: "muted" }, "마음에 안 들면 차트에서 직접 세 점을 찍으면 돼요."));
  box.replaceChildren(...kids);
  renderTrendlines();
  // 추천한 세 점이 화면 왼쪽 밖에 있으면 안 보인다 → 가장 이른 점부터 오늘까지 보이게
  const times = state.data.candles.map((c) => c.time);
  const first = Math.min(...[sg.p1, sg.p2, sg.p3].map((pt) => times.indexOf(pt.time)).filter((i) => i >= 0));
  const range = chart.timeScale().getVisibleLogicalRange();
  if (Number.isFinite(first) && range && first < range.from + 2) chart.timeScale().setVisibleLogicalRange({ from: first - 8, to: times.length + 3 });
}

export const demoText = "데모 데이터예요 (실제 시세 아님). .env 에 토스 API 키를 넣으면 실제 시세로 바뀌어요.";


export async function saveDrawings(items) {
  const symbol = state.data.symbol;
  const res = await http.fetch(`/api/drawings/${encodeURIComponent(symbol)}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }),
  });
  if (!res.ok) return banner("선 저장 실패", "error");
  state.drawings = (await res.json()).items;
  renderDrawings();
}


export function renderDrawings() {
  renderLevels();
  renderTrendlines();
  const list = $("#drawings");
  if (!state.drawings.length) {
    return list.replaceChildren(el("li", { class: "muted" }, "차트 위 ✏️/― 버튼으로 그을 수 있어요. 관심종목이면 닿을 때 알림이 와요."));
  }
  const last = state.data.candles.at(-1).close;
  list.replaceChildren(...state.drawings.map((d) => {
    const x = el("span", { class: "x", title: "지우기" }, "×");
    x.addEventListener("click", () => saveDrawings(state.drawings.filter((w) => w.id !== d.id)));
    const name = { trend: "추세선", horizontal: "수평선", channel: "채널" }[d.type];
    const where = drawingLines(d).map((ln) => `${fmt(ln.now)} (${((ln.now / last - 1) * 100).toFixed(1)}%)`).join(" / ") || "-";
    // 채널: 현재가가 몇 층에 있는지 (1층 = 기준선~평행선 사이)
    const ly = d.type === "channel" ? channelLayers(d) : null;
    const floor = !ly ? "" : ly.narrow ? " · 폭이 좁아 층은 안 그려요"
      : ` · 현재가 ${ly.layer >= 0 ? `${ly.layer + 1}층` : `기준선 밖 ${-ly.layer}층`}의 ${(ly.pos * 100).toFixed(0)}% 위치`;
    return el("li", {}, el("span", {}, `${name} · 오늘 ${where}${floor}`), x);
  }));
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#draw-trend").addEventListener("click", () => setDrawMode("trend"));
  $("#draw-hline").addEventListener("click", () => setDrawMode("hline"));
  $("#draw-channel").addEventListener("click", () => setDrawMode("channel"));
  document.addEventListener("keydown", (e) => e.key === "Escape" && state.drawMode && setDrawMode(null));

  // chart.subscribeClick 은 빠른 연속 클릭을 더블클릭으로 묶어 삼켜서, DOM 클릭으로 직접 좌표 계산
  $("#chart").addEventListener("click", (e) => {
    if (!state.drawMode || !state.data) return;
    const rect = $("#chart").getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (x > chart.timeScale().width()) return;          // 오른쪽 가격축 클릭은 무시
    const logical = chart.timeScale().coordinateToLogical(x);
    if (logical == null) return;
    const cs = state.data.candles;
    const rawIdx = Math.max(0, Math.min(cs.length - 1, Math.round(logical)));
    const rawPrice = candles.coordinateToPrice(y);
    if (rawPrice == null) return;
    // 비스듬한 선은 가까운 봉의 고가·저가에 달라붙는다 (수평선은 찍은 가격 그대로)
    const { idx, price } = state.drawMode === "hline" ? { idx: rawIdx, price: rawPrice } : snapToBar(rawIdx, rawPrice, x, y);
    const pt = { time: cs[idx].time, price: Number(price.toFixed(4)) };
    const id = Date.now().toString(36);
    if (state.drawMode === "hline") {
      saveDrawings([...state.drawings, { id, type: "horizontal", p1: pt }]);
      return setDrawMode(null);
    }
    if (state.drawMode === "fib") {                    // 두 점을 찍으면 그 사이로 (종목마다 브라우저에 기억)
      if (!state.pending?.length) { state.pending = [pt]; return banner("끝점(반대쪽 고점 또는 저점)을 클릭하세요 (Esc 취소)"); }
      const a = state.pending[0];
      if (a.time === pt.time || a.price === pt.price) return;
      setFibManual(state.data.symbol, { a, b: pt });
      if (!on("fib")) state.layers.fib = { ...LAYERS.fib.params };
      setDrawMode(null);
      return applyLayers();
    }
    const pending = state.pending || [];
    if (pending.length === 0) {
      state.pending = [pt];
      return banner(state.drawMode === "channel" ? "기준선 끝점을 클릭하세요 (2/3)" : "끝점을 클릭하세요 (Esc 취소)");
    }
    if (pending.length === 1) {
      if (pending[0].time === pt.time) return;
      const [p1, p2] = [pending[0], pt].sort((a, b) => (a.time < b.time ? -1 : 1));
      if (state.drawMode === "trend") {
        saveDrawings([...state.drawings, { id, type: "trend", p1, p2 }]);
        return setDrawMode(null);
      }
      state.pending = [p1, p2];
      return banner("평행선이 지나갈 곳을 클릭하세요 — 반대편 고점(또는 저점) (3/3)");
    }
    const [p1, p2] = pending;
    saveDrawings([...state.drawings, { id, type: "channel", p1, p2, p3: pt }]);
    setDrawMode(null);
  });

}
