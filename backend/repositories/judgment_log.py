"""판단 기록 저장소 (레포 안 judgments/). 주 기록(*.jsonl), 모델 입력(inputs/), 질문 탭 의견(asked/), 출발 가격(entries/).
data/ 가 아니라 레포에 두는 이유: data/ 는 PC 마다 따로라 두 PC 를 오가면 기록이 갈라진다 → 커밋해서 맞춘다."""
from __future__ import annotations
import json
import threading
from pathlib import Path


class JudgmentLog:
    """판단 기록. 주마다 파일 하나(JSON 한 줄에 판단 하나), 덧붙이기만 한다.
    두 PC 에서 같은 주를 각각 돌렸으면 (주, 종목, 모델, 조건)마다 먼저 적은 것 하나만 쓴다."""

    def __init__(self, root: Path):
        self.root = root
        self._lock = threading.Lock()

    def append(self, record: dict) -> None:
        with self._lock:
            self.root.mkdir(parents=True, exist_ok=True)
            with (self.root / f"{record['week']}.jsonl").open("a", encoding="utf-8") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")

    def append_input(self, entry: dict) -> None:
        """모델에 준 입력 원문 (재현용). 같은 종목·조건이면 두 모델이 같은 입력을 받는다."""
        with self._lock:
            (self.root / "inputs").mkdir(parents=True, exist_ok=True)
            with (self.root / "inputs" / f"{entry['week']}.jsonl").open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def read(self) -> list[dict]:
        rows: dict[tuple, dict] = {}
        for path in sorted(self.root.glob("*.jsonl")) if self.root.exists() else []:
            for line in path.read_text(encoding="utf-8").splitlines():
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                key = (r["week"], r["symbol"], r["model"], r["arm"])
                if key not in rows or r["made_at"] < rows[key]["made_at"]:
                    rows[key] = r
        return sorted(rows.values(), key=lambda r: (r["made_at"], r["symbol"], r["model"], r["arm"]))

    def done_keys(self, week: str) -> set[tuple]:
        return {(r["symbol"], r["model"], r["arm"]) for r in self.read() if r["week"] == week}

    # ── 질문 에이전트의 종합 의견 (주 1회 기록과 섞이지 않게 하위 폴더) ──
    @property
    def asked_path(self) -> Path:
        return self.root / "asked" / "asked.jsonl"

    def read_asked(self) -> list[dict]:
        if not self.asked_path.exists():
            return []
        return [json.loads(line) for line in self.asked_path.read_text(encoding="utf-8").splitlines() if line.strip()]

    def append_asked(self, record: dict) -> bool:
        """덧붙이고, 같은 종목·기준일의 첫 의견이었는지 돌려준다 (채점은 처음 것만)."""
        with self._lock:
            first = not any(r["symbol"] == record["symbol"] and r["as_of"] == record["as_of"] for r in self.read_asked())
            self.asked_path.parent.mkdir(parents=True, exist_ok=True)
            with self.asked_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
        return first

    # ── 출발 가격 (판단 뒤 정규장 첫 30분 평균) ──
    @property
    def entries_path(self) -> Path:
        return self.root / "entries" / "entries.jsonl"

    def read_entries(self, rule: str) -> dict[tuple[str, str], dict]:
        """{(종목, 판단 시각): 출발 가격}. 같은 키가 두 번 적혔으면 먼저 적은 것. rule 로 적은 줄만
        (옛 규칙으로 적은 줄은 파일에 남겨 두되 쓰지 않는다)."""
        out: dict = {}
        if self.entries_path.exists():
            for line in self.entries_path.read_text(encoding="utf-8").splitlines():
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("rule") == rule:
                    out.setdefault((e["symbol"], e["at"]), e)
        return out

    def append_entry(self, entry: dict) -> None:
        with self._lock:
            self.entries_path.parent.mkdir(parents=True, exist_ok=True)
            with self.entries_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
