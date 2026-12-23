"""시장 탭: 지수·선물·금리·원자재·환율·코인 + 실시간 ETF, 하루 한 번 만드는 시장 요약, 환율, 증권 달력."""
from __future__ import annotations
import threading
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from backend.ai import market_brief
from backend.clients import macro
from backend.core import ai_status
from backend.core.cache import TTLCache
from backend.core.config import Settings
from backend.core.errors import AppError, BadRequest, Upstream
from backend.integrations import market_calendar
from backend.services.market_data import MarketData, prev_close_of


class MarketService:
    def __init__(self, settings: Settings, market: MarketData, cache: TTLCache, quotes=None):
        self.settings = settings
        self.market = market
        self.cache = cache
        self._quotes = quotes or macro.quotes
        self._brief_lock = threading.Lock()

    def quotes(self) -> dict:
        """시장 탭: 미국 지수·선물·국채 금리·원자재·환율·코인·국내 지수 (야후, 1분 캐시)."""
        groups = []
        if self.market.live:
            groups.append({"group": "실시간 ETF", "live": True, "items": self.cache.get_or_set("live-etfs", 20, self.live_etfs)})
        try:
            groups += [{**g, "live": False} for g in self._quotes()]
        except Exception as error:
            if not groups:
                raise Upstream(f"시장 지표를 못 받았어요: {error}")
        return {"groups": groups}

    def live_etfs(self) -> list[dict]:
        """토스로 보는 실시간 ETF: 현재가 한 번에 + 전일 종가·미니차트는 일봉에서."""
        prices = self.market.toss.prices([s for s, _ in macro.LIVE_ETFS])
        out = []
        for s, name in macro.LIVE_ETFS:
            try:
                daily = self.market.daily(s)
            except AppError:
                out.append({"symbol": s, "name": name, "unit": "usd", "error": True})
                continue
            prev = prev_close_of(daily)
            last = prices.get(s, daily[-1]["close"])
            out.append({"symbol": s, "name": name, "unit": "usd", "live": True, "last": last, "prev": prev,
                        "change": last - prev, "change_pct": (last / prev - 1) * 100, "change_bp": None,
                        "date": daily[-1]["time"], "spark": [c["close"] for c in daily[-22:]]})
        return out

    def summary(self, refresh: bool = False) -> dict:
        """시장 탭 맨 위: 미국 시장을 움직인 소식 + 지수·금리·원자재 3줄.
        하루에 한 번만 만든다 (그날 처음 열 때 만들고 파일에 저장 → 다음 날 처음 열 때까지 그대로). refresh=1 이면 지금 다시."""
        s = self.settings
        if not s.summary_enabled:
            return {"enabled": False, "summary": None}
        day = market_brief.brief_day()
        with self._brief_lock:                  # 만드는 데 20초쯤 걸린다 → 그 사이 온 요청이 또 만들지 않게
            summary = None if refresh else market_brief.load_saved(s.data_dir, day)
            if summary is None:
                try:
                    groups = self._quotes()
                    summary = market_brief.build(s, groups, market_brief.headlines(s, market_brief.as_of(groups)))
                    ai_status.succeeded()
                except Exception as error:
                    raise Upstream(f"시장 요약을 못 만들었어요. {ai_status.describe(error)}")
                market_brief.save(s.data_dir, day, summary)
        return {"enabled": True, "summary": summary}

    def fx(self) -> dict:
        """달러→원 환율. 토스 매매기준율(1분마다 바뀜)을 1분 캐시. 토스 키가 없으면 야후 원/달러(몇 분 늦음)."""
        try:
            if self.market.live:
                rate = self.market.usd_krw(60)
                return {"usd_krw": rate, "source": "토스 매매기준율", "at": datetime.now(ZoneInfo("Asia/Seoul")).strftime("%H:%M")}
            days = self.cache.get_or_set("usd_krw:yahoo", 300, lambda: macro.daily_candles("KRW=X"))
            return {"usd_krw": days[-1]["close"], "source": "야후 파이낸스 (몇 분 늦음)", "at": days[-1]["time"]}
        except Exception as error:
            raise Upstream(f"환율을 못 받았어요: {error}")

    def calendar(self, mine: list[str], days: int = 28, back: int = 3, month: str = "") -> dict:
        """증권 달력: 오늘 기준 back 일 전부터 days 일 동안의 미국 경제지표 발표와 실적 발표 (내 관심·보유 + 주요 대형주).
        month=YYYY-MM 이면 그 달 한 달치 (한국 날짜 1일은 미국 전날 밤 발표까지 들어가게 하루 앞에서 시작). 2년 전 ~ 6달 뒤까지."""
        days, back = max(7, min(int(days), 42)), max(0, min(int(back), 14))
        today = datetime.now(ZoneInfo("America/New_York")).date()
        if month:
            try:
                first = date.fromisoformat(f"{month}-01")
            except ValueError:
                raise BadRequest("month 는 YYYY-MM")
            if not (today - timedelta(days=740) <= first <= today + timedelta(days=190)):
                raise BadRequest("2년 전부터 6달 뒤까지만 볼 수 있어요")
            nxt = (first + timedelta(days=32)).replace(day=1)
            start, total = first - timedelta(days=1), (nxt - first).days
            ttl = 1800 if nxt >= today - timedelta(days=7) else 86400             # 지난 달은 바뀔 일이 거의 없다
        else:
            start, total, ttl = today - timedelta(days=back), days + back, 1800
        key = f"calendar:{start}:{total}:{','.join(sorted(mine))}"
        return self.cache.get_or_set(key, ttl, lambda: market_calendar.build(start, total, self.settings.finnhub_api_key, mine))
