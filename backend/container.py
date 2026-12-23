"""의존성 조립 (composition root). 객체를 만드는 곳은 여기 한 군데뿐이다.

서비스는 필요한 것을 생성자로 받고, 스스로 전역을 찾지 않는다. 라우터는 FastAPI Depends 로 이 컨테이너에서 서비스를 꺼낸다.
테스트는 build_container(settings, toss=가짜) 로 만든 컨테이너를 create_app(container) 에 넣거나 서비스를 직접 부른다.
"""
from __future__ import annotations
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Callable

from backend.clients.realtime import Hub
from backend.clients.toss_client import TossClient
from backend.core.cache import TTLCache
from backend.core.config import ROOT, Settings, get_settings
from backend.core.formatting import price_formatter
from backend.domain.search import Universe
from backend.repositories.ai_cache import DiskCache
from backend.repositories.condition_store import ConditionStore
from backend.repositories.judgment_log import JudgmentLog
from backend.repositories.minute_store import MinuteStore
from backend.repositories.thesis_store import ThesisStore
from backend.repositories.user_store import UserStore
from backend.services.account import AccountService
from backend.services.actions import ActionService
from backend.services.agent import AgentService
from backend.services.alert_sources import AlertSources
from backend.services.alerts import Monitor
from backend.services.chart import ChartService
from backend.services.chart_tools import ChartTools
from backend.services.judgments import JudgmentService
from backend.services.market import MarketService
from backend.services.market_data import MarketData
from backend.services.movers import MoversService
from backend.services.news import NewsService
from backend.services.reading import ReadingService
from backend.services.research import ResearchService
from backend.services.rules import RulesService
from backend.services.search import SearchService
from backend.services.thesis import ThesisService
from backend.services.watchlist import WatchlistService


@dataclass
class Container:
    settings: Settings
    cache: TTLCache
    market: MarketData
    store: UserStore
    chart: ChartService
    account: AccountService
    watchlist: WatchlistService
    search: SearchService
    news: NewsService
    movers: MoversService
    market_tab: MarketService
    rules: RulesService
    reading: ReadingService
    chart_tools: ChartTools
    actions: ActionService
    alert_sources: AlertSources
    research: ResearchService
    thesis: ThesisService
    judgments: JudgmentService
    agent: AgentService
    monitor: Monitor
    hub: Hub
    universe: Universe


def build_container(settings: Settings | None = None, toss: Callable[[], TossClient] | None = None,
                    judgments_dir: Path | None = None) -> Container:
    """settings: 없으면 .env. toss: 토스 클라이언트를 돌려주는 함수 (없으면 처음 쓸 때 한 번 만든다).
    judgments_dir: 판단 기록 폴더 (없으면 레포 안 judgments/ — data/ 는 PC 마다 따로라 두 PC 를 오가면 기록이 갈라진다 → 커밋해서 맞춘다)."""
    s = settings or get_settings()
    if toss is None:
        toss = lru_cache(maxsize=1)(lambda: TossClient(s))
    data = s.data_dir

    # 저장소
    cache = TTLCache()
    store = UserStore(data)
    conditions = ConditionStore(data / "conditions.json")
    disk = DiskCache(data / "ai_cache")                       # AI 결과 디스크 저장
    log = JudgmentLog(judgments_dir or ROOT / "judgments")
    theses = ThesisStore(data / "theses.json")
    minutes = MinuteStore(lambda symbol, pages: toss().minute_candles(symbol, pages))   # 종목별 1분봉 (메모리). 다시 볼 때는 최신 페이지만
    universe = Universe(lambda market: toss().listed_stocks(market))                    # 검색 목록 (메모리, 하루마다 새로)

    # 서비스
    market = MarketData(s, toss, cache, minutes)
    chart = ChartService(market, cache, store)
    account = AccountService(market, cache)
    watchlist = WatchlistService(store, market)
    search = SearchService(market, universe)
    news = NewsService(s, market, cache, disk)
    movers = MoversService(s, market, cache)
    market_tab = MarketService(s, market, cache)
    rules = RulesService(store, market, chart, account, cache)
    reading = ReadingService(s, chart, market, disk)
    chart_tools = ChartTools(market, chart, account)
    actions = ActionService(market, watchlist, rules, conditions)
    alert_sources = AlertSources(store, conditions, market, chart, cache)
    research = ResearchService(s, market, cache)
    thesis = ThesisService(s, theses, market, account, news, research)
    judgments = JudgmentService(s, log, market, watchlist, account, cache)
    agent = AgentService(s, market, rules, chart_tools, news, movers, market_tab, account, search, actions, research, thesis, judgments)

    # 배경 작업
    monitor = Monitor(s, store, alert_sources.levels, lambda symbols: toss().prices(symbols), price_formatter,
                      alert_sources.signal_alerts, movers.move_alerts, alert_sources.check_conditions)
    hub = Hub(lambda: toss()._get_token())

    return Container(settings=s, cache=cache, market=market, store=store, chart=chart, account=account, watchlist=watchlist,
                     search=search, news=news, movers=movers, market_tab=market_tab, rules=rules, reading=reading,
                     chart_tools=chart_tools, actions=actions, alert_sources=alert_sources, research=research, thesis=thesis,
                     judgments=judgments, agent=agent, monitor=monitor, hub=hub, universe=universe)
