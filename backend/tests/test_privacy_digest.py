import hashlib

from app.privacy.digest import DigestLedger, compute_digest
from app.privacy.seal import canonical_json


def test_digest_is_sha256_of_salt_and_canonical_json():
    salt = bytes(range(32))
    event = {"event": "alarm", "case_id": "TIB-ABC234", "call": "2026-12-04T09:00:00Z"}
    assert compute_digest(salt, event) == hashlib.sha256(salt + canonical_json(event)).hexdigest()


def test_ledger_has_no_case_id_and_salts_are_unique():
    ledger = DigestLedger()
    d1 = ledger.record("TIB-ABC234", "alarm", {"call": "x"})
    d2 = ledger.record("TIB-ABC234", "alarm", {"call": "x"})
    assert d1 != d2                                          # fresh salt per event
    entries = ledger.entries()
    assert [e.event for e in entries] == ["alarm", "alarm"]
    assert all(set(e.model_dump()) == {"event", "digest", "ts"} for e in entries)
    assert "TIB-ABC234" not in str([e.model_dump() for e in entries])
    assert entries[0].ts.endswith(":00Z")                     # minute precision


def test_verify_then_erase_makes_digests_unlinkable():
    ledger = DigestLedger()
    digest = ledger.record("TIB-ABC234", "arrival", {"at": "2026-12-04T10:00:00Z"})
    ledger.record("TIB-XYZ789", "alarm", {"call": "y"})
    assert ledger.verify("TIB-ABC234", "arrival", {"at": "2026-12-04T10:00:00Z"}, digest)
    assert not ledger.verify("TIB-ABC234", "arrival", {"at": "2026-12-04T10:01:00Z"}, digest)
    assert ledger.erase("TIB-ABC234") == 1
    assert not ledger.verify("TIB-ABC234", "arrival", {"at": "2026-12-04T10:00:00Z"}, digest)
    assert len(ledger.entries()) == 2                         # public digests remain
    assert len(ledger.salts_for("TIB-XYZ789")) == 1
    assert ledger.erase("TIB-ABC234") == 0
