"""에이전트가 '대신 실행'하는 일은 전부 여기를 거친다: 에이전트는 제안(propose)만 하고, 사용자가 화면에서 확인을 눌러야 실행(act)된다.
할 수 있는 일은 관심종목·수평선(알림)·조건 알림·내 규칙뿐 (주문 없음)."""
from __future__ import annotations
import time

from backend.core.errors import AppError, BadRequest
from backend.core.formatting import currency_of, price_formatter
from backend.domain import rules
from backend.repositories.condition_store import ConditionStore
from backend.services.market_data import MarketData
from backend.services.rules import RulesService
from backend.services.watchlist import WatchlistService

RULE_NAMES = {"buy_support_atr": "지지 근처(ATR 배수)", "buy_channel_pct": "채널 하단(%)", "target_near_atr": "목표 근처(ATR 배수)",
              "stop_atr": "손절 기준(ATR 배수)", "min_rr": "최소 손익비", "min_risk_atr": "손익비의 최소 위험(ATR 배수)"}
SYMBOL_KINDS = ("watch_add", "watch_remove", "alert_line", "alert_zone", "alert_rsi")
PROPOSED = "확인 버튼을 사용자에게 보여줬어요. 아직 실행되지 않았어요. 사용자가 확인을 눌러야 실행돼요."


