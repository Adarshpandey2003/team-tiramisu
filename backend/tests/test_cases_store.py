import re

from app.cases.models import Case, CaseTimestamps, Location
from app.cases.store import ID_ALPHABET, CaseStore, generate_case_id


def test_case_id_format_and_alphabet():
    for _ in range(200):
        case_id = generate_case_id()
        assert re.fullmatch(r"TIB-[A-Z2-9]{6}", case_id)
        assert not set(case_id[4:]) & set("01OIL")
    assert len(ID_ALPHABET) == 31


def test_store_put_get_all_pop_newest_first():
    store = CaseStore()
    ids = []
    for minute in (1, 3, 2):
        case = Case(id=store.new_id(), location=Location(lat=52, lng=11),
                    timestamps=CaseTimestamps(call=f"2026-12-04T10:0{minute}:00Z"))
        store.put(case)
        ids.append(case.id)
    assert len(set(ids)) == 3
    assert [c.timestamps.call[15] for c in store.all()] == ["3", "2", "1"]
    assert store.get(ids[0]).id == ids[0]
    assert store.pop(ids[0]).id == ids[0]
    assert store.get(ids[0]) is None and store.pop(ids[0]) is None
    store.clear()
    assert store.all() == []
