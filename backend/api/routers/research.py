"""회사 정보·공매도·옵션·경쟁사·투자 논리 (미국 종목)."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.api.schemas import ThesisBody, ThesisDraftBody
from backend.services.research import ResearchService
from backend.services.thesis import ThesisService

router = APIRouter(prefix="/api", tags=["research"])


@router.get("/company/{symbol}")
def company_info(symbol: str, svc: ResearchService = Depends(deps.research_service)):
    return svc.company(symbol)


@router.get("/short/{symbol}")
def short_interest(symbol: str, svc: ResearchService = Depends(deps.research_service)):
    return svc.short_interest(symbol)


@router.get("/options/{symbol}")
def options_move(symbol: str, svc: ResearchService = Depends(deps.research_service)):
    return svc.options(symbol)


@router.get("/peers/{symbol}")
def peers_compare(symbol: str, refresh: bool = False, svc: ResearchService = Depends(deps.research_service)):
    return svc.peers(symbol, refresh)


@router.get("/thesis/{symbol}")
def thesis_get(symbol: str, svc: ThesisService = Depends(deps.thesis_service)):
    return svc.get(symbol)


@router.post("/thesis/{symbol}/draft")
def thesis_draft(symbol: str, body: ThesisDraftBody, svc: ThesisService = Depends(deps.thesis_service)):
    return svc.draft(symbol, body.why)


@router.put("/thesis/{symbol}")
def thesis_save(symbol: str, body: ThesisBody, svc: ThesisService = Depends(deps.thesis_service)):
    return svc.save(symbol, body.why, body.pillars, body.invalid_if, body.catalysts, body.horizon)


@router.delete("/thesis/{symbol}")
def thesis_delete(symbol: str, svc: ThesisService = Depends(deps.thesis_service)):
    svc.delete(symbol)
    return {"ok": True}


@router.post("/thesis/{symbol}/check")
def thesis_check(symbol: str, svc: ThesisService = Depends(deps.thesis_service)):
    return svc.check(symbol)
