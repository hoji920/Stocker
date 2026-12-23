"""종목 뉴스: 기사 목록(AI 없이) → 뉴스 탭을 열 때만 AI 로 거르고 3줄 요약. 요약은 기사 목록이 같으면 디스크에서 다시 쓴다."""
from __future__ import annotations

from backend.core.cache import TTLCache
from backend.core.config import Settings, market_of
from backend.integrations import news
from backend.repositories.ai_cache import DiskCache, digest
from backend.services.market_data import MarketData

NEWS_TTL = 600           # 기사 목록
NEWS_AI_TTL = 3600       # AI 로 거르고 요약한 뉴스는 종목당 1시간 그대로 쓴다 (토큰 아끼기)
DISK_TTL = 7 * 86400


class NewsService:
    def __init__(self, settings: Settings, market: MarketData, cache: TTLCache, disk: DiskCache, fetch=None):
        self.settings = settings
        self.market = market
        self.cache = cache
        self.disk = disk
        self._fetch = fetch or news.get_news

    def stock_news(self, symbol: str, ai: bool = False) -> dict:
        """ai=0(차트를 열 때): 기사 목록만, AI 를 안 부른다. ai=1(뉴스 탭을 열 때): 무관한 기사 거르기 + 3줄 요약.
        1시간 안에 이미 AI 로 정리한 게 있으면 ai=0 이어도 그걸 준다."""
        symbol = symbol.strip().upper()
        info, _, _ = self.market.load_stock(symbol)
        name = info.get("name", symbol).replace("(데모)", "")
        if info.get("macro"):
            return {"items": [], "summary": None, "source_enabled": True, "summary_enabled": self.settings.summary_enabled,
                    "ai_pending": False}
        ai_key = f"news-ai:{symbol}"
        done = self.cache.peek(ai_key, NEWS_AI_TTL)
        if done is not None:
            return done
        fetch = lambda use_ai: self._fetch(self.settings, market_of(symbol), symbol, name, ai=use_ai)
        plain = self.cache.get_or_set(f"news:{symbol}", NEWS_TTL, lambda: fetch(False))
        # 기사 목록이 같으면 예전에 AI 로 거르고 요약한 결과를 디스크에서 그대로 쓴다 (서버를 다시 켜도). 새 기사가 나오면 그때만 다시
        disk_key = f"news-ai:{symbol}:{digest([(it.get('url') or it.get('title')) for it in plain['items']])}"
        saved = self.disk.get(disk_key, DISK_TTL)
        if saved is not None and any("요약 실패" in l for l in (saved.get("summary") or {}).get("lines", [])):
            saved = None                                  # 예전 버전이 저장해 둔 실패 결과는 버리고 다시 만든다
        if saved is not None:
            self.cache.put(ai_key, saved)
            return saved
        if not ai:
            return plain
        out = self.cache.get_or_set(ai_key, NEWS_AI_TTL, lambda: fetch(True))
        summary = out.get("summary") or {}
        if summary and not summary.get("error"):
            self.disk.put(disk_key, out)
        elif summary.get("error"):          # 실패는 저장하지 않는다 (예전엔 실패 문구가 7일 동안 남았다) → 다음에 다시 시도
            self.cache.pop(ai_key)
        return out

    def for_agent(self, symbol: str) -> dict:
        n = self.stock_news(symbol, ai=True)
        return {"summary": n.get("summary"), "items": [{k: it[k] for k in ("date", "source", "title", "sentiment")} for it in n["items"][:12]]}
