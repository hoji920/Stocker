"""차트·봉·신호·구조 읽기·'왜 움직였지?'."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.api.schemas import ScaleBody, SignalSettings
from backend.domain import signals
from backend.services.alert_sources import AlertSources
from backend.services.chart import ChartService
from backend.services.movers import MoversService
from backend.services.reading import ReadingService

router = APIRouter(prefix="/api", tags=["chart"])


@router.get("/chart/{symbol}")
def chart(symbol: str, interval: str = "1d", svc: ChartService = Depends(deps.chart_service)):
    return svc.chart(symbol, interval)


@router.get("/chart/{symbol}/older")
def chart_older(symbol: str, before: str, interval: str = "1d", svc: ChartService = Depends(deps.chart_service)):
    return svc.older(symbol, before, interval)


@router.put("/settings/scale")
def put_scale(body: ScaleBody, svc: ChartService = Depends(deps.chart_service)):
    return {"log": svc.set_log_scale(body.log)}


@router.get("/fib_underlying/{symbol}")
def fib_underlying(symbol: str, bars: int = 120, mode: str = "auto", svc: ChartService = Depends(deps.chart_service)):
    return svc.fib_underlying(symbol, bars, mode)


@router.get("/signals/settings")
def get_signal_settings(svc: AlertSources = Depends(deps.alert_sources)):
    return {"catalog": signals.CATALOG, "alert_types": svc.alert_types()}


@router.put("/signals/settings")
def put_signal_settings(body: SignalSettings, svc: AlertSources = Depends(deps.alert_sources)):
    return {"catalog": signals.CATALOG, "alert_types": svc.set_alert_types(body.alert_types)}


@router.get("/reading/{symbol}")
def chart_reading(symbol: str, make: bool = False, price: float | None = None, svc: ReadingService = Depends(deps.reading_service)):
    return svc.get(symbol, make, price)


@router.get("/why/{symbol}")
def why(symbol: str, svc: MoversService = Depends(deps.movers_service)):
    return svc.why(symbol)
