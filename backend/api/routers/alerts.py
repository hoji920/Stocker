"""실시간 체결(SSE)·알림·조건 알림."""
from __future__ import annotations
import asyncio
import json

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from backend.api import deps
from backend.clients.realtime import Hub
from backend.core.config import Settings
from backend.core.errors import BadRequest
from backend.services.alert_sources import AlertSources
from backend.services.alerts import Monitor

router = APIRouter(prefix="/api", tags=["alerts"])


def _sse(q: asyncio.Queue, timeout: float, done, dump=json.dumps) -> StreamingResponse:
    """큐에서 꺼낸 것을 SSE 로. timeout 초 동안 아무것도 없으면 연결 유지용 ping."""
    async def gen():
        try:
            yield ": connected\n\n"
            while True:
                try:
                    yield f"data: {dump(await asyncio.wait_for(q.get(), timeout=timeout))}\n\n"
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            done()
    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/live")
async def live(symbols: str, hub: Hub = Depends(deps.hub), settings: Settings = Depends(deps.settings)):
    """실시간 체결 스트림 (SSE). symbols=AAPL,NVDA (최대 50개). 0.3초마다 {종목: 최신 체결} 묶음."""
    wanted = set(sorted({s.strip().upper() for s in symbols.split(",") if s.strip()})[:50])
    if not settings.toss_enabled or not wanted:
        raise BadRequest("토스 API 키가 있어야 실시간 시세를 받을 수 있어요")
    sid, q = hub.add(wanted)
    return _sse(q, 20, lambda: hub.remove(sid))


@router.get("/alerts")
def get_alerts(limit: int = 50, monitor: Monitor = Depends(deps.monitor)):
    return {"items": monitor.store.alerts()[:limit]}


@router.post("/alerts/check")
async def check_now(monitor: Monitor = Depends(deps.monitor), settings: Settings = Depends(deps.settings)):
    """주기 기다리지 않고 지금 한 번 검사."""
    if not settings.toss_enabled:
        raise BadRequest("토스 API 키가 있어야 알림이 동작해요")
    return {"new": await monitor.tick()}


@router.get("/alerts/stream")
async def alert_stream(monitor: Monitor = Depends(deps.monitor)):
    q = monitor.subscribe()
    return _sse(q, 25, lambda: monitor.unsubscribe(q), dump=lambda ev: json.dumps(ev, ensure_ascii=False))


@router.get("/conditions")
def conditions_list(svc: AlertSources = Depends(deps.alert_sources)):
    """챗봇에서 만든 조건 알림 (지켜보는 중인 것 + 끝난 것 최근 10개)."""
    return svc.list_conditions()


@router.delete("/conditions/{cid}")
def conditions_delete(cid: str, svc: AlertSources = Depends(deps.alert_sources)):
    svc.remove_condition(cid)
    return {"ok": True}
