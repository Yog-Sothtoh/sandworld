"""Generalized temporal regimes, order structures, branches, revisions, and events."""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass, field
from typing import Any, Sequence

from world_sandbox.kernel.receipt import EvaluationReceipt


def is_active_at(
    valid_from: float | None,
    valid_to: float | None,
    t: float | None,
    *,
    inclusive_end: bool = False,
) -> bool:
    """Check whether a bi-temporal validity interval is active at timestamp t."""
    if t is None:
        return True
    if valid_from is not None and valid_to is not None and valid_from == valid_to:
        return abs(t - valid_from) <= 1e-12
    if valid_from is not None and t < valid_from:
        return False
    if valid_to is not None:
        if inclusive_end:
            if t > valid_to:
                return False
        else:
            if t >= valid_to:
                return False
    return True


@dataclass
class TemporalRegime:
    """Per-domain temporal evolution regime."""

    domain_id: str
    regime: str = "linear"
    time_dilation_rate: float = 1.0
    coupling_rule: dict[str, Any] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "domain_id": self.domain_id,
            "regime": self.regime,
            "time_dilation_rate": self.time_dilation_rate,
            "coupling_rule": copy.deepcopy(self.coupling_rule),
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TemporalRegime:
        return cls(
            domain_id=str(data.get("domain_id", "default")),
            regime=str(data.get("regime", "linear")),
            time_dilation_rate=float(data.get("time_dilation_rate", 1.0)),
            coupling_rule=copy.deepcopy(dict(data.get("coupling_rule") or {})),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class OrderStructure:
    """Open narrative or causal ordering supporting discrete items or dense intervals."""

    order_id: str
    kind: str = "discrete"
    items: list[dict[str, Any]] = field(default_factory=list)
    dense_rule: dict[str, Any] = field(default_factory=dict)

    def sample_window(
        self,
        start: float = 0.0,
        end: float = 10.0,
        samples: int = 16,
    ) -> tuple[list[dict[str, Any]], EvaluationReceipt]:
        """Sample discrete items or dense order intervals within [start, end]."""
        lo, hi = (float(start), float(end)) if start <= end else (float(end), float(start))
        if self.kind == "dense_interval":
            count = max(2, min(int(samples), 1024))
            step = (hi - lo) / float(count - 1) if count > 1 else 0.0
            label_prefix = str(self.dense_rule.get("label_prefix") or self.order_id)
            out: list[dict[str, Any]] = []
            for idx in range(count):
                key = lo + step * idx
                out.append(
                    {
                        "id": f"{self.order_id}:sample:{idx}",
                        "order_key": round(key, 6),
                        "label": f"{label_prefix} [{key:.3f}]",
                        "world_time": round(key, 6),
                        "chapter_id": None,
                        "synthetic": True,
                    }
                )
            for raw in self.items:
                ok = raw.get("order_key")
                if ok is not None and lo <= float(ok) <= hi:
                    item_copy = copy.deepcopy(dict(raw))
                    item_copy.setdefault("synthetic", False)
                    out.append(item_copy)
            out.sort(key=lambda it: (float(it.get("order_key", 0.0)), bool(it.get("synthetic", False))))
            receipt = EvaluationReceipt(
                status="bounded",
                assumptions=[f"dense_interval_sampled:{count}"],
                details={
                    "order_id": self.order_id,
                    "kind": self.kind,
                    "start": lo,
                    "end": hi,
                    "samples": count,
                },
            )
            return out, receipt

        filtered: list[dict[str, Any]] = []
        for idx, raw in enumerate(self.items):
            key = raw.get("order_key")
            eff_key = float(key) if key is not None else float(idx)
            if lo <= eff_key <= hi:
                item_copy = copy.deepcopy(dict(raw))
                item_copy["order_key"] = eff_key
                filtered.append(item_copy)
        filtered.sort(key=lambda it: float(it.get("order_key", 0.0)))
        receipt = EvaluationReceipt(
            status="verified",
            details={
                "order_id": self.order_id,
                "kind": self.kind,
                "start": lo,
                "end": hi,
                "count": len(filtered),
            },
        )
        return filtered, receipt

    def to_dict(self) -> dict[str, Any]:
        return {
            "order_id": self.order_id,
            "kind": self.kind,
            "items": copy.deepcopy(self.items),
            "dense_rule": copy.deepcopy(self.dense_rule),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> OrderStructure:
        return cls(
            order_id=str(data.get("order_id", "")),
            kind=str(data.get("kind", "discrete")),
            items=[copy.deepcopy(dict(x)) for x in (data.get("items") or [])],
            dense_rule=copy.deepcopy(dict(data.get("dense_rule") or {})),
        )


@dataclass
class WorldBranch:
    """Timeline branch metadata with fork and merge declarations."""

    branch_id: str
    label: str = ""
    parent_branch_id: str | None = None
    fork_at_time: float | None = None
    merge_target_branch_id: str | None = None
    merge_at_time: float | None = None
    merge_policy: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "branch_id": self.branch_id,
            "label": self.label,
            "parent_branch_id": self.parent_branch_id,
            "fork_at_time": self.fork_at_time,
            "merge_target_branch_id": self.merge_target_branch_id,
            "merge_at_time": self.merge_at_time,
            "merge_policy": self.merge_policy,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> WorldBranch:
        ft = data.get("fork_at_time")
        mt = data.get("merge_at_time")
        return cls(
            branch_id=str(data.get("branch_id", "main")),
            label=str(data.get("label", "")),
            parent_branch_id=(
                str(data["parent_branch_id"]) if data.get("parent_branch_id") is not None else None
            ),
            fork_at_time=float(ft) if ft is not None else None,
            merge_target_branch_id=(
                str(data["merge_target_branch_id"])
                if data.get("merge_target_branch_id") is not None
                else None
            ),
            merge_at_time=float(mt) if mt is not None else None,
            merge_policy=(
                str(data["merge_policy"]) if data.get("merge_policy") is not None else None
            ),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class WorldRevision:
    """Retroactive history revision layer orthogonal to timeline branching."""

    revision_id: str
    parent_revision_id: str | None = None
    at_time: float | None = None
    triggered_by_event_id: str | None = None
    label: str = ""
    branch_id: str = "main"
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "revision_id": self.revision_id,
            "parent_revision_id": self.parent_revision_id,
            "at_time": self.at_time,
            "triggered_by_event_id": self.triggered_by_event_id,
            "label": self.label,
            "branch_id": self.branch_id,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> WorldRevision:
        at_t = data.get("at_time")
        return cls(
            revision_id=str(data.get("revision_id", "rev_0")),
            parent_revision_id=(
                str(data["parent_revision_id"]) if data.get("parent_revision_id") is not None else None
            ),
            at_time=float(at_t) if at_t is not None else None,
            triggered_by_event_id=(
                str(data["triggered_by_event_id"])
                if data.get("triggered_by_event_id") is not None
                else None
            ),
            label=str(data.get("label", "")),
            branch_id=str(data.get("branch_id", "main")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class ResidualScar:
    """Cross-revision trace retained by an observer after retroactive overwrite."""

    scar_id: str
    observer_id: str
    from_revision_id: str
    to_revision_id: str | None = None
    target_ids: list[str] = field(default_factory=list)
    decay_mode: str = "gradual"
    summary: str = ""
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"

    def to_dict(self) -> dict[str, Any]:
        return {
            "scar_id": self.scar_id,
            "observer_id": self.observer_id,
            "from_revision_id": self.from_revision_id,
            "to_revision_id": self.to_revision_id,
            "target_ids": list(self.target_ids),
            "decay_mode": self.decay_mode,
            "summary": self.summary,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ResidualScar:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            scar_id=str(data.get("scar_id", "")),
            observer_id=str(data.get("observer_id", "")),
            from_revision_id=str(data.get("from_revision_id", "rev_0")),
            to_revision_id=(
                str(data["to_revision_id"]) if data.get("to_revision_id") is not None else None
            ),
            target_ids=[str(x) for x in (data.get("target_ids") or [])],
            decay_mode=str(data.get("decay_mode", "gradual")),
            summary=str(data.get("summary", "")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
        )


@dataclass
class TemporalEvent:
    """Event record decoupled from explanatory role and modality."""

    event_id: str
    label: str = ""
    description: str = ""
    domain_id: str = "default"
    scope_entity_id: str | None = None
    participant_ids: list[str] = field(default_factory=list)
    occurred_at: float | None = None
    occurred_end: float | None = None
    order_key: float | None = None
    precision: str = "exact"
    branch_id: str = "main"
    revision_id: str = "rev_0"
    plane_id: str = "objective"
    explanatory_role: str = "efficient"
    modality: str = "actual"
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "event_id": self.event_id,
            "label": self.label,
            "description": self.description,
            "domain_id": self.domain_id,
            "scope_entity_id": self.scope_entity_id,
            "participant_ids": list(self.participant_ids),
            "occurred_at": self.occurred_at,
            "occurred_end": self.occurred_end,
            "order_key": self.order_key,
            "precision": self.precision,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "plane_id": self.plane_id,
            "explanatory_role": self.explanatory_role,
            "modality": self.modality,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TemporalEvent:
        oa = data.get("occurred_at")
        oe = data.get("occurred_end")
        ok = data.get("order_key")
        return cls(
            event_id=str(data.get("event_id", "")),
            label=str(data.get("label", "")),
            description=str(data.get("description", "")),
            domain_id=str(data.get("domain_id", "default")),
            scope_entity_id=(
                str(data["scope_entity_id"]) if data.get("scope_entity_id") is not None else None
            ),
            participant_ids=[str(x) for x in (data.get("participant_ids") or [])],
            occurred_at=float(oa) if oa is not None else None,
            occurred_end=float(oe) if oe is not None else None,
            order_key=float(ok) if ok is not None else None,
            precision=str(data.get("precision", "exact")),
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            plane_id=str(data.get("plane_id", "objective")),
            explanatory_role=str(data.get("explanatory_role", "efficient")),
            modality=str(data.get("modality", "actual")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class ObservationReadEvent:
    """Explicit observation event that may trigger a world revision."""

    read_id: str
    observer_id: str
    target_id: str
    at_time: float = 0.0
    triggers_revision_id: str | None = None
    branch_id: str = "main"
    notes: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "read_id": self.read_id,
            "observer_id": self.observer_id,
            "target_id": self.target_id,
            "at_time": self.at_time,
            "triggers_revision_id": self.triggers_revision_id,
            "branch_id": self.branch_id,
            "notes": self.notes,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ObservationReadEvent:
        return cls(
            read_id=str(data.get("read_id", "")),
            observer_id=str(data.get("observer_id", "")),
            target_id=str(data.get("target_id", "")),
            at_time=float(data.get("at_time", 0.0)),
            triggers_revision_id=(
                str(data["triggers_revision_id"])
                if data.get("triggers_revision_id") is not None
                else None
            ),
            branch_id=str(data.get("branch_id", "main")),
            notes=str(data.get("notes", "")),
        )


KNOWN_TEMPORAL_REGIMES: frozenset[str] = frozenset(
    {
        "linear",
        "atemporal",
        "partial_order_pool",
        "cyclic_or_multi_axis",
        "coupled_spacetime",
        "discrete_atomic",
    }
)


def _normalize_regime_spec(regime_spec: TemporalRegime | dict[str, Any] | None) -> dict[str, Any]:
    if regime_spec is None:
        return {
            "domain_id": "default",
            "regime": "linear",
            "time_dilation_rate": 1.0,
            "coupling_rule": {},
            "metadata": {},
        }
    if isinstance(regime_spec, TemporalRegime):
        return regime_spec.to_dict()
    if isinstance(regime_spec, dict):
        return copy.deepcopy(regime_spec)
    return {
        "domain_id": str(getattr(regime_spec, "domain_id", "default")),
        "regime": str(getattr(regime_spec, "regime", "linear")),
        "time_dilation_rate": float(getattr(regime_spec, "time_dilation_rate", 1.0)),
        "coupling_rule": copy.deepcopy(dict(getattr(regime_spec, "coupling_rule", {}) or {})),
        "metadata": copy.deepcopy(dict(getattr(regime_spec, "metadata", {}) or {})),
    }


def _parse_regime_token(raw_regime: Any, default: str = "linear") -> str:
    text = str(raw_regime or "").strip().lower()
    if not text:
        return default
    if text in KNOWN_TEMPORAL_REGIMES:
        return text
    first = text.split()[0].strip("()[]{}:,;")
    if first in KNOWN_TEMPORAL_REGIMES:
        return first
    for candidate in KNOWN_TEMPORAL_REGIMES:
        if text.startswith(candidate):
            return candidate
    return text


def _lookup_region_rule(
    coupling_rule: dict[str, Any],
    *,
    entity_id: str | None,
    zone_id: str | None,
) -> tuple[str | None, dict[str, Any] | None]:
    """Resolve a keyed per-entity or per-zone rule entry inside coupling_rule."""
    reserved = frozenset(
        {
            "axis_weights",
            "origin",
            "time_offset",
            "base_offset",
            "rate",
            "time_dilation_rate",
            "cycle_period",
            "regions",
            "entities",
            "zones",
        }
    )
    candidates: list[str] = []
    if entity_id:
        candidates.append(str(entity_id))
    if zone_id and str(zone_id) not in candidates:
        candidates.append(str(zone_id))

    nested_maps: list[dict[str, Any]] = []
    for sub_key in ("entities", "regions", "zones"):
        sub = coupling_rule.get(sub_key)
        if isinstance(sub, dict):
            nested_maps.append(sub)

    for key in candidates:
        if key not in reserved and isinstance(coupling_rule.get(key), dict):
            return key, coupling_rule[key]
        for nmap in nested_maps:
            if isinstance(nmap.get(key), dict):
                return key, nmap[key]
    return None, None


def _compute_spatial_offset(
    coupling_rule: dict[str, Any],
    coords: Sequence[float] | None,
) -> tuple[float, bool]:
    """Compute linear spatial coupling offset dot(coords - origin, axis_weights)."""
    weights = coupling_rule.get("axis_weights")
    if not isinstance(weights, (list, tuple)) or not weights or coords is None:
        return 0.0, False
    origin_raw = coupling_rule.get("origin")
    origin = (
        [float(x) for x in origin_raw]
        if isinstance(origin_raw, (list, tuple))
        else [0.0] * len(weights)
    )
    n = min(len(coords), len(weights))
    if n <= 0:
        return 0.0, False
    total = 0.0
    for idx in range(n):
        orig_i = origin[idx] if idx < len(origin) else 0.0
        total += (float(coords[idx]) - orig_i) * float(weights[idx])
    return round(total, 6), True


_SPATIAL_AXIS_INDEX: dict[str, int] = {"X": 0, "Y": 1, "Z": 2, "W": 3}


def _infer_axis_shift_offset(
    region_rule: dict[str, Any] | None,
    coupling_rule: dict[str, Any],
    coords: Sequence[float] | None,
) -> tuple[float, bool]:
    """Infer non-zero temporal offset when spatial_axis + temporal_shift are given without numeric offset."""
    rule = region_rule if isinstance(region_rule, dict) else {}
    raw_axis = rule.get("spatial_axis")
    if raw_axis is None:
        raw_axis = coupling_rule.get("spatial_axis")
    raw_shift = rule.get("temporal_shift")
    if raw_shift is None:
        raw_shift = coupling_rule.get("temporal_shift")

    if raw_axis is None:
        return 0.0, False

    axis_str = str(raw_axis).strip().upper()
    if not axis_str:
        return 0.0, False

    axis_sign = 1.0
    explicit_axis_sign = False
    if axis_str.startswith("-"):
        axis_sign = -1.0
        explicit_axis_sign = True
        axis_name = axis_str[1:].strip()
    elif axis_str.startswith("+"):
        axis_sign = 1.0
        explicit_axis_sign = True
        axis_name = axis_str[1:].strip()
    else:
        axis_name = axis_str

    axis_idx = _SPATIAL_AXIS_INDEX.get(axis_name)
    if axis_idx is None:
        return 0.0, False

    shift_tok = str(raw_shift or "").strip().lower()
    if shift_tok == "past":
        shift_sign = -1.0
    elif shift_tok == "future":
        shift_sign = 1.0
    elif shift_tok in ("present", "frozen"):
        return 0.0, False
    elif explicit_axis_sign:
        shift_sign = 1.0
    else:
        return 0.0, False

    raw_scale = (
        rule.get("axis_scale")
        if rule.get("axis_scale") is not None
        else rule.get("shift_scale", coupling_rule.get("axis_scale", coupling_rule.get("shift_scale", 1.0)))
    )
    scale = float(raw_scale) if raw_scale is not None else 1.0

    if coords is not None and axis_idx < len(coords):
        origin_raw = rule.get("origin") if isinstance(rule.get("origin"), (list, tuple)) else coupling_rule.get("origin")
        orig_i = float(origin_raw[axis_idx]) if isinstance(origin_raw, (list, tuple)) and axis_idx < len(origin_raw) else 0.0
        coord_val = float(coords[axis_idx]) - orig_i
        if abs(coord_val) > 1e-12:
            return round(coord_val * axis_sign * shift_sign * scale, 6), True
        return 0.0, True

    if region_rule is not None or shift_tok in ("past", "future"):
        direction = shift_sign if shift_tok in ("past", "future") else axis_sign
        return round(direction * scale, 6), True
    return 0.0, False


def _infer_shift_label(time_offset: float, time_rate: float) -> str:
    if abs(time_rate) <= 1e-12:
        return "frozen"
    if time_rate < -1e-12:
        return "retrograde"
    if time_offset < -1e-9:
        return "past"
    if time_offset > 1e-9:
        return "future"
    return "present"


def evaluate_domain_temporal_state(
    regime_spec: TemporalRegime | dict[str, Any] | None,
    *,
    world_time: float | None,
    entity_id: str | None = None,
    coords: Sequence[float] | None = None,
    zone_id: str | None = None,
) -> dict[str, Any]:
    """Evaluate exact local temporal state under a domain's TemporalRegime.

    Pure, deterministic Layer 0 solver supporting:
      - linear
      - atemporal
      - partial_order_pool
      - cyclic_or_multi_axis
      - coupled_spacetime (per-entity/zone rules and spatial axis_weights vectors)
    """
    spec = _normalize_regime_spec(regime_spec)
    domain_id = str(spec.get("domain_id", "default"))
    base_regime = _parse_regime_token(spec.get("regime"), default="linear")
    base_rate = float(spec.get("time_dilation_rate", 1.0))
    coupling_rule = spec.get("coupling_rule") if isinstance(spec.get("coupling_rule"), dict) else {}
    metadata = spec.get("metadata") if isinstance(spec.get("metadata"), dict) else {}
    wt = float(world_time) if world_time is not None else 0.0

    if base_regime == "atemporal":
        receipt = EvaluationReceipt(
            status="verified",
            details={"domain_id": domain_id, "regime": "atemporal"},
        )
        return {
            "domain_id": domain_id,
            "base_regime": base_regime,
            "effective_regime": "atemporal",
            "world_time": round(wt, 6),
            "effective_local_time": None,
            "time_rate": 0.0,
            "time_offset": 0.0,
            "delta_world_time": 0.0,
            "temporal_shift": "atemporal",
            "ordering_enforced": False,
            "pool_concurrent": False,
            "matched_rule_key": None,
            "derivation_note": (
                f"atemporal domain '{domain_id}': world_time does not elapse "
                f"(time_rate=0.0, delta_world_time=0.0, ordering_enforced=False)"
            ),
            "receipt": receipt.to_dict(),
        }

    if base_regime == "partial_order_pool":
        receipt = EvaluationReceipt(
            status="verified",
            details={"domain_id": domain_id, "regime": "partial_order_pool"},
        )
        return {
            "domain_id": domain_id,
            "base_regime": base_regime,
            "effective_regime": "partial_order_pool",
            "world_time": round(wt, 6),
            "effective_local_time": None,
            "time_rate": 0.0,
            "time_offset": 0.0,
            "delta_world_time": 0.0,
            "temporal_shift": "concurrent_pool",
            "ordering_enforced": False,
            "pool_concurrent": True,
            "matched_rule_key": None,
            "derivation_note": (
                f"partial_order_pool domain '{domain_id}': events coexist concurrently "
                f"without scalar before/after linear ordering"
            ),
            "receipt": receipt.to_dict(),
        }

    if base_regime == "discrete_atomic":
        raw_step = coupling_rule.get("atom_step", metadata.get("atom_step", 1.0))
        try:
            atom_step = float(raw_step)
        except (TypeError, ValueError):
            atom_step = 1.0
        if atom_step <= 0.0:
            atom_step = 1.0
        step_idx = int(math.floor(wt / atom_step))
        receipt = EvaluationReceipt(
            status="verified",
            details={"domain_id": domain_id, "regime": "discrete_atomic", "atom_step": atom_step},
        )
        return {
            "domain_id": domain_id,
            "base_regime": base_regime,
            "effective_regime": "discrete_atomic",
            "world_time": round(wt, 6),
            "effective_local_time": round(step_idx * atom_step, 6),
            "discrete_step": step_idx,
            "atom_step": atom_step,
            "atomic_recreation": True,
            "time_rate": base_rate,
            "time_offset": 0.0,
            "delta_world_time": 0.0,
            "temporal_shift": "discrete_atomic",
            "ordering_enforced": True,
            "pool_concurrent": False,
            "matched_rule_key": None,
            "derivation_note": (
                f"discrete_atomic domain '{domain_id}': quantized at step={step_idx} (atom_step={atom_step})"
            ),
            "receipt": receipt.to_dict(),
        }

    if base_regime == "cyclic_or_multi_axis":
        matched_key, region_rule = _lookup_region_rule(
            coupling_rule, entity_id=entity_id, zone_id=zone_id
        )
        eff_rate = base_rate
        eff_offset = float(coupling_rule.get("time_offset", coupling_rule.get("base_offset", 0.0)))
        override_regime: str | None = None
        shift_label: str | None = None

        if region_rule is not None:
            if "regime_override" in region_rule and region_rule["regime_override"] is not None:
                override_regime = _parse_regime_token(region_rule["regime_override"])
            if "rate" in region_rule and region_rule["rate"] is not None:
                eff_rate = float(region_rule["rate"])
            elif "time_dilation_rate" in region_rule and region_rule["time_dilation_rate"] is not None:
                eff_rate = float(region_rule["time_dilation_rate"])
            if "time_offset" in region_rule and region_rule["time_offset"] is not None:
                eff_offset = float(region_rule["time_offset"])
            elif "offset" in region_rule and region_rule["offset"] is not None:
                eff_offset = float(region_rule["offset"])
            if region_rule.get("temporal_shift") is not None:
                shift_label = str(region_rule["temporal_shift"])

        if override_regime == "atemporal":
            receipt = EvaluationReceipt(
                status="verified",
                details={"domain_id": domain_id, "regime": "atemporal", "matched_rule_key": matched_key},
            )
            return {
                "domain_id": domain_id,
                "base_regime": base_regime,
                "effective_regime": "atemporal",
                "world_time": round(wt, 6),
                "effective_local_time": None,
                "time_rate": 0.0,
                "time_offset": 0.0,
                "delta_world_time": 0.0,
                "temporal_shift": shift_label or "atemporal",
                "ordering_enforced": False,
                "pool_concurrent": False,
                "matched_rule_key": matched_key,
                "derivation_note": f"cyclic_or_multi_axis region '{matched_key}' overridden to atemporal",
                "receipt": receipt.to_dict(),
            }

        raw_period = (
            (region_rule or {}).get("cycle_period")
            if isinstance(region_rule, dict) and region_rule.get("cycle_period") is not None
            else coupling_rule.get("cycle_period", metadata.get("cycle_period"))
        )
        cycle_period = float(raw_period) if raw_period is not None and float(raw_period) > 0.0 else None
        unwrapped = wt * eff_rate + eff_offset
        if cycle_period is not None:
            local_t = round(unwrapped % cycle_period, 6)
            cycle_index = int(math.floor(unwrapped / cycle_period))
            shift_str = shift_label or f"cyclic(period={cycle_period:g}, cycle={cycle_index})"
            note = (
                f"cyclic_or_multi_axis domain '{domain_id}': "
                f"local_time=({wt:g}*{eff_rate:g}+{eff_offset:g}) mod {cycle_period:g} = {local_t:g}"
            )
        else:
            local_t = round(unwrapped, 6)
            shift_str = shift_label or "multi_axis"
            note = (
                f"cyclic_or_multi_axis domain '{domain_id}': multi-axis projection "
                f"local_time={local_t:g} (global linear ordering not enforced)"
            )
        receipt = EvaluationReceipt(
            status="verified",
            details={
                "domain_id": domain_id,
                "regime": override_regime or "cyclic_or_multi_axis",
                "cycle_period": cycle_period,
            },
        )
        return {
            "domain_id": domain_id,
            "base_regime": base_regime,
            "effective_regime": override_regime or "cyclic_or_multi_axis",
            "world_time": round(wt, 6),
            "effective_local_time": local_t,
            "time_rate": round(eff_rate, 6),
            "time_offset": round(eff_offset, 6),
            "delta_world_time": round(wt * eff_rate, 6),
            "temporal_shift": shift_str,
            "ordering_enforced": False,
            "pool_concurrent": False,
            "matched_rule_key": matched_key,
            "derivation_note": note,
            "receipt": receipt.to_dict(),
        }

    if base_regime == "coupled_spacetime":
        matched_key, region_rule = _lookup_region_rule(
            coupling_rule, entity_id=entity_id, zone_id=zone_id
        )
        eff_regime = "coupled_spacetime"
        eff_rate = float(
            coupling_rule.get("rate", coupling_rule.get("time_dilation_rate", base_rate))
        )
        base_offset = float(coupling_rule.get("time_offset", coupling_rule.get("base_offset", 0.0)))
        eff_offset = base_offset
        shift_label: str | None = None
        frozen_time_override: float | None = None
        used_spatial_vector = False

        if region_rule is not None:
            if region_rule.get("regime_override") is not None:
                eff_regime = _parse_regime_token(region_rule["regime_override"], default="coupled_spacetime")
            if region_rule.get("rate") is not None:
                eff_rate = float(region_rule["rate"])
            elif region_rule.get("time_dilation_rate") is not None:
                eff_rate = float(region_rule["time_dilation_rate"])
            if region_rule.get("time_offset") is not None:
                eff_offset = float(region_rule["time_offset"])
            elif region_rule.get("offset") is not None:
                eff_offset = float(region_rule["offset"])
            else:
                spatial_off, used_spatial_vector = _compute_spatial_offset(coupling_rule, coords)
                if used_spatial_vector:
                    eff_offset = round(base_offset + spatial_off, 6)
                else:
                    axis_off, used_axis_shift = _infer_axis_shift_offset(
                        region_rule, coupling_rule, coords
                    )
                    if used_axis_shift:
                        eff_offset = round(base_offset + axis_off, 6)
                        used_spatial_vector = True
            if region_rule.get("temporal_shift") is not None:
                shift_label = str(region_rule["temporal_shift"])
            if region_rule.get("frozen_time") is not None:
                frozen_time_override = float(region_rule["frozen_time"])
            elif region_rule.get("fixed_time") is not None:
                frozen_time_override = float(region_rule["fixed_time"])
        else:
            spatial_off, used_spatial_vector = _compute_spatial_offset(coupling_rule, coords)
            if used_spatial_vector:
                eff_offset = round(base_offset + spatial_off, 6)
            else:
                axis_off, used_axis_shift = _infer_axis_shift_offset(
                    None, coupling_rule, coords
                )
                if used_axis_shift:
                    eff_offset = round(base_offset + axis_off, 6)
                    used_spatial_vector = True

        if eff_regime == "atemporal":
            receipt = EvaluationReceipt(
                status="verified",
                details={
                    "domain_id": domain_id,
                    "regime": "atemporal",
                    "matched_rule_key": matched_key,
                },
            )
            return {
                "domain_id": domain_id,
                "base_regime": base_regime,
                "effective_regime": "atemporal",
                "world_time": round(wt, 6),
                "effective_local_time": None,
                "time_rate": 0.0,
                "time_offset": 0.0,
                "delta_world_time": 0.0,
                "temporal_shift": shift_label or "atemporal",
                "ordering_enforced": False,
                "pool_concurrent": False,
                "matched_rule_key": matched_key,
                "derivation_note": (
                    f"coupled_spacetime domain '{domain_id}' rule '{matched_key}' "
                    f"overrides regime to atemporal (effective_local_time=None)"
                ),
                "receipt": receipt.to_dict(),
            }

        if eff_regime == "partial_order_pool":
            receipt = EvaluationReceipt(
                status="verified",
                details={
                    "domain_id": domain_id,
                    "regime": "partial_order_pool",
                    "matched_rule_key": matched_key,
                },
            )
            return {
                "domain_id": domain_id,
                "base_regime": base_regime,
                "effective_regime": "partial_order_pool",
                "world_time": round(wt, 6),
                "effective_local_time": None,
                "time_rate": 0.0,
                "time_offset": 0.0,
                "delta_world_time": 0.0,
                "temporal_shift": shift_label or "concurrent_pool",
                "ordering_enforced": False,
                "pool_concurrent": True,
                "matched_rule_key": matched_key,
                "derivation_note": (
                    f"coupled_spacetime domain '{domain_id}' rule '{matched_key}' "
                    f"overrides regime to partial_order_pool"
                ),
                "receipt": receipt.to_dict(),
            }

        if abs(eff_rate) <= 1e-12:
            local_t = round(frozen_time_override if frozen_time_override is not None else eff_offset, 6)
            delta_wt = 0.0
            ordering = False
            final_shift = shift_label or "frozen"
        else:
            local_t = round(wt * eff_rate + eff_offset, 6)
            delta_wt = round(wt * eff_rate, 6)
            ordering = eff_rate > 0.0
            final_shift = shift_label or _infer_shift_label(eff_offset, eff_rate)

        source_desc = (
            f"region_rule '{matched_key}'"
            if matched_key is not None
            else ("spatial_axis_weights" if used_spatial_vector else "domain_default")
        )
        note = (
            f"coupled_spacetime domain '{domain_id}' via {source_desc}: "
            f"local_time={local_t:g} (world_time={wt:g}, rate={eff_rate:g}, offset={eff_offset:g}, shift={final_shift})"
        )
        receipt = EvaluationReceipt(
            status="verified",
            details={
                "domain_id": domain_id,
                "regime": eff_regime,
                "matched_rule_key": matched_key,
                "used_spatial_vector": used_spatial_vector,
            },
        )
        return {
            "domain_id": domain_id,
            "base_regime": base_regime,
            "effective_regime": eff_regime,
            "world_time": round(wt, 6),
            "effective_local_time": local_t,
            "time_rate": round(eff_rate, 6),
            "time_offset": round(eff_offset, 6),
            "delta_world_time": delta_wt,
            "temporal_shift": final_shift,
            "ordering_enforced": ordering,
            "pool_concurrent": False,
            "matched_rule_key": matched_key,
            "derivation_note": note,
            "receipt": receipt.to_dict(),
        }

    # Default: linear (or any custom scalar-rate regime)
    eff_offset = float(coupling_rule.get("time_offset", coupling_rule.get("base_offset", 0.0)))
    local_t = round(wt * base_rate + eff_offset, 6)
    delta_wt = round(wt * base_rate, 6)
    shift_str = _infer_shift_label(eff_offset, base_rate)
    ordering = base_rate > 0.0
    receipt = EvaluationReceipt(
        status="verified",
        details={"domain_id": domain_id, "regime": base_regime},
    )
    return {
        "domain_id": domain_id,
        "base_regime": base_regime,
        "effective_regime": base_regime,
        "world_time": round(wt, 6),
        "effective_local_time": local_t,
        "time_rate": round(base_rate, 6),
        "time_offset": round(eff_offset, 6),
        "delta_world_time": delta_wt,
        "temporal_shift": shift_str,
        "ordering_enforced": ordering,
        "pool_concurrent": False,
        "matched_rule_key": None,
        "derivation_note": (
            f"linear domain '{domain_id}': local_time={wt:g}*{base_rate:g}+{eff_offset:g}={local_t:g}"
        ),
        "receipt": receipt.to_dict(),
    }


def compute_coupled_travel_delta(
    regime_spec: TemporalRegime | dict[str, Any] | None,
    *,
    from_entity_id: str | None = None,
    to_entity_id: str | None = None,
    from_coords: Sequence[float] | None = None,
    to_coords: Sequence[float] | None = None,
    base_world_time: float = 0.0,
    travel_duration: float = 0.0,
) -> dict[str, Any]:
    """Compute exact local-time transition and temporal anomaly for coupled-spacetime travel."""
    wt0 = float(base_world_time)
    dur = float(travel_duration)
    wt1 = round(wt0 + dur, 6)

    depart = evaluate_domain_temporal_state(
        regime_spec,
        world_time=wt0,
        entity_id=from_entity_id,
        coords=from_coords,
        zone_id=from_entity_id,
    )
    arrive = evaluate_domain_temporal_state(
        regime_spec,
        world_time=wt1,
        entity_id=to_entity_id,
        coords=to_coords,
        zone_id=to_entity_id,
    )

    from_local = depart["effective_local_time"]
    to_local = arrive["effective_local_time"]
    arrive_regime = arrive["effective_regime"]
    arrive_rate = float(arrive["time_rate"])
    arrive_shift_str = str(arrive.get("temporal_shift") or "").strip().lower()

    if arrive_regime in ("atemporal", "partial_order_pool") or to_local is None:
        anomaly = "atemporal_exit"
        arrival_local_time: float | None = None
        induced_shift: float | None = None
    elif abs(arrive_rate) <= 1e-12 or arrive_shift_str.startswith("frozen"):
        anomaly = "frozen_stasis"
        arrival_local_time = to_local
        induced_shift = (
            round(to_local - from_local, 6)
            if from_local is not None
            else round(float(arrive["time_offset"]), 6)
        )
    else:
        arrival_local_time = to_local
        if from_local is not None:
            expected_unshifted = from_local + dur * float(depart["time_rate"])
            induced_shift = round(to_local - expected_unshifted, 6)
        else:
            induced_shift = round(float(arrive["time_offset"]), 6)

        if induced_shift < -1e-9:
            anomaly = "backward_past"
        elif induced_shift > 1e-9:
            anomaly = "forward_future"
        else:
            anomaly = "none"

    return {
        "domain_id": arrive["domain_id"],
        "base_world_time": round(wt0, 6),
        "travel_duration": round(dur, 6),
        "arrival_world_time": wt1,
        "from_local_time": from_local,
        "to_local_time": to_local,
        "arrival_local_time": arrival_local_time,
        "induced_time_shift": induced_shift,
        "temporal_anomaly": anomaly,
        "departure_state": depart,
        "arrival_state": arrive,
    }


# ======================================================================
# Generalized Medium Transit Integration & Continuous Phase-Field Solver
# ======================================================================

KNOWN_PHASE_OPERATORS: frozenset[str] = frozenset(
    {
        "linear_present",
        "retro_echo",
        "prograde_offset",
        "stasis_asymptote",
        "non_physical_frame_gated",
    }
)

PHASE_OPERATOR_TO_CODE: dict[str, int] = {
    "linear_present": 0,
    "retro_echo": 1,
    "prograde_offset": 2,
    "stasis_asymptote": 3,
    "non_physical_frame_gated": 4,
}


@dataclass
class MediumFieldProfile:
    """Domain-neutral transit medium governing proper-time dilation, memory drift, and causal speed."""

    medium_id: str = "default_medium"
    dilation_model: str = "gradient"  # "constant" | "gradient" | "radial_well" | "velocity_lorentz"
    base_dilation_rate: float = 1.0
    gradient_vector: list[float] = field(default_factory=list)
    memory_entropy_rate: float = 0.0
    memory_scar_threshold: float = 1.0
    causal_signal_speed: float | None = None
    law_rigidity_sensitivity: float = 1.0
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "medium_id": self.medium_id,
            "dilation_model": self.dilation_model,
            "base_dilation_rate": self.base_dilation_rate,
            "gradient_vector": [float(v) for v in self.gradient_vector],
            "memory_entropy_rate": self.memory_entropy_rate,
            "memory_scar_threshold": self.memory_scar_threshold,
            "causal_signal_speed": self.causal_signal_speed,
            "law_rigidity_sensitivity": self.law_rigidity_sensitivity,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MediumFieldProfile:
        cs = data.get("causal_signal_speed")
        return cls(
            medium_id=str(data.get("medium_id", "default_medium")),
            dilation_model=str(data.get("dilation_model", "gradient")),
            base_dilation_rate=float(data.get("base_dilation_rate", 1.0)),
            gradient_vector=[float(v) for v in (data.get("gradient_vector") or [])],
            memory_entropy_rate=float(data.get("memory_entropy_rate", 0.0)),
            memory_scar_threshold=float(data.get("memory_scar_threshold", 1.0)),
            causal_signal_speed=float(cs) if cs is not None else None,
            law_rigidity_sensitivity=float(data.get("law_rigidity_sensitivity", 1.0)),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class CalendarProjection:
    """Lossless mapping between canonical world_time and a local/regional calendar epoch."""

    calendar_id: str = "canonical"
    epoch_offset: float = 0.0
    cycle_length: float | None = None
    rate_scale: float = 1.0
    era_labels: list[dict[str, Any]] = field(default_factory=list)

    def project(self, world_time: float) -> dict[str, Any]:
        wt = float(world_time)
        scaled = wt * self.rate_scale + self.epoch_offset
        cycle_index = 0
        local_in_cycle = scaled
        if self.cycle_length is not None and self.cycle_length > 1e-9:
            cycle_index = int(math.floor(scaled / self.cycle_length))
            local_in_cycle = scaled - cycle_index * self.cycle_length
        era_label = ""
        for entry in sorted(
            self.era_labels,
            key=lambda item: float(item.get("start", 0.0)),
            reverse=True,
        ):
            if scaled >= float(entry.get("start", 0.0)):
                era_label = str(entry.get("label") or "")
                break
        return {
            "calendar_id": self.calendar_id,
            "world_time": round(wt, 6),
            "projected_time": round(scaled, 6),
            "cycle_index": cycle_index,
            "cycle_local_time": round(local_in_cycle, 6),
            "era_label": era_label,
        }

    def to_dict(self) -> dict[str, Any]:
        return {
            "calendar_id": self.calendar_id,
            "epoch_offset": self.epoch_offset,
            "cycle_length": self.cycle_length,
            "rate_scale": self.rate_scale,
            "era_labels": copy.deepcopy(self.era_labels),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CalendarProjection:
        cl = data.get("cycle_length")
        return cls(
            calendar_id=str(data.get("calendar_id", "canonical")),
            epoch_offset=float(data.get("epoch_offset", 0.0)),
            cycle_length=float(cl) if cl is not None else None,
            rate_scale=float(data.get("rate_scale", 1.0)),
            era_labels=[copy.deepcopy(dict(x)) for x in (data.get("era_labels") or []) if isinstance(x, dict)],
        )


@dataclass
class PhaseFieldRegion:
    """Domain-neutral phase-field zone with operator semantics, permeability, and frame gating."""

    zone_id: str
    label: str = ""
    phase_operator: str = "linear_present"
    center_lat: float = 0.0
    center_lon: float = 0.0
    radius_deg: float = 25.0
    feather_deg: float = 10.0
    rate_scale: float = 1.0
    phase_offset: float = 0.0
    frozen_time: float | None = None
    boundary_permeability: float = 0.0
    causal_write_policy: str = "normal"  # "normal" | "read_only_echo" | "stasis_locked" | "frame_mediated"
    epistemic_frame_gate: dict[str, Any] | None = None
    calendar: dict[str, Any] | None = None
    params: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "zone_id": self.zone_id,
            "label": self.label,
            "phase_operator": self.phase_operator,
            "regime": self.phase_operator,
            "center_lat": self.center_lat,
            "center_lon": self.center_lon,
            "radius_deg": self.radius_deg,
            "feather_deg": self.feather_deg,
            "rate_scale": self.rate_scale,
            "phase_offset": self.phase_offset,
            "frozen_time": self.frozen_time,
            "boundary_permeability": self.boundary_permeability,
            "causal_write_policy": self.causal_write_policy,
            "epistemic_frame_gate": copy.deepcopy(self.epistemic_frame_gate),
            "calendar": copy.deepcopy(self.calendar),
            "params": copy.deepcopy(self.params),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PhaseFieldRegion:
        op = str(data.get("phase_operator") or data.get("regime") or "linear_present").strip().lower()
        if op not in KNOWN_PHASE_OPERATORS:
            op = "linear_present"
        ft = data.get("frozen_time")
        return cls(
            zone_id=str(data.get("zone_id") or data.get("id") or "zone"),
            label=str(data.get("label") or ""),
            phase_operator=op,
            center_lat=float(data.get("center_lat", 0.0)),
            center_lon=float(data.get("center_lon", 0.0)),
            radius_deg=float(data.get("radius_deg", 25.0)),
            feather_deg=float(data.get("feather_deg", 10.0)),
            rate_scale=float(data.get("rate_scale", data.get("rate", 1.0))),
            phase_offset=float(data.get("phase_offset", data.get("time_offset", 0.0))),
            frozen_time=float(ft) if ft is not None else None,
            boundary_permeability=float(data.get("boundary_permeability", 0.0)),
            causal_write_policy=str(data.get("causal_write_policy", "normal")),
            epistemic_frame_gate=(
                copy.deepcopy(dict(data["epistemic_frame_gate"]))
                if isinstance(data.get("epistemic_frame_gate"), dict)
                else None
            ),
            calendar=(
                copy.deepcopy(dict(data["calendar"]))
                if isinstance(data.get("calendar"), dict)
                else None
            ),
            params=copy.deepcopy(dict(data.get("params") or {})),
        )


@dataclass
class SuperposedTemporalEnvelope:
    """Concurrent multi-branch superposition envelope active when linear ordering fractures."""

    scope_ref: str
    active: bool = False
    fracture_intensity: float = 0.0
    branch_ids: list[str] = field(default_factory=list)
    merge_policy: str = "paraconsistent_union"
    merge_at_time: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "scope_ref": self.scope_ref,
            "active": self.active,
            "fracture_intensity": round(self.fracture_intensity, 6),
            "branch_ids": list(self.branch_ids),
            "merge_policy": self.merge_policy,
            "merge_at_time": self.merge_at_time,
        }


@dataclass
class PathTransitResult:
    """Result of integrating a trajectory through heterogeneous temporal/medium fields."""

    world_time_start: float
    world_time_end: float
    proper_time_delta: float
    induced_local_shift: float | None
    memory_entropy_acc: float
    scar_triggered: bool
    causal_latency: float
    departure_calendar: dict[str, Any] | None
    arrival_calendar: dict[str, Any] | None
    segment_samples: list[dict[str, Any]]
    receipt: EvaluationReceipt

    def to_dict(self) -> dict[str, Any]:
        return {
            "world_time_start": round(self.world_time_start, 6),
            "world_time_end": round(self.world_time_end, 6),
            "proper_time_delta": round(self.proper_time_delta, 6),
            "induced_local_shift": (
                round(self.induced_local_shift, 6) if self.induced_local_shift is not None else None
            ),
            "memory_entropy_acc": round(self.memory_entropy_acc, 6),
            "scar_triggered": self.scar_triggered,
            "causal_latency": round(self.causal_latency, 6),
            "departure_calendar": copy.deepcopy(self.departure_calendar),
            "arrival_calendar": copy.deepcopy(self.arrival_calendar),
            "segment_samples": copy.deepcopy(self.segment_samples),
            "receipt": self.receipt.to_dict(),
        }


def _lat_lon_to_unit_vec(lat_deg: float, lon_deg: float) -> tuple[float, float, float]:
    lat_r = math.radians(float(lat_deg))
    lon_r = math.radians(float(lon_deg))
    c_lat = math.cos(lat_r)
    return (c_lat * math.cos(lon_r), math.sin(lat_r), c_lat * math.sin(lon_r))


def _angular_distance_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    x1, y1, z1 = _lat_lon_to_unit_vec(lat1, lon1)
    x2, y2, z2 = _lat_lon_to_unit_vec(lat2, lon2)
    dot = max(-1.0, min(1.0, x1 * x2 + y1 * y2 + z1 * z2))
    return math.degrees(math.acos(dot))


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    if abs(edge1 - edge0) <= 1e-12:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def _extract_field_spec(regime_spec: TemporalRegime | dict[str, Any] | None) -> dict[str, Any]:
    norm = _normalize_regime_spec(regime_spec)
    cr = norm.get("coupling_rule") if isinstance(norm.get("coupling_rule"), dict) else {}
    fs = cr.get("field_spec") if isinstance(cr.get("field_spec"), dict) else {}
    return fs


def _extract_phase_regions(regime_spec: TemporalRegime | dict[str, Any] | None) -> list[PhaseFieldRegion]:
    norm = _normalize_regime_spec(regime_spec)
    cr = norm.get("coupling_rule") if isinstance(norm.get("coupling_rule"), dict) else {}
    fs = cr.get("field_spec") if isinstance(cr.get("field_spec"), dict) else {}
    raw_regions = fs.get("zones") or fs.get("regions") or cr.get("zones") or []
    regions: list[PhaseFieldRegion] = []
    if isinstance(raw_regions, list):
        for item in raw_regions:
            if isinstance(item, PhaseFieldRegion):
                regions.append(item)
            elif isinstance(item, dict):
                regions.append(PhaseFieldRegion.from_dict(item))
    elif isinstance(raw_regions, dict):
        for zid, item in raw_regions.items():
            if isinstance(item, dict):
                merged = dict(item)
                merged.setdefault("zone_id", str(zid))
                regions.append(PhaseFieldRegion.from_dict(merged))
    return regions


def evaluate_phase_field_point(
    regime_spec: TemporalRegime | dict[str, Any] | None,
    *,
    coords: Sequence[float] | None = None,
    lat_lon: tuple[float, float] | None = None,
    w_coords: Sequence[float] | None = None,
    zone_id: str | None = None,
    world_time: float = 0.0,
    law_rigidity_map: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Evaluate continuous local temporal rate, phase offset, operator, and rigidity-driven bleed."""
    norm = _normalize_regime_spec(regime_spec)
    domain_id = str(norm.get("domain_id") or "default")
    fs = _extract_field_spec(norm)
    regions = _extract_phase_regions(norm)
    lon_slope = float(fs.get("lon_phase_slope", 0.0))
    rigidity = 1.0
    if isinstance(law_rigidity_map, dict):
        if domain_id in law_rigidity_map:
            rigidity = max(0.0, min(1.0, float(law_rigidity_map[domain_id])))
        elif "global" in law_rigidity_map:
            rigidity = max(0.0, min(1.0, float(law_rigidity_map["global"])))

    eff_lat: float | None = None
    eff_lon: float | None = None
    if lat_lon is not None and len(lat_lon) >= 2:
        eff_lat, eff_lon = float(lat_lon[0]), float(lat_lon[1])
    elif coords is not None and len(coords) >= 2:
        # Convention: if coords are geographic-scale [-90..90, -180..180] treat [lat, lon] or [lon, lat] via hint
        if fs.get("coord_mode") == "lat_lon":
            eff_lat, eff_lon = float(coords[0]), float(coords[1])
        else:
            eff_lon, eff_lat = float(coords[0]), float(coords[1])

    matched_region: PhaseFieldRegion | None = None
    dominant_weight = 0.0
    weights_by_region: list[tuple[PhaseFieldRegion, float]] = []

    for reg in regions:
        w = 0.0
        if zone_id is not None and str(zone_id) == reg.zone_id:
            w = 1.0
        elif eff_lat is not None and eff_lon is not None:
            dist_deg = _angular_distance_deg(eff_lat, eff_lon, reg.center_lat, reg.center_lon)
            # When anchor rigidity drops, permeable peripheral zones expand outward
            eff_radius = reg.radius_deg + (1.0 - rigidity) * reg.boundary_permeability * 22.0
            eff_feather = max(1.0, reg.feather_deg + (1.0 - rigidity) * reg.boundary_permeability * 8.0)
            w = 1.0 - _smoothstep(eff_radius, eff_radius + eff_feather, dist_deg)
        if w > 1e-6:
            weights_by_region.append((reg, w))
            if w > dominant_weight:
                dominant_weight = w
                matched_region = reg

    base_rate = float(norm.get("time_dilation_rate", 1.0))
    local_rate = base_rate
    phase_offset = (eff_lon / 180.0) * lon_slope if eff_lon is not None else 0.0
    operator = "linear_present"
    causal_write_policy = "normal"
    frame_gate: dict[str, Any] | None = None
    calendar_spec: dict[str, Any] | None = None
    frozen_time: float | None = None

    if matched_region is not None:
        operator = matched_region.phase_operator
        causal_write_policy = matched_region.causal_write_policy
        frame_gate = matched_region.epistemic_frame_gate
        calendar_spec = matched_region.calendar
        frozen_time = matched_region.frozen_time
        local_rate = base_rate * (1.0 - dominant_weight) + matched_region.rate_scale * dominant_weight
        phase_offset += matched_region.phase_offset * dominant_weight

    # Anchor rigidity bleed: when rigidity < 1.0 in a linear_present region, blend permeable neighbors
    bleed_rate = 0.0
    bleed_weight_sum = 0.0
    if rigidity < 0.999 and operator == "linear_present":
        for reg in regions:
            if reg.phase_operator == "linear_present" or reg.boundary_permeability <= 0.0:
                continue
            if eff_lat is not None and eff_lon is not None:
                dist_deg = _angular_distance_deg(eff_lat, eff_lon, reg.center_lat, reg.center_lon)
                kernel = math.exp(-((dist_deg / max(10.0, reg.radius_deg + 25.0)) ** 2))
            else:
                kernel = 0.5
            bw = kernel * reg.boundary_permeability
            bleed_rate += bw * reg.rate_scale
            bleed_weight_sum += bw
        if bleed_weight_sum > 1e-9:
            peripheral_avg = bleed_rate / bleed_weight_sum
            local_rate = rigidity * local_rate + (1.0 - rigidity) * peripheral_avg

    # Optional 4D W-phase inversion when w_coords < 0
    w_val = float(w_coords[0]) if (w_coords is not None and len(w_coords) > 0) else 0.0
    if w_val < -0.5 and fs.get("mirror_negative_w", False):
        phase_offset = -phase_offset

    wt = float(world_time)
    if operator == "non_physical_frame_gated":
        eff_local_time: float | None = None
    elif operator == "stasis_asymptote" or abs(local_rate) <= 1e-9:
        eff_local_time = round(frozen_time if frozen_time is not None else phase_offset, 6)
    else:
        eff_local_time = round(wt * local_rate + phase_offset, 6)

    return {
        "domain_id": domain_id,
        "zone_id": matched_region.zone_id if matched_region is not None else zone_id,
        "phase_operator": operator,
        "phase_operator_code": PHASE_OPERATOR_TO_CODE.get(operator, 0),
        "dominant_weight": round(dominant_weight, 6),
        "effective_rate": round(local_rate, 6),
        "phase_offset": round(phase_offset, 6),
        "effective_local_time": eff_local_time,
        "law_rigidity": round(rigidity, 6),
        "causal_write_policy": causal_write_policy,
        "epistemic_frame_gate": copy.deepcopy(frame_gate),
        "calendar": copy.deepcopy(calendar_spec),
        "w_phase": round(w_val, 6),
    }


def integrate_coupled_transit(
    regime_spec: TemporalRegime | dict[str, Any] | None,
    *,
    waypoints: Sequence[dict[str, Any]],
    base_world_time: float = 0.0,
    travel_duration: float = 0.0,
    law_rigidity_map: dict[str, float] | None = None,
    samples_per_segment: int = 16,
) -> PathTransitResult:
    """Path-dependent numerical integration over medium and phase fields (pure stdlib)."""
    wt0 = float(base_world_time)
    dur = max(0.0, float(travel_duration))
    wt1 = wt0 + dur
    norm = _normalize_regime_spec(regime_spec)
    domain_id = str(norm.get("domain_id") or "default")
    fs = _extract_field_spec(norm)

    raw_media = fs.get("media") if isinstance(fs.get("media"), dict) else {}
    default_med_dict = fs.get("default_medium") if isinstance(fs.get("default_medium"), dict) else {}
    default_medium = MediumFieldProfile.from_dict(default_med_dict) if default_med_dict else MediumFieldProfile()

    rigidity = 1.0
    if isinstance(law_rigidity_map, dict):
        if domain_id in law_rigidity_map:
            rigidity = max(0.0, min(1.0, float(law_rigidity_map[domain_id])))
        elif "global" in law_rigidity_map:
            rigidity = max(0.0, min(1.0, float(law_rigidity_map["global"])))

    pts = [dict(wp) for wp in (waypoints or []) if isinstance(wp, dict)]
    if len(pts) < 2:
        receipt = EvaluationReceipt(
            status="verified",
            details={"domain_id": domain_id, "segments": 0},
        )
        return PathTransitResult(
            world_time_start=wt0,
            world_time_end=wt1,
            proper_time_delta=dur,
            induced_local_shift=0.0,
            memory_entropy_acc=0.0,
            scar_triggered=False,
            causal_latency=0.0,
            departure_calendar=None,
            arrival_calendar=None,
            segment_samples=[],
            receipt=receipt,
        )

    n_sub = max(2, min(int(samples_per_segment), 64))
    seg_lengths: list[float] = []
    for idx in range(len(pts) - 1):
        c0 = [float(x) for x in (pts[idx].get("coords") or [0.0, 0.0])]
        c1 = [float(x) for x in (pts[idx + 1].get("coords") or [0.0, 0.0])]
        dim = max(len(c0), len(c1))
        c0.extend([0.0] * (dim - len(c0)))
        c1.extend([0.0] * (dim - len(c1)))
        seg_lengths.append(math.sqrt(sum((c1[d] - c0[d]) ** 2 for d in range(dim))))
    total_len = sum(seg_lengths)

    proper_time_acc = 0.0
    memory_entropy_acc = 0.0
    causal_latency_acc = 0.0
    scar_threshold = default_medium.memory_scar_threshold
    samples_out: list[dict[str, Any]] = []
    cur_t = wt0

    for seg_idx in range(len(pts) - 1):
        wp0, wp1 = pts[seg_idx], pts[seg_idx + 1]
        c0 = [float(x) for x in (wp0.get("coords") or [0.0, 0.0])]
        c1 = [float(x) for x in (wp1.get("coords") or [0.0, 0.0])]
        dim = max(len(c0), len(c1))
        c0.extend([0.0] * (dim - len(c0)))
        c1.extend([0.0] * (dim - len(c1)))
        w0 = [float(x) for x in (wp0.get("w_coords") or [])]
        w1 = [float(x) for x in (wp1.get("w_coords") or [])]
        w_dim = max(len(w0), len(w1))
        w0.extend([0.0] * (w_dim - len(w0)))
        w1.extend([0.0] * (w_dim - len(w1)))

        med_id = str(wp0.get("medium_id") or wp1.get("medium_id") or "")
        med = (
            MediumFieldProfile.from_dict(raw_media[med_id])
            if med_id and isinstance(raw_media.get(med_id), dict)
            else default_medium
        )
        scar_threshold = min(scar_threshold, med.memory_scar_threshold)

        seg_len = seg_lengths[seg_idx]
        seg_dur = (dur * (seg_len / total_len)) if total_len > 1e-12 else (dur / max(1, len(pts) - 1))
        dt = seg_dur / float(n_sub)
        ds = seg_len / float(n_sub)

        for k in range(n_sub):
            frac = (k + 0.5) / float(n_sub)
            mid_c = [c0[d] + (c1[d] - c0[d]) * frac for d in range(dim)]
            mid_w = [w0[d] + (w1[d] - w0[d]) * frac for d in range(w_dim)] if w_dim else None
            mid_t = cur_t + (k + 0.5) * dt
            zone_hint = wp0.get("zone_id") if frac < 0.5 else wp1.get("zone_id")

            pf = evaluate_phase_field_point(
                norm,
                coords=mid_c,
                w_coords=mid_w,
                zone_id=str(zone_hint) if zone_hint is not None else None,
                world_time=mid_t,
                law_rigidity_map=law_rigidity_map,
            )

            eff_rate = float(pf["effective_rate"])
            if med.dilation_model == "gradient" and med.gradient_vector:
                grad_dot = sum(
                    med.gradient_vector[d] * mid_c[d]
                    for d in range(min(len(med.gradient_vector), len(mid_c)))
                )
                eff_rate = max(0.0, eff_rate * max(0.0, med.base_dilation_rate + grad_dot))
            elif med.dilation_model == "radial_well":
                r = math.sqrt(sum(v * v for v in mid_c))
                eff_rate = max(0.0, eff_rate * (med.base_dilation_rate / (1.0 + 0.05 * r)))
            elif med.dilation_model == "velocity_lorentz" and dt > 1e-9:
                v = ds / dt
                c_spd = med.causal_signal_speed if (med.causal_signal_speed and med.causal_signal_speed > 0) else 100.0
                beta2 = min(0.9999, (v / c_spd) ** 2)
                eff_rate = max(0.0, eff_rate * math.sqrt(1.0 - beta2))
            else:
                eff_rate = max(0.0, eff_rate * med.base_dilation_rate)

            proper_time_acc += eff_rate * dt
            rigidity_amp = 1.0 + (1.0 - rigidity) * med.law_rigidity_sensitivity
            memory_entropy_acc += med.memory_entropy_rate * rigidity_amp * ds
            if med.causal_signal_speed is not None and med.causal_signal_speed > 1e-9:
                causal_latency_acc += ds / med.causal_signal_speed

            if k in (0, n_sub // 2, n_sub - 1):
                samples_out.append(
                    {
                        "segment": seg_idx,
                        "fraction": round(frac, 4),
                        "coords": [round(x, 4) for x in mid_c],
                        "effective_rate": round(eff_rate, 6),
                        "phase_operator": pf["phase_operator"],
                        "cumulative_memory_entropy": round(memory_entropy_acc, 6),
                    }
                )
        cur_t += seg_dur

    depart_pf = evaluate_phase_field_point(
        norm,
        coords=pts[0].get("coords"),
        w_coords=pts[0].get("w_coords"),
        zone_id=str(pts[0]["zone_id"]) if pts[0].get("zone_id") is not None else None,
        world_time=wt0,
        law_rigidity_map=law_rigidity_map,
    )
    arrive_pf = evaluate_phase_field_point(
        norm,
        coords=pts[-1].get("coords"),
        w_coords=pts[-1].get("w_coords"),
        zone_id=str(pts[-1]["zone_id"]) if pts[-1].get("zone_id") is not None else None,
        world_time=wt1,
        law_rigidity_map=law_rigidity_map,
    )

    depart_cal = (
        CalendarProjection.from_dict(depart_pf["calendar"]).project(wt0)
        if isinstance(depart_pf.get("calendar"), dict)
        else None
    )
    arrive_cal = (
        CalendarProjection.from_dict(arrive_pf["calendar"]).project(wt1)
        if isinstance(arrive_pf.get("calendar"), dict)
        else None
    )

    if arrive_pf["effective_local_time"] is None:
        induced_shift: float | None = None
    else:
        induced_shift = round(proper_time_acc - dur + (arrive_pf["phase_offset"] - depart_pf["phase_offset"]), 6)

    scar_triggered = memory_entropy_acc >= scar_threshold and scar_threshold > 0.0
    receipt = EvaluationReceipt(
        status="verified",
        details={
            "domain_id": domain_id,
            "segments": len(pts) - 1,
            "samples_per_segment": n_sub,
            "law_rigidity": round(rigidity, 6),
            "scar_triggered": scar_triggered,
        },
    )
    return PathTransitResult(
        world_time_start=wt0,
        world_time_end=wt1,
        proper_time_delta=round(proper_time_acc, 6),
        induced_local_shift=induced_shift,
        memory_entropy_acc=round(memory_entropy_acc, 6),
        scar_triggered=scar_triggered,
        causal_latency=round(causal_latency_acc, 6),
        departure_calendar=depart_cal,
        arrival_calendar=arrive_cal,
        segment_samples=samples_out,
        receipt=receipt,
    )


def build_temporal_field_projection(
    effective_temporal_regimes: dict[str, dict[str, Any]] | None,
    *,
    rigidity_map: dict[str, float] | None = None,
    anomalies: list[dict[str, Any]] | None = None,
    fracture_intensity: float = 0.0,
    law_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Serialize domain-neutral temporal field state for frontend shaders and HUD evaluators."""
    zones_out: list[dict[str, Any]] = []
    lon_slope = 0.0
    ocean_freq = 36.0
    enabled = False

    for did, rspec in sorted((effective_temporal_regimes or {}).items()):
        if not isinstance(rspec, dict):
            continue
        fs = _extract_field_spec(rspec)
        if fs:
            if fs.get("enabled", True):
                enabled = True
            if fs.get("lon_phase_slope") is not None:
                lon_slope = float(fs["lon_phase_slope"])
            if fs.get("ocean_memory_carrier_freq") is not None:
                ocean_freq = float(fs["ocean_memory_carrier_freq"])
        for reg in _extract_phase_regions(rspec):
            z_dict = reg.to_dict()
            z_dict["domain_id"] = did
            z_dict["regime_code"] = PHASE_OPERATOR_TO_CODE.get(reg.phase_operator, 0)
            zones_out.append(z_dict)
            enabled = True

    return {
        "enabled": enabled,
        "lon_phase_slope": round(lon_slope, 6),
        "ocean_memory_carrier_freq": round(ocean_freq, 6),
        "zones": zones_out[:8],
        "rigidity_map": {
            str(k): round(float(v), 6) for k, v in (rigidity_map or {}).items()
        },
        "anomalies": copy.deepcopy(list(anomalies or [])),
        "fracture_intensity": round(max(0.0, min(1.0, float(fracture_intensity))), 6),
        "law_override": copy.deepcopy(
            law_override if isinstance(law_override, dict) else {"mode": "none", "quantize_hz": 0.0, "strength": 0.0}
        ),
    }


def evaluate_partial_order(
    events: list[dict[str, Any]],
    order_edges: list[dict[str, Any]],
    *,
    query_pairs: list[tuple[str, str]] | None = None,
) -> dict[str, Any]:
    """Evaluate relative partial-order temporal constraints (before/after/overlaps/incomparable).

    Uses pure standard-library graph reachability so partial_order_pool domains can
    represent relative ordering without fabricating scalar timestamps and honestly
    report ``incomparable`` whenever no precedence chain exists.
    """
    nodes: set[str] = set()
    for ev in events or []:
        if isinstance(ev, dict):
            eid = str(ev.get("event_id") or ev.get("id") or "")
            if eid:
                nodes.add(eid)

    adj: dict[str, set[str]] = {}
    same_pairs: set[tuple[str, str]] = set()
    overlap_pairs: set[tuple[str, str]] = set()

    for edge in order_edges or []:
        if not isinstance(edge, dict):
            continue
        u = str(edge.get("from_id") or edge.get("source_id") or "")
        v = str(edge.get("to_id") or edge.get("target_id") or "")
        rel = str(edge.get("relation") or edge.get("relation_type") or edge.get("contract_id") or edge.get("kind") or "before").strip().lower()
        if not u or not v:
            continue
        nodes.add(u)
        nodes.add(v)
        if rel in ("before", "causes", "precedes", "triggers", "causal_precedence"):
            adj.setdefault(u, set()).add(v)
        elif rel in ("after", "caused_by", "follows"):
            adj.setdefault(v, set()).add(u)
        elif rel in ("same_instant", "simultaneous"):
            same_pairs.add((u, v))
            same_pairs.add((v, u))
        elif rel in ("overlaps", "during"):
            overlap_pairs.add((u, v))
            overlap_pairs.add((v, u))

    # Detect cycles via DFS 3-coloring
    color: dict[str, int] = {n: 0 for n in nodes}
    stack: list[str] = []
    cycles: list[list[str]] = []

    def _dfs(u: str) -> None:
        color[u] = 1
        stack.append(u)
        for nxt in sorted(adj.get(u, ())):
            if color.get(nxt, 0) == 1:
                idx = stack.index(nxt)
                cycles.append(stack[idx:] + [nxt])
            elif color.get(nxt, 0) == 0:
                _dfs(nxt)
        stack.pop()
        color[u] = 2

    for n in sorted(nodes):
        if color[n] == 0:
            _dfs(n)

    # Transitive reachability map for precedence comparison
    reachable: dict[str, set[str]] = {}
    for start in sorted(nodes):
        seen: set[str] = set()
        queue = list(adj.get(start, ()))
        while queue:
            cur = queue.pop()
            if cur in seen:
                continue
            seen.add(cur)
            for nxt in adj.get(cur, ()):
                if nxt not in seen:
                    queue.append(nxt)
        reachable[start] = seen

    def _compare(a: str, b: str) -> str:
        if a == b or (a, b) in same_pairs:
            return "same_instant"
        a_before_b = b in reachable.get(a, ())
        b_before_a = a in reachable.get(b, ())
        if a_before_b and b_before_a:
            return "cyclic_conflict"
        if a_before_b:
            return "before"
        if b_before_a:
            return "after"
        if (a, b) in overlap_pairs:
            return "overlaps"
        return "incomparable"

    pair_results: dict[str, str] = {}
    for a, b in (query_pairs or []):
        pair_results[f"{a}::{b}"] = _compare(str(a), str(b))

    status = "counterexample" if cycles else "verified"
    receipt = EvaluationReceipt(
        status=status,
        details={
            "node_count": len(nodes),
            "cycle_count": len(cycles),
        },
    )
    return {
        "has_cycle": bool(cycles),
        "cycles": cycles,
        "relations": pair_results,
        "receipt": receipt.to_dict(),
    }
