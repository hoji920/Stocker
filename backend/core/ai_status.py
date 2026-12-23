"""AI(OpenAI) 호출 실패를 사람이 읽는 말로 바꾸고, 마지막 성공·실패를 기억한다 (화면의 AI 상태 표시등용).

예전에는 화면에 'AI 요약 실패: AuthenticationError' 처럼 예외 이름이 그대로 나왔고, 뉴스는 요약이 실패해도
'분위기 중립'으로 떠서 실패와 중립이 구분되지 않았다.
"""
from __future__ import annotations
import time

_state = {"ok_at": None, "error": None, "error_at": None, "last": None}   # last: 마지막 호출 "ok" / "error"


def explain(error: Exception) -> str:
    """예외 → 한 줄 안내 (무엇을 확인하면 되는지까지)."""
    name = type(error).__name__
    text = str(getattr(error, "body", None) or error).lower()
    if name == "AuthenticationError":
        return "AI 키가 맞지 않아요. .env 의 OPENAI_API_KEY 를 확인해 주세요"
    if name == "PermissionDeniedError":
        return "이 AI 키로는 이 모델을 쓸 수 없어요"
    if name == "RateLimitError":
        if any(k in text for k in ("insufficient_quota", "spend_limit", "credit_balance", "billing")):
            return "AI 키 사용 한도를 다 썼어요. 한도가 풀리거나 다른 키를 넣으면 다시 돼요"
        return "AI 요청이 잠깐 너무 많았어요. 조금 뒤에 다시 해 보세요"
    if name in ("APIConnectionError", "APITimeoutError"):
        return "AI 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요"
    return f"AI 응답을 받지 못했어요 ({name})"


def failed(error: Exception) -> str:
    msg = explain(error)
    _state.update(error=msg, error_at=time.time(), last="error")
    return msg


def succeeded() -> None:
    _state.update(ok_at=time.time(), last="ok")


def status() -> dict:
    """ok: 마지막 호출이 성공이면 True, 실패면 False, 아직 부른 적 없으면 None."""
    ok = None if _state["last"] is None else _state["last"] == "ok"
    return {"ok": ok, "error": None if ok else _state["error"], "error_at": _state["error_at"], "ok_at": _state["ok_at"]}


def is_ai_error(error: Exception) -> bool:
    return type(error).__module__.startswith("openai")


def describe(error: Exception) -> str:
    """화면에 띄울 한 줄. OpenAI 예외면 상태 표시등에 실패를 기록하고 안내 문장, 아니면 예외 이름."""
    return failed(error) if is_ai_error(error) else type(error).__name__
