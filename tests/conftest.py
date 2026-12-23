from dataclasses import replace

import pytest

from backend.container import build_container
from backend.core.config import get_settings
from backend.domain import analysis


@pytest.fixture(autouse=True)
def linear_trendlines(monkeypatch):
    """추세선 눈금은 사용자 설정(data/settings.json 의 log_trends)이라, 컨테이너를 만드는 순간 그 PC 의 값이 들어온다.
    테스트는 설정과 무관하게 기본값(선형)에서 시작한다. 로그를 보는 테스트는 직접 켠다."""
    monkeypatch.setattr(analysis, "LOG_TRENDS", False)


@pytest.fixture
def make_container(tmp_path, monkeypatch):
    """임시 폴더에 저장하는 컨테이너. live=True 면 토스 키가 있는 것처럼, toss= 로 가짜 토스 클라이언트를 넣는다.
    나머지 키워드는 Settings 값 (예: openai_api_key="k")."""
    def make(live: bool = False, toss=None, **overrides):
        keys = {"toss_client_id": "id", "toss_client_secret": "secret"} if live else {"toss_client_id": "", "toss_client_secret": ""}
        s = replace(get_settings(), data_dir=tmp_path, **{**keys, **overrides})
        c = build_container(s, toss=(lambda: toss) if toss is not None else None, judgments_dir=tmp_path / "judgments")
        monkeypatch.setattr(analysis, "LOG_TRENDS", False)
        return c
    return make
