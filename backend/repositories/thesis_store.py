"""투자 논리 저장소 (data/theses.json)."""
from __future__ import annotations
import json
import threading
from pathlib import Path


_lock = threading.Lock()


class ThesisStore:
    def __init__(self, path: Path):
        self.path = path

    def all(self) -> dict:
        return json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else {}

    def get(self, symbol: str) -> dict | None:
        return self.all().get(symbol)

    def put(self, symbol: str, value: dict | None) -> None:
        with _lock:
            data = self.all()
            if value is None:
                data.pop(symbol, None)
            else:
                data[symbol] = value
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
