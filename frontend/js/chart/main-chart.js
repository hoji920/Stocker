import { $, LW, css } from "../core/dom.js";
import { store } from "../core/storage.js";
import { state } from "../state.js";

// ── 차트 생성 ──
export const baseOptions = () => ({
  layout: { background: { color: "transparent" }, textColor: css("--muted") },
  grid: { vertLines: { color: css("--line") }, horzLines: { color: css("--line") } },
  rightPriceScale: { borderColor: css("--line"), minimumWidth: 80 },
  timeScale: { borderColor: css("--line") },
  crosshair: { mode: LW.CrosshairMode.Normal },
  localization: { locale: "ko-KR" },
  autoSize: true,
});


export const chart = LW.createChart($("#chart"), baseOptions());


// 차트 높이: 아래 막대를 끌어서 바꾼다 (브라우저에 기억, 두 번 누르면 기본). 차트는 autoSize 라 칸 높이만 바꾸면 된다
export const CHART_H = { min: 300, max: 1400 };

export function setChartHeight(h, save = true) {
  if (h == null) { document.documentElement.style.removeProperty("--chart-h"); if (save) store.save("stocking.chartH", null); return; }
  const v = Math.round(Math.max(CHART_H.min, Math.min(CHART_H.max, h)));
  document.documentElement.style.setProperty("--chart-h", `${v}px`);
  if (save) store.save("stocking.chartH", v);
}

export const candles = chart.addCandlestickSeries({
  upColor: css("--up"), downColor: css("--down"), borderVisible: false,
  wickUpColor: css("--up"), wickDownColor: css("--down"),
  // 현재가 선: 기본(1px 촘촘한 점선)은 잘 안 보여서 굵은 긴 대시. 색은 마지막 봉 색(빨강/파랑)을 따라감
  // → 흰색 짧은 대시인 '내 평단' 선과 구분
  priceLineWidth: 2, priceLineStyle: LW.LineStyle.LargeDashed,
});

export const volume = chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });

// 가격축 눈금: 아래 26%를 거래량 자리로 비워 두느라 축이 0 아래까지 내려가서 -25, -50 같은 음수 눈금이 찍혔다
// → 주가는 음수가 될 수 없으니 0 아래 눈금은 글자를 비운다 (금리·% 지표는 음수가 있을 수 있어서 그대로)
export function priceFormatOf(currency) {
  const precision = currency === "KRW" ? 0 : 2, minMove = currency === "KRW" ? 1 : 0.01;
  if (currency === "PCT") return { type: "price", precision, minMove };
  return { type: "custom", minMove, formatter: (p) => (p < 0 ? "" : p.toFixed(precision)) };
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  setChartHeight(store.load("stocking.chartH", null), false);
  (() => {
    const bar = $("#chart-resize");
    let startY = 0, startH = 0;
    const move = (e) => setChartHeight(startH + (e.clientY - startY), false);
    const up = () => {
      bar.classList.remove("dragging");
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      store.save("stocking.chartH", $("#chart").getBoundingClientRect().height);
    };
    bar.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      startY = e.clientY;
      startH = $("#chart").getBoundingClientRect().height;
      bar.classList.add("dragging");
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    });
    bar.addEventListener("dblclick", () => setChartHeight(null));
  })();
  // 거래량은 아래 16%, 가격은 그 위로 띄워 둔다 (가장 낮은 선 — 볼린저 하단 등 — 이 거래량 막대에 묻히지 않게)
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
  candles.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.26 } });
  chart.timeScale().subscribeVisibleLogicalRangeChange((r) => r && state.panes.forEach((p) => p.chart.timeScale().setVisibleLogicalRange(r)));
  window.__app = { chart, state };   // 콘솔 디버깅용

}
