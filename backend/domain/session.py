"""미국 주식 등락률을 정규장과 시간외(프리·애프터·주간거래)로 나눈다.

예전에는 애프터마켓 가격을 전일 종가와 바로 비교해서 '오늘 정규장 등락 + 애프터 등락'이 한 숫자로 합쳐져 나왔다
(SOXL 12/22: 정규장 -13.8%, 애프터 +1.8% → 화면엔 -12.3% 하나). 토스 일봉 종가는 정규장 종가만 반영한다
(야후 정규장 종가와 같음) → 마지막 정규장 봉을 찾아 그 종가를 기준으로 시간외 등락을 따로 낸다.

주간거래(한국 낮, 미국 밤 20:00~04:00)에는 토스에 다음 날짜 일봉이 미리 생겨 있다 → 그 봉은 정규장 봉이 아니다.
"""
from __future__ import annotations
from datetime import datetime, time as dtime, timezone
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
OPEN, CLOSE = dtime(9, 30), dtime(16, 0)


def label_of(now_et: datetime) -> str:
    """지금 미국 시간이 어느 구간인지 (정규장이면 '')."""
    t, wd = now_et.time(), now_et.weekday()          # 월=0 … 일=6
    if wd < 5 and OPEN <= t < CLOSE:
        return ""
    if wd < 5 and CLOSE <= t < dtime(20, 0):
        return "애프터"
    if wd < 5 and dtime(4, 0) <= t < OPEN:
        return "프리"
    # 20:00~04:00: 일~목 밤에 토스 주간거래. 금요일 밤 ~ 일요일 저녁은 쉰다
    if (t >= dtime(20, 0) and wd in (6, 0, 1, 2, 3)) or (t < dtime(4, 0) and wd in (0, 1, 2, 3, 4)):
        return "주간거래"
    return "장 마감"


def split(daily: list[dict], now: datetime | None = None) -> dict | None:
    """정규장이 열려 있으면 None (지금처럼 전일 대비 하나). 아니면
    {label, regular_close, regular_prev}: 마지막 정규장 종가와 그 전 종가. 시간외 등락 = 현재가 / regular_close."""
    if len(daily) < 3:
        return None
    now_et = (now or datetime.now(timezone.utc)).astimezone(ET)
    label = label_of(now_et)
    today = now_et.date().isoformat()
    if not label and daily[-1]["time"] == today:
        return None
    # 마지막 '정규장이 시작된' 봉: 오늘 봉은 9:30 이 지났을 때만, 미래 날짜 봉(주간거래가 미리 만든 봉)은 아님
    started = lambda d: d < today or (d == today and now_et.time() >= OPEN)
    k = len(daily) - 1
    while k > 0 and not started(daily[k]["time"]):
        k -= 1
    if k < 1:
        return None
    return {"label": label or "장 마감", "regular_close": daily[k]["close"], "regular_prev": daily[k - 1]["close"],
            "regular_date": daily[k]["time"]}
