import { $ } from "./core/dom.js";

let http;            // main.js 가 init({ http }) 로 넣는다 (core/http.js)

// AI 상태 표시등: 마지막 AI 호출이 실패했으면 빨간 'AI' + 이유 (키 한도·인증 등). 아직 안 불렀거나 성공이면 숨김
export async function loadAiStatus() {
  const s = await http.fetch("/api/status").then((r) => r.json()).catch(() => null);
  const dot = $("#ai-dot"), ai = s?.ai;
  dot.hidden = !s || !s.summary || ai?.ok !== false;
  if (dot.hidden) return;
  const at = ai.error_at ? new Date(ai.error_at * 1000).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "";
  dot.title = `AI 호출 실패 (${at}): ${ai.error}. AI 요약·읽기만 멈추고 차트·시세·선은 그대로 돌아가요.`;
}

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  ({ http } = deps);
  loadAiStatus();
  setInterval(loadAiStatus, 60000);

}
