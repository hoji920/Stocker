"""시세 데이터: 종목 정보·일봉·분봉·현재가. 토스(국내·미국 주식), 야후(지수·선물·금리·원자재), 데모(키가 없을 때) 중 알맞은 곳에서."""
from __future__ import annotations
import time
from datetime import datetime, time as dtime
from typing import Callable
from zoneinfo import ZoneInfo

from backend.clients import macro
from backend.clients.toss_client import TossApiError, TossClient
from backend.core.cache import TTLCache
from backend.core.config import Settings, market_of
from backend.core.errors import BadRequest, Upstream
from backend.core.formatting import MACRO_CURRENCY
from backend.domain import bars, demo, judgments
from backend.repositories.minute_store import MinuteStore


def candle_ttl(now: datetime | None = None) -> int:
    """일봉을 몇 초 동안 다시 안 받을지. 평소 5분, 새 일봉이 생기는 시간대(평일 한국 시간 08:55~10:15: 국내 개장, 미국 주간거래 시작)엔 30초.
    등락률은 '마지막 일봉의 바로 전 봉'과 비교하는데, 새 장의 첫 체결이 들어온 뒤에도 옛 일봉을 쓰고 있으면
    그 사이(최대 5분) 이틀 치 등락률이 나온다."""
    now = now or datetime.now(ZoneInfo("Asia/Seoul"))
    opening = now.weekday() < 5 and dtime(8, 55) <= now.time() <= dtime(10, 15)
    return 30 if opening else 300


def prev_close_of(daily: list[dict]) -> float:
    """전일 종가 = 마지막 일봉의 바로 전 봉. 토스 앱의 '오늘 등락'과 같은 기준.
    (날짜로 '오늘 봉인지' 따지면 틀린다: 미국 주식 주간거래는 미국 날짜로 전날인데 이미 새 일봉이 생겨 있다)"""
    return daily[-2]["close"] if len(daily) > 1 else daily[-1]["close"]


def toss_error(error: TossApiError) -> Upstream:
    hint = " (허용 IP에 내 공인 IP를 등록했는지 확인)" if error.status == 403 else ""
    return Upstream(f"토스 API 오류 {error.status}{hint}: {error.payload}")


