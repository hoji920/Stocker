import { renderPrice } from "./chart/chart2.js";
import { $ } from "./core/dom.js";
import { krw } from "./side/holdings.js";
import { state } from "./state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// ── 달러·원 변환 (시장 탭 맨 위 + 미국 종목 가격 옆 원화) ──
// 환율은 토스 매매기준율 (1분마다 바뀜). 서버도 1분 캐시라 1분마다 다시 받는다
export async function loadFx() {
  const res = await http.fetch("/api/fx").catch(() => null);
  if (!res?.ok) return ($("#fx-rate").textContent = "환율을 못 받았어요");
  state.fx = await res.json();
  $("#fx-rate").textContent = `1달러 = ${state.fx.usd_krw.toLocaleString(undefined, { maximumFractionDigits: 2 })}원 · ${state.fx.source} · ${state.fx.at} 기준`;
  convertFx(state.fxFrom || "usd");
  if (state.data && state.lastShown != null && !state.data.macro) renderPrice(state.lastShown);
}


// 마지막으로 손댄 칸을 기준으로 다른 칸을 채운다 (환율이 바뀌어도 내가 넣은 숫자는 그대로)
export function convertFx(from) {
  if (!state.fx) return;
  state.fxFrom = from;
  const num = (s) => Number(String(s).replace(/[^\d.]/g, ""));
  const usd = $("#fx-usd"), krw = $("#fx-krw"), r = state.fx.usd_krw;
  if (from === "usd") krw.value = usd.value.trim() ? Math.round(num(usd.value) * r).toLocaleString() : "";
  else usd.value = krw.value.trim() ? (num(krw.value) / r).toLocaleString(undefined, { maximumFractionDigits: 2 }) : "";
}

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  $("#fx-usd").addEventListener("input", () => convertFx("usd"));
  $("#fx-krw").addEventListener("input", () => convertFx("krw"));
  // 원 칸은 세 자리마다 쉼표를 다시 찍는다
  $("#fx-krw").addEventListener("blur", (e) => { const v = Number(e.target.value.replace(/[^\d]/g, "")); if (v) e.target.value = v.toLocaleString(); });
  loadFx();
  setInterval(loadFx, 60000);

}
