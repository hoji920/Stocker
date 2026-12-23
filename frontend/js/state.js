import { store } from "./core/storage.js";

// 차트에 겹쳐 그리는 분석 선들. "+ 추가" 메뉴에서 켜고 끈다. (보조지표는 chart/indicators.js, 계산은 domain/indicators.js)
export const LAYERS = {
  levels: { name: "지지/저항선", params: { count: 1 }, paramLabel: { count: "위아래 개수" },
    desc: "과거에 여러 번 방향이 바뀐 가격대. 현재가 아래에 있으면 지지, 위에 있으면 저항이에요 (막혔던 가격을 뚫고 올라오면 지지로 바뀌어요). 가장 가까운 선만 진하게 보여요." },
  fib: { name: "피보나치 되돌림", button: true, params: { bars: 120, mode: "auto" }, paramLabel: { bars: "최근 몇 봉에서 고점·저점" }, paramRange: { bars: [20, 500] },
    desc: "최근 N봉의 가장 높은 가격과 가장 낮은 가격 사이를 23.6·38.2·50·61.8·78.6%로 나눈 선. 오르다 쉬면 위에서부터, 내리다 반등하면 아래에서부터 재요. 많은 사람이 38.2·50·61.8% 근처에서 멈추거나 되돌아온다고 보는데, 우리 검증(미국 30 + 국내 10종목, 8년)에선 피보나치 지지가 무작위 선보다 잘 지켜지지 않았어요 (57.7% vs 57.1%, 차이 없음)." },
  extremes: { name: "52주 최고·최저", desc: "최근 1년(일봉이 아니면 보고 있는 기간) 중 가장 높았던 가격과 가장 낮았던 가격. 지지/저항선이 안 잡히는 신고가 근처에서도 기준이 돼요." },
  trend: { name: "자동 추세선", desc: "저점끼리 이은 상승 추세선, 고점끼리 이은 하락 추세선. 비스듬한 지지/저항이에요. 두 점만 이은 선은 '임시'로 표시해요 (세 번째로 닿아야 확인된 선)." },
  channel: { name: "추세 채널", desc: "추세선과, 그 반대편 끝에 평행하게 그은 선으로 만든 통로. 천장·바닥에서 막히거나 튕길 거라고 보는 사람이 많지만, 과거 검증에선 무작위로 그은 선과 차이가 없었어요." },
  avg: { name: "내 평단", desc: "토스 계좌에 보유 중인 종목이면 내 매수 평균가를 흰색 점선으로 보여줘요." },
  drawings: { name: "내가 그은 선", desc: "✏️/― 버튼으로 직접 그은 선. 채널은 같은 폭으로 위아래 층을 복사하고 층마다 4등분 점선을 넣어요. 관심종목이면 닿을 때 알림이 와요." },
  volume: { name: "거래량", desc: "그날 거래된 주식 수. 큰 움직임에 거래량이 같이 터지면 신뢰도가 높다고 봐요." },
  news: { name: "뉴스 마커", desc: "뉴스가 나온 날에 점을 찍어요. 빨강=호재, 파랑=악재, 회색=중립." },
  patterns: { name: "차트 패턴", desc: "상승형(이중 바닥·역헤드앤숄더·상승 삼각수렴·상승 깃발형·컵앤핸들)과 하락형(쌍봉·헤드앤숄더·하락 삼각수렴) 모양을 찾아 노란 선으로 그려요. 점선은 돌파(이탈)선, 가는 점선은 무효선. 실제로 맞는지는 '차트 패턴' 탭의 검증 숫자를 같이 보세요." },
  signals: { name: "차트 신호", desc: "추세선 돌파·신고가·패턴 돌파 같은 일이 생긴 날에 화살표를 찍어요 (빨강=상승 쪽, 파랑=하락 쪽). 사라·팔라는 뜻이 아니에요. 이름은 최근 3개에만 붙고, 화살표에 마우스를 올리면 설명이 떠요. 종류는 '신호 설정'에서 골라요." },
};

// 차트에 기본으로 표시할 신호: 드물게 나오는 큰 신호만. 자주 나오는 것(MACD·거래량·RSI·20·60일 크로스)은 '신호 설정'에서 켠다
export const FREQUENT_SIGNALS = ["rsi_os_exit", "rsi_ob_exit", "gc", "dc"];

export const DEFAULT_SIG_SHOW = ["gc_long", "dc_long", "high52", "low52", "tl_up", "tl_down", "ch_up", "ch_down",
  "pat_db", "pat_ihs", "pat_asc", "pat_flag", "pat_cup", "pat_dt", "pat_hs", "pat_desc"];

export const BEAR_PATTERNS = ["pat_dt", "pat_hs", "pat_desc"];

export const DEFAULT_LAYERS = { levels: { count: 1 }, trend: {}, avg: {}, drawings: {}, volume: {}, patterns: {} };


export const saveIndicators = () => store.save("stocking.indicators", state.indicators);

export const saveLayers = () => store.save("stocking.layers.v2", state.layers);


export const state = {
  data: null, news: [], watchlist: [], watchSummary: {}, drawings: [], holdings: [], tab: "holdings",
  priceLines: [], trendSeries: [], indSeries: [], panes: [],
  indicators: store.load("stocking.indicators", []),
  layers: store.load("stocking.layers.v2", DEFAULT_LAYERS),   // { 켜진 레이어: 파라미터 }
  vis: {}, focus: null,                                        // 자동 선: 보이기 덮어쓰기, 지금 고른 선
  sigShow: store.load("stocking.sigShow", DEFAULT_SIG_SHOW),   // 차트에 표시할 신호 종류 (브라우저별)
  sigCatalog: {}, sigAlert: [],                                // 알림 받을 종류는 서버 설정 (알림은 서버가 보내니까)
  drawMode: null, pending: null,
};

export const on = (layer) => layer in state.layers;

// 이벤트 연결·초기값: main.js 가 원래 순서대로 부른다
export function init(deps) {
  // 하락형 패턴이 생기기 전에 저장된 설정에는 새 종류가 없다 → 한 번만 켜준다 (그 뒤엔 사용자가 끈 걸 존중)
  if (!store.load("stocking.sigShow.bear", false)) {
    state.sigShow = [...new Set([...state.sigShow, ...BEAR_PATTERNS])];
    store.save("stocking.sigShow", state.sigShow);
    store.save("stocking.sigShow.bear", true);
  }
  // 자주 나오는 신호를 기본에서 뺀 것도 예전 설정에 한 번만 반영 (그 뒤 사용자가 다시 켜면 그대로 둔다)
  if (!store.load("stocking.sigShow.quiet", false)) {
    state.sigShow = state.sigShow.filter((t) => !FREQUENT_SIGNALS.includes(t));
    store.save("stocking.sigShow", state.sigShow);
    store.save("stocking.sigShow.quiet", true);
  }

}
