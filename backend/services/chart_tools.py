"""에이전트가 쓰는 차트 도구: 차트 요약, 특정 가격 보기, 기술적 점검. 숫자는 전부 코드가 계산한다."""
from __future__ import annotations

from backend.clients import macro
from backend.core.formatting import currency_of, price_formatter
from backend.domain import analysis, judgments, technical, underlying
from backend.services.account import AccountService
from backend.services.chart import ChartService
from backend.services.market_data import MarketData

LEVERAGE_NOTE = "레버리지 ETF 는 매일 재조정 때문에 오르내림이 반복되면 기초자산보다 더 많이 반납해요. 선·되돌림은 기초자산으로 보세요."


class ChartTools:
    def __init__(self, market: MarketData, chart: ChartService, account: AccountService):
        self.market = market
        self.chart = chart
        self.account = account

    def summary(self, symbol: str) -> dict:
        """차트 요약 (봉 데이터·좌표는 빼고 읽을 것만)."""
        d = self.chart.chart(symbol.strip().upper(), "1d")
        last = d["candles"][-1]["close"]
        line = lambda l: {"price": round(l["price"], 2), "distance_pct": l["distance_pct"], "why": l["why"]}
        ch = d.get("channel")
        return {
            "symbol": d["symbol"], "name": d["name"], "currency": d["currency"], "price": last,
            "change_pct": round((last / d["prev_close"] - 1) * 100, 2),
            "support": [line(l) for l in d["levels"]["support"][:3]], "resistance": [line(l) for l in d["levels"]["resistance"][:3]],
            "trendlines": [{"label": t["label"], **line(t), "tentative": t.get("tentative")} for t in d["trendlines"]],
            "channel": {k: ch[k] for k in ("label", "lower", "upper", "position_pct", "why")} if ch else None,
            "week52": d.get("extremes"),
            "insights": [f"{i['title']} — {i['body']}" for i in d.get("insights", [])],
            "patterns": [{"name": p["name"], "status": p["status"], "why": p["why"]} for p in d.get("patterns", [])],
            "recent_signals": [{"date": e["time"], "name": e["name"], "dir": e["dir"]} for e in (d.get("signals") or {}).get("events", [])[-5:]],
        }

    def technical_check(self, symbol: str) -> dict:
        """'기술적 반등이야? 데드캣이야?'용 숫자 (domain/technical.py, 끝난 일봉 기준).
        레버리지·인버스 ETF 면 기초자산(SOXL → 반도체 지수)도 같이 — 되돌림·선은 기초자산으로 보는 게 맞다."""
        symbol = symbol.strip().upper()
        info, _, _ = self.market.load_stock(symbol)
        fmt = price_formatter(currency_of(info, symbol))
        out = {"symbol": symbol, "name": info.get("name", symbol), **technical.check(self.market.closed_daily(symbol), fmt)}
        held = self.account.holding_of(symbol)
        if held:
            out["holding"] = {"avg_price": fmt(held["avg_price"]), "pl_rate_pct": held.get("pl_rate")}
        u = underlying.resolve(symbol, info) if not macro.is_macro(symbol) else None
        if u and (u["leverage"] != 1 or u["inverse"]):
            try:
                uc = technical.check(judgments.completed(self.market.underlying_daily(u), market="US"), lambda v: f"{v:,.2f}")
                out["underlying"] = {"label": u["label"], "symbol": u["quote"], "leverage": u["leverage"], "inverse": u["inverse"],
                                     "why": LEVERAGE_NOTE,
                                     **{k: uc.get(k) for k in ("candle", "rsi14", "fib_retracement", "next_test_zone_above", "crowded_zone_above",
                                                               "support_zones_below", "recent_low_20d", "moving_averages")}}
            except Exception as error:
                out["underlying"] = {"label": u["label"], "error": f"기초자산 시세를 못 받았어요 ({type(error).__name__})"}
        return out

    def price_check(self, symbol: str, price: float) -> dict:
        """사용자가 말한 특정 가격(예: '51불에 팔까')을 차트에서 본다.
        그 가격 근처(허용폭 = max(ATR 절반, 가격의 1%))에서 방향이 바뀐 날(고점·저점), 그 뒤 10봉 동안 얼마나 밀렸나(올랐나),
        최근 60봉 종가가 그 가격 위에서 끝난 날 수, 근처의 자동 지지/저항선, 보유 중이면 그 가격에 팔 때 평단 대비 수익."""
        symbol = symbol.strip().upper()
        info, daily, _ = self.market.load_stock(symbol)
        df = analysis.to_frame(daily, despike=analysis.DESPIKE)
        close, high, low = df["close"].to_numpy(), df["high"].to_numpy(), df["low"].to_numpy()
        times = df["time"].tolist()
        last, atr = float(close[-1]), float(analysis.atr(df).iloc[-1])
        tol = max(0.5 * atr, 0.01 * price)
        fmt = price_formatter(currency_of(info, symbol))
        turns = []
        for i, p, kind in analysis.swing_points(df):
            if abs(p - price) > tol:
                continue
            after = close[i + 1: i + 11]
            move = ((after.min() if kind == "high" else after.max()) / p - 1) * 100 if len(after) else None
            turns.append({"date": times[i], "kind": "고점 (여기서 밀림)" if kind == "high" else "저점 (여기서 반등)", "price": fmt(p),
                          "next_10_bars_pct": round(move, 1) if move is not None else None})
        yr = slice(max(0, len(close) - 252), len(close))
        recent = range(max(0, len(close) - 60), len(close))   # 1년은 길다: 레버리지 ETF 는 1년 전 가격이 지금의 몇 배라 '위에서 마감한 날'이 부풀었다
        above = [times[i] for i in recent if close[i] > price]
        near = [{"kind": "저항선" if k == "resistance" else "지지선", "price": fmt(l["price"]), "touches": l["touches"], "why": l["why"]}
                for k in ("resistance", "support") for l in analysis.find_levels(df)[k] if abs(l["price"] - price) <= 2 * tol]
        out = {
            "symbol": symbol, "asked_price": fmt(price), "price_now": fmt(last), "from_now_pct": round((price / last - 1) * 100, 1),
            "atr": fmt(atr), "from_now_atr": round((price - last) / atr, 1), "tolerance": fmt(tol),
            "turns_near_price": turns[-6:], "turn_count": len(turns),
            "highest_high_last_year": fmt(float(high[yr].max())), "lowest_low_last_year": fmt(float(low[yr].min())),
            "closes_above_price_last_60_bars": len(above), "last_close_above_price": above[-1] if above else None,
            "auto_lines_near_price": near,
        }
        held = self.account.holding_of(symbol)
        if held:
            avg = held["avg_price"]
            out["holding"] = {"quantity": held["quantity"], "avg_price": fmt(avg),
                              "pl_at_asked_price_pct": round((price / avg - 1) * 100, 1), "pl_now_pct": round((last / avg - 1) * 100, 1)}
        return out
