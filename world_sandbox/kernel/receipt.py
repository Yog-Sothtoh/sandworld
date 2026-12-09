"""Graded evaluation receipts for WorldSandbox V3 Layer 0 microkernel."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

RECEIPT_STATUSES: tuple[str, ...] = (
    "verified",
    "exact",
    "assumed_by_axiom",
    "coinductive_streaming",
    "bounded",
    "approximate",
    "schematic",
    "counterexample",
    "unknown",
    "cyclic_fixedpoint",
    "budget_exceeded",
    "unsupported",
)

STATUS_SEVERITY: dict[str, int] = {
    "verified": 0,
    "exact": 0,
    "coinductive_streaming": 1,
    "assumed_by_axiom": 2,
    "schematic": 3,
    "approximate": 4,
    "bounded": 5,
    "unknown": 6,
    "counterexample": 7,
    "cyclic_fixedpoint": 8,
    "budget_exceeded": 9,
    "unsupported": 10,
}


def _dedupe_str(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        text = str(item)
        if text not in seen:
            seen.add(text)
            out.append(text)
    return out


def _dedupe_witness(items: Iterable[Any]) -> list[Any]:
    out: list[Any] = []
    seen_repr: set[str] = set()
    for item in items:
        marker = repr(item)
        if marker not in seen_repr:
            seen_repr.add(marker)
            out.append(item)
    return out


def status_rank(status: str) -> int:
    """Return comparable severity rank for a receipt status."""
    return STATUS_SEVERITY.get(status, STATUS_SEVERITY["unknown"])


@dataclass
class EvaluationReceipt:
    """Honest, graded receipt attached to every evaluation, bridge, and projection."""

    status: str = "verified"
    assumptions: list[str] = field(default_factory=list)
    lossy_omissions: list[str] = field(default_factory=list)
    absent_plugins: list[str] = field(default_factory=list)
    witness: list[Any] = field(default_factory=list)
    details: dict[str, Any] = field(default_factory=dict)

    def add_assumption(self, text: str) -> None:
        if text and text not in self.assumptions:
            self.assumptions.append(text)

    def add_omission(self, text: str) -> None:
        if text and text not in self.lossy_omissions:
            self.lossy_omissions.append(text)

    def add_absent_plugin(self, plugin_id: str) -> None:
        if plugin_id and plugin_id not in self.absent_plugins:
            self.absent_plugins.append(plugin_id)

    def elevate_status(self, status: str) -> None:
        """Promote status if the candidate has strictly higher caveat severity."""
        if status_rank(status) > status_rank(self.status):
            self.status = status

    def merge(self, other: EvaluationReceipt) -> EvaluationReceipt:
        """Merge two receipts using worst-case severity while preserving streaming/caveats."""
        chosen = self.status if status_rank(self.status) >= status_rank(other.status) else other.status
        merged_details = dict(self.details)
        merged_details.update(other.details)
        return EvaluationReceipt(
            status=chosen,
            assumptions=_dedupe_str([*self.assumptions, *other.assumptions]),
            lossy_omissions=_dedupe_str([*self.lossy_omissions, *other.lossy_omissions]),
            absent_plugins=_dedupe_str([*self.absent_plugins, *other.absent_plugins]),
            witness=_dedupe_witness([*self.witness, *other.witness]),
            details=merged_details,
        )

    @classmethod
    def merge_all(cls, receipts: Iterable[EvaluationReceipt]) -> EvaluationReceipt:
        """Fold an iterable of receipts into a single combined receipt."""
        acc = cls()
        for receipt in receipts:
            acc = acc.merge(receipt)
        return acc

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "assumptions": list(self.assumptions),
            "lossy_omissions": list(self.lossy_omissions),
            "absent_plugins": list(self.absent_plugins),
            "witness": list(self.witness),
            "details": dict(self.details),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> EvaluationReceipt:
        return cls(
            status=str(data.get("status", "verified")),
            assumptions=list(data.get("assumptions") or []),
            lossy_omissions=list(data.get("lossy_omissions") or []),
            absent_plugins=list(data.get("absent_plugins") or []),
            witness=list(data.get("witness") or []),
            details=dict(data.get("details") or {}),
        )
