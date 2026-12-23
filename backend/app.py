"""FastAPI 앱 만들기. 반드시 127.0.0.1 에서만 띄운다 (run.ps1 참고).

토스 시세는 본인 투자 목적으로만 쓸 수 있으므로 외부 공개/배포 금지.

    create_app()            # .env 설정으로 컨테이너를 만들어 붙인다
    create_app(container)   # 테스트: 가짜를 넣은 컨테이너
"""
from __future__ import annotations
import asyncio
import mimetypes
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.api import errors, middleware
from backend.api.routers import account, agent, alerts, chart, judgments, market, research, rules, system
from backend.container import Container, build_container
from backend.core.config import ROOT

FRONTEND = ROOT / "frontend"
ROUTERS = (chart, market, account, alerts, rules, agent, judgments, research, system)


def background_tasks(c: Container) -> list[asyncio.Task]:
    """서버가 떠 있는 동안 도는 일. 토스 키가 있을 때만."""
    if not c.settings.toss_enabled:
        return []
    tasks = [asyncio.create_task(c.monitor.run_forever()), asyncio.create_task(c.hub.run_forever()),
             asyncio.create_task(c.judgments.entries_loop())]   # 판단 기록의 출발 가격 (분봉이 며칠만 남아 있어서 판단 뒤 바로 받는다)
    asyncio.create_task(asyncio.to_thread(c.search.universe))   # 검색 목록 미리 받아두기 (~7초)
    asyncio.create_task(asyncio.to_thread(c.judgments.warm_up))  # 판단 기록 채점도 미리
    if c.settings.judge_auto:
        tasks.append(asyncio.create_task(c.judgments.scheduler()))
    return tasks


def create_app(container: Container | None = None, run_background: bool = True) -> FastAPI:
    c = container or build_container()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        tasks = background_tasks(c) if run_background else []
        yield
        for t in tasks:
            t.cancel()

    app = FastAPI(title="Stocking", lifespan=lifespan)
    app.state.container = c
    middleware.install(app, lambda: app.state.container.settings)
    errors.install(app)
    for module in ROUTERS:
        app.include_router(module.router)

    @app.get("/", include_in_schema=False)
    def index():
        return FileResponse(FRONTEND / "index.html")

    # Windows 는 레지스트리 설정에 따라 .js 를 text/plain 으로 내보내서 module 스크립트가 막힌다
    mimetypes.add_type("text/javascript", ".js")
    app.mount("/static", StaticFiles(directory=FRONTEND), name="static")
    return app
