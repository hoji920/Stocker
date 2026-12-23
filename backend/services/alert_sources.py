"""알림 감시(services/alerts.Monitor)가 1분마다 부르는 것들: 선 알림용 선, 확정 신호, 조건 알림. 화면의 신호·조건 설정도 여기서."""
from __future__ import annotations
from datetime import date

from backend.core.cache import TTLCache
from backend.core.formatting import currency_of, price_formatter
from backend.domain import analysis, conditions, judgments, signals
from backend.repositories.condition_store import ConditionStore
from backend.repositories.user_store import UserStore
from backend.services.chart import ChartService
from backend.services.market_data import MarketData


def stat_sentence(st: dict | None) -> str:
    if not st or not st.get("n20"):
        return "이 종목에선 과거 기록이 부족해요."
    if st["n20"] < signals.MIN_SAMPLE:
        return f"이 종목에선 과거 {st['n20']}번뿐이라 숫자로 판단하기 어려워요."
    base = f", 아무 날 샀을 때는 {st['base20']:+.1f}%" if st.get("base20") is not None else ""
    return (f"과거 이 종목에서 {st['count']}번, 20거래일 뒤 평균 {st['avg20']:+.1f}%{base} "
            f"(오른 경우 {st['up20']}/{st['n20']}). 과거 통계일 뿐 앞으로를 보장하진 않아요.")


class AlertSources:
    def __init__(self, store: UserStore, conditions_store: ConditionStore, market: MarketData, chart: ChartService, cache: TTLCache):
        self.store = store
        self.conditions = conditions_store
        self.market = market
        self.chart = chart
        self.cache = cache

    # ── 선 알림 ──
    def levels(self, symbol: str) -> tuple[str, str, dict]:
        info, candles, _ = self.market.load_stock(symbol)
        return info.get("name", symbol), currency_of(info, symbol), analysis.alert_lines(candles, self.store.drawings(symbol))

    # ── 신호 알림 ──
    def alert_types(self) -> list[str]:
        return self.store.settings().get("signal_alert_types", signals.DEFAULT_ALERT_TYPES)

    def set_alert_types(self, types: list[str]) -> list[str]:
        types = [t for t in types if t in signals.CATALOG]
        self.store.update_settings(signal_alert_types=types)
        return types

    def signal_alerts(self, symbol: str) -> list[dict]:
        """가장 최근 확정 봉에서 난 신호 중 알림 켠 종류만. 확정 봉이 5일보다 오래됐으면(연휴 등) 안 보냄."""
        info, candles, _ = self.market.load_stock(symbol)
        sig = self.chart.signals_for(symbol, candles)
        latest = sig["confirmed_through"]
        if not latest or (date.today() - date.fromisoformat(latest)).days > 5:
            return []
        wanted = set(self.alert_types())
        name = info.get("name", symbol)
        out = []
        for ev in sig["events"]:
            if ev["time"] != latest or ev["type"] not in wanted:
                continue
            cat = signals.CATALOG[ev["type"]]
            note = f" ({ev['note']})" if ev["note"] else ""
            out.append({
                "key": f"{symbol}:sig:{ev['type']}:{latest}",
                "type": f"signal-{cat['dir']}",
                "kind": "signal",
                "symbol": symbol,
                "name": name,
                "title": f"{symbol} {cat['name']}{note}",
                "body": f"{latest} 종가 기준 확정. {cat['desc']} {stat_sentence(sig['stats'].get(ev['type']))}",
                "signal_time": latest,
            })
        return out

    # ── 조건 알림 (챗봇에서 만든 것) ──
    def check_conditions(self) -> list[dict]:
        """일봉은 5분 캐시, 실시간 가격은 토스 현재가."""
        active = self.conditions.active()
        if not active:
            return []
        syms = sorted({c["symbol"] for c in active})
        try:
            live = self.market.toss.prices(syms) if self.market.live else {}
        except Exception:
            live = {}
        events, changed = [], {}
        for c in active:
            try:
                closed = self.cache.get_or_set(f"cond-daily:{c['symbol']}", 300, lambda: self.market.closed_daily(c["symbol"]))
                fmt = price_formatter(c.get("currency") or ("KRW" if judgments.market_of(c["symbol"]) == "KR" else "USD"))
                new = conditions.evaluate(c, closed, live.get(c["symbol"]), fmt)
            except Exception as error:
                print(f"[conditions] {c['symbol']} {type(error).__name__}: {error}")
                continue
            changed[c["id"]] = c
            events += new
        if changed:
            self.conditions.save([changed.get(x["id"], x) for x in self.conditions.all()])
        return conditions.stamp(events)

    def list_conditions(self) -> dict:
        """지켜보는 중인 것 + 끝난 것 최근 10개."""
        items = self.conditions.all()
        act = {c["id"] for c in self.conditions.active()}
        row = lambda c: {"id": c["id"], "symbol": c["symbol"], "name": c.get("name", c["symbol"]), "created": c["created"],
                         "text": conditions.describe(c, price_formatter(c.get("currency") or "USD")), "active": c["id"] in act,
                         "state": c.get("state", {})}
        return {"active": [row(c) for c in items if c["id"] in act], "done": [row(c) for c in items if c["id"] not in act][-10:]}

    def remove_condition(self, cid: str) -> None:
        self.conditions.remove(cid)
