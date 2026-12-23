"""사용자 데이터 저장소: data/*.json 의 관심종목·카테고리·그은 선·설정·알림 기록."""
from __future__ import annotations
import json
import os
from pathlib import Path


class UserStore:
    """data/*.json 에 관심종목·알림 기록 저장."""

    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)
        self.watch_path = root / "watchlist.json"
        self.log_path = root / "alerts.json"
        self.drawings_path = root / "drawings.json"
        self.settings_path = root / "settings.json"

    def _read(self, path: Path, default):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return default

    def _write(self, path: Path, value) -> None:
        path.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding="utf-8")

    def watchlist(self) -> list[str]:
        # 저장된 게 없으면(무료 서버는 재시작 때 파일이 지워짐) 환경변수 DEFAULT_WATCHLIST="MSTR,BE,INTC" 로 시작
        default = [s.strip().upper() for s in os.getenv("DEFAULT_WATCHLIST", "AAPL,NVDA,TSLA,MSFT").split(",") if s.strip()]
        return self._read(self.watch_path, default)

    def set_watchlist(self, symbols: list[str]) -> None:
        self._write(self.watch_path, symbols)

    # 관심종목 카테고리: 순서 있는 카테고리 이름들 + 종목 → 카테고리. 없는 종목은 '미분류'.
    # 관심종목 목록(watchlist.json)은 그대로 두고 따로 저장한다 (알림·신호·내 규칙은 카테고리를 모른다)
    def watch_groups(self) -> dict:
        g = self._read(self.root / "watch_groups.json", {})
        return {"groups": g.get("groups", []), "of": g.get("of", {})}

    def set_watch_groups(self, groups: list[str], of: dict[str, str]) -> dict:
        names = list(dict.fromkeys(n.strip()[:20] for n in groups if n.strip()))[:20]
        of = {s.strip().upper(): g.strip() for s, g in of.items() if g.strip() in names}
        value = {"groups": names, "of": of}
        self._write(self.root / "watch_groups.json", value)
        return value

    def drawings(self, symbol: str) -> list[dict]:
        return self._read(self.drawings_path, {}).get(symbol, [])

    def set_drawings(self, symbol: str, drawings: list[dict]) -> None:
        all_ = self._read(self.drawings_path, {})
        all_[symbol] = drawings
        self._write(self.drawings_path, {k: v for k, v in all_.items() if v})

    def settings(self) -> dict:
        return self._read(self.settings_path, {})

    def update_settings(self, **values) -> dict:
        merged = {**self.settings(), **values}
        self._write(self.settings_path, merged)
        return merged

    def alerted(self, key: str) -> bool:
        return any(a.get("key") == key for a in self.alerts())

    def alerts(self) -> list[dict]:
        return self._read(self.log_path, [])

    def add_alert(self, event: dict) -> None:
        self._write(self.log_path, ([event] + self.alerts())[:200])
