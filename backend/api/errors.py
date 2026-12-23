"""서비스 오류(core/errors.AppError) → HTTP 응답. 서비스는 FastAPI 를 모르고, 여기서 한 번에 바꾼다."""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from backend.core.errors import AppError


def install(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, error: AppError):
        return JSONResponse({"detail": error.detail}, status_code=error.status)
