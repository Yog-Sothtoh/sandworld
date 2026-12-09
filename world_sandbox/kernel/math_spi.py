"""Scoped mathematical value and structure SPI for Layer 0."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Any

from world_sandbox.kernel.receipt import EvaluationReceipt


@dataclass
class MathValue:
    """Domain-neutral mathematical value supporting exact ratios, vectors, and symbols."""

    kind: str = "scalar"
    value: Any = None
    numerator: int | None = None
    denominator: int | None = None
    vector: dict[str, float] = field(default_factory=dict)
    unit: str | None = None

    def as_fraction(self) -> Fraction | None:
        """Convert to exact Fraction when representable without loss."""
        if self.numerator is not None and self.denominator is not None:
            if self.denominator == 0:
                return None
            return Fraction(self.numerator, self.denominator)
        if isinstance(self.value, Fraction):
            return self.value
        if isinstance(self.value, int) and not isinstance(self.value, bool):
            return Fraction(self.value, 1)
        if isinstance(self.value, float):
            return Fraction(str(self.value))
        if isinstance(self.value, str):
            try:
                return Fraction(self.value)
            except (ValueError, ZeroDivisionError):
                return None
        return None

    def as_float(self) -> float | None:
        frac = self.as_fraction()
        if frac is not None:
            return float(frac)
        if isinstance(self.value, (int, float)) and not isinstance(self.value, bool):
            return float(self.value)
        return None

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "value": copy.deepcopy(self.value),
            "numerator": self.numerator,
            "denominator": self.denominator,
            "vector": {str(k): float(v) for k, v in self.vector.items()},
            "unit": self.unit,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MathValue:
        raw_num = data.get("numerator")
        raw_den = data.get("denominator")
        raw_vec = data.get("vector") or {}
        return cls(
            kind=str(data.get("kind", "scalar")),
            value=copy.deepcopy(data.get("value")),
            numerator=int(raw_num) if raw_num is not None else None,
            denominator=int(raw_den) if raw_den is not None else None,
            vector={str(k): float(v) for k, v in raw_vec.items()},
            unit=str(data["unit"]) if data.get("unit") is not None else None,
        )


@dataclass
class MathStructure:
    """Scoped, revision-bound mathematical axiom structure."""

    structure_id: str
    kind: str = "continuum"
    scope_ref: str = "global"
    valid_from: float | None = None
    valid_to: float | None = None
    revision_id: str = "rev_0"
    axioms: list[str] = field(default_factory=list)
    parameters: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "structure_id": self.structure_id,
            "kind": self.kind,
            "scope_ref": self.scope_ref,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "revision_id": self.revision_id,
            "axioms": list(self.axioms),
            "parameters": copy.deepcopy(self.parameters),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MathStructure:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            structure_id=str(data.get("structure_id", "")),
            kind=str(data.get("kind", "continuum")),
            scope_ref=str(data.get("scope_ref", "global")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            revision_id=str(data.get("revision_id", "rev_0")),
            axioms=[str(a) for a in (data.get("axioms") or [])],
            parameters=copy.deepcopy(dict(data.get("parameters") or {})),
        )


def evaluate_rational_ratio(
    numerator: int | Fraction | MathValue,
    denominator: int | Fraction | MathValue | None = None,
    *,
    unit: str | None = None,
) -> tuple[MathValue, EvaluationReceipt]:
    """Compute an exact reduced rational ratio with a verified receipt."""
    if denominator is None and isinstance(numerator, MathValue):
        if numerator.denominator == 0:
            return (
                MathValue(kind="symbolic", value="undefined", unit=unit or numerator.unit),
                EvaluationReceipt(
                    status="counterexample",
                    details={"error": "zero_denominator"},
                ),
            )
        frac = numerator.as_fraction()
        if frac is None:
            return (
                MathValue(kind="symbolic", value=numerator.value, unit=unit or numerator.unit),
                EvaluationReceipt(
                    status="unsupported",
                    details={"error": "non_rational_value"},
                ),
            )
        out = MathValue(
            kind="rational",
            value=float(frac),
            numerator=frac.numerator,
            denominator=frac.denominator,
            unit=unit or numerator.unit,
        )
        return out, EvaluationReceipt(
            status="verified",
            details={"exact_ratio": f"{frac.numerator}/{frac.denominator}"},
        )

    def _to_fraction(val: int | float | Fraction | MathValue) -> Fraction | None:
        if isinstance(val, MathValue):
            return val.as_fraction()
        if isinstance(val, Fraction):
            return val
        if isinstance(val, int) and not isinstance(val, bool):
            return Fraction(val, 1)
        if isinstance(val, float):
            return Fraction(str(val))
        return None

    num_frac = _to_fraction(numerator)
    den_frac = Fraction(1, 1) if denominator is None else _to_fraction(denominator)
    if num_frac is None or den_frac is None:
        return (
            MathValue(kind="symbolic", value="non_rational", unit=unit),
            EvaluationReceipt(
                status="unsupported",
                details={"error": "non_rational_operand"},
            ),
        )
    if den_frac == 0:
        return (
            MathValue(kind="symbolic", value="undefined", unit=unit),
            EvaluationReceipt(
                status="counterexample",
                details={"error": "zero_denominator"},
            ),
        )
    result = num_frac / den_frac
    mv = MathValue(
        kind="rational",
        value=float(result),
        numerator=result.numerator,
        denominator=result.denominator,
        unit=unit,
    )
    return mv, EvaluationReceipt(
        status="verified",
        details={"exact_ratio": f"{result.numerator}/{result.denominator}"},
    )


def normalize_proportion_vector(vector: dict[str, float]) -> dict[str, float]:
    """Normalize a non-negative proportion vector to sum to 1.0."""
    total = sum(float(v) for v in vector.values() if float(v) > 0.0)
    if total <= 0.0:
        return {str(k): 0.0 for k in vector}
    return {str(k): float(v) / total for k, v in vector.items()}


def evaluate_dominant_proportion(
    vector: dict[str, float] | MathValue,
) -> tuple[str | None, float, EvaluationReceipt]:
    """Identify the dominant component and normalized share of a proportion vector."""
    raw = vector.vector if isinstance(vector, MathValue) else dict(vector or {})
    if not raw:
        return (
            None,
            0.0,
            EvaluationReceipt(status="unknown", details={"reason": "empty_proportion_vector"}),
        )

    cleaned: dict[str, float] = {}
    has_negative = False
    for k, v in raw.items():
        fv = float(v)
        if fv < 0.0:
            has_negative = True
        cleaned[str(k)] = fv

    if has_negative:
        return (
            None,
            0.0,
            EvaluationReceipt(
                status="counterexample",
                details={"reason": "negative_proportion_weight", "vector": cleaned},
            ),
        )

    total = sum(cleaned.values())
    if total <= 0.0:
        return (
            None,
            0.0,
            EvaluationReceipt(
                status="unknown",
                details={"reason": "zero_total_proportion", "vector": cleaned},
            ),
        )

    normalized = {k: v / total for k, v in cleaned.items()}
    max_share = max(normalized.values())
    tied = sorted(k for k, s in normalized.items() if abs(s - max_share) <= 1e-12)
    dominant = tied[0]
    details: dict[str, Any] = {
        "normalized": normalized,
        "dominant": dominant,
        "share": max_share,
    }
    if len(tied) > 1:
        details["tied_keys"] = tied
        receipt = EvaluationReceipt(
            status="approximate",
            assumptions=[f"tie_broken_lexicographically:{','.join(tied)}"],
            details=details,
        )
    else:
        receipt = EvaluationReceipt(status="verified", details=details)
    return dominant, max_share, receipt
