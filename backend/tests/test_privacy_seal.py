import base64
import json
import os

import pytest
from nacl.exceptions import CryptoError
from nacl.public import PrivateKey

from app.cases.models import PrealertPayload
from app.privacy import keys
from app.privacy.seal import canonical_json, open_sealed, seal_for

PAYLOAD = PrealertPayload(case_id="TIB-ABC234", race=7, lvo_suspected=True, last_known_well="2026-12-04T09:00:00Z",
                          anticoagulants=False, age_band="70-79", eta_iso="2026-12-04T10:00:00Z",
                          strategy="mothership", unit_id="RTW-SAW-1")


def keypair() -> tuple[str, str]:
    sk = PrivateKey.generate()
    return base64.b64encode(bytes(sk.public_key)).decode(), base64.b64encode(bytes(sk)).decode()


def test_canonical_json_is_sorted_compact_utf8():
    assert canonical_json({"b": 1, "a": "Ü"}) == '{"a":"Ü","b":1}'.encode("utf-8")
    assert canonical_json(PAYLOAD) == canonical_json(PAYLOAD.model_dump(mode="json"))


def test_seal_round_trip():
    pk, sk = keypair()
    ct = seal_for(pk, PAYLOAD)
    assert json.loads(open_sealed(ct, sk)) == PAYLOAD.model_dump(mode="json")
    assert ct != seal_for(pk, PAYLOAD)                      # ephemeral key: every seal differs
    assert b"TIB-ABC234" not in base64.b64decode(ct)


def test_wrong_key_cannot_open():
    pk, _ = keypair()
    _, other_sk = keypair()
    with pytest.raises(CryptoError):
        open_sealed(seal_for(pk, PAYLOAD), other_sk)


def test_tampered_ciphertext_rejected():
    pk, sk = keypair()
    raw = bytearray(base64.b64decode(seal_for(pk, PAYLOAD)))
    raw[-1] ^= 1
    with pytest.raises(CryptoError):
        open_sealed(base64.b64encode(bytes(raw)).decode(), sk)


def test_load_pubkeys_validates_and_reloads(tmp_path):
    path = tmp_path / "pk.json"
    pk, _ = keypair()
    path.write_text(json.dumps({"UKMD": pk}), encoding="utf-8")
    assert keys.load_pubkeys(path) == {"UKMD": pk}
    path.write_text(json.dumps({"UKMD": pk, "KMD": "dG9vc2hvcnQ="}), encoding="utf-8")
    os.utime(path, (1, 1))                                  # force an mtime change
    with pytest.raises(ValueError, match="KMD"):
        keys.load_pubkeys(path)
    assert keys.load_pubkeys(tmp_path / "missing.json") == {}


def test_committed_pubkeys_cover_every_hospital():
    hospitals_file = keys.PUBKEYS_FILE.parent / "hospitals.json"
    if not hospitals_file.exists() or not keys.PUBKEYS_FILE.exists():
        pytest.skip("hospitals.json / hospital_pubkeys.json not generated yet")
    hospital_ids: set[str] = set()
    for name in ("hospitals.json", "hospitals_extension.json"):      # extension too: the flag can be toggled
        path = keys.PUBKEYS_FILE.parent / name
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            hospital_ids |= {h["id"] for h in (data["hospitals"] if isinstance(data, dict) else data)}
    assert set(keys.load_pubkeys()) == hospital_ids, "re-run scripts/gen_keys.py"
