import { renderMarkers } from "../chart/markers.js";
import { renderNews } from "./lines-list.js";
import { on, state } from "../state.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

export function showNews(payload) {
  state.newsPayload = payload;
  state.news = payload.items;
  renderNews(payload);
  renderMarkers();
}


// AI 로 무관한 기사를 거르고 요약하는 건 토큰이 든다 → 차트만 볼 땐 안 하고, 뉴스를 실제로 볼 때만 한다
// (뉴스 탭을 열었거나, 차트에 뉴스 마커를 켜서 호재/악재 색이 필요할 때)
export async function refineNews() {
  const symbol = state.data?.symbol;
  if (!state.newsPayload?.ai_pending || state.newsRefining === symbol) return;
  if (state.stockTab !== "news" && !on("news")) return;
  state.newsRefining = symbol;
  renderNews(state.newsPayload);                           // 'AI 가 정리하는 중…' 표시
  try {
    const res = await http.fetch(`/api/news/${encodeURIComponent(symbol)}?ai=1`);
    if (res.ok && state.data?.symbol === symbol) showNews(await res.json());
  } finally {
    state.newsRefining = null;
    if (state.data?.symbol === symbol && state.newsPayload?.ai_pending) renderNews(state.newsPayload);   // 실패: 안내 문구로 되돌림
  }
}


// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
}
