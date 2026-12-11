"""Default Belnap four-valued truth algebra, modality separation, and claim evaluation."""

from __future__ import annotations

import copy
from typing import Any, Iterable

from world_sandbox.kernel.epistemics import (
    EvaluatedState,
    IndexedClaim,
    RedactionMask,
    TruthAssessment,
    _resolve_revision_ancestors,
    is_apophatic_negated_assertion,
)
from world_sandbox.kernel.ports import TruthAlgebraPort
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at

BELNAP_VALUES: tuple[str, ...] = ("unknown", "true", "false", "both")

STANDARD_MODALITIES: tuple[str, ...] = (
    "actual",
    "potential",
    "superposed",
    "counterfactual",
    "paraconsistent_both",
)

STANDARD_STANCES: tuple[str, ...] = (
    "believes",
    "denies",
    "suspend",
    "ignorant",
    "redacted",
)


class BelnapTruthAlgebra(TruthAlgebraPort):
    """Belnap-Dunn four-valued truth algebra (unknown, true, false, both)."""

    algebra_id: str = "belnap4"
    values: tuple[str, ...] = BELNAP_VALUES

    @staticmethod
    def _normalize(value: str) -> str:
        low = str(value).strip().lower()
        if low in ("true", "t", "1", "yes"):
            return "true"
        if low in ("false", "f", "0", "no"):
            return "false"
        if low in ("both", "conflict", "contradiction", "paraconsistent"):
            return "both"
        return "unknown"

    def combine(self, a: str, b: str) -> str:
        """Information-order join (evidence accumulation)."""
        na = self._normalize(a)
        nb = self._normalize(b)
        if na == "unknown":
            return nb
        if nb == "unknown":
            return na
        if na == "both" or nb == "both":
            return "both"
        if na == nb:
            return na
        return "both"

    def negate(self, a: str) -> str:
        """Belnap logical negation."""
        na = self._normalize(a)
        if na == "true":
            return "false"
        if na == "false":
            return "true"
        return na

    def meet(self, a: str, b: str) -> str:
        """Truth-order conjunction (logical AND)."""
        na = self._normalize(a)
        nb = self._normalize(b)
        if na == "false" or nb == "false":
            return "false"
        if na == "true":
            return nb
        if nb == "true":
            return na
        if na == nb:
            return na
        return "false"

    def join(self, a: str, b: str) -> str:
        """Truth-order disjunction (logical OR)."""
        na = self._normalize(a)
        nb = self._normalize(b)
        if na == "true" or nb == "true":
            return "true"
        if na == "false":
            return nb
        if nb == "false":
            return na
        if na == nb:
            return na
        return "true"

    def aggregate(self, values: list[str]) -> TruthAssessment:
        """Aggregate a sequence of truth signals via information-order join."""
        acc = "unknown"
        for val in values:
            acc = self.combine(acc, val)
        return TruthAssessment(value=acc, algebra_id=self.algebra_id)


def downgrade_claim_to_plane(
    claim: IndexedClaim,
    target_plane_id: str,
    *,
    reason: str = "",
) -> IndexedClaim:
    """Return a new claim moved onto target_plane_id while preserving audit history."""
    cloned = IndexedClaim.from_dict(claim.to_dict())
    cloned.metadata["downgraded_from_plane"] = claim.plane_id
    if reason:
        cloned.metadata["downgrade_reason"] = reason
    cloned.plane_id = target_plane_id
    return cloned


