"""메모리 TTL 캐시. 예전에는 main.py 의 전역 dict(_cache)와 cached() 함수였다 → 객체로 만들어 주입한다
(테스트는 빈 캐시를 새로 넣으면 되고, 서비스끼리 같은 캐시를 나눠 쓴다)."""
from __future__ import annotations
import time
from typing import Any, Callable


class TTLCache:
    def __init__(self, now: Callable[[], float] = time.time):
        self._data: dict[str, tuple[float, Any]] = {}
        self._now = now

    def get_or_set(self, key: str, ttl: float, make: Callable[[], Any]) -> Any:
        """ttl 초 안에 만든 값이 있으면 그것, 없으면 make() 로 만들어 저장."""
        hit = self._data.get(key)
        if hit and self._now() - hit[0] < ttl:
            return hit[1]
        value = make()
        self._data[key] = (self._now(), value)
        return value

    def peek(self, key: str, ttl: float) -> Any | None:
        """저장된 값이 아직 쓸 만하면 그 값, 아니면 None (새로 만들지는 않는다)."""
        hit = self._data.get(key)
        return hit[1] if hit and self._now() - hit[0] < ttl else None

    def put(self, key: str, value: Any) -> None:
        self._data[key] = (self._now(), value)

    def pop(self, key: str) -> None:
        self._data.pop(key, None)
