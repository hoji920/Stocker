"""한눈에 보기의 '구조 읽기' (AI). 같은 날 봉·같은 눈금이면 디스크에 저장된 걸 다시 쓴다."""
from __future__ import annotations

from backend.ai import reading
from backend.core import ai_status
from backend.core.config import Settings
from backend.core.errors import Upstream
from backend.core.formatting import price_formatter
from backend.domain import analysis
from backend.repositories.ai_cache import DiskCache
from backend.services.chart import ChartService
from backend.services.market_data import MarketData


class ReadingService:
    def __init__(self, settings: Settings, chart: ChartService, market: MarketData, disk: DiskCache):
        self.settings = settings
        self.chart = chart
        self.market = market
        self.disk = disk

    def get(self, symbol: str, make: bool = False, price: float | None = None) -> dict:
        """make=0 이면 오늘 이미 만든 것만 돌려주고(없으면 null), make=1 일 때만 AI 를 부른다."""
        if not self.settings.summary_enabled:
            return {"enabled": False, "reading": None}
        data = self.chart.chart(symbol, "1d")
        if data["macro"]:
            return {"enabled": False, "reading": None}
        last = data["candles"][-1]
        key = f"reading2:{data['symbol']}:{last['time']}:{analysis.LOG_TRENDS}"
        done = self.disk.get(key)                               # 같은 날 봉이면 서버를 다시 켜도 그대로 (디스크)
        if done is None and make:
            now = self.market.live_price(data["symbol"], last["close"], price)
            try:
                done = reading.read(self.settings, data, now, price_formatter(data["currency"]))
                ai_status.succeeded()
            except Exception as error:
                raise Upstream(f"구조 읽기를 만들지 못했어요. {ai_status.describe(error)}")
            self.disk.put(key, done)
        return {"enabled": True, "reading": done}
