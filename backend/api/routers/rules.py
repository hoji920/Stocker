"""내 매매 규칙 (계산만, AI 없음)."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.api.schemas import RulesBody
from backend.domain import rules
from backend.services.rules import RulesService

router = APIRouter(prefix="/api/rules", tags=["rules"])


@router.get("")
def get_rules(svc: RulesService = Depends(deps.rules_service)):
    return {"rules": svc.mine(), "defaults": rules.DEFAULT}


@router.put("")
def put_rules(body: RulesBody, svc: RulesService = Depends(deps.rules_service)):
    return {"rules": svc.save(body.rules), "defaults": rules.DEFAULT}


@router.get("/check/{symbol}")
def rules_check(symbol: str, price: float | None = None, svc: RulesService = Depends(deps.rules_service)):
    """지금 가격이 내 규칙의 어디에 해당하는지. price = 화면에 떠 있는 실시간 가격."""
    return svc.check(symbol, price)
