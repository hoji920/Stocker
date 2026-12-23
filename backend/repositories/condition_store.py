"""조건 알림 저장소 (data/conditions.json). 판정 로직은 domain/conditions.py."""
from __future__ import annotations
import json
import time
from datetime import date, timedelta
from pathlib import Path

from backend.domain.conditions import EXPIRE_DAYS


class ConditionStore:
    def __init__(self, path: Path):
        self.path = path

    def all(self) -> list[dict]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return []

    def save(self, items: list[dict]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(items, ensure_ascii=False, indent=1), encoding="utf-8")

    def add(self, item: dict) -> dict:
        item = {"id": f"c{int(time.time() * 1000)}", "created": date.today().isoformat(), "state": {}, "done": False, **item}
        self.save(self.all() + [item])
        return item

    def remove(self, cid: str) -> None:
        self.save([c for c in self.all() if c["id"] != cid])

    def active(self) -> list[dict]:
        today = date.today()
        return [c for c in self.all() if not c.get("done") and date.fromisoformat(c["created"]) + timedelta(days=EXPIRE_DAYS) >= today]
