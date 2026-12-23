"""채팅 에이전트: 도구 목록을 만들어 ai/agent.py 의 대화 루프에 넘긴다. 조회·대조는 바로, 바꾸는 일은 제안만 (actions.py)."""
from __future__ import annotations
import json

from backend.ai import agent
from backend.clients import macro
from backend.core import ai_status
from backend.core.config import Settings, market_of
from backend.core.errors import BadRequest, Upstream
from backend.services.account import AccountService
from backend.services.actions import ActionService
from backend.services.chart_tools import ChartTools
from backend.services.judgments import JudgmentService
from backend.services.market import MarketService
from backend.services.market_data import MarketData
from backend.services.movers import MoversService
from backend.services.news import NewsService
from backend.services.research import ResearchService
from backend.services.rules import RulesService
from backend.services.search import SearchService
from backend.services.thesis import ThesisService


class AgentService:
    def __init__(self, settings: Settings, market: MarketData, rules: RulesService, chart_tools: ChartTools, news: NewsService,
                 movers: MoversService, market_tab: MarketService, account: AccountService, search: SearchService,
                 actions: ActionService, research: ResearchService, thesis: ThesisService, judgments: JudgmentService):
        self.settings = settings
        self.market = market
        self.rules = rules
        self.actions = actions
        # 도구 이름 → 함수. 설명(모델에 주는 스키마)은 ai/agent.py 에 있다
        self.tools = {
            "check_my_rules": rules.check,
            "scan_my_rules": rules.scan,
            "backtest_my_rules": rules.backtest,
            "read_chart": chart_tools.summary,
            "get_news": news.for_agent,
            "why_moved": movers.why,
            "market_brief": lambda: market_tab.summary().get("summary") or {"error": "시장 요약을 만들 수 없어요"},
            "my_portfolio": account.portfolio,
            "find_symbol": lambda query: search.search(query, 5),
            "propose_action": actions.propose,
            "fundamentals": research.fundamentals,
            "price_check": chart_tools.price_check,
            "technical_check": chart_tools.technical_check,
            "options_move": lambda symbol: research.options(symbol),
            "my_thesis": thesis.for_agent,
            "record_view": judgments.record_view,
        }

    def chat(self, messages: list[dict], symbol: str | None) -> dict:
        if not self.settings.summary_enabled:
            raise BadRequest("OPENAI_API_KEY 가 있어야 질문할 수 있어요")
        symbol = (symbol or "").strip().upper() or None
        try:
            return agent.chat(self.settings, self.tools, messages, symbol, self.rules.mine()["note"], about=self.symbol_facts(symbol))
        except Exception as error:
            raise Upstream(f"답을 만들지 못했어요. {ai_status.describe(error)}")

    def symbol_facts(self, symbol: str | None) -> str:
        """챗봇에 같이 넘길 '지금 보는 종목'의 기본 사실 (티커만 넘겼더니 KORU 가 한국 ETF 인지 미국 ETF 인지 되물었다).
        이미 받아둔 것만 쓴다: 토스 종목 정보 + 저장된 회사 정보. 못 받으면 빈 문자열."""
        if not symbol or macro.is_macro(symbol):
            return ""
        try:
            info = self.market.load_stock(symbol)[0]
        except Exception:
            info = {}
        path = self.settings.data_dir / "company" / f"{symbol}.json"
        c = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        kind = {"ETF": "ETF", "EQUITY": "주식"}.get(c.get("type") or "", "ETF" if info.get("securityType") == "ETF" else "")
        listed = "한국 상장" if market_of(symbol) == "KR" else "미국 상장"
        parts = [info.get("name"), info.get("englishName"),
                 f"{listed} ({info['market']})" if info.get("market") else listed,
                 kind, f"{info.get('leverageFactor')}배 레버리지" if info.get("leverageFactor") else "",
                 f"보수(expense ratio) {c['expense_ratio'] * 100:.2f}%" if c.get("expense_ratio") is not None else "",
                 f"{c.get('sector_ko')} › {c.get('industry_ko')}" if c.get("industry_ko") else "",
                 c.get("summary") or ""]
        return " · ".join(p for p in parts if p)
