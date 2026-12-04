"""In-memory case store (hackathon scope). Only the sealed pre-alert relay goes to a swappable store.

Callers hold `store.lock` around read-modify-write sequences; the methods themselves are synchronous.
"""
import asyncio
import secrets

from app.cases.models import Case

# A–Z and 2–9 without look-alikes (O, I, L; 0 and 1 are excluded anyway). 31 symbols ** 6 ≈ 8.9e8 ids.
ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
ID_PREFIX = "TIB-"
ID_LENGTH = 6


def generate_case_id() -> str:
    return ID_PREFIX + "".join(secrets.choice(ID_ALPHABET) for _ in range(ID_LENGTH))


class CaseStore:
    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self._cases: dict[str, Case] = {}

    def new_id(self) -> str:
        while True:
            case_id = generate_case_id()
            if case_id not in self._cases:
                return case_id

    def put(self, case: Case) -> None:
        self._cases[case.id] = case

    def get(self, case_id: str) -> Case | None:
        return self._cases.get(case_id)

    def all(self) -> list[Case]:
        """Newest call first."""
        return sorted(self._cases.values(), key=lambda c: c.timestamps.call, reverse=True)

    def pop(self, case_id: str) -> Case | None:
        return self._cases.pop(case_id, None)

    def clear(self) -> None:
        self._cases.clear()
        self.lock = asyncio.Lock()


store = CaseStore()
