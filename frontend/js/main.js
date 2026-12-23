// 화면의 시작점 (composition root). 의존성은 여기서 한 번 만들어 각 기능 모듈의 init(deps) 로 넣는다.
// 모듈 구조:
//   core/     dom·저장소·서버 호출·숫자 표기 (다른 모듈을 모른다)
//   domain/   보조지표 계산 (화면을 모른다)
//   state.js  화면 상태 하나
//   chart/    위 차트(main-chart·선·보조지표·선 긋기·마커·불러오기)와 아래 두 번째 차트
//   panels/   종목 탭들 (신호·자동 선 목록·회사·판단 기록·내 규칙·질문·뉴스)
//   side/     오른쪽 탭들 (보유·시장·달력·관심종목·알림)
//   live.js   실시간 시세 (SSE)
//   bootstrap.js  처음 불러오기
import { createHttp } from "./core/http.js";
import * as state from "./state.js";
import * as chart_main_chart from "./chart/main-chart.js";
import * as chart_lines from "./chart/lines.js";
import * as chart_indicators from "./chart/indicators.js";
import * as chart_drawing from "./chart/drawing.js";
import * as chart_markers from "./chart/markers.js";
import * as panels_signals from "./panels/signals.js";
import * as side_holdings from "./side/holdings.js";
import * as panels_why from "./panels/why.js";
import * as layout from "./layout.js";
import * as side_market from "./side/market.js";
import * as search from "./search.js";
import * as chart_loader from "./chart/loader.js";
import * as chart_chart2 from "./chart/chart2.js";
import * as side_calendar from "./side/calendar.js";
import * as fx from "./fx.js";
import * as status from "./status.js";
import * as panels_research from "./panels/research.js";
import * as panels_judgments from "./panels/judgments.js";
import * as panels_rules from "./panels/rules.js";
import * as panels_chat from "./panels/chat.js";
import * as panels_news from "./panels/news.js";
import * as side_watchlist from "./side/watchlist.js";
import * as side_alerts from "./side/alerts.js";
import * as live from "./live.js";
import * as bootstrap from "./bootstrap.js";

const deps = { http: createHttp() };

// 원래 한 파일(app.js)이던 때 위에서부터 실행되던 순서 그대로
for (const mod of [
  state,
  chart_main_chart,
  chart_lines,
  chart_indicators,
  chart_drawing,
  chart_markers,
  panels_signals,
  side_holdings,
  panels_why,
  layout,
  side_market,
  search,
  chart_loader,
  chart_chart2,
  side_calendar,
  fx,
  status,
  panels_research,
  panels_judgments,
  panels_rules,
  panels_chat,
  panels_news,
  side_watchlist,
  side_alerts,
  live,
  bootstrap,
]) mod.init(deps);
