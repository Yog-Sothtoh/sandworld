"""Four-axis epistemic slots: truth assessments, stances, indexed claims, and redactions."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any, Iterable

from world_sandbox.kernel.receipt import EvaluationReceipt


@dataclass
class TruthAssessment:
    """Evaluated truth value parameterized by an open TruthAlgebra identifier."""

    value: str = "unknown"
    algebra_id: str = "belnap4"
    confidence: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "value": self.value,
            "algebra_id": self.algebra_id,
            "confidence": self.confidence,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TruthAssessment:
        conf = data.get("confidence")
        return cls(
            value=str(data.get("value", "unknown")),
            algebra_id=str(data.get("algebra_id", "belnap4")),
            confidence=float(conf) if conf is not None else None,
        )


@dataclass
class EpistemicStance:
    """Observer-specific epistemic attitude separated from truth value and modality."""

    stance_id: str
    observer_id: str
    target_id: str
    stance: str = "believes"
    summary: str = ""
    at_time: float | None = None
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"

    def to_dict(self) -> dict[str, Any]:
        return {
            "stance_id": self.stance_id,
            "observer_id": self.observer_id,
            "target_id": self.target_id,
            "stance": self.stance,
            "summary": self.summary,
            "at_time": self.at_time,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> EpistemicStance:
        at_t = data.get("at_time")
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            stance_id=str(data.get("stance_id", "")),
            observer_id=str(data.get("observer_id", "")),
            target_id=str(data.get("target_id", "")),
            stance=str(data.get("stance", "believes")),
            summary=str(data.get("summary", "")),
            at_time=float(at_t) if at_t is not None else None,
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
        )


@dataclass
class IndexedClaim:
    """Source-attributed claim with separate modality, plane, and observer latency."""

    claim_id: str
    subject_id: str
    predicate: str
    value: Any
    source_id: str
    claim_kind: str = "literal"
    reliability: float = 1.0
    truth_value: str = "true"
    modality: str = "actual"
    plane_id: str = "objective"
    occurred_at: float | None = None
    received_at_by_observer: dict[str, float] = field(default_factory=dict)
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    metadata: dict[str, Any] = field(default_factory=dict)

    def is_received_by(self, observer_id: str, t: float | None) -> bool:
        """Check whether observer_id has received this claim by timestamp t."""
        if observer_id == "omniscient" or t is None:
            return True
        if observer_id in self.received_at_by_observer:
            return t >= float(self.received_at_by_observer[observer_id])
        if self.occurred_at is not None:
            return t >= float(self.occurred_at)
        return True

    def to_dict(self) -> dict[str, Any]:
        return {
            "claim_id": self.claim_id,
            "subject_id": self.subject_id,
            "predicate": self.predicate,
            "value": copy.deepcopy(self.value),
            "source_id": self.source_id,
            "claim_kind": self.claim_kind,
            "reliability": self.reliability,
            "truth_value": self.truth_value,
            "modality": self.modality,
            "plane_id": self.plane_id,
            "occurred_at": self.occurred_at,
            "received_at_by_observer": {
                str(k): float(v) for k, v in self.received_at_by_observer.items()
            },
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> IndexedClaim:
        oa = data.get("occurred_at")
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        raw_recv = data.get("received_at_by_observer") or {}
        return cls(
            claim_id=str(data.get("claim_id", "")),
            subject_id=str(data.get("subject_id", "")),
            predicate=str(data.get("predicate", "")),
            value=copy.deepcopy(data.get("value")),
            source_id=str(data.get("source_id", "")),
            claim_kind=str(data.get("claim_kind", "literal")),
            reliability=float(data.get("reliability", 1.0)),
            truth_value=str(data.get("truth_value", "true")),
            modality=str(data.get("modality", "actual")),
            plane_id=str(data.get("plane_id", "objective")),
            occurred_at=float(oa) if oa is not None else None,
            received_at_by_observer={str(k): float(v) for k, v in raw_recv.items()},
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class RedactionMask:
    """Projection-time redaction mask orthogonal to history revisions and branches."""

    mask_id: str
    target_ids: list[str] = field(default_factory=list)
    mode: str = "full_redact"
    observer_classes: list[str] = field(default_factory=list)
    exempt_observer_ids: list[str] = field(default_factory=list)
    author_audit_visible: bool = True
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    reason: str = ""

    def applies_to(self, observer_id: str, observer_class: str | None = None) -> bool:
        """Return True if this mask conceals targets from the specified observer."""
        if observer_id == "omniscient" and self.author_audit_visible:
            return False
        if observer_id in self.exempt_observer_ids:
            return False
        if self.observer_classes:
            return (observer_class in self.observer_classes) or (
                observer_id in self.observer_classes
            )
        return True

    def to_dict(self) -> dict[str, Any]:
        return {
            "mask_id": self.mask_id,
            "target_ids": list(self.target_ids),
            "mode": self.mode,
            "observer_classes": list(self.observer_classes),
            "exempt_observer_ids": list(self.exempt_observer_ids),
            "author_audit_visible": self.author_audit_visible,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "reason": self.reason,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RedactionMask:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            mask_id=str(data.get("mask_id", "")),
            target_ids=[str(x) for x in (data.get("target_ids") or [])],
            mode=str(data.get("mode", "full_redact")),
            observer_classes=[str(x) for x in (data.get("observer_classes") or [])],
            exempt_observer_ids=[str(x) for x in (data.get("exempt_observer_ids") or [])],
            author_audit_visible=bool(data.get("author_audit_visible", True)),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            reason=str(data.get("reason", "")),
        )


@dataclass
class EvaluatedState:
    """Aggregated epistemic evaluation synthesized from indexed claims."""

    subject_id: str
    predicate: str
    value: Any = None
    truth: TruthAssessment = field(default_factory=TruthAssessment)
    modality: str = "actual"
    supporting_claim_ids: list[str] = field(default_factory=list)
    conflicting_claim_ids: list[str] = field(default_factory=list)
    receipt: EvaluationReceipt = field(default_factory=EvaluationReceipt)

    def to_dict(self) -> dict[str, Any]:
        return {
            "subject_id": self.subject_id,
            "predicate": self.predicate,
            "value": copy.deepcopy(self.value),
            "truth": self.truth.to_dict(),
            "modality": self.modality,
            "supporting_claim_ids": list(self.supporting_claim_ids),
            "conflicting_claim_ids": list(self.conflicting_claim_ids),
            "receipt": self.receipt.to_dict(),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> EvaluatedState:
        raw_truth = data.get("truth")
        raw_receipt = data.get("receipt")
        return cls(
            subject_id=str(data.get("subject_id", "")),
            predicate=str(data.get("predicate", "")),
            value=copy.deepcopy(data.get("value")),
            truth=(
                raw_truth
                if isinstance(raw_truth, TruthAssessment)
                else TruthAssessment.from_dict(dict(raw_truth or {}))
            ),
            modality=str(data.get("modality", "actual")),
            supporting_claim_ids=[str(x) for x in (data.get("supporting_claim_ids") or [])],
            conflicting_claim_ids=[str(x) for x in (data.get("conflicting_claim_ids") or [])],
            receipt=(
                raw_receipt
                if isinstance(raw_receipt, EvaluationReceipt)
                else EvaluationReceipt.from_dict(dict(raw_receipt or {}))
            ),
        )


APOPHATIC_NEGATION_PREFIXES: tuple[str, ...] = (
    "not_",
    "non_",
    "is_not_",
    "without_",
    "beyond_",
    "un_",
    "非",
    "无",
    "不",
    "未",
)


def _resolve_revision_ancestors(
    revision_id: str | None,
    revisions: Iterable[dict[str, Any]] | None = None,
    *,
    branch_id: str | None = None,
) -> set[str]:
    """Resolve the full ancestor revision chain for `revision_id` along `parent_revision_id`.

    Always includes `revision_id` itself and `"rev_0"` as root fallback. Cycle-safe.
    """
    if revision_id is None:
        return set()
    target = str(revision_id)
    ancestors: set[str] = {target, "rev_0"}
    all_parents: dict[str, str] = {}
    branch_parents: dict[str, str] = {}
    for raw_r in revisions or []:
        if not isinstance(raw_r, dict):
            continue
        rid = raw_r.get("revision_id")
        parent = raw_r.get("parent_revision_id")
        if not rid or parent is None or not str(parent):
            continue
        rid_s, parent_s = str(rid), str(parent)
        all_parents[rid_s] = parent_s
        rb = raw_r.get("branch_id")
        if branch_id is None or rb is None or str(rb) in (branch_id, "*"):
            branch_parents[rid_s] = parent_s

    cur = target
    visited: set[str] = {cur}
    while True:
        nxt = branch_parents.get(cur) or all_parents.get(cur)
        if not nxt:
            break
        ancestors.add(nxt)
        if nxt in visited:
            break
        visited.add(nxt)
        cur = nxt
    return ancestors


def _matches_branch_rev(
    rec: dict[str, Any],
    *,
    branch_id: str | None = None,
    revision_id: str | None = None,
    allowed_revisions: set[str] | None = None,
) -> bool:
    """Check whether a record belongs to the target branch and revision ancestor chain."""
    if branch_id is not None:
        rb = rec.get("branch_id")
        if rb is not None and str(rb) not in (branch_id, "*"):
            return False
    if revision_id is not None:
        rr = rec.get("revision_id")
        if rr is not None:
            valid = allowed_revisions if allowed_revisions is not None else {str(revision_id), "rev_0"}
            if str(rr) not in valid:
                return False
    return True


_STRUCTURAL_EXEMPT_ATTR_KEYS: frozenset[str] = frozenset(
    {
        "apophatic_negation_prefixes",
        "apophatic_prefixes",
        "negation_prefixes",
        "quality_neutral_immutable",
        "ontological_mode",
        "predication_policy",
        "domain_id",
        "handle_id",
        "entity_type",
        "observer_class",
        "description",
        "summary",
        "notes",
        "note",
        "tags",
        "labels",
        "aliases",
        "metadata",
        "visual",
        "ui",
        "lens",
        "color_hint",
        "icon",
        "cardinality",
        "dimensions",
        "symbolic",
        "is_symbolic",
        "is_infinite",
    }
)


def is_apophatic_negated_assertion(
    predicate: str,
    truth_value: str = "true",
    metadata: dict[str, Any] | None = None,
    *,
    extra_prefixes: Iterable[str] | None = None,
) -> bool:
    """Return True when an assertion obeys negative/apophatic predication."""
    meta = metadata if isinstance(metadata, dict) else {}
    if str(truth_value).strip().lower() == "false":
        return True
    if bool(meta.get("negation")) or bool(meta.get("negated")) or bool(meta.get("apophatic")):
        return True
    if str(meta.get("polarity") or "").strip().lower() in ("negative", "negation"):
        return True
    pred_l = str(predicate or "").strip().lower()
    if not pred_l:
        return False
    if pred_l.startswith(APOPHATIC_NEGATION_PREFIXES):
        return True
    if extra_prefixes:
        norm_extra = tuple(
            str(p).strip().lower() for p in extra_prefixes if str(p or "").strip()
        )
        if norm_extra and pred_l.startswith(norm_extra):
            return True
    return False


def _extract_entity_negation_prefixes(ent: dict[str, Any]) -> tuple[str, ...]:
    """Collect optional policy-configured negation prefixes from an entity record."""
    out: list[str] = []
    attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
    meta = ent.get("metadata") if isinstance(ent.get("metadata"), dict) else {}
    for container in (ent, attrs, meta):
        for key in ("apophatic_negation_prefixes", "apophatic_prefixes", "negation_prefixes"):
            val = container.get(key)
            if isinstance(val, (list, tuple, set)):
                for item in val:
                    text = str(item or "").strip()
                    if text and text not in out:
                        out.append(text)
    return tuple(out)


def check_apophatic_predication(
    entities: list[dict[str, Any]],
    claims: list[dict[str, Any]],
    states: list[dict[str, Any]] | None = None,
    *,
    branch_id: str | None = None,
    revision_id: str | None = None,
    revisions: list[dict[str, Any]] | None = None,
    negation_prefixes: Iterable[str] | None = None,
) -> list[dict[str, Any]]:
    """Built-in Layer 0 guard enforcing `predication_policy == 'apophatic_only'` without plugins.

    Permits:
    - Non-literal claims (e.g. `metaphor`, `hypothesis`, `ambiguous_hypothesis`)
    - Negated literal claims (`truth_value == 'false'`, `metadata.negation/apophatic`, or negation prefixes)
    - Relations / emanations / grounding edges (handled outside literal claims/states)

    Flags:
    - `APOPHATIC_POSITIVE_ASSERTION`: positive literal claim asserted on an `apophatic_only` handle
    - `APOPHATIC_POSITIVE_STATE`: affirmative literal state value assigned to an `apophatic_only` handle
    """
    allowed_revisions = _resolve_revision_ancestors(
        revision_id,
        revisions,
        branch_id=branch_id,
    )
    global_extra_prefixes = tuple(
        str(p).strip() for p in (negation_prefixes or ()) if str(p or "").strip()
    )

    def _matches(rec: dict[str, Any]) -> bool:
        return _matches_branch_rev(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            allowed_revisions=allowed_revisions,
        )

    apophatic_ids: dict[str, str] = {}
    apophatic_entities: dict[str, dict[str, Any]] = {}
    entity_extra_prefixes: dict[str, tuple[str, ...]] = {}
    for ent in entities:
        if not isinstance(ent, dict) or not _matches(ent):
            continue
        eid = str(ent.get("entity_id") or ent.get("handle_id") or ent.get("id") or "")
        if not eid:
            continue
        if str(ent.get("predication_policy") or "normal") == "apophatic_only":
            apophatic_ids[eid] = str(ent.get("name") or eid)
            apophatic_entities[eid] = ent
            ent_prefixes = _extract_entity_negation_prefixes(ent)
            if global_extra_prefixes or ent_prefixes:
                entity_extra_prefixes[eid] = (*global_extra_prefixes, *ent_prefixes)

    if not apophatic_ids:
        return []

    violations: list[dict[str, Any]] = []
    for eid, ent in apophatic_entities.items():
        attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
        for ak, av in attrs.items():
            ak_s = str(ak or "").strip()
            if not ak_s or ak_s.startswith("_") or ak_s.lower() in _STRUCTURAL_EXEMPT_ATTR_KEYS:
                continue
            if av is None or av is False:
                continue
            if not is_apophatic_negated_assertion(
                ak_s,
                "true",
                None,
                extra_prefixes=entity_extra_prefixes.get(eid),
            ):
                violations.append(
                    {
                        "code": "APOPHATIC_POSITIVE_ATTR",
                        "severity": "error",
                        "message": (
                            f"Built-in apophatic guard: handle '{apophatic_ids[eid]}' ({eid}) has "
                            f"predication_policy='apophatic_only'; positive attribute '{ak_s}={av!r}' "
                            f"is forbidden (use negated keys or non-literal claims)."
                        ),
                        "entity_ids": [eid],
                        "rule_id": "builtin_apophatic_predication",
                        "receipt_status": "counterexample",
                    }
                )
    for raw_c in claims:
        if not isinstance(raw_c, dict) or not _matches(raw_c):
            continue
        subj = str(raw_c.get("subject_id") or "")
        if subj not in apophatic_ids:
            continue
        claim_kind = str(raw_c.get("claim_kind") or "literal").strip().lower()
        if claim_kind != "literal":
            continue
        pred = str(raw_c.get("predicate") or "")
        truth_val = str(raw_c.get("truth_value") or "true")
        meta = raw_c.get("metadata") if isinstance(raw_c.get("metadata"), dict) else {}
        if not is_apophatic_negated_assertion(
            pred,
            truth_val,
            meta,
            extra_prefixes=entity_extra_prefixes.get(subj),
        ):
            cid = str(raw_c.get("claim_id") or "")
            violations.append(
                {
                    "code": "APOPHATIC_POSITIVE_ASSERTION",
                    "severity": "error",
                    "message": (
                        f"Built-in apophatic guard: handle '{apophatic_ids[subj]}' ({subj}) has "
                        f"predication_policy='apophatic_only'; positive literal claim '{pred}' "
                        f"({cid}) is forbidden (use negation, metaphor claim_kind, or relations)."
                    ),
                    "entity_ids": [subj],
                    "rule_id": "builtin_apophatic_predication",
                    "receipt_status": "counterexample",
                }
            )

    for raw_s in states or []:
        if not isinstance(raw_s, dict) or not _matches(raw_s):
            continue
        eid = str(raw_s.get("entity_id") or "")
        if eid not in apophatic_ids:
            continue
        val = str(raw_s.get("value") or "")
        meta = raw_s.get("metadata") if isinstance(raw_s.get("metadata"), dict) else {}
        if not is_apophatic_negated_assertion(
            val,
            "true",
            meta,
            extra_prefixes=entity_extra_prefixes.get(eid),
        ):
            mid = str(raw_s.get("machine_id") or "state")
            violations.append(
                {
                    "code": "APOPHATIC_POSITIVE_STATE",
                    "severity": "error",
                    "message": (
                        f"Built-in apophatic guard: handle '{apophatic_ids[eid]}' ({eid}) has "
                        f"predication_policy='apophatic_only'; affirmative literal state "
                        f"'{mid}={val}' is forbidden."
                    ),
                    "entity_ids": [eid],
                    "rule_id": "builtin_apophatic_predication",
                    "receipt_status": "counterexample",
                }
            )

    return violations



_UNIVOCAL_EQUALITY_PREDICATES: frozenset[str] = frozenset(
    {
        "equals",
        "equal_to",
        "same_as",
        "identical_to",
        "equivalent_to",
        "univocal_equals",
        "direct_equals",
        "same_predicate_as",
        "==",
    }
)

_UNIVOCAL_RELATION_CONTRACTS: frozenset[str] = frozenset(
    {
        "equals",
        "equal_to",
        "same_as",
        "identical_to",
        "equivalent_to",
        "univocal_compare",
        "univocal_comparison",
        "univocal_equality",
        "direct_comparison",
        "boolean_aggregate",
        "boolean_aggregation",
    }
)


def _is_analogical_bridged(
    meta: dict[str, Any],
    *,
    claim_kind: str = "",
    contract_id: str = "",
    projection: str = "",
    explanatory_role: str = "",
) -> bool:
    """Return True when a claim or relation declares an explicit analogical bridge."""
    if claim_kind in ("analogical", "metaphor", "analogy", "proportional"):
        return True
    if meta.get("analogical_bridge"):
        return True
    if str(meta.get("comparison_mode") or "").strip().lower() in (
        "analogical",
        "proportional",
        "metaphorical",
    ):
        return True
    if str(meta.get("predication_bridge") or meta.get("bridge_mode") or "").strip().lower() in (
        "analogical",
        "proportional",
        "metaphorical",
    ):
        return True
    for token in (contract_id, projection, explanatory_role):
        if "analogical" in token or "analogy" in token:
            return True
    return False


def _collect_peer_entity_ids(meta: dict[str, Any], known_entities: set[str]) -> list[str]:
    """Extract referenced peer entity IDs from comparison/aggregation metadata fields."""
    peers: list[str] = []
    for key in (
        "compared_with",
        "target_id",
        "other_entity_id",
        "equals_entity_id",
        "compared_entities",
        "aggregated_entities",
        "entity_ids",
        "peer_ids",
    ):
        raw = meta.get(key)
        if isinstance(raw, str):
            s = raw.strip()
            if s in known_entities and s not in peers:
                peers.append(s)
        elif isinstance(raw, (list, tuple, set)):
            for item in raw:
                s = str(item or "").strip()
                if s in known_entities and s not in peers:
                    peers.append(s)
    return peers


def check_analogical_predication(
    entities: list[dict[str, Any]],
    claims: list[dict[str, Any]] | None = None,
    edges: list[dict[str, Any]] | None = None,
    *,
    branch_id: str | None = None,
    revision_id: str | None = None,
    revisions: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Built-in Layer 0 guard enforcing `predication_policy == 'analogical'` and `'univocal'`.

    Permits:
    - Explicit `predication_policy == 'univocal'` (and `'normal'`) comparisons/aggregations
      among non-analogical entities.
    - Claims/relations involving `'analogical'` entities that declare an explicit analogical
      bridge (`claim_kind='analogical'|'metaphor'`, `metadata.analogical_bridge=True`,
      `metadata.comparison_mode='analogical'`, or an analogical bridge contract).

    Flags (`code='ANALOGICAL_UNIVOCAL_COLLAPSE'` with `EvaluationReceipt(status='counterexample')`):
    - Unbridged univocal direct comparisons, boolean aggregations, or cross-tier equality
      assertions mixing an `'analogical'` entity with a non-`'analogical'` (`normal`/`univocal`)
      entity under the same attribute/predicate.
    """
    allowed_revisions = _resolve_revision_ancestors(
        revision_id,
        revisions,
        branch_id=branch_id,
    )

    def _matches(rec: dict[str, Any]) -> bool:
        return _matches_branch_rev(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            allowed_revisions=allowed_revisions,
        )

    entity_policy: dict[str, str] = {}
    entity_names: dict[str, str] = {}
    for ent in entities or []:
        if not isinstance(ent, dict) or not _matches(ent):
            continue
        eid = str(ent.get("entity_id") or ent.get("handle_id") or ent.get("id") or "")
        if not eid:
            continue
        policy = str(ent.get("predication_policy") or "normal").strip().lower()
        entity_policy[eid] = policy
        entity_names[eid] = str(ent.get("name") or eid)

    analogical_ids = {eid for eid, pol in entity_policy.items() if pol == "analogical"}
    if not analogical_ids:
        return []

    known_entities = set(entity_policy.keys())
    violations: list[dict[str, Any]] = []
    seen_violation_keys: set[tuple[str, str, tuple[str, ...]]] = set()

    def _emit_violation(
        *,
        source_kind: str,
        ref_id: str,
        predicate: str,
        involved: list[str],
        reason: str,
    ) -> None:
        involved_sorted = sorted(set(involved))
        dedupe_key = (source_kind, ref_id or predicate, tuple(involved_sorted))
        if dedupe_key in seen_violation_keys:
            return
        seen_violation_keys.add(dedupe_key)
        analog_ents = [e for e in involved_sorted if e in analogical_ids]
        non_analog_ents = [e for e in involved_sorted if e not in analogical_ids]
        names_str = ", ".join(
            f"'{entity_names.get(e, e)}' ({e}, policy={entity_policy.get(e, 'normal')})"
            for e in involved_sorted
        )
        receipt = EvaluationReceipt(
            status="counterexample",
            assumptions=["predication_policy:analogical_forbids_unbridged_univocal_collapse"],
            witness=[
                {
                    "source_kind": source_kind,
                    "ref_id": ref_id,
                    "predicate": predicate,
                    "analogical_entity_ids": analog_ents,
                    "non_analogical_entity_ids": non_analog_ents,
                    "reason": reason,
                }
            ],
            details={
                "code": "ANALOGICAL_UNIVOCAL_COLLAPSE",
                "source_kind": source_kind,
                "ref_id": ref_id,
                "predicate": predicate,
                "reason": reason,
            },
        )
        violations.append(
            {
                "code": "ANALOGICAL_UNIVOCAL_COLLAPSE",
                "severity": "error",
                "message": (
                    f"Built-in analogical predication guard: {reason} across {names_str} "
                    f"under predicate '{predicate}' ({source_kind} '{ref_id}') without an "
                    f"explicit analogical bridge."
                ),
                "entity_ids": involved_sorted,
                "rule_id": "builtin_analogical_predication",
                "receipt_status": "counterexample",
                "receipt": receipt.to_dict(),
            }
        )

    # Track grouped aggregation/comparison claims across entities sharing (predicate, group_key)
    grouped_claims: dict[tuple[str, str], list[tuple[str, str]]] = {}

    for raw_c in claims or []:
        if not isinstance(raw_c, dict) or not _matches(raw_c):
            continue
        claim_kind = str(raw_c.get("claim_kind") or "literal").strip().lower()
        meta = raw_c.get("metadata") if isinstance(raw_c.get("metadata"), dict) else {}
        if _is_analogical_bridged(meta, claim_kind=claim_kind):
            continue
        if claim_kind != "literal":
            continue

        cid = str(raw_c.get("claim_id") or "")
        subj = str(raw_c.get("subject_id") or "")
        pred = str(raw_c.get("predicate") or "")
        pred_l = pred.strip().lower()
        comp_mode = str(meta.get("comparison_mode") or "").strip().lower()
        raw_bool_agg = meta.get("boolean_aggregation")
        agg_mode = str(meta.get("aggregation_mode") or "").strip().lower()
        is_bool_agg = (
            raw_bool_agg is True
            or (isinstance(raw_bool_agg, str) and raw_bool_agg.strip().lower() not in ("", "false", "none", "analogical"))
            or agg_mode in ("boolean", "univocal", "and", "or", "all", "any", "direct")
        )
        assertion_kind = str(meta.get("assertion_kind") or "").strip().lower()

        peers = _collect_peer_entity_ids(meta, known_entities)
        val = raw_c.get("value")
        is_eq_pred = (
            pred_l in _UNIVOCAL_EQUALITY_PREDICATES
            or pred_l.startswith(("same_", "equal_", "identical_"))
            or assertion_kind in ("equality", "direct_comparison", "boolean_aggregation")
        )
        if isinstance(val, str) and val.strip() in known_entities:
            val_eid = val.strip()
            if (is_eq_pred or comp_mode == "univocal" or is_bool_agg) and val_eid not in peers:
                peers.append(val_eid)

        involved = [e for e in [subj, *peers] if e in known_entities]
        has_analog = any(e in analogical_ids for e in involved)
        has_non_analog = any(e not in analogical_ids for e in involved)

        if has_analog and (comp_mode == "univocal" or is_bool_agg):
            if has_non_analog or comp_mode == "univocal":
                reason = (
                    "univocal direct comparison"
                    if comp_mode == "univocal"
                    else "univocal boolean aggregation"
                )
                _emit_violation(
                    source_kind="claim",
                    ref_id=cid,
                    predicate=pred,
                    involved=involved,
                    reason=reason,
                )
                continue

        if has_analog and has_non_analog and is_eq_pred:
            _emit_violation(
                source_kind="claim",
                ref_id=cid,
                predicate=pred,
                involved=involved,
                reason="unbridged cross-tier equality assertion",
            )
            continue

        # Record explicit aggregation_group / comparison_group for cross-claim check
        group_key = str(meta.get("aggregation_group") or meta.get("comparison_group") or "").strip()
        if group_key and subj in known_entities and pred:
            grouped_claims.setdefault((pred, group_key), []).append((subj, cid))

    for (pred, group_key), members in sorted(grouped_claims.items()):
        involved = [m[0] for m in members]
        if any(e in analogical_ids for e in involved) and any(e not in analogical_ids for e in involved):
            _emit_violation(
                source_kind="claim_group",
                ref_id=group_key,
                predicate=pred,
                involved=involved,
                reason="unbridged cross-tier predicate aggregation",
            )

    for raw_ed in edges or []:
        if not isinstance(raw_ed, dict) or not _matches(raw_ed):
            continue
        src = str(raw_ed.get("source_id") or raw_ed.get("source") or "")
        tgt = str(raw_ed.get("target_id") or raw_ed.get("target") or "")
        if src not in known_entities or tgt not in known_entities:
            continue
        if (src in analogical_ids) == (tgt in analogical_ids):
            continue

        meta = raw_ed.get("metadata") if isinstance(raw_ed.get("metadata"), dict) else {}
        cid = str(raw_ed.get("contract_id") or "").strip().lower()
        proj = str(raw_ed.get("projection") or "").strip().lower()
        role = str(raw_ed.get("explanatory_role") or "").strip().lower()
        if _is_analogical_bridged(
            meta,
            contract_id=cid,
            projection=proj,
            explanatory_role=role,
        ):
            continue

        comp_mode = str(meta.get("comparison_mode") or "").strip().lower()
        raw_bool_agg = meta.get("boolean_aggregation")
        agg_mode = str(meta.get("aggregation_mode") or "").strip().lower()
        is_bool_agg = (
            raw_bool_agg is True
            or (isinstance(raw_bool_agg, str) and raw_bool_agg.strip().lower() not in ("", "false", "none", "analogical"))
            or agg_mode in ("boolean", "univocal", "and", "or", "all", "any", "direct")
        )
        is_univocal_rel = (
            comp_mode == "univocal"
            or is_bool_agg
            or cid in _UNIVOCAL_RELATION_CONTRACTS
            or proj in ("univocal_comparison", "direct_comparison", "equality")
            or role in ("univocal_comparison", "univocal_equality", "boolean_aggregation")
        )
        if is_univocal_rel:
            ed_id = str(raw_ed.get("edge_id") or "")
            pred_label = str(meta.get("predicate") or cid or proj or "relation")
            reason = (
                "univocal relation comparison"
                if comp_mode == "univocal"
                else ("univocal boolean aggregation relation" if is_bool_agg else "unbridged cross-tier equality relation")
            )
            _emit_violation(
                source_kind="relation",
                ref_id=ed_id,
                predicate=pred_label,
                involved=[src, tgt],
                reason=reason,
            )

    return violations


