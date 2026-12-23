"""관심종목·카테고리·내가 그은 선, 그리고 관심종목 탭의 요약 줄."""
from __future__ import annotations

from backend.core.config import market_of
from backend.core.errors import AppError
from backend.core.formatting import currency_of
from backend.domain import analysis, session
from backend.repositories.user_store import UserStore
from backend.services.market_data import MarketData, prev_close_of

MAX_SYMBOLS = 50
MAX_DRAWINGS = 30


class WatchlistService:
    def __init__(self, store: UserStore, market: MarketData):
        self.store = store
        self.market = market

    def symbols(self) -> list[str]:
        return self.store.watchlist()

    def get(self) -> dict:
        return {"symbols": self.store.watchlist(), **self.store.watch_groups()}

    def put(self, symbols: list[str]) -> dict:
        symbols = list(dict.fromkeys(s.strip().upper() for s in symbols if s.strip()))[:MAX_SYMBOLS]
        self.store.set_watchlist(symbols)
        return {"symbols": symbols, **self.store.watch_groups()}

    def add(self, symbol: str) -> None:
        if symbol not in self.store.watchlist():
            self.store.set_watchlist(self.store.watchlist() + [symbol])

    def remove(self, symbol: str) -> None:
        self.store.set_watchlist([s for s in self.store.watchlist() if s != symbol])

    def set_groups(self, groups: list[str], of: dict[str, str]) -> dict:
        return self.store.set_watch_groups(groups, of)

    # ── 내가 그은 선 ──
    def drawings(self, symbol: str) -> list[dict]:
        return self.store.drawings(symbol.strip().upper())

    def set_drawings(self, symbol: str, items: list[dict]) -> list[dict]:
        items = [d for d in items if d["type"] == "horizontal" or (d.get("p2") and (d["type"] != "channel" or d.get("p3")))][:MAX_DRAWINGS]
        self.store.set_drawings(symbol.strip().upper(), items)
        return items

    def add_drawing(self, symbol: str, line: dict) -> None:
        self.store.set_drawings(symbol, (self.store.drawings(symbol) + [line])[:MAX_DRAWINGS])

    # ── 관심종목 탭 ──
    def summary(self) -> dict:
        """현재가, 전일 대비, 가장 가까운 지지/저항까지 거리."""
        symbols = self.store.watchlist()
        if not symbols:
            return {"items": []}
        prices = self.market.prices(symbols, key="wl", ttl=20)
        return {"items": [self._row(s, prices) for s in symbols]}

    def _row(self, s: str, prices: dict[str, float]) -> dict:
        try:
            info, candles, _ = self.market.load_stock(s)
        except AppError:
            return {"symbol": s, "name": s, "error": True}
        last = prices.get(s, candles[-1]["close"])
        prev = prev_close_of(candles)
        lv = analysis.find_levels(analysis.to_frame(candles, despike=analysis.DESPIKE))
        near = lambda xs: round((xs[0]["price"] / last - 1) * 100, 2) if xs else None
        ses = session.split(candles) if market_of(s) == "US" and not info.get("macro") else None
        if ses:   # 정규장 밖: 등락은 정규장 것, 시간외는 따로 (합치면 두 구간이 한 숫자로 섞인다)
            prev = ses["regular_prev"]
        reg = ses["regular_close"] if ses else last
        return {
            "symbol": s, "name": info.get("name", s), "currency": currency_of(info, s),
            "price": last, "change_pct": round((reg / prev - 1) * 100, 2),
            "ext": {"label": ses["label"], "ref": reg, "change_pct": round((last / reg - 1) * 100, 2)} if ses else None,
            "support_pct": near(lv["support"]), "resistance_pct": near(lv["resistance"]),
        }
