from backend.core import ai_status


class AuthenticationError(Exception):
    pass


class RateLimitError(Exception):
    pass


def test_explain_and_status():
    assert "OPENAI_API_KEY" in ai_status.explain(AuthenticationError("bad key"))
    assert "한도" in ai_status.explain(RateLimitError("Error code: 429 - insufficient_quota"))
    assert "잠깐" in ai_status.explain(RateLimitError("too many requests"))
    ai_status.failed(AuthenticationError("x"))
    assert ai_status.status()["ok"] is False
    ai_status.succeeded()
    assert ai_status.status()["ok"] is True and ai_status.status()["error"] is None
