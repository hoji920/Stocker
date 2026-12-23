"""판단 기록: 에이전트의 판단을 미리 적어 두고 나중에 시세로 채점한다 (추천이 아니다). 실험 규칙은 domain/judgments.py 맨 위.

- 주 1회 기록: 고정 종목 + 나스닥 100 + 코스피 + 내 종목을 모델·조건별로 판단 (run). AI 를 부르니 돈이 든다.
- 질문 탭 의견: 채팅 에이전트가 낸 종합 의견 (record_view).
- 출발 가격: 판단 뒤 정규장 첫 30분 평균 (fill_entries, 10분마다).
- 채점: 확정 봉으로, 1시간 동안 같은 값 (scored).
"""
from __future__ import annotations
import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import datetime

from backend.clients import macro
from backend.core.cache import TTLCache
from backend.core.config import Settings, market_of
from backend.core.errors import BadRequest, Conflict
from backend.domain import judgments
from backend.integrations import company, news
from backend.repositories.judgment_log import JudgmentLog
from backend.services.account import AccountService
from backend.services.market_data import MarketData
from backend.services.watchlist import WatchlistService

SCORE_TTL = 3600
ENTRY_MAX_PAGES = 60          # 1분봉 60페이지 = 12,000분 ≈ 장이 열린 날 열흘쯤. 이보다 오래되면 분봉이 없다


