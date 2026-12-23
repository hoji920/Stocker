"""시장 탭·검색·뉴스·환율·증권 달력."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.api import deps
from backend.services.account import AccountService
from backend.services.market import MarketService
from backend.services.news import NewsService
from backend.services.search import SearchService
from backend.services.watchlist import WatchlistService

router = APIRouter(prefix="/api", tags=["market"])


@router.get("/macro")
def macro_quotes(svc: MarketService = Depends(deps.market_service)):
    return svc.quotes()


@router.get("/macro/summary")
def macro_summary(refresh: bool = False, svc: MarketService = Depends(deps.market_service)):
    return svc.summary(refresh)


@router.get("/fx")
def fx(svc: MarketService = Depends(deps.market_service)):
    return svc.fx()


@router.get("/calendar")
def market_calendar(days: int = 28, back: int = 3, month: str = "", svc: MarketService = Depends(deps.market_service),
                    watchlist: WatchlistService = Depends(deps.watchlist_service), account: AccountService = Depends(deps.account_service)):
    mine = list(dict.fromkeys(watchlist.symbols() + account.held_symbols()))
    return svc.calendar(mine, days, back, month)


@router.get("/search")
def search_stocks(q: str, limit: int = 12, svc: SearchService = Depends(deps.search_service)):
    return {"items": svc.search(q, limit)}


@router.get("/resolve")
def resolve_stocks(q: str, svc: SearchService = Depends(deps.search_service)):
    return svc.resolve(q)


@router.get("/news/{symbol}")
def stock_news(symbol: str, ai: bool = False, svc: NewsService = Depends(deps.news_service)):
    return svc.stock_news(symbol, ai)
