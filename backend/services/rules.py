"""내 매매 규칙: 저장·대조·전체 대조·과거 대조. 계산만 한다 (AI 를 부르지 않고, 사라·팔아라도 아니다)."""
from __future__ import annotations
import json
from concurrent.futures import ThreadPoolExecutor

from backend.core.cache import TTLCache
from backend.core.errors import BadRequest
from backend.core.formatting import currency_of, price_formatter
from backend.domain import analysis, rules
from backend.repositories.user_store import UserStore
from backend.services.account import AccountService
from backend.services.chart import ChartService
from backend.services.market_data import MarketData


class RulesService:
    def __init__(self, store: UserStore, market: MarketData, chart: ChartService, account: AccountService, cache: TTLCache):
        self.store = store
        self.market = market
        self.chart = chart
        self.account = account
        self.cache = cache

    def mine(self) -> dict:
        return rules.clean(self.store.settings().get("rules"))

    def save(self, values: dict) -> dict:
        saved = rules.clean(values)
        self.store.update_settings(rules=saved)
        return saved

    def check(self, symbol: str, price: float | None = None, batch: dict | None = None) -> dict:
        """지금 가격이 내 규칙의 어디에 해당하는지. price = 화면에 떠 있는 실시간 가격."""
        data = self.chart.chart(symbol.strip().upper(), "1d")
        if data["macro"]:
            raise BadRequest("지수·금리 같은 지표에는 매매 규칙을 대조하지 않아요")
        now = self.market.live_price(data["symbol"], data["candles"][-1]["close"], price, batch)
        return rules.evaluate(data, self.mine(), price_formatter(data["currency"]), self.account.holding_of(data["symbol"]), price=now)

    def scan(self, scope: str = "watchlist") -> dict:
        """관심종목·보유 종목 전체를 내 규칙에 대조. 매수 조건 충족 → 구간이지만 미달 → 목표 근처 → 해당 없음 순."""
        held = self.account.held_symbols() if scope in ("holdings", "all") else []
        symbols = list(dict.fromkeys((self.store.watchlist() if scope in ("watchlist", "all") else []) + held))
        batch = self.market.prices(symbols, key="scan", ttl=15)      # 지금 가격은 한 번에 받아서 종목마다 따로 부르지 않는다

        def one(symbol: str) -> dict:
            try:
                r = self.check(symbol, batch=batch)
            except Exception as error:
                return {"symbol": symbol, "error": getattr(error, "detail", type(error).__name__)}
            pick = lambda k: {"price": r[k]["text"], "pct": round(r[k]["pct"], 1)} if r.get(k) else None
            return {"symbol": symbol, "name": r["name"], "price": r["price_text"], "verdict": r["verdict"], "tone": r["tone"], "rr": r["rr"],
                    "support": pick("support"), "target": pick("target"), "stop": pick("stop"),
                    "holding_pl_pct": r["holding"]["pl_rate"] if r.get("holding") else None}
        with ThreadPoolExecutor(max_workers=4) as pool:
            rows = list(pool.map(one, symbols))
        order = {"buy": 0, "wait": 1, "sell": 2, "none": 3}
        rows.sort(key=lambda r: (order.get(r.get("tone"), 9), -(r.get("rr") or 0)))
        return {"scope": scope, "count": len(rows), "matched": sum(r.get("tone") == "buy" for r in rows), "items": rows,
                "caution": "내가 정한 규칙에 맞는지만 본 거예요. 추천이 아니에요."}

    def backtest(self, symbol: str, years: int = 3) -> dict:
        """내 규칙을 이 종목의 과거에 적용했다면 (같은 규칙·같은 날이면 결과가 같아서 1시간 캐시)."""
        symbol = symbol.strip().upper()
        info, _, _ = self.market.load_stock(symbol)
        if info.get("macro") or not self.market.live:
            raise BadRequest("토스에서 일봉을 받을 수 있는 종목만 과거에 대조할 수 있어요")
        years = max(1, min(int(years), 5))
        pages = (years * 252 + rules.LOOKBACK) // 200 + 1
        candles = self.cache.get_or_set(f"days:{symbol}:{pages}", 3600, lambda: self.market.toss.daily_candles(symbol, pages))
        mine = self.mine()
        key = f"rule-bt:{symbol}:{years}:{candles[-1]['time']}:{analysis.LOG_TRENDS}:{json.dumps(mine, sort_keys=True)}"
        return self.cache.get_or_set(key, 3600, lambda: rules.backtest(candles, mine, price_formatter(currency_of(info, symbol)), symbol,
                                                                       info.get("name", symbol), bars=years * 252))
