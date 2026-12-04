"""Sealed-box encryption to the receiving hospital.

PyNaCl `SealedBox(PublicKey).encrypt(m)` is libsodium `crypto_box_seal`: an ephemeral X25519 key +
XSalsa20-Poly1305. Only the holder of the hospital's secret key can open it; the sender (and the relay)
cannot decrypt after sealing. The browser opens it with libsodium-wrappers:
    sodium.crypto_box_seal_open(sodium.from_base64(ct, sodium.base64_variants.ORIGINAL), pk, sk)
Base64 on the wire is the standard alphabet WITH padding (libsodium `base64_variants.ORIGINAL`).
"""
import base64
import json
from typing import Any

from nacl.public import PrivateKey, PublicKey, SealedBox
from pydantic import BaseModel


def canonical_json(obj: BaseModel | dict[str, Any]) -> bytes:
    """Deterministic JSON bytes: sorted keys, no whitespace, UTF-8. Used for sealing and for digests."""
    if isinstance(obj, BaseModel):
        obj = obj.model_dump(mode="json")
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def seal_for(public_key_b64: str, payload: BaseModel | dict[str, Any]) -> str:
    """Seal canonical JSON of `payload` for one hospital. Returns base64 (ORIGINAL variant)."""
    box = SealedBox(PublicKey(base64.b64decode(public_key_b64)))
    return base64.b64encode(box.encrypt(canonical_json(payload))).decode("ascii")


def open_sealed(ciphertext_b64: str, secret_key_b64: str) -> bytes:
    """Hospital-side open. NOT used by the server (it never has secret keys) — tests and tools only."""
    box = SealedBox(PrivateKey(base64.b64decode(secret_key_b64)))
    return box.decrypt(base64.b64decode(ciphertext_b64))
