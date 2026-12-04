"""CONTRACT — GET /api/geo/search response. Mirrored in frontend/src/api/types.ts."""
from typing import Literal

from pydantic import BaseModel

Precision = Literal["exact", "street", "town"]
Source = Literal["photon", "nominatim", "gazetteer"]


class GeoCandidate(BaseModel):
    label: str
    lat: float
    lng: float
    precision: Precision        # exact = house number, street = street/POI, town = settlement centre
    source: Source
    score: float                # 0..1, higher = better; list is sorted best first


class GeoSearchResponse(BaseModel):
    query: str
    candidates: list[GeoCandidate]
