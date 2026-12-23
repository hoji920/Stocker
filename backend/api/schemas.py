"""요청 본문 모델 (pydantic)."""
from __future__ import annotations
from typing import Literal

from pydantic import BaseModel


class ScaleBody(BaseModel):
    log: bool


class SignalSettings(BaseModel):
    alert_types: list[str]


class Watchlist(BaseModel):
    symbols: list[str]


class WatchGroups(BaseModel):
    groups: list[str]
    of: dict[str, str]


class Point(BaseModel):
    time: str
    price: float


class Drawing(BaseModel):
    id: str
    type: Literal["trend", "horizontal", "channel"]
    p1: Point
    p2: Point | None = None
    p3: Point | None = None        # channel: 평행선이 지나는 점


class Drawings(BaseModel):
    items: list[Drawing]


class RulesBody(BaseModel):
    rules: dict


class ActBody(BaseModel):
    kind: str
    symbol: str | None = None
    price: float | None = None
    changes: dict | None = None


class ChatBody(BaseModel):
    messages: list[dict]
    symbol: str | None = None


class JudgeRunBody(BaseModel):
    symbols: list[str] | None = None        # 일부 종목만 (시험용). 없으면 전체


class ThesisDraftBody(BaseModel):
    why: str = ""


class ThesisBody(BaseModel):
    why: str = ""
    pillars: list[str] = []
    invalid_if: list[str] = []
    catalysts: list[str] = []
    horizon: str = ""
