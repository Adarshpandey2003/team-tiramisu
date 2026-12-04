import json
from datetime import timedelta

import httpx

from app.cases.models import RelayRecord
from app.privacy.relay import MemoryRelayStore, SupabaseRelayStore, expiry_for, iso, utcnow


def record(case_id: str, hospital: str, created_offset_min: float = 0) -> RelayRecord:
    created = utcnow() + timedelta(minutes=created_offset_min)
    return RelayRecord(case_id=case_id, target_hospital_id=hospital, ciphertext_b64="Y2lwaGVy",
                       created_at=iso(created), expires_at=iso(expiry_for(created)))


async def test_memory_put_list_filter_delete():
    store = MemoryRelayStore()
    await store.put(record("TIB-AAAAAA", "UKMD"))
    await store.put(record("TIB-BBBBBB", "KMD"))
    assert len(await store.list()) == 2
    assert [r.case_id for r in await store.list(hospital_id="KMD")] == ["TIB-BBBBBB"]
    assert [r.target_hospital_id for r in await store.list(case_id="TIB-AAAAAA")] == ["UKMD"]
    erased = await store.delete_case("TIB-AAAAAA")
    assert [r.case_id for r in erased] == ["TIB-AAAAAA"]
    assert [r.case_id for r in await store.list()] == ["TIB-BBBBBB"]
    assert await store.delete_case("TIB-AAAAAA") == []


async def test_memory_ttl_purge():
    store = MemoryRelayStore()
    await store.put(record("TIB-OLDOLD", "UKMD", created_offset_min=-10_000))   # long expired
    await store.put(record("TIB-NEWNEW", "UKMD"))
    assert [r.case_id for r in await store.list()] == ["TIB-NEWNEW"]
    assert await store.purge_expired(utcnow() + timedelta(days=1)) == 1
    assert await store.list() == []


async def test_supabase_store_speaks_postgrest():
    rows: list[dict] = []
    seen: list[tuple[str, dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        params = dict(request.url.params)
        seen.append((request.method, params))
        assert request.headers["apikey"] == "service-key"
        if request.method == "POST":
            rows.append(json.loads(request.content))
            return httpx.Response(201)
        if request.method == "GET":
            out = [r for r in rows if "case_id" not in params or r["case_id"] == params["case_id"][3:]]
            return httpx.Response(200, json=[{**r, "created_at": r["created_at"].replace("Z", "+00:00")} for r in out])
        if "case_id" in params:   # DELETE by case
            gone = [r for r in rows if r["case_id"] == params["case_id"][3:]]
            rows[:] = [r for r in rows if r not in gone]
            return httpx.Response(200, json=gone)
        return httpx.Response(200, json=[])                       # purge_expired

    store = SupabaseRelayStore("https://x.supabase.co", "service-key", transport=httpx.MockTransport(handler))
    rec = record("TIB-AAAAAA", "UKMD")
    await store.put(rec)
    assert await store.list(case_id="TIB-AAAAAA") == [rec]       # timestamps normalised back to '...Z'
    assert [r.case_id for r in await store.delete_case("TIB-AAAAAA")] == ["TIB-AAAAAA"]
    assert await store.list() == []
    assert ("DELETE", {"case_id": "eq.TIB-AAAAAA"}) in seen
    assert any(m == "DELETE" and "expires_at" in p for m, p in seen)