def evaluate_claims_for_subject(
    claims: list[IndexedClaim | dict[str, Any]],
    *,
    subject_id: str,
    predicate: str,
    observer_id: str = "omniscient",
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    algebra: TruthAlgebraPort | None = None,
    redactions: list[RedactionMask | dict[str, Any]] | None = None,
    observer_class: str | None = None,
    revisions: list[Any] | None = None,
    allowed_revisions: Iterable[str] | None = None,
) -> EvaluatedState:
    """Evaluate indexed claims for (subject_id, predicate) respecting latency and redaction."""
    alg = algebra if algebra is not None else BelnapTruthAlgebra()
    receipt = EvaluationReceipt(status="verified")

    valid_revisions: set[str] | None = None
    if allowed_revisions is not None:
        valid_revisions = {str(r) for r in allowed_revisions}
        if revision_id is not None:
            valid_revisions.add(str(revision_id))
    elif revision_id is not None:
        norm_revs = (
            [r.to_dict() if hasattr(r, "to_dict") else dict(r) for r in revisions]
            if revisions is not None
            else None
        )
        valid_revisions = _resolve_revision_ancestors(
            revision_id,
            norm_revs,
            branch_id=branch_id,
        )

    # Check redaction masks targeting subject_id
    active_masks: list[RedactionMask] = []
    for raw_mask in redactions or []:
        mask = (
            raw_mask
            if isinstance(raw_mask, RedactionMask)
            else RedactionMask.from_dict(dict(raw_mask))
        )
        if mask.branch_id != branch_id:
            continue
        if valid_revisions is not None and mask.revision_id not in valid_revisions:
            continue
        if not is_active_at(mask.valid_from, mask.valid_to, t):
            continue
        if subject_id in mask.target_ids and mask.applies_to(observer_id, observer_class):
            active_masks.append(mask)

    negation_only_active = False
    if active_masks:
        norm_modes = [str(m.mode or "full_redact").strip().lower() for m in active_masks]
        receipt.elevate_status("approximate")
        if all(mode == "negation_only" for mode in norm_modes):
            negation_only_active = True
            receipt.details["redaction_mode"] = "negation_only"
            for m in active_masks:
                receipt.add_omission(f"redaction_mask:{m.mask_id}:{subject_id}:negation_only")
        else:
            for m in active_masks:
                receipt.add_omission(f"redaction_mask:{m.mask_id}:{subject_id}")
            return EvaluatedState(
                subject_id=subject_id,
                predicate=predicate,
                value=None,
                truth=TruthAssessment(value="unknown", algebra_id=alg.algebra_id),
                modality="actual",
                supporting_claim_ids=[],
                conflicting_claim_ids=[],
                receipt=receipt,
            )

    matched_literal: list[IndexedClaim] = []
    non_literal_count = 0
    delayed_count = 0
    redacted_positive_count = 0

    for raw_claim in claims:
        claim = (
            raw_claim
            if isinstance(raw_claim, IndexedClaim)
            else IndexedClaim.from_dict(dict(raw_claim))
        )
        if claim.subject_id != subject_id or claim.predicate != predicate:
            continue
        if claim.branch_id != branch_id:
            continue
        if valid_revisions is not None and claim.revision_id not in valid_revisions:
            continue
        if not is_active_at(claim.valid_from, claim.valid_to, t):
            continue
        if not claim.is_received_by(observer_id, t):
            delayed_count += 1
            continue
        if claim.claim_kind != "literal":
            non_literal_count += 1
            receipt.add_assumption(f"non_literal_claim_kept_separate:{claim.claim_id}:{claim.claim_kind}")
            continue
        if negation_only_active and not is_apophatic_negated_assertion(
            claim.predicate,
            claim.truth_value,
            claim.metadata,
        ):
            redacted_positive_count += 1
            continue
        matched_literal.append(claim)

    if redacted_positive_count:
        receipt.add_omission(f"positive_claims_redacted_by_negation_only:{redacted_positive_count}")
        receipt.details["redacted_positive_claim_count"] = redacted_positive_count

    if delayed_count:
        receipt.add_omission(f"claims_delayed_by_received_at:{delayed_count}")
        receipt.details["delayed_claim_count"] = delayed_count

    if not matched_literal:
        if non_literal_count:
            receipt.elevate_status("assumed_by_axiom")
        return EvaluatedState(
            subject_id=subject_id,
            predicate=predicate,
            value=None,
            truth=TruthAssessment(value="unknown", algebra_id=alg.algebra_id),
            modality="actual",
            supporting_claim_ids=[],
            conflicting_claim_ids=[],
            receipt=receipt,
        )

    # Aggregate truth values and detect conflicting literal value assertions
    truth_signals = [c.truth_value for c in matched_literal]
    assessment = alg.aggregate(truth_signals)

    affirmed = [c for c in matched_literal if str(c.truth_value).lower() in ("true", "both")]
    denied = [c for c in matched_literal if str(c.truth_value).lower() == "false"]
    distinct_affirmed_values: list[Any] = []
    distinct_reprs: set[str] = set()
    for c in affirmed:
        rep = repr(c.value)
        if rep not in distinct_reprs:
            distinct_reprs.add(rep)
            distinct_affirmed_values.append(c.value)

    supporting_ids = [c.claim_id for c in affirmed]
    conflicting_ids: list[str] = []

    if len(distinct_affirmed_values) > 1:
        assessment = TruthAssessment(value="both", algebra_id=alg.algebra_id)
        conflicting_ids = [c.claim_id for c in affirmed]
        receipt.details["conflicting_values"] = copy.deepcopy(distinct_affirmed_values)
    elif affirmed and denied:
        conflicting_ids = [c.claim_id for c in denied]

    # Resolve modality independently from truth value
    modalities = {c.modality for c in matched_literal}
    if assessment.value == "both" and "paraconsistent_both" in modalities:
        resolved_modality = "paraconsistent_both"
    elif len(modalities) == 1:
        resolved_modality = next(iter(modalities))
    elif "actual" in modalities:
        resolved_modality = "actual"
    else:
        resolved_modality = sorted(modalities)[0]

    # Pick representative value by highest reliability among affirmed claims
    chosen_value: Any = None
    if affirmed:
        best = max(affirmed, key=lambda c: c.reliability)
        chosen_value = copy.deepcopy(best.value)
    elif matched_literal:
        best = max(matched_literal, key=lambda c: c.reliability)
        chosen_value = copy.deepcopy(best.value)

    return EvaluatedState(
        subject_id=subject_id,
        predicate=predicate,
        value=chosen_value,
        truth=assessment,
        modality=resolved_modality,
        supporting_claim_ids=supporting_ids,
        conflicting_claim_ids=conflicting_ids,
        receipt=receipt,
    )