class ActionService:
    def __init__(self, market: MarketData, watchlist: WatchlistService, rules_service: RulesService, conditions: ConditionStore):
        self.market = market
        self.watchlist = watchlist
        self.rules = rules_service
        self.conditions = conditions

    def normalize(self, kind: str, symbol: str | None = None, price: float | None = None, changes: dict | None = None) -> dict:
        """제안·실행 양쪽에서 같은 검사를 한다. 반환 {kind, …, label}. 잘못된 요청은 ValueError."""
        if kind == "rules_update":
            return self._rules_update(changes)
        if kind not in SYMBOL_KINDS:
            raise ValueError(f"할 수 없는 일이에요: {kind}")
        symbol = (symbol or "").strip().upper()
        try:
            info, daily, _ = self.market.load_stock(symbol)
        except AppError:
            raise ValueError(f"종목을 찾지 못했어요: {symbol or '(없음)'}")
        name = info.get("name", symbol)
        if info.get("macro"):
            raise ValueError("지수·금리 같은 지표는 관심종목·알림 대상이 아니에요")
        watched = symbol in self.watchlist.symbols()
        if kind == "watch_add":
            if watched:
                raise ValueError(f"{name}은(는) 이미 관심종목이에요")
            return {"kind": kind, "symbol": symbol, "label": f"{name}({symbol}) 관심종목에 추가"}
        if kind == "watch_remove":
            if not watched:
                raise ValueError(f"{name}은(는) 관심종목이 아니에요")
            return {"kind": kind, "symbol": symbol, "label": f"{name}({symbol}) 관심종목에서 빼기"}
        last, currency = daily[-1]["close"], currency_of(info, symbol)
        fmt = price_formatter(currency)
        if kind == "alert_zone":
            return self._zone(symbol, name, currency, fmt, last, price, changes)
        if kind == "alert_rsi":
            return self._rsi(symbol, name, currency, changes)
        try:
            price = float(price)
        except (TypeError, ValueError):
            raise ValueError("선을 그을 가격이 필요해요")
        if not 0.2 * last <= price <= 5 * last:
            raise ValueError(f"현재가({last:g})와 너무 먼 가격이에요: {price:g}")
        extra = "" if watched else " + 관심종목에 추가(알림은 관심종목만 와요)"
        return {"kind": kind, "symbol": symbol, "price": price, "label": f"{name}({symbol}) {fmt(price)}에 수평선 긋기 (닿으면 알림){extra}"}

    def _rules_update(self, changes: dict | None) -> dict:
        cur = self.rules.mine()
        new = rules.clean({**cur, **{k: v for k, v in (changes or {}).items() if k in rules.LIMITS}})
        diff = {k: new[k] for k in rules.LIMITS if new[k] != cur[k]}
        if not diff:
            raise ValueError("바꿀 규칙 값이 없어요 (바꿀 수 있는 것: " + ", ".join(RULE_NAMES.values()) + ")")
        return {"kind": "rules_update", "changes": diff,
                "label": "내 규칙 바꾸기: " + ", ".join(f"{RULE_NAMES[k]} {cur[k]:g} → {v:g}" for k, v in diff.items())}

    @staticmethod
    def _zone(symbol, name, currency, fmt, last, price, changes) -> dict:
        """가격 구간: changes {low, high} (price 하나만 오면 ±1%)."""
        ch = changes or {}
        try:
            low, high = float(ch.get("low", price)), float(ch.get("high", price))
        except (TypeError, ValueError):
            raise ValueError("구간의 아래·위 가격(low, high)이 필요해요")
        low, high = min(low, high), max(low, high)
        if low == high:
            low, high = low * 0.99, high * 1.01
        if not (0.2 * last <= low and high <= 5 * last):
            raise ValueError(f"현재가({fmt(last)})와 너무 먼 구간이에요")
        low, high = round(low, 4), round(high, 4)
        return {"kind": "alert_zone", "symbol": symbol, "name": name, "low": low, "high": high, "currency": currency,
                "changes": {"low": low, "high": high},           # 확인 버튼이 이 값을 그대로 다시 보낸다
                "label": f"{name}({symbol}) {fmt(low)}~{fmt(high)} 구간 알림 — 도착 · 꺾임(종가가 구간 아래로) · 돌파(종가가 구간 위로)"}

    @staticmethod
    def _rsi(symbol, name, currency, changes) -> dict:
        """일봉 RSI 기준선: changes {level} (기본 50)."""
        try:
            level = float((changes or {}).get("level", 50))
        except (TypeError, ValueError):
            raise ValueError("RSI 기준값(level)이 숫자여야 해요")
        if not 10 <= level <= 90:
            raise ValueError("RSI 기준값은 10~90 사이여야 해요")
        return {"kind": "alert_rsi", "symbol": symbol, "name": name, "level": level, "currency": currency, "changes": {"level": level},
                "label": f"{name}({symbol}) 일봉 RSI {level:g} 알림 — 위로 넘을 때 · 그 근처에서 꺾일 때"}

    def propose(self, kind: str, symbol: str | None = None, price: float | None = None, changes: dict | None = None) -> dict:
        try:
            return {"action": self.normalize(kind, symbol, price, changes), "status": PROPOSED}
        except ValueError as error:
            return {"error": str(error)}

    def act(self, kind: str, symbol: str | None = None, price: float | None = None, changes: dict | None = None) -> dict:
        """채팅에서 확인 버튼을 눌렀을 때만 온다."""
        try:
            a = self.normalize(kind, symbol, price, changes)
        except ValueError as error:
            raise BadRequest(str(error))
        k = a["kind"]
        if k == "rules_update":
            self.rules.save({**self.rules.mine(), **a["changes"]})
        elif k == "watch_add":
            self.watchlist.add(a["symbol"])
        elif k == "watch_remove":
            self.watchlist.remove(a["symbol"])
        elif k == "alert_zone":
            self.conditions.add({"type": "zone", "symbol": a["symbol"], "name": a["name"], "low": a["low"], "high": a["high"], "currency": a["currency"]})
        elif k == "alert_rsi":
            self.conditions.add({"type": "rsi", "symbol": a["symbol"], "name": a["name"], "level": a["level"], "currency": a["currency"]})
        else:
            daily = self.market.daily(a["symbol"])
            self.watchlist.add_drawing(a["symbol"], {"id": f"agent-{int(time.time() * 1000)}", "type": "horizontal",
                                                     "p1": {"time": daily[-1]["time"], "price": a["price"]}, "p2": None, "p3": None})
            self.watchlist.add(a["symbol"])
        return {"done": a["label"], "kind": k, "symbol": a.get("symbol")}
