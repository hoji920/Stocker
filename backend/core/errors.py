"""서비스 계층의 오류. 서비스는 FastAPI 를 모른다 → HTTPException 대신 이걸 던지고, api/errors.py 가 HTTP 응답으로 바꾼다."""
from __future__ import annotations


class AppError(Exception):
    status = 500

    def __init__(self, detail: str):
        super().__init__(detail)
        self.detail = detail


class BadRequest(AppError):
    status = 400


class NotFound(AppError):
    status = 404


class Conflict(AppError):
    status = 409


class Upstream(AppError):
    """토스·야후·OpenAI 같은 바깥 서비스가 실패했다."""
    status = 502