def check_builtin_semantic_invariants(
    snapshot: dict[str, Any],
    *,
    branch_id: str | None = None,
    revision_id: str | None = None,
) -> list[dict[str, Any]]:
    """Built-in Layer 0 core semantic checks active out-of-the-box without plugins.

    Covers common universal narrative & metaphysical mechanics:
    1. `apophatic_only` predication guard (`error`: forbids positive literal claims/states).
    2. Quality-neutral receptacle immutability (`error`: forbids mutating `receptacle_neutral`
       or targets of `mutates_target_qualities=False` contracts with persistent states).
    3. Emanation & sustaining-grounding continuity (`warning`: flags when an emanation/grounding
       source ceases in-world existence while active emanations remain ungrounded; destroying a
       downstream emanation NEVER harms its source).
    4. `RedactionMask` leak audit (`warning`: non-exempt observer asserting literal claims on a
       redacted target).
    5. `WorldRevision` parent-chain integrity (`warning`: orphan parent revision reference).
    6. Unobserved modal collapse (`warning`: `potential`/`superposed` claim overwritten as `actual`
       on same `(subject_id, predicate)` without any `ObservationReadEvent`; never flags
       `paraconsistent_both`).
    """
    entities = [e for e in (snapshot.get("entities") or []) if isinstance(e, dict)]
    claims = [c for c in (snapshot.get("claims") or []) if isinstance(c, dict)]
    states = [s for s in (snapshot.get("states") or []) if isinstance(s, dict)]
    edges = [ed for ed in (snapshot.get("edges") or []) if isinstance(ed, dict)]
    redactions = [m for m in (snapshot.get("redactions") or []) if isinstance(m, dict)]
    revisions = [r for r in (snapshot.get("revisions") or []) if isinstance(r, dict)]
    read_events = [re for re in (snapshot.get("read_events") or []) if isinstance(re, dict)]

    allowed_revisions = _resolve_revision_ancestors(
        revision_id,
        revisions,
        branch_id=branch_id,
    )

    def _matches(rec: dict[str, Any]) -> bool:
        return _matches_branch_rev(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            allowed_revisions=allowed_revisions,
        )

    policy_cfg = snapshot.get("policy") if isinstance(snapshot.get("policy"), dict) else {}
    snap_prefixes = (
        snapshot.get("apophatic_negation_prefixes")
        or policy_cfg.get("apophatic_negation_prefixes")
        or policy_cfg.get("negation_prefixes")
    )

    # 1. Built-in apophatic_only guard
    diags = check_apophatic_predication(
        entities,
        claims,
        states,
        branch_id=branch_id,
        revision_id=revision_id,
        revisions=revisions,
        negation_prefixes=snap_prefixes,
    )

    # 1b. Built-in analogical / univocal predication guard
    diags.extend(
        check_analogical_predication(
            entities,
            claims,
            edges,
            branch_id=branch_id,
            revision_id=revision_id,
            revisions=revisions,
        )
    )

    entities_by_id: dict[str, dict[str, Any]] = {}
    for ent in entities:
        if not _matches(ent):
            continue
        eid = str(ent.get("entity_id") or ent.get("handle_id") or ent.get("id") or "")
        if eid:
            entities_by_id[eid] = ent

    # Build RelationContract lookup (explicit + registry defaults)
    contracts: dict[str, dict[str, Any]] = {}
    for cid, rc in ((snapshot.get("registries") or {}).get("relation_contracts") or {}).items():
        if isinstance(rc, dict):
            contracts[str(cid)] = rc
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            contracts[str(rc["contract_id"])] = rc

    # 2. Quality-neutral / immutable receptacle guard
    immutable_targets: set[str] = set()
    for eid, ent in entities_by_id.items():
        if str(ent.get("ontological_mode") or "") == "receptacle_neutral":
            immutable_targets.add(eid)
        attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
        if attrs.get("quality_neutral_immutable") is True:
            immutable_targets.add(eid)
    for ed in edges:
        if not _matches(ed):
            continue
        cid = str(ed.get("contract_id") or "")
        rc = contracts.get(cid)
        if rc and rc.get("mutates_target_qualities") is False:
            tid = str(ed.get("target_id") or "")
            if tid:
                immutable_targets.add(tid)

    for eid in sorted(immutable_targets):
        ent = entities_by_id.get(eid) or {}
        if str(ent.get("predication_policy") or "normal") == "apophatic_only":
            continue  # already flagged by apophatic guard
        attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
        ent_prefixes = _extract_entity_negation_prefixes(ent)
        combined_prefixes = tuple(
            str(p).strip() for p in (*(snap_prefixes or ()), *ent_prefixes) if str(p or "").strip()
        )
        for ak, av in attrs.items():
            ak_s = str(ak or "").strip()
            if not ak_s or ak_s.startswith("_") or ak_s.lower() in _STRUCTURAL_EXEMPT_ATTR_KEYS:
                continue
            if av is None or av is False:
                continue
            if is_apophatic_negated_assertion(ak_s, "true", None, extra_prefixes=combined_prefixes):
                continue
            diags.append(
                {
                    "code": "IMMUTABLE_RECEPTACLE_MUTATION",
                    "severity": "error",
                    "message": (
                        f"Built-in receptacle guard: handle '{ent.get('name', eid)}' ({eid}) is "
                        f"quality-neutral/immutable; persistent qualitative attribute '{ak_s}={av!r}' is forbidden."
                    ),
                    "entity_ids": [eid],
                    "rule_id": "builtin_receptacle_immutability",
                    "receipt_status": "counterexample",
                }
            )

    for st in states:
        if not _matches(st):
            continue
        eid = str(st.get("entity_id") or "")
        if eid in immutable_targets:
            ent = entities_by_id.get(eid) or {}
            if str(ent.get("predication_policy") or "normal") == "apophatic_only":
                continue  # already flagged by apophatic guard
            mid = str(st.get("machine_id") or "state")
            val = str(st.get("value") or "")
            diags.append(
                {
                    "code": "IMMUTABLE_RECEPTACLE_MUTATION",
                    "severity": "error",
                    "message": (
                        f"Built-in receptacle guard: handle '{ent.get('name', eid)}' ({eid}) is "
                        f"quality-neutral/immutable; persistent state '{mid}={val}' is forbidden."
                    ),
                    "entity_ids": [eid],
                    "rule_id": "builtin_receptacle_immutability",
                    "receipt_status": "counterexample",
                }
            )

    # 3. Emanation & sustaining-grounding continuity (non-depleting source; source loss ripples downstream)
    contracts_lower = {k.lower(): v for k, v in contracts.items()}
    for ed in edges:
        if not _matches(ed):
            continue
        proj = str(ed.get("projection") or "").strip().lower()
        role = str(ed.get("explanatory_role") or "").strip().lower()
        raw_cid = str(ed.get("contract_id") or "")
        cid = raw_cid.strip().lower()
        rc = contracts.get(raw_cid) or contracts_lower.get(cid) or {}
        rc_sep = str(rc.get("separability") or "").strip().lower()
        rc_traits = {str(t).strip().lower() for t in (rc.get("traits") or [])}
        is_emanation = (
            proj in ("emanation", "grounding", "participates_in")
            or role in ("emanation", "atemporal_grounding", "sustaining_grounding")
            or cid in ("emanation", "grounding", "participates_in")
            or rc_sep == "source_independent_target_dependent"
            or bool(
                rc_traits
                & {
                    "sustaining_dependency",
                    "requires_active_source",
                    "sustaining_grounding",
                    "archetype_instantiation",
                }
            )
        )
        if not is_emanation:
            continue
        ed_meta = ed.get("metadata") if isinstance(ed.get("metadata"), dict) else {}
        roles_spec = rc.get("roles") if isinstance(rc.get("roles"), dict) else {}
        if ed_meta.get("direction") == "dependent_to_source" or roles_spec.get("direction") == "dependent_to_source":
            src_id = str(ed.get("target_id") or "")
            tgt_id = str(ed.get("source_id") or "")
        else:
            src_id = str(ed.get("source_id") or "")
            tgt_id = str(ed.get("target_id") or "")
        src_ent = entities_by_id.get(src_id)
        tgt_ent = entities_by_id.get(tgt_id)
        if not src_ent or not tgt_ent:
            continue
        if (
            src_ent.get("in_world_exists") is False
            and str(src_ent.get("ontological_mode") or "").strip().lower() != "non_existent_active"
            and tgt_ent.get("in_world_exists", True) is True
        ):
            diags.append(
                {
                    "code": "EMANATION_SOURCE_LOST",
                    "severity": "warning",
                    "message": (
                        f"Built-in emanation/grounding check: sustaining source '{src_ent.get('name', src_id)}' "
                        f"({src_id}) is non-existent in-world while dependent '{tgt_ent.get('name', tgt_id)}' "
                        f"({tgt_id}) remains active."
                    ),
                    "entity_ids": [src_id, tgt_id],
                    "rule_id": "builtin_emanation_grounding",
                    "receipt_status": "schematic",
                }
            )

    # 4. Built-in RedactionMask leak audit
    active_masks = [RedactionMask.from_dict(m) for m in redactions if _matches(m)]
    if active_masks:
        for raw_c in claims:
            if not _matches(raw_c):
                continue
            if str(raw_c.get("claim_kind") or "literal").lower() != "literal":
                continue
            src = str(raw_c.get("source_id") or "")
            subj = str(raw_c.get("subject_id") or "")
            if not src or not subj or src in ("omniscient", "author", "system"):
                continue
            src_ent = entities_by_id.get(src) or {}
            src_cls = src_ent.get("observer_class") or src_ent.get("entity_type")
            pred = str(raw_c.get("predicate") or "")
            truth_val = str(raw_c.get("truth_value") or "true")
            c_meta = raw_c.get("metadata") if isinstance(raw_c.get("metadata"), dict) else {}
            is_negated = is_apophatic_negated_assertion(pred, truth_val, c_meta)
            for mask in active_masks:
                if subj in mask.target_ids and mask.applies_to(src, src_cls):
                    if str(mask.mode or "full_redact").strip().lower() == "negation_only" and is_negated:
                        continue
                    diags.append(
                        {
                            "code": "REDACTION_LEAK",
                            "severity": "warning",
                            "message": (
                                f"Built-in redaction audit: non-exempt observer '{src}' asserted literal "
                                f"claim on redacted target '{subj}' (mask '{mask.mask_id}')."
                            ),
                            "entity_ids": [src, subj],
                            "rule_id": "builtin_redaction_audit",
                            "receipt_status": "schematic",
                        }
                    )
                    break

    # 5. Built-in WorldRevision parent-chain integrity
    known_revs = {"rev_0"} | {
        str(r.get("revision_id"))
        for r in revisions
        if r.get("revision_id") and (branch_id is None or str(r.get("branch_id") or "main") in (branch_id, "*"))
    }
    for r in revisions:
        if branch_id is not None and str(r.get("branch_id") or "main") not in (branch_id, "*"):
            continue
        parent = r.get("parent_revision_id")
        rid = str(r.get("revision_id") or "")
        if parent and str(parent) not in known_revs:
            diags.append(
                {
                    "code": "ORPHAN_WORLD_REVISION",
                    "severity": "warning",
                    "message": (
                        f"Built-in revision audit: revision '{rid}' references unknown parent "
                        f"revision '{parent}'."
                    ),
                    "entity_ids": [rid],
                    "rule_id": "builtin_revision_integrity",
                    "receipt_status": "schematic",
                }
            )

    # 6. Built-in unobserved modal collapse check (never flags paraconsistent_both)
    observed_targets = {
        str(re.get("target_id") or "")
        for re in read_events
        if _matches(re) and re.get("target_id")
    }
    modal_by_key: dict[tuple[str, str], set[str]] = {}
    for raw_c in claims:
        if not _matches(raw_c):
            continue
        subj = str(raw_c.get("subject_id") or "")
        pred = str(raw_c.get("predicate") or "")
        mod = str(raw_c.get("modality") or "actual").lower()
        if subj and pred:
            modal_by_key.setdefault((subj, pred), set()).add(mod)
    for (subj, pred), mods in sorted(modal_by_key.items()):
        if "paraconsistent_both" in mods:
            continue
        if ("potential" in mods or "superposed" in mods) and "actual" in mods and subj not in observed_targets:
            diags.append(
                {
                    "code": "UNOBSERVED_MODAL_COLLAPSE",
                    "severity": "warning",
                    "message": (
                        f"Built-in modal audit: '{subj}.{pred}' has both uncollapsed (potential/superposed) "
                        f"and actual claims without a recorded ObservationReadEvent."
                    ),
                    "entity_ids": [subj],
                    "rule_id": "builtin_modal_collapse",
                    "receipt_status": "schematic",
                }
            )

    return diags


