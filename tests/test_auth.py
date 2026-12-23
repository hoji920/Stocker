import base64

from fastapi.testclient import TestClient

from backend.app import create_app


def _app(make_container, password):
    return create_app(make_container(app_password=password), run_background=False)


def _basic(pw):
    return {"Authorization": "Basic " + base64.b64encode(f"me:{pw}".encode()).decode()}


def test_remote_needs_password(make_container):
    c = TestClient(_app(make_container, "s3cret"))       # TestClient 의 접속 주소는 'testclient' → 이 PC(127.0.0.1)가 아닌 기기로 취급
    assert c.get("/api/status").status_code == 401
    assert c.get("/api/status", headers=_basic("wrong")).status_code == 401
    assert c.get("/api/status", headers=_basic("s3cret")).status_code == 200
    assert c.get("/healthz").status_code == 200          # 배포 상태 확인은 비밀번호 없이 (정보 없음)


def test_proxied_loopback_needs_password(make_container):
    app = _app(make_container, "s3cret")

    async def from_loopback(scope, receive, send):                    # 프록시가 같은 서버에서 넘겨주는 상황
        scope["client"] = ("127.0.0.1", 50000)
        await app(scope, receive, send)
    c = TestClient(from_loopback)
    assert c.get("/api/status").status_code == 200                   # 서버에서 직접 열면 그대로
    fwd = {"X-Forwarded-For": "203.0.113.5"}
    assert c.get("/api/status", headers=fwd).status_code == 401
    assert c.get("/api/status", headers={**fwd, **_basic("s3cret")}).status_code == 200


def test_remote_blocked_when_no_password_set(make_container):
    c = TestClient(_app(make_container, ""))
    assert c.get("/api/status", headers=_basic("anything")).status_code == 403


def test_service_errors_become_http_errors(make_container):
    """서비스는 core.errors 를 던지고 api/errors.py 가 상태 코드로 바꾼다."""
    app = _app(make_container, "")

    async def local(scope, receive, send):
        scope["client"] = ("127.0.0.1", 50000)
        await app(scope, receive, send)
    c = TestClient(local)
    r = c.get("/api/chart/AAPL", params={"interval": "7x"})
    assert r.status_code == 400 and "지원하지 않는 봉 단위" in r.json()["detail"]
