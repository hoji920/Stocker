"""종목 이름/티커 검색. 토스 /stocks/all 전체 목록을 하루 한 번 받아 메모리에서 찾는다."""
from __future__ import annotations
import threading
import time
from typing import Callable

US_MARKETS = ["NASDAQ", "NYSE", "AMEX", "US_ETC"]
KR_MARKETS = ["KOSPI", "KOSDAQ", "KR_ETC"]


def _norm(s: str) -> str:
    return "".join(s.split()).lower()


def build_universe(fetch_market) -> list[dict]:
    """fetch_market(market) -> [{symbol, name, securityType, ...}]. 미국 먼저."""
    out = []
    for market in US_MARKETS + KR_MARKETS:
        try:
            rows = fetch_market(market)
        except Exception as error:      # 한 거래소 실패해도 나머지로 검색되게
            print(f"[search] {market} 목록 실패: {error}")
            continue
        for r in rows:
            out.append({"symbol": r["symbol"], "name": r.get("name") or r["symbol"],
                        "market": market, "type": r.get("securityType", "")})
    return out


class Universe:
    """검색용 전체 종목 목록. 처음 한 번만 기다려서 받고, 그 뒤로는 하루가 지나도 가진 목록으로 바로 답하면서
    뒤에서 한 번만 새로 받는다.

    예전(그냥 24시간 캐시)에는 서버를 하루 넘게 켜 두면 만료된 뒤 첫 검색들이 글자 칠 때마다 각자 7개 거래소 목록을
    동시에 다시 받다가 토스 429 에 걸려 한참 멈췄고, 실패한 거래소가 빠진 목록이 또 하루 동안 남았다
    (예: 코스피가 빠져 '삼성'이 안 나옴). → 갱신은 한 번에 하나, 실패한 거래소는 예전 목록을 그대로 두고 retry 초 뒤 다시.
    """
    def __init__(self, fetch_market: Callable[[str], list[dict]], ttl: float = 86400, retry: float = 600,
                 now: Callable[[], float] = time.time, background: bool = True):
        self._fetch = fetch_market
        self._ttl, self._retry, self._now, self._bg = ttl, retry, now, background
        self._rows: dict[str, list[dict]] = {}     # 거래소 → 종목들 (마지막으로 받은 것)
        self._list: list[dict] = []
        self._next = 0.0                           # 이 시각이 지나면 새로 받는다
        self._lock = threading.Lock()              # 받는 건 한 번에 하나
        self._busy = False

    def get(self) -> list[dict]:
        if not self._list:                          # 아직 없음: 받을 때까지 기다린다 (같이 온 요청은 결과를 같이 쓴다)
            with self._lock:
                if not self._list:
                    self._refresh()
            return self._list
        if self._now() >= self._next and not self._busy:
            self._busy = True
            if self._bg:
                threading.Thread(target=self._refresh_locked, daemon=True).start()
            else:
                self._refresh_locked()
        return self._list

    def _refresh_locked(self) -> None:
        with self._lock:
            self._refresh()

    def _refresh(self) -> None:
        try:
            failed = False
            for market in US_MARKETS + KR_MARKETS:
                try:
                    rows = self._fetch(market)
                except Exception as error:          # 실패한 거래소는 예전 목록을 그대로 둔다
                    print(f"[search] {market} 목록 실패: {error}")
                    failed = True
                    continue
                self._rows[market] = [{"symbol": r["symbol"], "name": r.get("name") or r["symbol"],
                                       "market": market, "type": r.get("securityType", "")} for r in rows]
            self._list = [x for m in US_MARKETS + KR_MARKETS for x in self._rows.get(m, [])]
            self._next = self._now() + (self._retry if failed else self._ttl)
        finally:
            self._busy = False


def search(universe: list[dict], query: str, limit: int = 12) -> list[dict]:
    q = _norm(query)
    if not q:
        return []
    qu = q.upper()
    scored = []
    for i, s in enumerate(universe):
        sym, name = s["symbol"].upper(), _norm(s["name"])
        if sym == qu:
            rank = 0
        elif name == q:
            rank = 1
        elif sym.startswith(qu):
            rank = 2 + len(sym) / 100          # 짧은 티커 먼저 (A → AAPL 보다 A)
        elif name.startswith(q):
            rank = 3 + len(name) / 100
        elif q in name:
            rank = 4 + len(name) / 100
        else:
            continue
        if s["type"] not in ("STOCK", "FOREIGN_STOCK", "ETF", "FOREIGN_ETF", "DEPOSITARY_RECEIPT"):
            rank += 1                           # 워런트·ETN 등은 뒤로
        scored.append((rank, i, s))
    scored.sort(key=lambda t: (t[0], t[1]))
    return [s for _, _, s in scored[:limit]]


def resolve(universe: list[dict], token: str) -> dict | None:
    """붙여넣은 한 토큰(티커 또는 이름)을 종목 하나로. 애매하면 첫 번째."""
    hits = search(universe, token, limit=1)
    return hits[0] if hits else None
