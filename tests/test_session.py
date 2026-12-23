from datetime import datetime
from zoneinfo import ZoneInfo

from backend.domain.session import label_of, split

ET = ZoneInfo("America/New_York")
D = [{"time": t, "close": c} for t, c in [("2026-12-18", 45.27), ("2026-12-21", 44.24), ("2026-12-22", 38.15)]]


def at(*a):
    return datetime(*a, tzinfo=ET)


def test_regular_session_is_not_split():
    assert split(D, at(2026, 12, 22, 11, 0)) is None


def test_after_hours_uses_today_regular_close():
    s = split(D, at(2026, 12, 22, 19, 14))
    assert s["label"] == "애프터" and s["regular_close"] == 38.15 and s["regular_prev"] == 44.24


def test_overnight_bar_for_next_day_is_skipped():
    s = split(D + [{"time": "2026-12-23", "close": 38.9}], at(2026, 12, 22, 22, 0))
    assert s["label"] == "주간거래" and s["regular_close"] == 38.15


def test_premarket_uses_previous_regular_close():
    s = split(D + [{"time": "2026-12-23", "close": 39.0}], at(2026, 12, 23, 7, 0))
    assert s["label"] == "프리" and s["regular_close"] == 38.15 and s["regular_prev"] == 44.24


def test_labels():
    assert label_of(at(2026, 12, 26, 12, 0)) == "장 마감"      # 토요일
    assert label_of(at(2026, 12, 25, 21, 0)) == "장 마감"      # 금요일 밤
    assert label_of(at(2026, 12, 27, 21, 0)) == "주간거래"      # 일요일 밤
