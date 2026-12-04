"""Geocoding (app/geo): gazetteer fuzzy matching, ranking, offline fallback, API shape. No network: the single
HTTP seam `online.http_get_json` is monkeypatched with canned Photon / Nominatim responses."""
import logging

import pytest
from fastapi.testclient import TestClient

from app.geo import online, service
from app.geo.gazetteer import get_gazetteer
from app.geo.normalize import fold, fold_loose, token_similarity
from app.llm.mock import keyword_extract, location_query
from app.main import app


# ---------------------------------------------------------------- canned provider responses
def photon_feature(lng, lat, **props):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lng, lat]}, "properties": props}


PHOTON = {
    "breiter weg 10 magdeburg": [
        photon_feature(11.63401, 52.12712, osm_key="office", type="house", name="Tag24 News", street="Breiter Weg",
                       housenumber="10", postcode="39104", city="Magdeburg", district="Altstadt"),
        photon_feature(11.6341, 52.1271, osm_key="shop", type="house", street="Breiter Weg", housenumber="10",
                       postcode="39104", city="Magdeburg"),
    ],
    "altperverstrasse 14 salzwedel": [
        # a same-named street in another town ranked first by the provider: our town bonus must fix the order
        photon_feature(11.39, 52.527, osm_key="place", type="house", street="Altperverstraße", housenumber="14",
                       postcode="39638", city="Gardelegen"),
        photon_feature(11.15236, 52.84915, osm_key="place", type="house", street="Altperverstraße",
                       housenumber="14", postcode="29410", city="Salzwedel"),
    ],
    "wernigerode": [
        photon_feature(10.7839, 51.8308, osm_key="highway", osm_value="bus_stop", type="house", name="Wernigerode",
                       street="An der Flutrenne", city="Wernigerode", postcode="38855"),
        photon_feature(10.78625, 51.83442, osm_key="place", osm_value="town", type="city", name="Wernigerode"),
    ],
    "katharinenstrasse magdeburg": [],
    "katharinen magdeburg": [
        photon_feature(11.63943, 52.13474, osm_key="highway", type="street", name="Katharinenkirchhof",
                       district="Altstadt", postcode="39104", city="Magdeburg"),
    ],
}


@pytest.fixture
def calls(monkeypatch):
    """Fake network; records (provider, query) of every call."""
    seen: list[tuple[str, str]] = []

    async def fake_get(url, params):
        provider = "photon" if "photon" in url else "nominatim"
        seen.append((provider, params["q"]))
        if provider == "photon":
            return {"type": "FeatureCollection", "features": PHOTON.get(fold(params["q"]), [])}
        return []

    monkeypatch.setattr(online, "http_get_json", fake_get)
    monkeypatch.setattr(online, "NOMINATIM_MIN_INTERVAL_S", 0.0)
    service.clear_cache()
    yield seen
    service.clear_cache()


@pytest.fixture
def offline_network(monkeypatch):
    async def boom(url, params):
        raise online.GeocoderError("ConnectError")

    monkeypatch.setattr(online, "http_get_json", boom)
    monkeypatch.setattr(online, "NOMINATIM_MIN_INTERVAL_S", 0.0)
    service.clear_cache()
    yield
    service.clear_cache()


# ---------------------------------------------------------------- normalisation + gazetteer
def test_umlaut_folding():
    assert fold("Köthen (Anhalt)") == "koethen anhalt"
    assert fold("Weißenfels") == fold("Weissenfels") == "weissenfels"
    assert fold_loose("Köthen") == "kothen"
    assert fold("Hauptstr. 3") == "hauptstrasse 3"
    assert token_similarity("am Katharina Magdeburg", "Katharinenkirchhof, Magdeburg") > 0.7


@pytest.mark.parametrize(("spoken", "expected"), [
    ("Magdeburgh", "Magdeburg"),
    ("Salzwedl", "Salzwedel"),
    ("Koethen", "Köthen (Anhalt)"),
    ("Kothen", "Köthen (Anhalt)"),
    ("Weissenfels", "Weißenfels"),
    ("Halle Saale", "Halle (Saale)"),
    ("Wittenberg", "Lutherstadt Wittenberg"),
])
def test_gazetteer_fuzzy(spoken, expected):
    town = get_gazetteer().primary_town(spoken)
    assert town is not None and town.name == expected


def test_gazetteer_finds_town_inside_address():
    gaz = get_gazetteer()
    assert len(gaz) > 2000
    assert gaz.primary_town("The location of emergency is am Katharina Magdeburg").name == "Magdeburg"
    # "Halberstädter Straße" is a street, not the town Halberstadt
    assert gaz.primary_town("Halberstädter Straße 5 Magdeburg").name == "Magdeburg"
    assert gaz.primary_town("I don't know where we are") is None


def test_gazetteer_has_neighbouring_stroke_unit_towns():
    gaz = get_gazetteer()
    for name in ("Uelzen", "Lüneburg", "Leipzig", "Braunschweig", "Wolfsburg"):
        assert gaz.lookup(name), name


# ---------------------------------------------------------------- search: ranking + fallbacks
async def test_exact_address_ranks_first_and_drops_poi_name(calls):
    res = await service.search("Breiter Weg 10 Magdeburg", mode="online")
    top = res.candidates[0]
    assert top.precision == "exact" and top.source == "photon"
    assert top.label == "Breiter Weg 10, 39104 Magdeburg"           # the newspaper's name is not in the label
    assert [c.label for c in res.candidates].count(top.label) == 1    # the two POIs at no. 10 are deduplicated
    assert res.candidates[-1].precision == "town" and res.candidates[-1].source == "gazetteer"
    scores = [c.score for c in res.candidates]
    assert scores == sorted(scores, reverse=True) and all(0 <= s <= 1 for s in scores)