class JudgmentService:
    def __init__(self, settings: Settings, log: JudgmentLog, market: MarketData, watchlist: WatchlistService,
                 account: AccountService, cache: TTLCache, score=None):
        self.settings = settings
        self.log = log
        self.market = market
        self.watchlist = watchlist
        self.account = account
        self.cache = cache
        self._score_fn = score or judgments.score
        self.state = {"running": False, "week": None, "done": 0, "total": 0, "tokens": 0, "errors": [], "started": None, "finished": None}
        self._run_lock = threading.Lock()
        self._entries_lock = threading.Lock()
        self._score: dict = {}                 # {"at", "n", "value"}: 마지막 채점
        self._score_lock = threading.Lock()

    # ── 질문 탭 의견 ──
    def record_view(self, symbol: str, view: str, confidence: int, reason: str, invalid_if: str) -> dict:
        """에이전트 도구: 종합 의견을 판단 기록에 남긴다 (20거래일 뒤 SPY 대비로 채점). 사용자 확인 없이 적는다 — 적기만 하고 아무것도 바꾸지 않는다."""
        symbol = symbol.strip().upper()
        if view not in judgments.VIEW_DIR:
            return {"error": "view 는 strong / neutral / weak 중 하나"}
        if macro.is_macro(symbol):
            return {"error": "지수·금리 같은 지표는 기록하지 않아요"}
        info, candles, _ = self.market.load_stock(symbol)
        rec = judgments.asked_record(symbol, info.get("name", symbol), self.settings.openai_agent_model, view, confidence, reason, invalid_if,
                                     candles, self.market.daily(judgments.BENCH), mine=symbol in self.watchlist.symbols())
        first = self.log.append_asked(rec)
        return {"view_record": {"symbol": symbol, "view": view, "as_of": rec["as_of"], "counted": first},
                "note": ("판단 기록에 남겼어요. " if first else "오늘 이 종목은 이미 남긴 의견이 있어서, 채점은 처음 것으로 해요. ")
                        + f"출발 가격은 지금 이후 미국 정규장의 첫 {judgments.ENTRY_MINUTES}분 평균이고, "
                        + f"{rec['as_of']} 뒤 5·20거래일 종가에 S&P 500 대비로 채점돼요."}

    # ── 출발 가격 (domain/judgments 맨 위 '바꾼 것 2026-10-15', '2026-10-19') ──
    def read_entries(self) -> dict[tuple[str, str], dict]:
        """지금 규칙(judgments.ENTRY_RULE)으로 적은 줄만 읽는다 — 옛 규칙('첫 체결부터 30분')으로 적은 줄은 파일에 남겨 두되 쓰지 않는다."""
        return self.log.read_entries(judgments.ENTRY_RULE)

    def fill_entries(self, now_ts: float | None = None) -> int:
        """출발 가격이 아직 없는 기록을 채운다. 판단 시각을 덮는 1분봉을 받아 판단 뒤 정규장 첫 30분 평균 (SPY 도 같은 30분).
        그 구간이 아직 안 끝났으면 다음에 (끝날 시각 전에는 분봉을 받지도 않는다). 분봉이 이미 지워졌으면 기준일 다음 봉 시가로 대신하고
        그렇다고 적는다. 반환: 새로 적은 수."""
        if not self.market.live:
            return 0
        now_ts = now_ts or time.time()
        with self._entries_lock:
            have = self.read_entries()
            todo: dict[str, dict[str, dict]] = {}
            for r in self.log.read() + self.log.read_asked():
                key = judgments.entry_key(r) if judgments.needs_entry(r) else None
                if key and key not in have and now_ts >= judgments.entry_ready_at(datetime.fromisoformat(key[1]).timestamp(),
                                                                                    market=judgments.market_of(r["symbol"])):
                    todo.setdefault(r["symbol"], {})[key[1]] = r
            added = 0
            for symbol, by_at in todo.items():
                added += self._fill_symbol(symbol, by_at, now_ts)
            return added

    def _fill_symbol(self, symbol: str, by_at: dict[str, dict], now_ts: float) -> int:
        oldest = min(datetime.fromisoformat(a).timestamp() for a in by_at)
        pages = min(ENTRY_MAX_PAGES, int((now_ts - oldest) / 60 / 200) + 3)     # 1분봉 한 페이지 200개, 넉넉히
        market, bsym = judgments.market_of(symbol), judgments.bench_of(symbol)
        toss = self.market.toss
        try:
            mins = toss.minute_candles(symbol, pages)
            spy = self.cache.get_or_set(f"entry-bench:{bsym}:{pages}", 300, lambda: toss.minute_candles(bsym, pages))
        except Exception as error:
            print(f"[entries] {symbol}: {type(error).__name__}: {error}")
            return 0
        added = 0
        for at, r in by_at.items():
            at_ts = datetime.fromisoformat(at).timestamp()
            if mins and spy and mins[0]["time"] <= at_ts and spy[0]["time"] <= at_ts:     # 받은 분봉이 판단 시각을 덮는다
                e = judgments.entry_from_minutes(mins, at_ts, now_ts, market=market)
                b = judgments.entry_from_minutes(spy, e["t0"], now_ts, market=market) if e else None
                if not e or not b:
                    continue                                   # 30분이 아직 안 끝났다
                entry = {"price": e["price"], "bars": e["bars"], "bench_price": b["price"], "bench_bars": b["bars"],
                         "t0": datetime.fromtimestamp(e["t0"], judgments.KST).isoformat(timespec="minutes")}
            elif pages >= ENTRY_MAX_PAGES:                     # 분봉을 놓쳤다 → 기준일 다음 봉 시가
                entry = judgments.entry_fallback(self.market.judge_candles(symbol), self.market.judge_candles(bsym), r["as_of"])
                if not entry:
                    continue
            else:
                continue
            self.log.append_entry({"symbol": symbol, "at": at, "rule": judgments.ENTRY_RULE, "minutes": judgments.ENTRY_MINUTES, **entry})
            added += 1
        return added

    async def entries_loop(self) -> None:
        """10분마다 출발 가격을 채운다 (판단 뒤 정규장 첫 30분이 끝나면, 그리고 분봉이 지워지기 전에)."""
        while True:
            try:
                n = await asyncio.to_thread(self.fill_entries)
                if n:
                    print(f"[entries] 출발 가격 {n}건")
            except Exception as error:
                print(f"[entries] {type(error).__name__}: {error}")
            await asyncio.sleep(600)

    # ── 주 1회 기록 ──
    def symbols(self) -> list[tuple[str, bool]]:
        """(종목, 내 종목인지). 고정 100종목 + 나스닥 100 + 지금의 관심·보유 종목 + 코스피."""
        mine = {s for s in self.watchlist.symbols() + self.account.held_symbols() if market_of(s) == "US" and not macro.is_macro(s)}
        week = judgments.week_key()
        return [(s, s in mine) for s in dict.fromkeys(judgments.symbols_for(week) + sorted(mine) + judgments.kr_symbols_for(week))]

    def plan(self) -> list[tuple[str, bool, list[tuple[str, str]]]]:
        """이번 주에 적어야 할 것: (종목, 내 종목인지, [(모델, 조건)]). 첫 번째 모델은 전 종목, 나머지는 judgments.PREMIUM 만."""
        models, week = self.settings.openai_judge_models, judgments.week_key()
        return [(s, mine, judgments.combos_for(s, models, week)) for s, mine in self.symbols()]

    def left(self, week: str) -> int:
        """이번 주 계획 중 아직 안 적은 건수."""
        done = self.log.done_keys(week)
        return sum((s, *c) not in done for s, _, combos in self.plan() for c in combos)

    def start(self, only: list[str] | None = None) -> dict:
        """화면의 '이번 주 판단 남기기'. 뒤에서 돌리고 바로 돌아온다 (진행은 summary 의 state)."""
        if self.state["running"]:
            raise Conflict("이미 판단을 남기는 중이에요")
        threading.Thread(target=lambda: self.run(only), daemon=True).start()
        return {"started": True}

    def run(self, only: list[str] | None = None) -> dict:
        """이번 주 판단을 남긴다. 이미 적은 (종목, 모델, 조건)은 건너뛰어서, 중간에 끊겨도 이어서 할 수 있다."""
        s = self.settings
        if not s.summary_enabled or not s.toss_enabled:
            raise BadRequest("토스 키와 OPENAI_API_KEY 가 있어야 판단을 남길 수 있어요")
        if not self._run_lock.acquire(blocking=False):
            raise Conflict("이미 판단을 남기는 중이에요")
        try:
            week = judgments.week_key()
            done = self.log.done_keys(week)
            jobs = [(sym, mine, [c for c in combos if (sym, *c) not in done]) for sym, mine, combos in self.plan() if not only or sym in only]
            jobs = [j for j in jobs if j[2]]
            self.state.update(running=True, week=week, done=0, total=sum(len(j[2]) for j in jobs), tokens=0, errors=[],
                              started=datetime.now(judgments.KST).isoformat(timespec="seconds"), finished=None)
            bench, bench2 = self.market.daily(judgments.BENCH), self.market.daily(judgments.BENCH2)
            kr_bench = self.market.judge_candles(judgments.KR_BENCH) if any(judgments.market_of(j[0]) == "KR" for j in jobs) else None
            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(lambda job: self._judge_one(week, job, bench, bench2, kr_bench), jobs))
            return dict(self.state)
        finally:
            self.state.update(running=False, finished=datetime.now(judgments.KST).isoformat(timespec="seconds"))
            self._run_lock.release()

    def _judge_one(self, week: str, job, bench, bench2, kr_bench) -> None:
        symbol, mine, todo = job
        kr = judgments.market_of(symbol) == "KR"
        s = self.settings
        try:
            info, candles, _ = self.market.load_stock(symbol)
            if kr:
                candles = self.market.judge_candles(symbol)
            if len(candles) < 260:
                raise ValueError("일봉이 260개보다 적어요")
            name = info.get("name", symbol)
            # 기사: 판단 전 7일, 거의 같은 제목은 하나만, 최대 30건 (W43 부터. judgments 맨 위 '바꾼 것')
            kinds = {judgments.REPEATS.get(a, a) for _, a in todo}
            items = []
            if kinds & set(judgments.USES_NEWS):
                raw = ([] if kr else news._safe(news.fetch_us_news, s, symbol, limit=200, days=judgments.NEWS_DAYS + 1)) \
                    + news._safe(news.fetch_kr_news_about, s, name, limit=60, days=judgments.NEWS_DAYS + 1)
                items = judgments.select_news([asdict(it) for it in raw], datetime.now(judgments.KST).date().isoformat())
            fund = None
            if kinds & set(judgments.USES_FUND):                       # 펀더멘탈 (W43 부터). 못 받으면 없이 판단하고 기록에 남긴다
                try:
                    fund = company.fundamentals(f"{symbol}.KS" if kr else symbol)
                except Exception as error:
                    print(f"[judgments] {symbol} 펀더멘탈 못 받음: {type(error).__name__}")
            for rec in judgments.make_records(s, week, symbol, name, mine, candles, kr_bench if kr else bench, items, todo,
                                              save_input=self.log.append_input, bench2=None if kr else bench2, fund=fund):
                self.log.append(rec)
                self.state["done"] += 1
                self.state["tokens"] += rec["tokens"]
        except Exception as error:
            self.state["errors"].append(f"{symbol}: {type(error).__name__}: {str(getattr(error, 'detail', error))[:120]}")

    async def scheduler(self) -> None:
        """JUDGE_AUTO=1 일 때만: 그 주 판단이 아직 다 안 적혔고 때가 됐으면(화요일 07:00 이후) 남긴다. 15분마다 확인."""
        while True:
            try:
                if judgments.is_due() and not self.state["running"]:
                    if self.left(judgments.week_key()) and not self.state["errors"]:
                        await asyncio.to_thread(self.run)
            except Exception as error:
                print(f"[judgments] {type(error).__name__}: {error}")
            await asyncio.sleep(900)

    # ── 채점 ──
    def _candles_for_score(self, symbol: str, load) -> list[dict]:
        return self.cache.get_or_set(f"judge-candles:{symbol}", SCORE_TTL, lambda: load(symbol))

    def scored(self, records: list[dict]) -> list[dict]:
        """채점 결과. 채점은 하루에 한 번 생기는 확정 봉으로 하니까 1시간 동안 같은 값을 쓴다.
        1시간이 지났으면 지난 값을 바로 돌려주고 뒤에서 새로 계산한다 (탭을 열 때 기다리지 않게).
        기록 수가 바뀌었으면(새 주 기록) 기다려서 새로 계산한다. 동시에 여러 번 불려도 계산은 한 번만."""
        hit = dict(self._score)                               # 복사: 뒤에서 새로 계산한 값이 이 호출의 답을 바꾸지 않게
        n = (len(records), len(self.read_entries()))          # 출발 가격이 새로 들어와도 다시 계산한다
        if hit.get("n") == n:
            if time.time() - hit["at"] < SCORE_TTL:
                return hit["value"]
            if self._score_lock.acquire(blocking=False):
                def refresh():
                    try:
                        self._store_score(records)
                    finally:
                        self._score_lock.release()
                threading.Thread(target=refresh, daemon=True).start()
            return hit["value"]
        with self._score_lock:
            if self._score.get("n") != n:                     # 기다리는 사이 다른 요청이 이미 계산했으면 그걸 쓴다
                self._store_score(records)
            return self._score["value"]

    def _store_score(self, records: list[dict]) -> None:
        entries = self.read_entries()
        value = self._score_fn(records, lambda s: self._candles_for_score(s, self.market.judge_candles), entries=entries)
        self._score.update(at=time.time(), n=(len(records), len(entries)), value=value)

    def warm_up(self) -> None:
        """서버를 켤 때 채점을 미리 해 둔다."""
        self.scored(self.log.read())

    # ── 화면 ──
    def stocks(self, week: str, h: int = 5) -> dict:
        """한 주의 종목별 결과: 종목마다 실제 초과수익(지수 대비), 모델·조건별 판단과 맞음 여부, 모멘텀 판단.
        반복 판단(_r)은 빼고, 질문 탭 의견도 뺀다. 아직 채점 안 된 종목은 판단만."""
        h = 20 if h == 20 else 5
        records = self.log.read()
        scored = [r for r in self.scored(records) if r["week"] == week and r["arm"] in judgments.ALL_ARMS]
        sets = lambda sym: ("kr" if sym in judgments.KR_UNIVERSE else "fixed" if sym in judgments.UNIVERSE else
                            "ndx" if sym in judgments.NDX else "mine")
        by: dict[str, dict] = {}
        for r in scored:
            x = r["scored"].get(h)
            row = by.setdefault(r["symbol"], {"symbol": r["symbol"], "name": r["name"], "set": sets(r["symbol"]), "excess": None,
                                              "excess_beta": None, "momo": r.get("momo"), "calls": []})
            if x and row["excess"] is None and not r.get("bridge"):          # 실제 결과는 본 실험 기록 기준 (같은 종목이면 거의 같다)
                row["excess"], row["excess_beta"] = x["excess"], x.get("excess_beta")
            row["calls"].append({"model": r["model"], "arm": r["arm"], "d": r[f"d{h}"], "c": r[f"c{h}"],
                                 "hit": None if not x else x["hit"], "reason": r.get("reason", "")[:200]})
        for row in by.values():
            if row["excess"] is None:                                         # 본 실험 기록이 채점 전이면 아무 채점이나
                x = next((r["scored"][h] for r in scored if r["symbol"] == row["symbol"] and h in r["scored"]), None)
                if x:
                    row["excess"], row["excess_beta"] = x["excess"], x.get("excess_beta")
        weeks = sorted({r["week"] for r in records})
        return {"week": week, "h": h, "weeks": weeks, "rows": sorted(by.values(), key=lambda r: (r["excess"] is None, -(r["excess"] or 0)))}

    def summary(self, symbol: str | None = None) -> dict:
        """기록 현황 + 채점 (읽을 때마다 지금 시세로 계산). symbol 을 주면 그 종목의 기록도."""
        s = self.settings
        records = self.log.read()
        scored = self.scored(records)
        week = judgments.week_key()
        plan = self.plan()
        out = {
            "protocol": {"universe": len(judgments.UNIVERSE), "ndx": len(judgments.NDX), "ndx_from": judgments.NDX_FROM, "symbols": len(plan),
                         "premium": len(judgments.PREMIUM), "horizons": judgments.HORIZONS,
                         "primary": judgments.PRIMARY, "bench": judgments.BENCH, "models": s.openai_judge_models,
                         "arms": judgments.arms_for(week), "auto": s.judge_auto,
                         "bridge": [judgments.BRIDGE_FROM, judgments.BRIDGE_UNTIL], "bridge_now": judgments.in_bridge(week),
                         "kr": len(judgments.KR_UNIVERSE), "kr_from": judgments.KR_FROM, "kr_premium": len(judgments.KR_PREMIUM)},
            "week": week, "due": judgments.is_due(), "planned": sum(len(c) for _, _, c in plan), "left": self.left(week),
            "by_model": {m: sum(sum(x[0] == m for x in c) for _, _, c in plan) for m in s.openai_judge_models},
            "recorded_this_week": len(self.log.done_keys(week)),
            "state": self.state, "weeks": judgments.weeks_table(records),
            "fixed": judgments.summarize(scored, fixed_only=True),
            "ndx": judgments.summarize(judgments.in_set(scored, judgments.NDX), fixed_only=False),
            "consistency": judgments.consistency(records),
            "paired": judgments.summarize(judgments.paired(scored), fixed_only=True),      # 모델끼리 비교는 둘 다 판단한 기록만
            "kr": judgments.summarize(judgments.in_set(scored, judgments.KR_UNIVERSE), fixed_only=False),     # 코스피: 미국과 따로
            "kr_paired": judgments.summarize(judgments.paired(scored, judgments.KR_UNIVERSE), fixed_only=False),
            # 주마다 따로 (같은 주 종목은 같이 움직여서 한 주가 사실상 표본 하나 → 화면에서 주별로 나눠 보여준다)
            "weekly": [{"week": w, "set": name, "rows": judgments.summarize(judgments.in_set([r for r in scored if r["week"] == w], syms), fixed_only=False)}
                       for w in sorted({r["week"] for r in scored if r["scored"]})
                       for name, syms in (("fixed", judgments.UNIVERSE), ("ndx", judgments.NDX), ("kr", judgments.KR_UNIVERSE))],
            "mine": judgments.summarize([r for r in scored if r.get("mine")], fixed_only=False),
        }
        # 내가 물어본 판단 (질문 에이전트의 종합 의견). 종목·기준일마다 처음 것만 채점
        asked = judgments.first_per_day(self.log.read_asked())
        entries = self.read_entries()
        asked_scored = self.cache.get_or_set(
            f"asked-scored:{len(asked)}:{len(entries)}", SCORE_TTL,
            lambda: self._score_fn(asked, lambda sym: self._candles_for_score(sym, self.market.daily), entries=entries))
        out["asked"] = judgments.summarize(asked_scored, fixed_only=False, arms=(judgments.ASKED_ARM,))
        out["asked_records"] = asked_scored[-20:]
        if symbol:
            sym = symbol.strip().upper()
            out["symbol_records"] = [r for r in scored if r["symbol"] == sym][-12:]
        return out