def collapse_modal_claims(
    claims: Iterable[IndexedClaim | dict[str, Any]],
    *,
    chosen_claim_id: str,
    observer_id: str = "omniscient",
    at_time: float | None = None,
) -> dict[str, Any]:
    """Collapse a superposed modal claim to 'actual' and retire exclusive siblings to 'counterfactual'.

    Guarantees:
      - Pure & non-mutating: returns deep-copied updated claim dicts.
      - NEVER collapses claims with modality == 'paraconsistent_both'.
      - Retires only mutually exclusive sibling superposed claims sharing (subject_id, predicate)
        with a different value.
    """
    target_id = str(chosen_claim_id)
    updated_claims: list[dict[str, Any]] = []
    for raw_c in claims or []:
        if isinstance(raw_c, IndexedClaim):
            updated_claims.append(raw_c.to_dict())
        elif isinstance(raw_c, dict):
            updated_claims.append(copy.deepcopy(raw_c))

    chosen_idx: int | None = None
    for idx, cl in enumerate(updated_claims):
        if str(cl.get("claim_id") or "") == target_id:
            chosen_idx = idx
            break

    if chosen_idx is None:
        receipt = EvaluationReceipt(
            status="counterexample",
            details={
                "reason": "chosen_claim_not_found",
                "chosen_claim_id": target_id,
                "observer_id": observer_id,
                "at_time": at_time,
            },
        )
        return {
            "updated_claims": updated_claims,
            "chosen_claim_id": target_id,
            "subject_id": None,
            "predicate": None,
            "observer_id": observer_id,
            "at_time": at_time,
            "collapsed_to_actual": [],
            "retired_to_counterfactual": [],
            "preserved_paraconsistent": [],
            "receipt": receipt.to_dict(),
        }

    chosen = updated_claims[chosen_idx]
    chosen_mod = str(chosen.get("modality") or "actual").strip().lower()
    subj = str(chosen.get("subject_id") or "")
    pred = str(chosen.get("predicate") or "")
    chosen_val = chosen.get("value")
    chosen_branch = str(chosen.get("branch_id") or "main")

    if chosen_mod == "paraconsistent_both":
        receipt = EvaluationReceipt(
            status="counterexample",
            assumptions=["paraconsistent_both_immune_to_collapse"],
            details={
                "reason": "cannot_collapse_paraconsistent_both",
                "chosen_claim_id": target_id,
                "subject_id": subj,
                "predicate": pred,
            },
        )
        return {
            "updated_claims": updated_claims,
            "chosen_claim_id": target_id,
            "subject_id": subj,
            "predicate": pred,
            "observer_id": observer_id,
            "at_time": at_time,
            "collapsed_to_actual": [],
            "retired_to_counterfactual": [],
            "preserved_paraconsistent": [target_id],
            "receipt": receipt.to_dict(),
        }

    collapsed_to_actual: list[str] = []
    retired_to_counterfactual: list[str] = []
    preserved_paraconsistent: list[str] = []
    assumptions: list[str] = []

    # Collapse chosen claim to actual
    chosen["modality"] = "actual"
    chosen["collapsed_by"] = observer_id
    chosen["collapsed_at"] = at_time
    chosen_meta = dict(chosen.get("metadata") or {}) if isinstance(chosen.get("metadata"), dict) else {}
    chosen_meta["collapsed_by"] = observer_id
    chosen_meta["collapsed_at"] = at_time
    chosen_meta["previous_modality"] = chosen_mod
    chosen["metadata"] = chosen_meta
    collapsed_to_actual.append(target_id)

    # Retire mutually exclusive sibling superposed claims (never paraconsistent_both)
    for idx, cl in enumerate(updated_claims):
        if idx == chosen_idx:
            continue
        if str(cl.get("subject_id") or "") != subj or str(cl.get("predicate") or "") != pred:
            continue
        cl_branch = str(cl.get("branch_id") or "main")
        if cl_branch != chosen_branch:
            continue

        sib_id = str(cl.get("claim_id") or "")
        sib_mod = str(cl.get("modality") or "actual").strip().lower()

        if sib_mod == "paraconsistent_both":
            preserved_paraconsistent.append(sib_id)
            assumptions.append(f"preserved_paraconsistent_claim:{sib_id}")
            continue

        if sib_mod in ("superposed", "potential") and cl.get("value") != chosen_val:
            cl["modality"] = "counterfactual"
            cl["collapsed_by"] = observer_id
            cl["collapsed_at"] = at_time
            cl["superseded_by_claim_id"] = target_id
            sib_meta = dict(cl.get("metadata") or {}) if isinstance(cl.get("metadata"), dict) else {}
            sib_meta["collapsed_by"] = observer_id
            sib_meta["collapsed_at"] = at_time
            sib_meta["superseded_by_claim_id"] = target_id
            sib_meta["previous_modality"] = sib_mod
            cl["metadata"] = sib_meta
            retired_to_counterfactual.append(sib_id)

    receipt = EvaluationReceipt(
        status="verified",
        assumptions=assumptions,
        details={
            "chosen_claim_id": target_id,
            "subject_id": subj,
            "predicate": pred,
            "observer_id": observer_id,
            "at_time": at_time,
            "collapsed_count": len(collapsed_to_actual),
            "retired_count": len(retired_to_counterfactual),
            "preserved_paraconsistent_count": len(preserved_paraconsistent),
        },
    )
    return {
        "updated_claims": updated_claims,
        "chosen_claim_id": target_id,
        "subject_id": subj,
        "predicate": pred,
        "observer_id": observer_id,
        "at_time": at_time,
        "collapsed_to_actual": collapsed_to_actual,
        "retired_to_counterfactual": retired_to_counterfactual,
        "preserved_paraconsistent": preserved_paraconsistent,
        "receipt": receipt.to_dict(),
    }


