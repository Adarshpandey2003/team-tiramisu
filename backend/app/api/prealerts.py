"""Sealed pre-alert relay (ciphertext only), hospital public keys and the digest ledger."""
from fastapi import APIRouter

from app.api.cases import _call
from app.cases import service
from app.cases.models import HospitalStatusRequest, HospitalStatusResponse, RelayRecord
from app.privacy import keys
from app.privacy.digest import LedgerEntry, ledger
from app.privacy.relay import get_relay_store

router = APIRouter()


@router.get("", response_model=list[RelayRecord])
async def list_prealerts(hospital_id: str | None = None) -> list[RelayRecord]:
    """Every hospital may list all rows (others show as locked); only the target's secret key opens one."""
    return await get_relay_store().list(hospital_id=hospital_id)


@router.get("/pubkeys")
async def pubkeys() -> dict[str, str]:
    return keys.load_pubkeys()


@router.get("/ledger", response_model=list[LedgerEntry])
async def digest_ledger() -> list[LedgerEntry]:
    """Simulated public ledger: salted SHA-256 digests only, no case ids."""
    return ledger.entries()


@router.post("/{case_id}/status", response_model=HospitalStatusResponse)
async def hospital_status(case_id: str, req: HospitalStatusRequest) -> HospitalStatusResponse:
    """Hospital milestones (arrived/needle/groin). 403 unless hospital_id is the pre-alerted hospital.
    Returns only {case_id, event, at, digest}: the hospital browser never receives the Case."""
    return await _call(service.hospital_status(case_id, req))
