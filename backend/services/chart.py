"""차트: 봉 + 자동 지지/저항·추세선·채널·신호·패턴. 화면의 차트와 내 규칙·구조 읽기·에이전트가 모두 이걸 쓴다."""
from __future__ import annotations

from backend.clients import macro
from backend.clients.toss_client import TossApiError
from backend.core.cache import TTLCache
from backend.core.config import market_of
from backend.core.errors import BadRequest, NotFound, Upstream
from backend.core.formatting import currency_of, price_formatter
from backend.domain import analysis, bars, patterns, session, signals, underlying
from backend.repositories.user_store import UserStore
from backend.services.market_data import MarketData, prev_close_of


class ChartService:
    def __init__(self, market: MarketData, cache: TTLCache, store: UserStore):
        self.market = market
        self.cache = cache
        self.store = store
        # 추세선·채널을 로그 가격에서 그을지 (차트의 '로그' 버튼). analysis 모듈 전체가 이 값을 본다
        analysis.LOG_TRENDS = bool(store.settings().get("log_trends"))

    # ── 눈금 ──
    @property
    def log_scale(self) -> bool:
        return analysis.LOG_TRENDS

    def set_log_scale(self, log: bool) -> bool:
        """화면만이 아니라 신호·알림·내 규칙도 같은 선을 쓰게 서버 설정으로 둔다. 수평 지지/저항과 내가 그은 선은 그대로다."""
        self.store.update_settings(log_trends=log)
        analysis.LOG_TRENDS = log
        return log

    # ── 신호 ──
    def signals_for(self, symbol: str, candles: list[dict]) -> dict:
        """확정 봉 기준 신호. 봉 날짜가 같으면 결과도 같아서 날짜로 캐시."""
        key = f"sig:{symbol}:{candles[-1]['time']}:{len(candles)}:{analysis.LOG_TRENDS}"
        return self.cache.get_or_set(key, 600, lambda: signals.detect(candles, market_of(symbol)))

    # ── 차트 ──
    def chart(self, symbol: str, interval: str = "1d") -> dict:
        symbol = symbol.strip().upper()
        if interval not in bars.INTERVALS:
            raise BadRequest(f"지원하지 않는 봉 단위: {interval}")
        if macro.is_macro(symbol) and interval in bars.MINUTE and not macro.has_minutes(symbol):
            interval = "1d"                  # 야후 지표(지수·코인·금리)는 분봉이 없어서 일봉으로 보여준다 (응답의 interval 로 화면이 맞춘다). 미국 선물은 야후 분봉
        info, daily, is_demo = self.market.load_stock(symbol)
        if len(daily) < 30:
            raise NotFound("일봉 데이터가 너무 적어요 (신규 상장 종목?)")
        candles = self.market.bars(symbol, interval, daily)
        if len(candles) < 2:
            raise NotFound("이 봉 단위로 볼 데이터가 부족해요")
        currency = currency_of(info, symbol)
        fmt = price_formatter(currency)
        daily_only = interval == "1d"
        return {
            "symbol": symbol,
            "name": info.get("name", symbol),
            "market": market_of(symbol),
            "currency": currency,
            "demo": is_demo,
            "interval": interval,
            "intraday": interval in bars.MINUTE,
            "macro": bool(info.get("macro")),          # 지수·선물·금리·원자재: 실시간·관심종목·보유 없음
            "macro_minutes": macro.has_minutes(symbol),   # 야후 분봉이 되는 지표 (미국 선물). 받은 기간이 전부라 옛 봉을 더 붙이지 않는다
            "prev_close": prev_close_of(daily),          # 등락률 계산용
            # 미국 주식이 정규장 밖이면 정규장 종가·등락과 시간외 등락을 나눠 보여준다 (domain/session.py)
            "session": session.split(daily) if market_of(symbol) == "US" and not info.get("macro") and not is_demo else None,
            "candles": candles,
            "log_scale": analysis.LOG_TRENDS,          # 추세선·채널을 로그 가격에서 그었나 (화면의 가격축도 로그로 맞춘다)
            **analysis.analyze(candles, fmt, bars.UNIT_WORD[interval]),
            # 차트 신호는 '장 마감 확정 일봉' 기준이라 일봉에서만
            "signals": self.signals_for(symbol, daily) if daily_only else None,
            # 차트 패턴(형성 중·최근 돌파)도 일봉 기준 + 검증 숫자
            "patterns": self.cache.get_or_set(f"pat:{symbol}:{daily[-1]['time']}:{daily[-1]['close']}", 120,
                                              lambda: patterns.current(analysis.to_frame(daily), fmt)) if daily_only else [],
            "pattern_evidence": self.cache.get_or_set("pat-evidence", 3600, patterns.evidence),
            # '채널 긋기'에서 찍을 점 추천 (비스듬히 그은 선은 일봉 전용)
            "channel_suggestions": analysis.channel_suggestions(analysis.to_frame(daily, despike=analysis.DESPIKE)) if daily_only else [],
        }

    def older(self, symbol: str, before: str, interval: str = "1d") -> dict:
        """차트의 왼쪽을 채울 옛 봉. 화면이 차트를 그린 뒤에 따로 받아 붙인다.
        일·주·월봉은 상장 이후 전부, 분봉은 bars.MINUTE_LONG 페이지만큼 (1분봉 약 1주 ~ 30분봉 약 4개월), 1시간·4시간봉은 야후 60분봉 약 2년. 년봉은 처음부터 전부라 없다.
        차트의 첫 봉과 같은 기간의 봉까지 주고 replace_first 로 알린다: 첫 봉은 받은 범위의 시작에서 잘려
        덜 찬 봉일 수 있어서(분봉의 앞 몇 분, 주봉의 앞 며칠) 화면이 꽉 찬 봉으로 바꿔 낀다.
        보여주기만 한다 — 선·신호·내 규칙·판단 기록은 지금처럼 차트 응답의 봉만 쓴다."""
        symbol = symbol.strip().upper()
        if interval not in ("1d", "1w", "1M", *bars.MINUTE):
            raise BadRequest(f"옛 봉을 붙이지 않는 봉 단위: {interval}")
        try:
            if interval in bars.MINUTE:
                if macro.is_macro(symbol) or not self.market.live:
                    return {"candles": [], "replace_first": False}
                size, _ = bars.MINUTE[interval]
                # 1시간·4시간봉: 토스 1분봉 5개월 반(2분 넘게 걸림) 대신 야후 60분봉 약 2년 (1~2초)
                raw = macro.stock_hours(symbol) if size >= 60 else self.market.long_minutes(symbol, bars.MINUTE_LONG[interval])
                out, key = bars.aggregate_minutes(raw, size), (lambda t: t)
                cut = int(before)
            else:
                if macro.is_macro(symbol):
                    days = macro.daily_candles(symbol)
                elif not self.market.live:
                    days = []
                else:
                    days = self.market.long_days(symbol, bars.DAILY_ALL)
                out, key = bars.aggregate_days(days, interval), (lambda t: bars.period(t, interval))
                cut = key(before)
        except TossApiError as error:
            raise Upstream(f"토스 API 오류 {error.status}: {error.payload}")
        except Exception as error:
            raise Upstream(f"옛 봉을 못 받았어요: {error}")
        keep = [c for c in out if key(c["time"]) <= cut]
        return {"candles": keep, "replace_first": bool(keep) and key(keep[-1]["time"]) == cut}

    def fib_underlying(self, symbol: str, n_bars: int = 120, mode: str = "auto") -> dict:
        """레버리지·인버스 ETF 면 기초자산(SOXL → 필라델피아 반도체 지수)으로 그린 피보나치 되돌림 위치.
        레버리지 ETF 는 매일 재조정 때문에 오르내림이 반복되면 기초자산보다 더 많이 반납한다 → 되돌림 비율은 기초자산으로 보는 게 맞다.
        기초자산의 선을 ETF 가격으로 옮길 수는 없어서(경로마다 달라짐) 위치(%)와 선 가격만 준다. 아니면 {"underlying": None}."""
        symbol = symbol.strip().upper()
        if macro.is_macro(symbol) or market_of(symbol) == "KR":
            return {"underlying": None}
        u = underlying.resolve(symbol, self.market.load_stock(symbol)[0])
        if not u or (u["leverage"] == 1 and not u["inverse"]):
            return {"underlying": None}
        n_bars, mode = max(20, min(int(n_bars), 500)), mode if mode in ("auto", "up", "down") else "auto"
        try:
            cs = self.market.underlying_daily(u)
        except Exception as error:
            raise Upstream(f"기초자산 시세를 못 받았어요 ({type(error).__name__})")
        return {"underlying": {"symbol": u["quote"], "label": u["label"], "leverage": u["leverage"], "inverse": u["inverse"]},
                "fib": analysis.fib_levels(cs, n_bars, mode)}
