"""판단 기록 (에이전트의 판단을 미리 적어 두고 나중에 시세로 채점. 추천이 아니다)."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.api.schemas import JudgeRunBody
from backend.services.judgments import JudgmentService

router = APIRouter(prefix="/api/judgments", tags=["judgments"])


@router.post("/run")
def judgments_run(body: JudgeRunBody, svc: JudgmentService = Depends(deps.judgment_service)):
    """AI 를 종목 수만큼 부른다 (돈이 든다). 화면의 버튼으로만."""
    return svc.start([s.strip().upper() for s in body.symbols] if body.symbols else None)


@router.get("/stocks")
def judgments_stocks(week: str, h: int = 5, svc: JudgmentService = Depends(deps.judgment_service)):
    return svc.stocks(week, h)


@router.get("")
def judgments_summary(symbol: str | None = None, svc: JudgmentService = Depends(deps.judgment_service)):
    return svc.summary(symbol)
