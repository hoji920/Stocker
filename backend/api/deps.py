"""라우터가 서비스를 받는 곳. 컨테이너는 create_app 이 app.state.container 에 넣어 둔다.

라우터 함수는 `svc: ChartService = Depends(chart_service)` 처럼 받는다. 테스트는 app.dependency_overrides 로 바꿀 수 있다."""
from __future__ import annotations

from fastapi import Request

from backend.container import Container


def container(request: Request) -> Container:
    return request.app.state.container


def _get(name: str):
    def dep(request: Request):
        return getattr(request.app.state.container, name)
    dep.__name__ = f"{name}_service"
    return dep


settings = _get("settings")
market = _get("market")
chart_service = _get("chart")
account_service = _get("account")
watchlist_service = _get("watchlist")
search_service = _get("search")
news_service = _get("news")
movers_service = _get("movers")
market_service = _get("market_tab")
rules_service = _get("rules")
reading_service = _get("reading")
action_service = _get("actions")
alert_sources = _get("alert_sources")
research_service = _get("research")
thesis_service = _get("thesis")
judgment_service = _get("judgments")
agent_service = _get("agent")
monitor = _get("monitor")
hub = _get("hub")
