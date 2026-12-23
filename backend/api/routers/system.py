"""서버 상태와 화면 파일."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.container import Container
from backend.core import ai_status

router = APIRouter(tags=["system"])


@router.get("/healthz")
def healthz():
    """배포 서버 상태 확인용. 아무 정보도 내보내지 않는다."""
    return {"ok": True}


@router.get("/api/status")
def status(c: Container = Depends(deps.container)):
    s, monitor, hub = c.settings, c.monitor, c.hub
    return {"toss": s.toss_enabled, "naver": s.naver_enabled, "finnhub": s.finnhub_enabled, "ai": ai_status.status(),
            "summary": s.summary_enabled, "telegram": s.telegram_enabled,
            "alert": {"poll_sec": s.alert_poll_sec, "near_pct": s.alert_near_pct,
                      "last_run": monitor.last_run, "last_error": monitor.last_error},
            "realtime": {"connected": hub.connected, "codes": hub.desired(), "rejected": hub.rejected,
                         "last_error": hub.last_error}}
