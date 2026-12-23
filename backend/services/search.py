"""종목 검색: 토스 상장 종목 목록(메모리에만, 하루마다 새로) + 시장 지표 이름."""
from __future__ import annotations

from backend.clients import macro
from backend.domain import search
from backend.services.market_data import MarketData

DEMO_UNIVERSE = [{"symbol": s, "name": n, "market": "DEMO", "type": "STOCK"} for s, n in
                 [("AAPL", "애플"), ("NVDA", "엔비디아"), ("TSLA", "테슬라"), ("MSFT", "마이크로소프트"),
                  ("005930", "삼성전자"), ("000660", "SK하이닉스")]]


class SearchService:
    def __init__(self, market: MarketData, universe: search.Universe):
        self.market = market
        self._universe = universe

    def universe(self) -> list[dict]:
        return self._universe.get() if self.market.live else DEMO_UNIVERSE

    def search(self, q: str, limit: int = 12) -> list[dict]:
        # '나스닥', '금리', '원유' 같은 지표도 검색되게 맨 앞에
        qn = q.replace(" ", "").lower()
        macros = [{"symbol": s, "name": n, "market": "지표", "type": "MACRO"} for s, (n, _, _) in macro.BY_SYMBOL.items()
                  if qn and (qn in n.replace(" ", "").lower() or qn == s.lower())][:4]
        return (macros + search.search(self.universe(), q, min(limit, 30)))[:limit]

    def resolve(self, q: str) -> dict:
        """'AAPL, 엔비디아, 테슬라' 처럼 붙여넣은 목록 → 종목들. 못 찾은 건 따로."""
        found, missing = [], []
        for token in (t.strip() for t in q.replace("\n", ",").split(",")):
            if not token:
                continue
            hit = search.resolve(self.universe(), token)
            (found.append(hit) if hit else missing.append(token))
        return {"items": found, "missing": missing}