async def test_named_town_ranks_first(calls):
    res = await service.search("Altperverstraße 14 Salzwedel", mode="online")
    assert "Salzwedel" in res.candidates[0].label and res.candidates[0].precision == "exact"
    gardelegen = next(c for c in res.candidates if "Gardelegen" in c.label)
    assert gardelegen.score < res.candidates[0].score


async def test_bare_town_query_prefers_town(calls):
    res = await service.search("Wernigerode", mode="online")
    assert res.candidates[0].precision == "town" and res.candidates[0].label == "Wernigerode"


async def test_missing_street_retries_stem(calls):
    res = await service.search("Katharinenstraße Magdeburg", mode="online")
    assert [q for p, q in calls if p == "photon"] == ["Katharinenstraße Magdeburg", "Katharinen Magdeburg"]
    assert res.candidates[0].label.startswith("Katharinenkirchhof")


async def test_photon_empty_falls_back_to_nominatim(calls, monkeypatch):
    async def fake_get(url, params):
        calls.append(("photon" if "photon" in url else "nominatim", params["q"]))
        if "photon" in url:
            return {"features": []}
        return [{"lat": "52.8491", "lon": "11.1523", "category": "place", "type": "house", "addresstype": "place",
                 "name": "", "address": {"road": "Altperverstraße", "house_number": "14", "postcode": "29410",
                                         "town": "Salzwedel"}}]

    monkeypatch.setattr(online, "http_get_json", fake_get)
    res = await service.search("Altperverstr 14 Salzwedel", mode="online")
    assert [p for p, _ in calls] == ["photon", "photon", "nominatim"]
    assert res.candidates[0].source == "nominatim" and res.candidates[0].precision == "exact"
    assert res.candidates[0].label == "Altperverstraße 14, 29410 Salzwedel"


async def test_network_down_uses_gazetteer(offline_network):
    res = await service.search("Burgstraße 12 Salzwedl", mode="online")
    assert res.candidates and res.candidates[0].source == "gazetteer"
    assert res.candidates[0].label == "Salzwedel" and res.candidates[0].precision == "town"
    assert service._cache == {}                         # an outage is not cached


async def test_offline_mode_never_calls_network(calls):
    res = await service.search("Koethen", mode="offline")
    assert calls == []
    assert res.candidates[0].label == "Köthen (Anhalt)" and res.candidates[0].source == "gazetteer"


async def test_cache_hit_skips_network(calls):
    await service.search("Breiter Weg 10 Magdeburg", mode="online")
    n = len(calls)
    await service.search("breiter  weg 10 magdeburg", mode="online")
    assert len(calls) == n


async def test_query_text_is_never_logged(calls, caplog):
    caplog.set_level(logging.DEBUG)
    await service.search("Breiter Weg 10 Magdeburg", mode="online")
    assert caplog.records
    assert not any("Breiter" in r.getMessage() or "Magdeburg" in r.getMessage() for r in caplog.records)


# ---------------------------------------------------------------- API
def test_api_shape(calls):
    with TestClient(app) as client:
        r = client.get("/api/geo/search", params={"q": "Breiter Weg 10 Magdeburg", "limit": 3})
        assert r.status_code == 200
        body = r.json()
        assert body["query"] == "Breiter Weg 10 Magdeburg"
        assert 1 <= len(body["candidates"]) <= 3
        for c in body["candidates"]:
            assert set(c) == {"label", "lat", "lng", "precision", "source", "score"}
            assert c["precision"] in ("exact", "street", "town")
            assert c["source"] in ("photon", "nominatim", "gazetteer")
        assert client.get("/api/geo/search", params={"q": "x"}).status_code == 422
        assert client.get("/api/geo/search", params={"q": "Halle", "limit": 50}).status_code == 422


# ---------------------------------------------------------------- mock LLM: location_query
@pytest.mark.parametrize(("text", "query"), [
    ("Burgstrasse 12, Salzwedel", "Burgstraße 12, Salzwedel"),
    ("Breite Strasse 40, Wernigerode", "Breite Straße 40, Wernigerode"),
    ("Ludwig-Wucherer-Strasse 30, Halle", "Ludwig-Wucherer-Straße 30, Halle"),
    ("Katharina street 7, Magdeburg", "Katharinastraße 7, Magdeburg"),
    ("Hauptstr. 3, Burg", "Hauptstraße 3, Burg"),
    ("Klötze", "Klötze"),
    (None, None),
])
def test_mock_location_query(text, query):
    assert location_query(text) == query


def test_mock_extraction_fills_location_query():
    ex = keyword_extract("Caller: We're at Burgstrasse 12, Salzwedel.")
    assert ex.location_text == "Burgstrasse 12, Salzwedel"
    assert ex.location_query == "Burgstraße 12, Salzwedel"


def test_log_filters_redact_addresses():
    from app.api.geo import _RedactGeoQuery

    rec = logging.LogRecord("httpx", logging.INFO, "", 0, 'HTTP Request: %s %s "%s %d %s"',
                            ("GET", "https://photon.komoot.io/api/?q=Breiter+Weg+10", "HTTP/1.1", 200, "OK"), None)
    online.RedactGeocoderUrls().filter(rec)
    assert "Breiter" not in rec.getMessage() and "photon.komoot.io/api/?<redacted>" in rec.getMessage()

    rec = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                            ("127.0.0.1:1", "GET", "/api/geo/search?q=Breiter+Weg+10", "1.1", 200), None)
    _RedactGeoQuery().filter(rec)
    assert "Breiter" not in rec.getMessage() and "/api/geo/search?<redacted>" in rec.getMessage()
