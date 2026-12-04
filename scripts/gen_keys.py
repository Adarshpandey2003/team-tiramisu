"""Generate one X25519 keypair per hospital for sealed pre-alerts.

Writes
  backend/data/hospital_pubkeys.json   {hospital_id: public_key_b64}   (public, committed)
  backend/keys/<ID>.key                secret key, 32 raw bytes as base64 on one line (git-ignored)

The hospital screen loads its .key file via a file picker; the server only ever reads the public keys.
Existing secret keys are kept (stable public keys across runs) unless --force is given. Public keys of
ids that are no longer in hospitals.json / hospitals_extension.json are dropped from the JSON.

Run from the repo root:  backend/.venv/Scripts/python scripts/gen_keys.py [--force]
"""
import argparse
import base64
import json
import sys
from pathlib import Path

from nacl.public import PrivateKey

ROOT = Path(__file__).resolve().parent.parent
HOSPITALS_FILE = ROOT / "backend" / "data" / "hospitals.json"
EXTENSION_FILE = ROOT / "backend" / "data" / "hospitals_extension.json"   # keys too, so the flag can be toggled
PUBKEYS_FILE = ROOT / "backend" / "data" / "hospital_pubkeys.json"
KEYS_DIR = ROOT / "backend" / "keys"
# Used only until data/hospitals.json exists (PLAN.md §6 core set).
FALLBACK_IDS = ["UKMD", "KMD", "BGH", "MMH", "UKH"]


def hospital_ids() -> list[str]:
    if not HOSPITALS_FILE.exists():
        print(f"{HOSPITALS_FILE.name} not found, using fallback ids {FALLBACK_IDS}")
        return FALLBACK_IDS
    ids: list[str] = []
    for path in (HOSPITALS_FILE, EXTENSION_FILE):
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        hospitals = data["hospitals"] if isinstance(data, dict) else data
        ids += [h["id"] for h in hospitals if h["id"] not in ids]
    return ids


def load_or_create(hospital_id: str, force: bool) -> tuple[PrivateKey, bool]:
    path = KEYS_DIR / f"{hospital_id}.key"
    if path.exists() and not force:
        return PrivateKey(base64.b64decode(path.read_text(encoding="ascii").strip())), False
    sk = PrivateKey.generate()
    path.write_text(base64.b64encode(bytes(sk)).decode("ascii") + "\n", encoding="ascii")
    return sk, True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="regenerate every keypair (old alerts become unreadable)")
    args = parser.parse_args()

    KEYS_DIR.mkdir(parents=True, exist_ok=True)
    pubkeys: dict[str, str] = {}
    created = 0
    for hospital_id in hospital_ids():
        sk, new = load_or_create(hospital_id, args.force)
        pubkeys[hospital_id] = base64.b64encode(bytes(sk.public_key)).decode("ascii")
        created += new
    PUBKEYS_FILE.write_text(json.dumps(pubkeys, indent=2) + "\n", encoding="utf-8")
    print(f"{len(pubkeys)} public keys -> {PUBKEYS_FILE.relative_to(ROOT)} ({created} new keypairs); "
          f"secret keys in {KEYS_DIR.relative_to(ROOT)}/ (never commit, never load on the server)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