class MarketData:
    def __init__(self, settings: Settings, toss: Callable[[], TossClient], cache: TTLCache, minutes: MinuteStore):
        self.settings = settings
        self._toss = toss             # 토스 키가 없을 때 클라이언트를 만들지 않도록 '만드는 함수'를 받는다
        self.cache = cache
        self.minutes = minutes

    @property
    def toss(self) -> TossClient:
        return self._toss()

    @property
    def live(self) -> bool:
        return self.settings.toss_enabled

    # ── 일봉 ──
    def load_stock(self, symbol: str) -> tuple[dict, list[dict], bool]:
        """(종목정보, 일봉, 데모여부). 지수·선물·금리·원자재(매크로)는 야후 일봉."""
        market = market_of(symbol)
        if macro.is_macro(symbol):
            name, unit, group = macro.BY_SYMBOL[symbol]
            try:
                candles = macro.daily_candles(symbol)[-400:]
            except Exception as error:
                raise Upstream(f"지표 데이터를 못 받았어요: {error}")
            return {"name": name, "currency": MACRO_CURRENCY[unit], "macro": True, "group": group}, candles, False
        if not self.live:
            return demo.demo_info(symbol, market), demo.demo_candles(symbol, market), True
        try:
            info = self.cache.get_or_set(f"info:{symbol}", 3600, lambda: self.toss.stock_info(symbol))
            candles = self.cache.get_or_set(f"candles:{symbol}", candle_ttl(), lambda: self.toss.daily_candles(symbol))
        except TossApiError as error:
            raise toss_error(error)
        return info, candles, False

    def daily(self, symbol: str) -> list[dict]:
        return self.load_stock(symbol)[1]

    def long_days(self, symbol: str, pages: int) -> list[dict]:
        """일봉 pages 페이지 (200일/페이지, 1시간 캐시). 더 긴 일봉을 이미 받아뒀으면 (예: 년봉 본 뒤 월봉) 그걸 재사용 — 긴 기록은 수십 페이지라 느리다."""
        for p in sorted({v for v in (*bars.DAILY.values(), bars.DAILY_ALL) if v > pages}, reverse=True):
            hit = self.cache.peek(f"days:{symbol}:{p}", 3600)
            if hit is not None:
                return hit
        return self.cache.get_or_set(f"days:{symbol}:{pages}", 3600, lambda: self.toss.daily_candles(symbol, pages))

    def judge_candles(self, symbol: str) -> list[dict]:
        """판단·채점용 일봉. 국내는 야후(.KS = KRX 정규장 종가): 토스 국내 일봉 종가는 넥스트레이드 저녁 거래까지 포함한 값이다."""
        if judgments.market_of(symbol) == "KR":
            for attempt in range(3):                    # 야후는 한꺼번에 많이 부르면 잠깐 막는다 (Too Many Requests)
                try:
                    return macro.daily_candles(f"{symbol}.KS", years=2)
                except RuntimeError:
                    if attempt == 2:
                        raise
                    time.sleep(20 * (attempt + 1))
        return self.daily(symbol)

    def closed_daily(self, symbol: str) -> list[dict]:
        """끝난 일봉만 (오늘 장이 안 끝났으면 오늘 봉은 뺀다). 국내는 KRX 종가(야후 .KS), 미국은 토스."""
        return judgments.completed(self.judge_candles(symbol), market=judgments.market_of(symbol))

    def underlying_daily(self, u: dict, years: int = 2) -> list[dict]:
        """기초자산 일봉: 개별 주식이면 토스, 지수·코인·원자재면 야후."""
        return self.daily(u["quote"]) if u.get("quote_is_stock") else macro.daily_candles(u["quote"], years=years)

    # ── 분봉·봉 묶기 ──
    def bars(self, symbol: str, interval: str, daily: list[dict]) -> list[dict]:
        """interval 에 맞는 봉. 일봉(2페이지)은 이미 받아둔 걸 쓰고, 나머지는 원천을 더 받아 묶는다."""
        if interval == "1d":
            return daily
        if macro.is_macro(symbol):               # 지수·선물·금리: 야후 일봉(10년)을 묶음. 분봉은 미국 선물만 (야후 분봉)
            if interval in bars.MINUTE:
                if not macro.has_minutes(symbol):
                    raise BadRequest("이 지표는 일·주·월·년 봉만 볼 수 있어요")
                try:
                    return bars.aggregate_minutes(macro.minute_candles(symbol, interval), bars.MINUTE[interval][0])
                except Exception as error:
                    raise Upstream(f"야후 분봉을 못 받았어요: {error}")
            return bars.aggregate_days(macro.daily_candles(symbol), interval)
        if not self.live:                        # 데모: 분봉은 없음, 주/월/년은 데모 일봉을 묶음
            if interval in bars.MINUTE:
                raise BadRequest("분봉은 토스 API 키가 있어야 볼 수 있어요")
            return bars.aggregate_days(daily, interval)
        try:
            if interval in bars.MINUTE:
                size, pages = bars.MINUTE[interval]
                return bars.aggregate_minutes(self.minutes.get(symbol, pages), size)
            return bars.aggregate_days(self.long_days(symbol, bars.DAILY[interval]), interval)
        except TossApiError as error:
            raise Upstream(f"토스 API 오류 {error.status}: {error.payload}")

    def long_minutes(self, symbol: str, pages: int) -> list[dict]:
        """1분봉 pages 페이지. 한 번 받은 건 MinuteStore 가 들고 있다가 새 페이지만 붙인다."""
        return self.minutes.get(symbol, pages)

    # ── 현재가 ──
    def prices(self, symbols: list[str], key: str = "", ttl: float = 15) -> dict[str, float]:
        """현재가 여러 개 (토스). 키가 없거나 실패하면 빈 dict."""
        if not symbols or not self.live:
            return {}
        try:
            return self.cache.get_or_set(f"px:{key or ','.join(sorted(symbols))}", ttl, lambda: self.toss.prices(symbols))
        except TossApiError:
            return {}

    def change_now(self, symbol: str, price: float | None = None) -> tuple[float, float]:
        """(현재가, 전일 대비 %)."""
        daily = self.daily(symbol)
        if price is None:
            price = self.cache.get_or_set(f"px:{symbol}", 30, lambda: self.toss.prices([symbol])).get(symbol, daily[-1]["close"])
        return price, (price / prev_close_of(daily) - 1) * 100

    def live_price(self, symbol: str, last_close: float, given: float | None = None, batch: dict | None = None) -> float:
        """'지금 가격'. 화면이 실시간 가격을 주면 그걸, 아니면 토스 현재가(15초 캐시), 그것도 안 되면 마지막 일봉 종가.
        일봉 캐시(평소 5분)만 쓰면 카드의 가격·판정이 화면의 실시간 가격과 어긋난다."""
        if given and 0.5 * last_close <= given <= 2 * last_close:       # 엉뚱한 값은 무시
            return float(given)
        if batch and symbol in batch:
            return batch[symbol]
        if not self.live:
            return last_close
        try:
            return self.cache.get_or_set(f"px1:{symbol}", 15, lambda: self.toss.prices([symbol])).get(symbol, last_close)
        except TossApiError:
            return last_close

    def usd_krw(self, ttl: float = 600) -> float:
        return self.cache.get_or_set(f"usd_krw:{ttl}", ttl, lambda: self.toss.usd_krw())
