"""회사 정보·공매도·옵션·경쟁사 비교 (미국 종목). 야후 + AI 한국어 요약."""
from __future__ import annotations

from backend.clients import macro
from backend.core import ai_status
from backend.core.cache import TTLCache
from backend.core.config import Settings, market_of
from backend.core.errors import BadRequest, Upstream
from backend.integrations import company, options, peers
from backend.services.market_data import MarketData


def us_stock(symbol: str) -> str:
    symbol = symbol.strip().upper()
    if macro.is_macro(symbol) or market_of(symbol) == "KR":
        raise BadRequest("미국 종목·ETF 만 볼 수 있어요")
    return symbol


class ResearchService:
    def __init__(self, settings: Settings, market: MarketData, cache: TTLCache):
        self.settings = settings
        self.market = market
        self.cache = cache

    def profile(self, symbol: str) -> dict:
        return company.profile(self.settings, symbol, self.market.load_stock(symbol)[0])

    def company(self, symbol: str) -> dict:
        """어떤 섹터·업종의 어떤 회사인지 (야후 프로필 + AI 한국어 요약, 30일 저장)."""
        symbol = symbol.strip().upper()
        if macro.is_macro(symbol) or market_of(symbol) == "KR":
            return {"company": None}
        try:
            info = self.market.load_stock(symbol)[0] if self.market.live else {}
            return {"company": company.profile(self.settings, symbol, info)}
        except Exception as error:
            raise Upstream(f"회사 정보를 못 받았어요 ({type(error).__name__})")

    def fundamentals(self, symbol: str) -> dict:
        return company.fundamentals(symbol.strip().upper())

    def next_earnings(self, symbol: str) -> str | None:
        try:
            return company.fundamentals(symbol).get("next_earnings_date")
        except Exception:
            return None

    def short_interest(self, symbol: str) -> dict:
        """공매도 잔고 (미국 종목만, 야후). 국내 공매도는 아직 없다."""
        symbol = us_stock(symbol)
        try:
            return {"short": company.short_interest(symbol)}
        except Exception as error:
            raise Upstream(f"공매도 정보를 못 받았어요 ({type(error).__name__})")

    def options(self, symbol: str) -> dict:
        """옵션이 예상하는 움직임 (등가격 스트래들, 가까운 만기들 + 다음 실적 직후 만기). 15분 캐시."""
        symbol = us_stock(symbol)
        try:
            return options.expected_moves(symbol, self.next_earnings(symbol))
        except Exception as error:
            raise Upstream(f"옵션 정보를 못 받았어요 ({type(error).__name__}: {str(error)[:80]})")

    def peers(self, symbol: str, refresh: bool = False) -> dict:
        """경쟁사 비교 표. 고르기는 디스크에 저장(반년, refresh=1 이면 다시 고름), 숫자는 야후·토스 캐시."""
        symbol = us_stock(symbol)
        try:
            prof = self.profile(symbol)
            if refresh:
                self.cache.pop(f"peers:{symbol}")
            return self.cache.get_or_set(f"peers:{symbol}", 3600, lambda: peers.compare(
                self.settings, symbol, prof, lambda x: self.market.load_stock(x)[:2], refresh))
        except Exception as error:
            raise Upstream(f"경쟁사 비교를 못 만들었어요. {ai_status.describe(error)}")