@dataclass
class EpistemicFrameGate:
    """Gate controlling whether an observer can resolve a non-physical or atemporal region."""

    required_observer_classes: list[str] = field(default_factory=list)
    required_capabilities: list[str] = field(default_factory=list)
    required_stances: list[str] = field(default_factory=list)
    required_w_range: list[float] | None = None
    fallback_mode: str = "schematic_mirage"  # "unresolved_opaque" | "schematic_mirage"

    def to_dict(self) -> dict[str, Any]:
        return {
            "required_observer_classes": list(self.required_observer_classes),
            "required_capabilities": list(self.required_capabilities),
            "required_stances": list(self.required_stances),
            "required_w_range": list(self.required_w_range) if self.required_w_range is not None else None,
            "fallback_mode": self.fallback_mode,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> EpistemicFrameGate:
        wr = data.get("required_w_range")
        return cls(
            required_observer_classes=[str(x) for x in (data.get("required_observer_classes") or [])],
            required_capabilities=[str(x) for x in (data.get("required_capabilities") or [])],
            required_stances=[str(x) for x in (data.get("required_stances") or [])],
            required_w_range=[float(wr[0]), float(wr[1])] if isinstance(wr, (list, tuple)) and len(wr) >= 2 else None,
            fallback_mode=str(data.get("fallback_mode", "schematic_mirage")),
        )


def evaluate_epistemic_frame_access(
    gate_spec: EpistemicFrameGate | dict[str, Any] | None,
    *,
    observer_id: str | None = None,
    observer_class: str | None = None,
    capabilities: Iterable[str] | None = None,
    stances: Iterable[str] | None = None,
    w_phase: float | None = None,
    exemption_proofs: Iterable[str] | None = None,
) -> dict[str, Any]:
    """Evaluate whether an observer satisfies an EpistemicFrameGate."""
    if gate_spec is None:
        return {"resolvability": "frame_resolved", "allowed": True, "fallback_mode": None, "reasons": []}
    gate = gate_spec if isinstance(gate_spec, EpistemicFrameGate) else EpistemicFrameGate.from_dict(dict(gate_spec))

    if observer_id == "omniscient":
        return {"resolvability": "frame_resolved", "allowed": True, "fallback_mode": None, "reasons": ["omniscient"]}
    proofs = {str(x).strip().lower() for x in (exemption_proofs or []) if str(x).strip()}
    if proofs & {"frame_exempt", "atemporal_entity", "ruling_override", "prisoner_exempt"}:
        return {"resolvability": "frame_resolved", "allowed": True, "fallback_mode": None, "reasons": ["exemption_proof"]}

    obs_caps = {str(x).strip().lower() for x in (capabilities or []) if str(x).strip()}
    obs_stances = {str(x).strip().lower() for x in (stances or []) if str(x).strip()}
    obs_cls = str(observer_class or "").strip().lower()

    matched_any = False
    reasons: list[str] = []

    if gate.required_observer_classes:
        req_cls = {c.strip().lower() for c in gate.required_observer_classes}
        if obs_cls and obs_cls in req_cls:
            matched_any = True
            reasons.append(f"observer_class:{obs_cls}")
    if gate.required_capabilities:
        req_caps = {c.strip().lower() for c in gate.required_capabilities}
        if obs_caps & req_caps:
            matched_any = True
            reasons.append("capability_match")
    if gate.required_stances:
        req_st = {s.strip().lower() for s in gate.required_stances}
        if obs_stances & req_st:
            matched_any = True
            reasons.append("stance_match")
    if gate.required_w_range is not None and w_phase is not None:
        lo, hi = min(gate.required_w_range[0], gate.required_w_range[1]), max(gate.required_w_range[0], gate.required_w_range[1])
        if lo <= float(w_phase) <= hi:
            matched_any = True
            reasons.append("w_phase_aligned")

    has_constraints = bool(
        gate.required_observer_classes
        or gate.required_capabilities
        or gate.required_stances
        or gate.required_w_range is not None
    )
    allowed = matched_any or (not has_constraints)
    return {
        "resolvability": "frame_resolved" if allowed else "frame_locked",
        "allowed": allowed,
        "fallback_mode": None if allowed else gate.fallback_mode,
        "reasons": reasons if allowed else ["frame_gate_unsatisfied"],
    }
