"""Region view: heatmap grid + demo scenarios."""
from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.routing.grid import region_grid

router = APIRouter()


class Scenario(BaseModel):
    id: str
    name: str
    description: str
    lat: float
    lng: float
    race: int
    lkw_minutes_ago: float
    anticoagulants: bool


SCENARIOS: list[Scenario] = [
    Scenario(
        id="salzwedel",
        name="Salzwedel (Altmark) - pitch scenario",
        description=("Severe stroke (RACE 7) in Salzwedel, last known well 60 min ago. The town has no stroke unit; "
                     "the nearest one is Uelzen across the border in Lower Saxony, which cannot do thrombectomy."),
        lat=52.8500, lng=11.1500, race=7, lkw_minutes_ago=60, anticoagulants=False,
    ),
    Scenario(
        id="harz",
        name="Harz (Hasselfelde) - inside Saxony-Anhalt",
        description=("Severe stroke (RACE 7) in the Upper Harz near Hasselfelde, last known well 60 min ago. "
                     "Nearest stroke unit is Wernigerode (no thrombectomy); the nearest thrombectomy center is "
                     "AMEOS Bernburg."),
        lat=51.6900, lng=10.8500, race=7, lkw_minutes_ago=60, anticoagulants=False,
    ),
    Scenario(
        id="gardelegen",
        name="Gardelegen (Altmark) - direct to Magdeburg",
        description=("Severe stroke (RACE 6) in Gardelegen, last known well 30 min ago. Stendal's stroke unit is "
                     "closer, but Magdeburg is only a few minutes further and does thrombectomy."),
        lat=52.5300, lng=11.3900, race=6, lkw_minutes_ago=30, anticoagulants=False,
    ),
    Scenario(
        id="stendal-mild",
        name="Stendal - mild stroke",
        description=("Mild stroke (RACE 3) in Stendal, last known well 90 min ago: no large-vessel occlusion "
                     "suspected, so the local stroke unit and the fastest thrombolysis win."),
        lat=52.6000, lng=11.8600, race=3, lkw_minutes_ago=90, anticoagulants=False,
    ),
]


@router.get("/scenarios", response_model=list[Scenario])
def scenarios() -> list[Scenario]:
    return SCENARIOS


@router.get("/grid")
def grid(
    race: int | None = Query(7, ge=0, le=9),
    lkw_minutes_ago: float | None = Query(None, ge=0),
    anticoagulants: bool | None = None,
) -> dict:
    """GeoJSON FeatureCollection<Point, RegionCellProps> + top-level cell_size_deg (lat step)."""
    lkw = None if lkw_minutes_ago is None else round(lkw_minutes_ago)   # bounded cache keys
    return region_grid(race, lkw, anticoagulants)
