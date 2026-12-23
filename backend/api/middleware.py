"""요청마다 도는 것: 다른 기기 접속 비밀번호, 화면 파일 캐시 끄기."""
from __future__ import annotations
import base64
import hmac
from typing import Callable

from fastapi import FastAPI
from fastapi.responses import PlainTextResponse

from backend.core.config import Settings

LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def install(app: FastAPI, settings: Callable[[], Settings]) -> None:
    """settings: 요청마다 부른다 (테스트가 비밀번호를 바꿔 끼울 수 있게)."""

    @app.middleware("http")
    async def require_password(request, call_next):
        """집 와이파이로 열었을 때: 이 PC(127.0.0.1)가 아닌 기기는 비밀번호(HTTP Basic, 아이디는 아무거나)가 있어야 한다.
        비밀번호를 안 정했으면 다른 기기 접속을 아예 막는다 (계좌·키가 걸린 앱이라 '실수로 열림'을 막기 위해)."""
        client = request.client.host if request.client else ""
        # 리버스 프록시(Caddy 등) 뒤에서는 모든 요청이 127.0.0.1 로 들어온다 → 프록시가 붙인 헤더가 있으면 외부 요청으로 본다
        proxied = "x-forwarded-for" in request.headers or "forwarded" in request.headers
        if (client in LOOPBACK and not proxied) or request.url.path == "/healthz":      # 서버 상태 확인(Render)은 비밀번호 없이
            return await call_next(request)
        pw = settings().app_password
        if not pw:
            return PlainTextResponse("다른 기기에서 접속하려면 .env 에 APP_PASSWORD 를 정해주세요.", status_code=403)
        auth = request.headers.get("authorization", "")
        ok = False
        if auth.lower().startswith("basic "):
            try:
                _, _, given = base64.b64decode(auth[6:]).decode("utf-8").partition(":")
                ok = hmac.compare_digest(given.encode(), pw.encode())
            except (ValueError, UnicodeDecodeError):
                ok = False
        if not ok:
            return PlainTextResponse("비밀번호가 필요해요", status_code=401,
                                     headers={"WWW-Authenticate": 'Basic realm="Stocking", charset="UTF-8"'})
        return await call_next(request)

    @app.middleware("http")
    async def no_stale_frontend(request, call_next):
        """화면 파일(html/js/css)은 매번 바뀌었는지 확인하게 — 안 그러면 브라우저가 옛 JS 모듈을 계속 써서
        고친 게 반영 안 된다 (실제로 indicators.js 옛 버전이 남아 있었음). 바뀌지 않았으면 304 라 비용은 거의 없음."""
        response = await call_next(request)
        if request.url.path == "/" or request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-cache"
        return response
