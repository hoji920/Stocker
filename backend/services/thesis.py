"""투자 논리 추적: '왜 샀나'를 기둥·틀린 조건·이벤트로 정리해 저장하고, 지금 사실로 점검한다 (AI 는 코드가 모은 사실만 본다)."""
from __future__ import annotations

from backend.ai import thesis
from backend.clients import macro
from backend.core import ai_status
from backend.core.config import Settings
from backend.core.errors import BadRequest, NotFound, Upstream
from backend.domain import judgments, underlying
from backend.integrations import company, options
from backend.repositories.thesis_store import ThesisStore
from backend.services.account import AccountService
from backend.services.market_data import MarketData
from backend.services.news import NewsService
from backend.services.research import ResearchService, us_stock


def _ago(cs: list[dict], n: int) -> float | None:
    return round((cs[-1]["close"] / cs[-1 - n]["close"] - 1) * 100, 1) if len(cs) > n else None


def _moves(cs: list[dict]) -> dict:
    return {"5d": _ago(cs, 5), "20d": _ago(cs, 20), "60d": _ago(cs, 60)}


class ThesisService:
    def __init__(self, settings: Settings, store: ThesisStore, market: MarketData, account: AccountService,
                 news: NewsService, research: ResearchService):
        self.settings = settings
        self.store = store
        self.market = market
        self.account = account
        self.news = news
        self.research = research

    def facts(self, symbol: str, since: str | None = None) -> dict:
        """논리 정리·점검에 줄 사실. 전부 코드가 모은 숫자와 기사. 못 받은 항목은 빼고 준다."""
        info, daily, _ = self.market.load_stock(symbol)
        spy = self.market.daily(judgments.BENCH)
        last = daily[-1]["close"]
        out = {"name": info.get("name"), "price_now": last, "price_date": daily[-1]["time"],
               "change_pct": {**_moves(daily), "spy_20d": _ago(spy, 20)}}
        if since:
            d0 = since[:10]
            base = next((c for c in daily if c["time"] >= d0), None)
            sb = next((c for c in spy if c["time"] >= d0), None)
            if base and sb:
                out["since_thesis"] = {"from": base["time"], "stock_pct": round((last / base["close"] - 1) * 100, 1),
                                       "spy_pct": round((spy[-1]["close"] / sb["close"] - 1) * 100, 1)}

        def attempt(fn):
            try:
                return fn()
            except Exception:
                return None

        prof = attempt(lambda: company.profile(self.settings, symbol, info))
        if prof:
            out["company"] = {"type": prof.get("type"), "industry": prof.get("industry_ko") or prof.get("industry"), "summary": prof.get("summary")}
        # 시장·기초자산 흐름: 논리가 비트코인·반도체 같은 바깥 가격에 기대는 일이 많다 (없으면 '판단 못함'이 나왔다)
        market = {}
        for label, get in (("나스닥 100 (QQQ)", lambda: self.market.daily("QQQ")), ("비트코인", lambda: macro.daily_candles("BTC-USD"))):
            cs = attempt(get)
            if cs:
                market[label] = {**_moves(cs), "last": round(cs[-1]["close"], 2)}
        u = attempt(lambda: underlying.resolve(symbol, info))
        if u:
            cs = attempt(lambda: self.market.underlying_daily(u, years=10))
            if cs:
                market[f"기초자산 {u.get('label', u['quote'])}"] = _moves(cs)
        out["market"] = market
        fund = attempt(lambda: company.fundamentals(symbol))
        if fund is not None:
            out["fundamentals"] = {k: v for k, v in fund.items() if k != "source"}
        n = attempt(lambda: self.news.for_agent(symbol))
        if n is not None:
            out["news"] = n
        m = attempt(lambda: options.expected_moves(symbol, (out.get("fundamentals") or {}).get("next_earnings_date")))
        if m:
            out["options"] = {"expiries": [{k: e[k] for k in ("expiry", "move_pct", "atm_iv_pct", "put_call_oi")} for e in m["expiries"][:2]],
                              "earnings": m.get("earnings")}
        held = self.account.holding_of(symbol)
        if held:
            out["holding"] = {"quantity": held["quantity"], "avg_price": held["avg_price"], "pl_pct": round((last / held["avg_price"] - 1) * 100, 1)}
        return out

    def get(self, symbol: str) -> dict:
        t = self.store.get(us_stock(symbol))
        return {"thesis": t, "stale": thesis.stale(t) if t else None}

    def draft(self, symbol: str, why: str) -> dict:
        """'왜 샀나'를 기둥·틀린 조건·이벤트로 나눈 초안 (저장하지 않는다)."""
        symbol = us_stock(symbol)
        try:
            return thesis.draft(self.settings, symbol, why.strip()[:2000], self.facts(symbol))
        except Exception as error:
            raise Upstream(f"정리하지 못했어요. {ai_status.describe(error)}")

    def save(self, symbol: str, why: str, pillars: list[str], invalid_if: list[str], catalysts: list[str], horizon: str) -> dict:
        symbol = us_stock(symbol)
        old = self.store.get(symbol) or {}
        pillars = thesis.clean_lines(pillars, 6)
        if not pillars:
            raise BadRequest("논리 기둥을 하나 이상 적어 주세요")
        t = {**old, "why": why.strip()[:2000], "pillars": pillars, "invalid_if": thesis.clean_lines(invalid_if, 5),
             "catalysts": thesis.clean_lines(catalysts, 6), "horizon": horizon.strip()[:40], "updated_at": thesis.now_iso()}
        if not old:
            t.update(created_at=thesis.now_iso(), entry_price=self.market.daily(symbol)[-1]["close"], checks=[])
        t["earnings_watch"] = self.research.next_earnings(symbol) or old.get("earnings_watch")
        self.store.put(symbol, t)
        return {"thesis": t, "stale": thesis.stale(t)}

    def delete(self, symbol: str) -> None:
        self.store.put(us_stock(symbol), None)

    def check(self, symbol: str) -> dict:
        """논리가 아직 유효한지 점검하고 기록에 덧붙인다."""
        symbol = us_stock(symbol)
        t = self.store.get(symbol)
        if not t:
            raise NotFound("먼저 투자 논리를 저장해 주세요")
        try:
            c = thesis.check(self.settings, symbol, t, self.facts(symbol, t.get("created_at")))
        except Exception as error:
            raise Upstream(f"점검하지 못했어요. {ai_status.describe(error)}")
        t = {**t, "checks": (t.get("checks") or [])[-(thesis.MAX_CHECKS - 1):] + [c],
             "earnings_watch": self.research.next_earnings(symbol) or t.get("earnings_watch")}
        self.store.put(symbol, t)
        return {"thesis": t, "stale": thesis.stale(t), "check": c}

    def for_agent(self, symbol: str) -> dict:
        t = self.store.get(symbol.strip().upper())
        if not t:
            return {"thesis": None, "note": "이 종목엔 저장된 투자 논리가 없어요"}
        last = (t.get("checks") or [None])[-1]
        return {"why": t.get("why"), "pillars": t.get("pillars"), "invalid_if": t.get("invalid_if"), "catalysts": t.get("catalysts"),
                "created_at": t.get("created_at"), "entry_price": t.get("entry_price"), "stale": thesis.stale(t),
                "last_check": {k: last.get(k) for k in ("at", "overall", "summary", "pillars")} if last else None}
