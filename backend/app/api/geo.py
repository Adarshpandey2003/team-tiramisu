"""GET /api/geo/search: free-text (German) address -> ranked map candidates.

The query is an address (personal data): it is never logged, and the uvicorn access log line for this route is
redacted to '/api/geo/search?<redacted>'.
"""
import logging

from fastapi import APIRouter, Query

from app.geo.models import GeoSearchResponse
from app.geo.service import search

router = APIRouter()


class _RedactGeoQuery(logging.Filter):
    """uvicorn.access records carry (client, method, path_with_query, http_version, status)."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str) \
                and args[2].startswith("/api/geo/") and "?" in args[2]:
            record.args = (*args[:2], args[2].split("?", 1)[0] + "?<redacted>", *args[3:])
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactGeoQuery())


@router.get("/search", response_model=GeoSearchResponse)
async def geo_search(q: str = Query(..., min_length=2, max_length=200),
                     limit: int = Query(5, ge=1, le=10)) -> GeoSearchResponse:
    return await search(q, limit)
