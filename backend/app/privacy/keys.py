"""Hospital PUBLIC keys (X25519) for sealing pre-alerts.

Source: data/hospital_pubkeys.json  ({hospital_id: public_key_b64}), written by scripts/gen_keys.py.
The server only ever reads public keys. Secret keys live in backend/keys/<ID>.key and are handed to
the hospital screen (file picker, sessionStorage). Nothing in app/ reads backend/keys/.
"""
import base64
import json
import logging
from pathlib import Path

from app.settings import DATA_DIR

logger = logging.getLogger(__name__)

PUBKEYS_FILE = DATA_DIR / "hospital_pubkeys.json"
KEY_BYTES = 32

_cache: dict[str, str] = {}
_cache_mtime: float | None = None
_cache_path: Path | None = None


def _validate(raw: object, path: Path) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise ValueError(f"{path.name} must be a JSON object {{hospital_id: public_key_b64}}")
    keys: dict[str, str] = {}
    for hospital_id, pk_b64 in raw.items():
        if not isinstance(pk_b64, str) or len(base64.b64decode(pk_b64, validate=True)) != KEY_BYTES:
            raise ValueError(f"{path.name}: public key for {hospital_id!r} is not 32 bytes base64")
        keys[str(hospital_id)] = pk_b64
    return keys


def load_pubkeys(path: Path | None = None) -> dict[str, str]:
    """All hospital public keys. Re-reads the file when it changes (gen_keys.py may run while the server is up)."""
    global _cache, _cache_mtime, _cache_path
    path = path or PUBKEYS_FILE
    if not path.exists():
        logger.warning("%s missing — run scripts/gen_keys.py", path.name)
        return {}
    mtime = path.stat().st_mtime
    if path != _cache_path or mtime != _cache_mtime:
        _cache = _validate(json.loads(path.read_text(encoding="utf-8")), path)
        _cache_mtime, _cache_path = mtime, path
    return dict(_cache)


def get_public_key_b64(hospital_id: str) -> str | None:
    return load_pubkeys().get(hospital_id)
