"""보유 종목·관심종목·카테고리·내가 그은 선."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.api.schemas import Drawings, WatchGroups, Watchlist
from backend.services.account import AccountService
from backend.services.watchlist import WatchlistService

router = APIRouter(prefix="/api", tags=["account"])


@router.get("/holdings")
def holdings(svc: AccountService = Depends(deps.account_service)):
    return svc.holdings()


@router.get("/watchlist")
def get_watchlist(svc: WatchlistService = Depends(deps.watchlist_service)):
    return svc.get()


@router.put("/watchlist")
def put_watchlist(body: Watchlist, svc: WatchlistService = Depends(deps.watchlist_service)):
    return svc.put(body.symbols)


@router.put("/watchlist/groups")
def put_watch_groups(body: WatchGroups, svc: WatchlistService = Depends(deps.watchlist_service)):
    return svc.set_groups(body.groups, body.of)


@router.get("/watchlist/summary")
def watchlist_summary(svc: WatchlistService = Depends(deps.watchlist_service)):
    return svc.summary()


@router.get("/drawings/{symbol}")
def get_drawings(symbol: str, svc: WatchlistService = Depends(deps.watchlist_service)):
    return {"items": svc.drawings(symbol)}


@router.put("/drawings/{symbol}")
def put_drawings(symbol: str, body: Drawings, svc: WatchlistService = Depends(deps.watchlist_service)):
    return {"items": svc.set_drawings(symbol, [d.model_dump() for d in body.items])}
