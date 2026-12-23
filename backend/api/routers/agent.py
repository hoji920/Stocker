"""채팅 에이전트 (조회·대조만. 주문 기능은 없다)."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.api.schemas import ActBody, ChatBody
from backend.services.actions import ActionService
from backend.services.agent import AgentService

router = APIRouter(prefix="/api/agent", tags=["agent"])


@router.post("/chat")
def agent_chat(body: ChatBody, svc: AgentService = Depends(deps.agent_service)):
    return svc.chat(body.messages, body.symbol)


@router.post("/act")
def agent_act(body: ActBody, svc: ActionService = Depends(deps.action_service)):
    """채팅에서 확인 버튼을 눌렀을 때만 온다."""
    return svc.act(body.kind, body.symbol, body.price, body.changes)
