"""내 계좌: 보유 종목·합계·비중 (토스). 조회만 한다 — 주문 기능은 없다."""
from __future__ import annotations

from backend.clients.toss_client import TossApiError
from backend.core.cache import TTLCache
from backend.core.errors import Upstream
from backend.services.market_data import MarketData


def _num(x) -> float:
    return float(x) if x not in (None, "") else 0.0


class AccountService:
    def __init__(self, market: MarketData, cache: TTLCache):
        self.market = market
        self.cache = cache

    def holdings(self) -> dict:
        if not self.market.live:
            return {"enabled": False, "items": []}
        try:
            return self.cache.get_or_set("holdings", 30, self._fetch)
        except TossApiError as error:
            raise Upstream(f"보유종목 조회 실패 {error.status}: {error.payload}")

    def held_symbols(self) -> list[str]:
        """보유 종목 티커. 계좌 조회가 안 되면 빈 목록 (달력·판단 기록·규칙 대조는 그래도 돈다)."""
        try:
            return [h["symbol"] for h in self.holdings().get("items", [])]
        except Exception:
            return []

    def holding_of(self, symbol: str) -> dict | None:
        try:
            return next((h for h in self.holdings().get("items", []) if h["symbol"] == symbol), None)
        except Exception:                       # 계좌 조회가 안 돼도 규칙 대조는 한다
            return None

    def _fetch(self) -> dict:
        toss = self.market.toss
        seq = toss.brokerage_account_seq()
        if seq is None:
            return {"enabled": True, "items": []}
        raw = toss.holdings(seq)
        rate = self.market.usd_krw(600)
        to_krw = lambda v, cur: v * rate if cur == "USD" else v
        items = []
        for it in raw.get("items", []):
            cur = it["currency"]
            mv, pl = _num(it["marketValue"]["amount"]), _num(it["profitLoss"]["amount"])
            daily = _num(it["dailyProfitLoss"]["amount"])
            items.append({
                "symbol": it["symbol"],
                "name": it["name"],
                "market": it["marketCountry"],
                "currency": cur,
                "quantity": _num(it["quantity"]),
                "avg_price": _num(it["averagePurchasePrice"]),
                "last_price": _num(it["lastPrice"]),
                "market_value": mv,
                "market_value_krw": to_krw(mv, cur),
                "pl_amount": pl,
                "pl_amount_krw": to_krw(pl, cur),
                "pl_rate": round(_num(it["profitLoss"]["rate"]) * 100, 2),
                "daily_amount_krw": to_krw(daily, cur),
                "daily_rate": round(_num(it["dailyProfitLoss"]["rate"]) * 100, 2),
            })
        items.sort(key=lambda h: -h["market_value_krw"])   # 평가금 큰 순
        # 계좌 합계. 토스의 krw/usd 는 '원화로 거래하는 국내 종목 합' / '달러로 거래하는 해외 종목 합'이라
        # 그대로 쓰면 해외만 가진 계좌의 원화 합계가 0 이 된다 → 둘을 환율로 합쳐 원화 총액·달러 총액으로
        def price(p):
            k, u = _num(p.get("krw")), _num(p.get("usd"))
            return {"krw": k + u * rate, "usd": u + k / rate}
        summary = {
            "purchase": price(raw["totalPurchaseAmount"]),
            "market_value": price(raw["marketValue"]["amount"]),
            "profit": price(raw["profitLoss"]["amount"]),
            "profit_rate": round(_num(raw["profitLoss"]["rate"]) * 100, 2),
            "daily": price(raw["dailyProfitLoss"]["amount"]),
            "daily_rate": round(_num(raw["dailyProfitLoss"]["rate"]) * 100, 2),
        }
        return {"enabled": True, "items": items, "summary": summary, "usd_krw": rate}

    def portfolio(self) -> dict:
        """보유 종목을 비중·오늘 손익 기여로 정리 (원화 기준)."""
        h = self.holdings()
        items, s = h.get("items", []), h.get("summary")
        if not items or not s:
            return {"items": [], "note": "보유 종목이 없거나 계좌를 조회하지 못했어요"}
        total = sum(i["market_value_krw"] for i in items)
        rows = [{"symbol": i["symbol"], "name": i["name"], "weight_pct": round(i["market_value_krw"] / total * 100, 1),
                 "value_krw": round(i["market_value_krw"]), "quantity": i["quantity"], "avg_price": i["avg_price"], "last_price": i["last_price"],
                 "pl_pct": i["pl_rate"], "pl_krw": round(i["pl_amount_krw"]), "today_pct": i["daily_rate"], "today_krw": round(i["daily_amount_krw"])}
                for i in sorted(items, key=lambda i: i["market_value_krw"], reverse=True)]
        return {"total_value_krw": round(s["market_value"]["krw"]), "total_pl_krw": round(s["profit"]["krw"]), "total_pl_pct": s["profit_rate"],
                "today_krw": round(s["daily"]["krw"]), "today_pct": s["daily_rate"], "count": len(rows),
                "top_weight": {"symbol": rows[0]["symbol"], "name": rows[0]["name"], "weight_pct": rows[0]["weight_pct"]},
                "top3_weight_pct": round(sum(r["weight_pct"] for r in rows[:3]), 1), "items": rows}
