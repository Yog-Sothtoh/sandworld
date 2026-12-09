"""Pure multi-axis projections for WorldSandbox V3 Layer 1 (Python stdlib only)."""

from __future__ import annotations

import copy
import math
from typing import Any

from world_sandbox.kernel.epistemics import IndexedClaim, RedactionMask
from world_sandbox.kernel.grounding import (
    compare_cardinals,
    evaluate_derived_domains,
    evaluate_grounding_and_contagion,
    evaluate_omnipresent_sync,
    evaluate_symbolic_collection_measure,
)
from world_sandbox.kernel.handles import SymbolicCollection
from world_sandbox.kernel.laws import evaluate_law_cascade
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.relations import Morphism
from world_sandbox.kernel.temporal import (
    build_temporal_field_projection,
    OrderStructure,
    compute_coupled_travel_delta,
    evaluate_domain_temporal_state,
    is_active_at,
)
from world_sandbox.packs.standard.spacetime import (
    ManifoldSpec,
    ScaleFrame,
    euclidean_distance,
    rebase_floating_origin,
    w_cross_section_radius,
)

DEFAULT_VISUAL_BINDING: dict[str, Any] = {
    "visual_mode": "parametric",
    "shape": "box",
    "color": "#4a7c9b",
    "opacity": 0.88,
    "scale": [1.0, 1.0, 1.0],
    "asset_ref": None,
    "plugin_url": None,
    "state_params": {},
}


def _as_dict(item: Any) -> dict[str, Any]:
    if isinstance(item, dict):
        return item
    if hasattr(item, "to_dict"):
        return item.to_dict()
    return dict(item)


def _records(snapshot: dict[str, Any], key: str) -> list[dict[str, Any]]:
    raw = snapshot.get(key) or []
    return [_as_dict(item) for item in raw]


def _dedupe_str_list(items: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for x in items:
        s = str(x)
        if s not in seen:
            seen.add(s)
            out.append(s)
    return out


def _build_branch_chain(
    snapshot: dict[str, Any],
    branch_id: str,
) -> tuple[dict[str, int], dict[str, float | None], dict[str, dict[str, Any]]]:
    """Return (branch_distance_map, fork_cutoffs, branch_records_by_id)."""
    branch_by_id: dict[str, dict[str, Any]] = {}
    for rec in _records(snapshot, "branches"):
        bid = str(rec.get("branch_id", "main"))
        branch_by_id[bid] = rec

    distances: dict[str, int] = {}
    fork_cutoffs: dict[str, float | None] = {}
    cur: str | None = branch_id
    dist = 0
    current_cutoff: float | None = None
    while cur is not None and cur not in distances:
        distances[cur] = dist
        fork_cutoffs[cur] = current_cutoff
        rec = branch_by_id.get(cur)
        if rec is None:
            if cur != "main" and "main" not in distances:
                distances["main"] = dist + 1
                fork_cutoffs["main"] = current_cutoff
            break
        parent = rec.get("parent_branch_id")
        fork_t = rec.get("fork_at_time")
        if fork_t is not None:
            ft = float(fork_t)
            current_cutoff = ft if current_cutoff is None else min(current_cutoff, ft)
        cur = str(parent) if parent is not None else None
        dist += 1
    return distances, fork_cutoffs, branch_by_id


def _resolve_revisions(
    snapshot: dict[str, Any],
    branch_id: str,
    requested_revision_id: str | None,
) -> tuple[str, dict[str, int], list[dict[str, Any]]]:
    """Resolve effective revision ID, ancestor rank map, and normalized revision list."""
    raw_revs = _records(snapshot, "revisions")
    rev_by_id: dict[str, dict[str, Any]] = {}
    ordered_revs: list[dict[str, Any]] = []
    for rec in raw_revs:
        rid = str(rec.get("revision_id", "rev_0"))
        if rid not in rev_by_id:
            ordered_revs.append(rec)
        rev_by_id[rid] = rec

    if "rev_0" not in rev_by_id:
        default_rev = {
            "revision_id": "rev_0",
            "parent_revision_id": None,
            "at_time": None,
            "label": "Initial",
            "branch_id": "main",
            "triggered_by_event_id": None,
        }
        rev_by_id["rev_0"] = default_rev
        ordered_revs.insert(0, default_rev)

    if requested_revision_id is not None:
        effective_rev = str(requested_revision_id)
    else:
        branch_revs = [r for r in ordered_revs if str(r.get("branch_id", "main")) == branch_id]
        pool = branch_revs if branch_revs else ordered_revs
        effective_rev = str(pool[-1].get("revision_id", "rev_0")) if pool else "rev_0"

    # Walk parent chain from effective_rev back to root
    chain_desc: list[str] = []
    seen: set[str] = set()
    cur: str | None = effective_rev
    while cur is not None and cur not in seen:
        seen.add(cur)
        chain_desc.append(cur)
        rec = rev_by_id.get(cur)
        parent = rec.get("parent_revision_id") if rec else None
        cur = str(parent) if parent is not None else None

    if "rev_0" not in seen and effective_rev != "rev_0":
        chain_desc.append("rev_0")

    chain_asc = list(reversed(chain_desc))
    rev_rank = {rid: idx for idx, rid in enumerate(chain_asc)}

    revisions_out = [
        {
            "revision_id": str(r.get("revision_id", "rev_0")),
            "parent_revision_id": r.get("parent_revision_id"),
            "at_time": float(r["at_time"]) if r.get("at_time") is not None else None,
            "label": str(r.get("label") or r.get("revision_id") or "Initial"),
            "branch_id": str(r.get("branch_id", "main")),
            "triggered_by_event_id": (
                str(r["triggered_by_event_id"])
                if r.get("triggered_by_event_id") is not None
                else None
            ),
        }
        for r in ordered_revs
    ]
    return effective_rev, rev_rank, revisions_out


def _record_visible(
    rec: dict[str, Any],
    *,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
    inclusive_end: bool = False,
    allow_post_fork_inheritance: bool = False,
) -> tuple[bool, int, int]:
    """Check visibility and return (visible, branch_distance, revision_rank)."""
    b = str(rec.get("branch_id", "main"))
    if b not in branch_distances:
        return False, 999, -1
    b_dist = branch_distances[b]

    r = str(rec.get("revision_id", "rev_0"))
    if r not in rev_rank:
        return False, b_dist, -1
    r_rank = rev_rank[r]

    vf = rec.get("valid_from")
    vt = rec.get("valid_to")
    vf_f = float(vf) if vf is not None else None
    vt_f = float(vt) if vt is not None else None

    if b_dist > 0 and not allow_post_fork_inheritance:
        cutoff = fork_cutoffs.get(b)
        if cutoff is not None and vf_f is not None and vf_f > cutoff:
            return False, b_dist, r_rank

    if not is_active_at(vf_f, vt_f, t, inclusive_end=inclusive_end):
        return False, b_dist, r_rank

    return True, b_dist, r_rank


def _compute_time_bounds(
    snapshot: dict[str, Any],
    *,
    branch_id: str | None = None,
    axis_mode: str = "world_time",
) -> list[float]:
    times: list[float] = []

    def _collect(val: Any) -> None:
        if val is not None:
            try:
                times.append(float(val))
            except (TypeError, ValueError):
                pass

    if axis_mode == "sequence_order":
        for order in _records(snapshot, "order_structures"):
            for item in order.get("items") or []:
                if isinstance(item, dict):
                    _collect(item.get("order_key"))
        if times:
            return [min(times), max(times)]

    if axis_mode == "proper_time":
        for rec in _records(snapshot, "proper_time_steps"):
            if branch_id is not None:
                rec_b = str(rec.get("branch_id", "main"))
                if rec_b != branch_id and rec_b != "main":
                    continue
            _collect(rec.get("tau"))
        if times:
            return [min(times), max(times)]

    for key, fields in (
        ("spatial_anchors", ("valid_from", "valid_to")),
        ("states", ("valid_from", "valid_to")),
        ("visual_bindings", ("valid_from", "valid_to")),
        ("edges", ("valid_from", "valid_to")),
        ("hyperedges", ("valid_from", "valid_to")),
        ("entities", ("valid_from", "valid_to")),
        ("events", ("occurred_at", "occurred_end")),
        ("proper_time_steps", ("world_time",)),
        ("revisions", ("at_time",)),
        ("branches", ("fork_at_time", "merge_at_time")),
        ("claims", ("occurred_at", "valid_from", "valid_to")),
        ("law_bindings", ("valid_from", "valid_to")),
    ):
        for rec in _records(snapshot, key):
            if branch_id is not None and key not in ("branches", "revisions"):
                rec_b = str(rec.get("branch_id", "main"))
                if rec_b != branch_id and rec_b != "main":
                    continue
            for f in fields:
                _collect(rec.get(f))

    if not times:
        return [0.0, 10.0]
    lo = min(times)
    hi = max(times)
    return [float(lo), float(hi)]


def _map_sequence_order_to_world_time(
    snapshot: dict[str, Any],
    order_t: float | None,
) -> float | None:
    if order_t is None:
        return None
    best_item: dict[str, Any] | None = None
    best_key: float | None = None
    for order in _records(snapshot, "order_structures"):
        for raw_item in order.get("items") or []:
            if not isinstance(raw_item, dict):
                continue
            ok = raw_item.get("order_key")
            wt = raw_item.get("world_time")
            if ok is None or wt is None:
                continue
            ok_f = float(ok)
            if ok_f <= order_t and (best_key is None or ok_f >= best_key):
                best_key = ok_f
                best_item = raw_item
    if best_item is not None and best_item.get("world_time") is not None:
        return float(best_item["world_time"])
    return order_t


def _condition_state_matches(condition: Any, states: dict[str, Any]) -> tuple[bool, int]:
    """Return (matched, specificity_bonus) for VisualStateBinding.condition_state."""
    if condition is None or condition == "" or condition == {}:
        return True, 0
    if isinstance(condition, dict):
        for machine_id, expected in condition.items():
            if states.get(str(machine_id)) != expected:
                return False, 0
        return True, len(condition)
    if isinstance(condition, str):
        if "=" in condition:
            k, v = condition.split("=", 1)
            return str(states.get(k.strip())) == v.strip(), 1
        return any(str(val) == condition for val in states.values()), 1
    return False, 0


def _interpolate_linear_samples(samples: list[tuple[float, float]], t: float) -> float:
    """Piecewise linear interpolation over sorted (time, value) samples with endpoint clamping."""
    pts = sorted(samples, key=lambda pair: pair[0])
    if t <= pts[0][0]:
        return pts[0][1]
    if t >= pts[-1][0]:
        return pts[-1][1]
    for idx in range(len(pts) - 1):
        t0, v0 = pts[idx]
        t1, v1 = pts[idx + 1]
        if t0 <= t <= t1:
            if t1 <= t0:
                return v1
            ratio = (t - t0) / (t1 - t0)
            return v0 + (v1 - v0) * ratio
    return pts[-1][1]


def _find_resource_field_value(
    caps: list[dict[str, Any]],
    field_name: str,
    *,
    t: float | None = None,
) -> float | None:
    """Resolve a ResourceField numeric value, supporting `interpolation == 'linear'`."""
    matching: list[dict[str, Any]] = []
    for cap in caps or []:
        if not isinstance(cap, dict) or cap.get("capability_type") != "ResourceField":
            continue
        cfg = cap.get("config") or {}
        if cfg.get("name") != field_name:
            continue
        matching.append(cap)

    if not matching:
        return None

    # 1. Check inline linear samples/keyframes or start/end values on a matching capability
    if t is not None:
        tf = float(t)
        for cap in matching:
            cfg = cap.get("config") or {}
            interp = str(cfg.get("interpolation") or "step").strip().lower()
            if interp != "linear":
                continue

            raw_samples = cfg.get("samples") or cfg.get("keyframes") or cfg.get("points")
            if isinstance(raw_samples, list) and raw_samples:
                parsed: list[tuple[float, float]] = []
                for item in raw_samples:
                    if isinstance(item, dict):
                        st = item.get("t", item.get("time", item.get("at_time")))
                        sv = item.get("value")
                        if st is not None and sv is not None:
                            parsed.append((float(st), float(sv)))
                    elif isinstance(item, (list, tuple)) and len(item) >= 2:
                        if item[0] is not None and item[1] is not None:
                            parsed.append((float(item[0]), float(item[1])))
                if parsed:
                    return _interpolate_linear_samples(parsed, tf)

            start_v = cfg.get("start_value", cfg.get("value"))
            end_v = cfg.get("end_value", cfg.get("target_value"))
            vf = cap.get("valid_from")
            vt = cap.get("valid_to")
            if start_v is not None and end_v is not None and vf is not None and vt is not None:
                vf_f = float(vf)
                vt_f = float(vt)
                if vt_f > vf_f:
                    ratio = max(0.0, min(1.0, (tf - vf_f) / (vt_f - vf_f)))
                    return float(start_v) + (float(end_v) - float(start_v)) * ratio
                return float(end_v)

        # 2. Check multi-record ResourceField linear interpolation across valid_from timestamps
        has_linear = any(
            str((cap.get("config") or {}).get("interpolation") or "step").strip().lower() == "linear"
            for cap in matching
        )
        if has_linear:
            timed_pts: list[tuple[float, float]] = []
            for cap in matching:
                cfg = cap.get("config") or {}
                vf = cap.get("valid_from")
                if vf is not None and cfg.get("value") is not None:
                    timed_pts.append((float(vf), float(cfg["value"])))
            if len(timed_pts) >= 2:
                return _interpolate_linear_samples(timed_pts, tf)

    # 3. Default step / constant resolution
    for cap in matching:
        cfg = cap.get("config") or {}
        if cfg.get("value") is not None:
            return float(cfg["value"])
    return None


def _evaluate_law_condition(
    condition: Any,
    entities_by_id: dict[str, dict[str, Any]],
    states_by_entity: dict[str, dict[str, Any]],
    caps_by_entity: dict[str, list[dict[str, Any]]],
    *,
    t: float | None = None,
) -> bool:
    """Evaluate a declarative LawScopeBinding activation_condition against active state."""
    if condition is None or condition == {}:
        return True
    if not isinstance(condition, dict):
        return True

    target_eid = condition.get("entity_id") or condition.get("source_handle_id")
    if target_eid is not None:
        eid = str(target_eid)
        ent = entities_by_id.get(eid)
        if ent is None or (
            not bool(ent.get("in_world_exists", True))
            and str(ent.get("ontological_mode") or "") != "non_existent_active"
        ):
            return False
        if "state_machine" in condition and "equals" in condition:
            actual = states_by_entity.get(eid, {}).get(str(condition["state_machine"]))
            if actual != condition["equals"]:
                return False
        if "resource_field" in condition:
            field_name = str(condition["resource_field"])
            min_val = condition.get("min_value")
            max_val = condition.get("max_value")
            found_val = _find_resource_field_value(
                caps_by_entity.get(eid, []),
                field_name,
                t=t,
            )
            if found_val is None:
                return False
            if min_val is not None and found_val < float(min_val):
                return False
            if max_val is not None and found_val > float(max_val):
                return False
    return True


def _collect_relation_contracts(snapshot: dict[str, Any]) -> dict[str, dict[str, Any]]:
    contracts: dict[str, dict[str, Any]] = {}
    reg_rc = (snapshot.get("registries") or {}).get("relation_contracts") or {}
    if isinstance(reg_rc, dict):
        for cid, spec in reg_rc.items():
            if isinstance(spec, dict):
                contracts[str(cid)] = copy.deepcopy(spec)
    for rec in _records(snapshot, "relation_contracts"):
        cid = str(rec.get("contract_id") or "")
        if cid:
            contracts[cid] = copy.deepcopy(rec)
    return contracts


def _collect_rule_profiles(snapshot: dict[str, Any]) -> dict[str, dict[str, Any]]:
    raw = (snapshot.get("registries") or {}).get("rule_profiles") or {}
    if not isinstance(raw, dict):
        return {}
    return {str(k): copy.deepcopy(v) for k, v in raw.items() if isinstance(v, dict)}


def _resolve_base_temporal_regimes(
    snapshot: dict[str, Any],
    *,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> dict[str, dict[str, Any]]:
    chosen: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, rec in enumerate(_records(snapshot, "temporal_regimes")):
        did = str(rec.get("domain_id") or "")
        if not did:
            continue
        vis, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
            allow_post_fork_inheritance=True,
        )
        if not vis:
            continue
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        if did not in chosen or score > chosen[did][0]:
            chosen[did] = (score, copy.deepcopy(rec))
    return {did: pair[1] for did, pair in chosen.items()}


def _normalize_law_condition_compat(
    cond: Any,
    *,
    entities_by_id: dict[str, dict[str, Any]],
    states_by_entity: dict[str, dict[str, Any]],
    caps_by_entity: dict[str, list[dict[str, Any]]],
    t: float | None = None,
) -> Any:
    """Adapt legacy state_machine / resource_field conditions cleanly for evaluate_law_cascade."""
    if not isinstance(cond, dict):
        return cond
    out = copy.deepcopy(cond)
    if "state_machine" in out and "machine_id" not in out:
        out["machine_id"] = out["state_machine"]
    if "state" in out and isinstance(out["state"], dict):
        if "state_machine" in out["state"] and "machine_id" not in out["state"]:
            out["state"]["machine_id"] = out["state"]["state_machine"]
    if "all" in out and isinstance(out["all"], list):
        out["all"] = [
            _normalize_law_condition_compat(
                sub,
                entities_by_id=entities_by_id,
                states_by_entity=states_by_entity,
                caps_by_entity=caps_by_entity,
                t=t,
            )
            for sub in out["all"]
        ]
    if "any" in out and isinstance(out["any"], list):
        out["any"] = [
            _normalize_law_condition_compat(
                sub,
                entities_by_id=entities_by_id,
                states_by_entity=states_by_entity,
                caps_by_entity=caps_by_entity,
                t=t,
            )
            for sub in out["any"]
        ]
    if "not" in out:
        out["not"] = _normalize_law_condition_compat(
            out["not"],
            entities_by_id=entities_by_id,
            states_by_entity=states_by_entity,
            caps_by_entity=caps_by_entity,
            t=t,
        )
    if "resource_field" in out:
        ok = _evaluate_law_condition(out, entities_by_id, states_by_entity, caps_by_entity, t=t)
        return bool(ok)
    return out


_COUPLING_RESERVED_KEYS: frozenset[str] = frozenset(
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


def _coupling_rule_key_set(coupling_rule: Any) -> set[str]:
    if not isinstance(coupling_rule, dict):
        return set()
    keys: set[str] = set()
    for k, v in coupling_rule.items():
        if k not in _COUPLING_RESERVED_KEYS and isinstance(v, dict):
            keys.add(str(k))
    for sub_k in ("entities", "regions", "zones"):
        sub = coupling_rule.get(sub_k)
        if isinstance(sub, dict):
            for k, v in sub.items():
                if isinstance(v, dict):
                    keys.add(str(k))
    return keys


def _resolve_coupled_zone_id(
    entity_id: str,
    *,
    parent_of: dict[str, str | None],
    anchor_out: dict[str, Any] | None,
    coupling_keys: set[str],
) -> str | None:
    """Walk containment ancestors to find the nearest region key matched by coupling_rule."""
    if entity_id in coupling_keys:
        return entity_id
    cur = parent_of.get(entity_id)
    if cur is None and anchor_out is not None and anchor_out.get("container_id"):
        cur = str(anchor_out["container_id"])
    fallback = cur
    seen: set[str] = {entity_id}
    while cur is not None and cur not in seen:
        seen.add(cur)
        if cur in coupling_keys:
            return cur
        cur = parent_of.get(cur)
    return fallback


def _extract_cardinal_rank(
    raw_ent: dict[str, Any],
    domain_manifold: ManifoldSpec | None,
) -> dict[str, Any] | None:
    """Extract and normalize cardinal rank descriptor from entity attrs or domain manifold."""
    attrs = raw_ent.get("attrs") if isinstance(raw_ent.get("attrs"), dict) else {}
    candidate: Any = None
    source: str | None = None

    for key in ("cardinality", "cardinal", "cardinal_descriptor", "cardinal_rank"):
        if attrs.get(key) is not None:
            candidate = attrs[key]
            source = f"entity.attrs.{key}"
            break

    if candidate is None and attrs.get("cardinal_tier") is not None:
        tier_val = str(attrs["cardinal_tier"])
        candidate = {
            "kind": "transfinite" if ("inf" in tier_val.lower() or "aleph" in tier_val.lower() or "∞" in tier_val) else "finite",
            "tier": tier_val,
            "rank": attrs.get("cardinal_rank_num"),
        }
        source = "entity.attrs.cardinal_tier"

    if candidate is None and domain_manifold is not None:
        m_dict = domain_manifold.to_dict()
        if m_dict.get("cardinality") is not None:
            candidate = m_dict["cardinality"]
            source = f"manifold.{domain_manifold.manifold_id}.cardinality"
        elif isinstance(m_dict.get("dimensions"), dict):
            candidate = m_dict["dimensions"]
            source = f"manifold.{domain_manifold.manifold_id}.dimensions"

    if candidate is None:
        return None

    if isinstance(candidate, dict):
        cmp_res = compare_cardinals(candidate, candidate)
        return {
            "kind": cmp_res["left_kind"],
            "tier": candidate.get("tier"),
            "rank": cmp_res["left_rank"],
            "value": candidate.get("value"),
            "source": source,
            "receipt_status": cmp_res["receipt_status"],
        }
    if isinstance(candidate, (int, float)) and not isinstance(candidate, bool):
        cmp_res = compare_cardinals(candidate, candidate)
        return {
            "kind": cmp_res["left_kind"],
            "tier": None,
            "rank": cmp_res["left_rank"],
            "value": candidate if cmp_res["left_kind"] == "finite" else None,
            "source": source,
            "receipt_status": cmp_res["receipt_status"],
        }
    if isinstance(candidate, str) and candidate.strip():
        s = candidate.strip()
        s_low = s.lower()
        kind = (
            s_low
            if s_low in ("finite", "countable_infinite", "uncountable", "transfinite")
            else ("transfinite" if ("inf" in s_low or "aleph" in s_low or "∞" in s) else "unknown")
        )
        return {
            "kind": kind,
            "tier": s,
            "rank": None,
            "value": None,
            "source": source,
            "receipt_status": "approximate",
        }
    return None


def _resolve_active_entities(
    snapshot: dict[str, Any],
    *,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> dict[str, dict[str, Any]]:
    chosen: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, rec in enumerate(_records(snapshot, "entities")):
        eid = str(rec.get("entity_id", ""))
        if not eid:
            continue
        visible, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
            allow_post_fork_inheritance=True,
        )
        if not visible:
            continue
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        if eid not in chosen or score > chosen[eid][0]:
            chosen[eid] = (score, rec)
    return {eid: pair[1] for eid, pair in chosen.items()}


def _resolve_active_anchors(
    snapshot: dict[str, Any],
    *,
    entity_ids: set[str],
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> dict[str, dict[str, Any]]:
    raw_anchors = _records(snapshot, "spatial_anchors")
    by_entity_strict: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    by_entity_inclusive: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}

    for idx, rec in enumerate(raw_anchors):
        eid = str(rec.get("entity_id", ""))
        if eid not in entity_ids:
            continue
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")

        vis_strict, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=False,
        )
        if vis_strict:
            score = (-b_dist, r_rank, vf_key, idx)
            if eid not in by_entity_strict or score > by_entity_strict[eid][0]:
                by_entity_strict[eid] = (score, rec)
            continue

        vis_inc, b_dist2, r_rank2 = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if vis_inc:
            score2 = (-b_dist2, r_rank2, vf_key, idx)
            if eid not in by_entity_inclusive or score2 > by_entity_inclusive[eid][0]:
                by_entity_inclusive[eid] = (score2, rec)

    resolved: dict[str, dict[str, Any]] = {}
    for eid in entity_ids:
        picked = by_entity_strict.get(eid) or by_entity_inclusive.get(eid)
        if picked is not None:
            resolved[eid] = picked[1]
    return resolved


def _pad_coords_3d(raw_coords: Any) -> list[float]:
    if not isinstance(raw_coords, (list, tuple)):
        return [0.0, 0.0, 0.0]
    vals = [float(x) for x in raw_coords]
    while len(vals) < 3:
        vals.append(0.0)
    return vals


def _collect_visible_proper_time_steps(
    snapshot: dict[str, Any],
    *,
    entity_ids: set[str] | None,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
) -> dict[str, list[dict[str, Any]]]:
    """Collect branch/revision-visible ProperTimeStep records deduplicated by (entity_id, step_id)."""
    chosen: dict[tuple[str, str], tuple[tuple[int, int, int], dict[str, Any]]] = {}
    for idx, step in enumerate(_records(snapshot, "proper_time_steps")):
        eid = str(step.get("entity_id", ""))
        if not eid or (entity_ids is not None and eid not in entity_ids):
            continue
        vis, b_dist, r_rank = _record_visible(
            step,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
            inclusive_end=True,
        )
        if not vis:
            continue
        if b_dist > 0:
            b_key = str(step.get("branch_id", "main"))
            f_cut = fork_cutoffs.get(b_key)
            wt = step.get("world_time")
            if f_cut is not None and wt is not None and float(wt) > f_cut:
                continue
        step_id = str(step.get("step_id") or f"__pt_{idx}")
        score = (-b_dist, r_rank, idx)
        key = (eid, step_id)
        if key not in chosen or score > chosen[key][0]:
            chosen[key] = (score, step)

    by_entity: dict[str, list[dict[str, Any]]] = {}
    for (eid, _), (_, step) in chosen.items():
        by_entity.setdefault(eid, []).append(step)
    return by_entity


def _apply_proper_time_anchors(
    snapshot: dict[str, Any],
    *,
    anchors_by_entity: dict[str, dict[str, Any]],
    entity_ids: set[str],
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
    axis_mode: str = "world_time",
) -> dict[str, dict[str, Any]]:
    """Resolve/interpolate ProperTimeStep coords and container_id into active anchors."""
    if t is None:
        return anchors_by_entity
    steps_by_entity = _collect_visible_proper_time_steps(
        snapshot,
        entity_ids=entity_ids,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
    )
    if not steps_by_entity:
        return anchors_by_entity

    use_tau = axis_mode == "proper_time"
    target_t = float(t)
    updated = dict(anchors_by_entity)

    for eid, raw_steps in steps_by_entity.items():
        if not raw_steps:
            continue
        if use_tau:
            ordered = sorted(
                raw_steps,
                key=lambda s: (float(s.get("tau", 0.0)), float(s.get("world_time", 0.0))),
            )
            axis_vals = [float(s.get("tau", 0.0)) for s in ordered]
        else:
            ordered = sorted(
                raw_steps,
                key=lambda s: (float(s.get("world_time", 0.0)), float(s.get("tau", 0.0))),
            )
            axis_vals = [float(s.get("world_time", 0.0)) for s in ordered]

        resolved_coords: list[float]
        resolved_container: str | None

        if len(ordered) == 1 or target_t <= axis_vals[0]:
            resolved_coords = _pad_coords_3d(ordered[0].get("coords"))
            raw_cid = ordered[0].get("container_id")
            resolved_container = str(raw_cid) if raw_cid is not None else None
        elif target_t >= axis_vals[-1]:
            resolved_coords = _pad_coords_3d(ordered[-1].get("coords"))
            raw_cid = ordered[-1].get("container_id")
            resolved_container = str(raw_cid) if raw_cid is not None else None
        else:
            s0 = ordered[0]
            s1 = ordered[-1]
            t0 = axis_vals[0]
            t1 = axis_vals[-1]
            for i in range(len(ordered) - 1):
                if axis_vals[i] <= target_t <= axis_vals[i + 1]:
                    s0, s1 = ordered[i], ordered[i + 1]
                    t0, t1 = axis_vals[i], axis_vals[i + 1]
                    break
            c0 = _pad_coords_3d(s0.get("coords"))
            c1 = _pad_coords_3d(s1.get("coords"))
            if abs(target_t - t0) <= 1e-9 or abs(t1 - t0) <= 1e-12:
                resolved_coords = list(c0)
                raw_cid = s0.get("container_id")
                resolved_container = str(raw_cid) if raw_cid is not None else None
            elif abs(target_t - t1) <= 1e-9:
                resolved_coords = list(c1)
                raw_cid = s1.get("container_id")
                resolved_container = str(raw_cid) if raw_cid is not None else None
            else:
                alpha = (target_t - t0) / (t1 - t0)
                max_dim = max(len(c0), len(c1))
                resolved_coords = [
                    (c0[d] if d < len(c0) else 0.0)
                    + ((c1[d] if d < len(c1) else 0.0) - (c0[d] if d < len(c0) else 0.0)) * alpha
                    for d in range(max_dim)
                ]
                raw_cid = s0.get("container_id")
                if raw_cid is None:
                    raw_cid = s1.get("container_id")
                resolved_container = str(raw_cid) if raw_cid is not None else None

        existing = updated.get(eid)
        if existing is not None:
            merged = copy.deepcopy(existing)
            merged["coords"] = list(resolved_coords)
            if resolved_container is not None:
                merged["container_id"] = resolved_container
            updated[eid] = merged
        else:
            updated[eid] = {
                "anchor_id": f"pt_anchor:{eid}",
                "entity_id": eid,
                "coords": list(resolved_coords),
                "w_coords": [],
                "stratum": 0,
                "precision": "exact",
                "coarse_radius": None,
                "transit_from": None,
                "transit_to": None,
                "transit_progress": None,
                "container_id": resolved_container,
                "scale_frame_id": None,
            }
    return updated


def _collect_full_redacted_entity_ids(
    snapshot: dict[str, Any],
    *,
    branch_id: str,
    revision_id: str | None,
    t: float | None,
    observer_id: str,
    observer_class: str | None,
) -> set[str]:
    """Return all target_ids actively full_redact-ed for observer_id at (branch_id, revision_id, t)."""
    branch_distances, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
    _, rev_rank, _ = _resolve_revisions(snapshot, branch_id, revision_id)
    out: set[str] = set()
    for raw_mask in _records(snapshot, "redactions"):
        vis, _, _ = _record_visible(
            raw_mask,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if not vis:
            continue
        mask = RedactionMask.from_dict(raw_mask)
        if mask.mode == "full_redact" and mask.applies_to(observer_id, observer_class):
            out.update(mask.target_ids)
    return out


def _append_paraconsistent_state_entry(
    entries: list[dict[str, Any]],
    *,
    value: Any,
    branch_id: str,
    modality: str = "paraconsistent_both",
    merge_policy: str = "paraconsistent_union",
) -> None:
    for existing in entries:
        if existing.get("value") == value and str(existing.get("branch_id", "")) == branch_id:
            return
    entries.append(
        {
            "value": copy.deepcopy(value),
            "branch_id": str(branch_id),
            "modality": str(modality),
            "merge_policy": str(merge_policy),
        }
    )


def _resolve_active_states_detailed(
    snapshot: dict[str, Any],
    *,
    entity_ids: set[str],
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> tuple[
    dict[str, dict[str, Any]],
    dict[str, set[str]],
    dict[tuple[str, str], dict[str, Any]],
    dict[str, dict[str, list[dict[str, Any]]]],
    dict[tuple[str, str], list[dict[str, Any]]],
]:
    best_strict: dict[tuple[str, str], tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    best_inc: dict[tuple[str, str], tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    visible_strict: dict[tuple[str, str], list[tuple[tuple[int, int, float, int], dict[str, Any]]]] = {}
    visible_inc: dict[tuple[str, str], list[tuple[tuple[int, int, float, int], dict[str, Any]]]] = {}

    for idx, rec in enumerate(_records(snapshot, "states")):
        eid = str(rec.get("entity_id", ""))
        mid = str(rec.get("machine_id", ""))
        if eid not in entity_ids or not mid:
            continue
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        key = (eid, mid)

        vis_s, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=False,
        )
        if vis_s:
            score = (-b_dist, r_rank, vf_key, idx)
            visible_strict.setdefault(key, []).append((score, rec))
            if key not in best_strict or score > best_strict[key][0]:
                best_strict[key] = (score, rec)
            continue

        vis_i, b_dist2, r_rank2 = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if vis_i:
            score2 = (-b_dist2, r_rank2, vf_key, idx)
            visible_inc.setdefault(key, []).append((score2, rec))
            if key not in best_inc or score2 > best_inc[key][0]:
                best_inc[key] = (score2, rec)

    states_by_entity: dict[str, dict[str, Any]] = {eid: {} for eid in entity_ids}
    modalities_by_entity: dict[str, set[str]] = {eid: set() for eid in entity_ids}
    winning_records: dict[tuple[str, str], dict[str, Any]] = {}
    paraconsistent_states: dict[str, dict[str, list[dict[str, Any]]]] = {}
    all_keys = set(best_strict.keys()) | set(best_inc.keys())
    for key in sorted(all_keys):
        eid, mid = key
        picked = best_strict.get(key) or best_inc.get(key)
        if picked is not None:
            rec = picked[1]
            winning_records[key] = rec
            states_by_entity[eid][mid] = copy.deepcopy(rec.get("value"))
            mod = str(rec.get("modality", "actual"))
            if mod != "actual":
                modalities_by_entity[eid].add(mod)

            # Collect already-materialized paraconsistent coexisting records without duplication
            pool = visible_strict.get(key) or visible_inc.get(key) or []
            has_para = any(
                str(r.get("modality", "actual")) == "paraconsistent_both"
                or str((r.get("metadata") or {}).get("merge_policy") or "")
                in ("paraconsistent_union", "braided_layers")
                for _, r in pool
            )
            if has_para:
                best_b_rev = max((sc[0], sc[1]) for sc, _ in pool)
                top_recs = [r for sc, r in pool if (sc[0], sc[1]) == best_b_rev]
                coexist_list: list[dict[str, Any]] = []
                for r in top_recs:
                    r_meta = r.get("metadata") if isinstance(r.get("metadata"), dict) else {}
                    origin_br = str(r_meta.get("merged_from_branch") or r.get("branch_id", "main"))
                    r_pol = str(r_meta.get("merge_policy") or "paraconsistent_union")
                    r_mod = str(r.get("modality", "actual"))
                    if r_mod == "actual":
                        r_mod = "paraconsistent_both"
                    _append_paraconsistent_state_entry(
                        coexist_list,
                        value=r.get("value"),
                        branch_id=origin_br,
                        modality=r_mod,
                        merge_policy=r_pol,
                    )
                if len(coexist_list) >= 2:
                    modalities_by_entity[eid].add("paraconsistent_both")
                    paraconsistent_states.setdefault(eid, {})[mid] = coexist_list

    visible_records_by_key: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for key in all_keys:
        pool = visible_strict.get(key) or visible_inc.get(key) or []
        visible_records_by_key[key] = [r for _, r in pool]
    return (
        states_by_entity,
        modalities_by_entity,
        winning_records,
        paraconsistent_states,
        visible_records_by_key,
    )


def _resolve_active_states(
    snapshot: dict[str, Any],
    *,
    entity_ids: set[str],
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> tuple[dict[str, dict[str, Any]], dict[str, set[str]]]:
    states_by_entity, modalities_by_entity, _, _, _ = _resolve_active_states_detailed(
        snapshot,
        entity_ids=entity_ids,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=t,
    )
    return states_by_entity, modalities_by_entity


def _resolve_active_capabilities(
    snapshot: dict[str, Any],
    *,
    entity_ids: set[str],
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> dict[str, list[dict[str, Any]]]:
    chosen: dict[tuple[str, str], tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, rec in enumerate(_records(snapshot, "capabilities")):
        eid = str(rec.get("entity_id", ""))
        if eid not in entity_ids:
            continue
        vis, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if not vis:
            continue
        cap_key = str(rec.get("capability_id") or f"{rec.get('capability_type')}:{rec.get('scope_ref')}:{idx}")
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        slot = (eid, cap_key)
        if slot not in chosen or score > chosen[slot][0]:
            chosen[slot] = (score, rec)

    by_entity: dict[str, list[dict[str, Any]]] = {eid: [] for eid in entity_ids}
    for (eid, _), (_, rec) in chosen.items():
        by_entity[eid].append(
            {
                "capability_id": str(rec.get("capability_id", "")),
                "capability_type": str(rec.get("capability_type", "Occupant")),
                "scope_ref": str(rec.get("scope_ref", "self")),
                "config": copy.deepcopy(dict(rec.get("config") or {})),
                "valid_from": rec.get("valid_from"),
                "valid_to": rec.get("valid_to"),
            }
        )
    return by_entity


def _resolve_active_visual(
    bindings: list[dict[str, Any]],
    *,
    entity_id: str,
    entity_states: dict[str, Any],
    observer_id: str,
    observer_class: str | None,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> dict[str, Any]:
    best_strict: tuple[tuple[int, int, int, int, float, int], dict[str, Any]] | None = None
    best_inc: tuple[tuple[int, int, int, int, float, int], dict[str, Any]] | None = None

    for idx, rec in enumerate(bindings):
        if str(rec.get("entity_id", "")) != entity_id:
            continue
        b_obs_cls = rec.get("observer_class")
        if observer_id == "omniscient":
            if b_obs_cls is not None and str(b_obs_cls) != "omniscient":
                continue
            obs_spec = 1 if b_obs_cls == "omniscient" else 0
        else:
            if b_obs_cls is None:
                obs_spec = 0
            elif str(b_obs_cls) == observer_id:
                obs_spec = 3
            elif observer_class is not None and str(b_obs_cls) == observer_class:
                obs_spec = 2
            else:
                continue

        cond_ok, cond_spec = _condition_state_matches(rec.get("condition_state"), entity_states)
        if not cond_ok:
            continue

        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")

        vis_s, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=False,
        )
        if vis_s:
            score = (obs_spec, cond_spec, -b_dist, r_rank, vf_key, idx)
            if best_strict is None or score > best_strict[0]:
                best_strict = (score, rec)
            continue

        vis_i, b_dist2, r_rank2 = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if vis_i:
            score2 = (obs_spec, cond_spec, -b_dist2, r_rank2, vf_key, idx)
            if best_inc is None or score2 > best_inc[0]:
                best_inc = (score2, rec)

    picked = best_strict or best_inc
    if picked is None:
        return copy.deepcopy(DEFAULT_VISUAL_BINDING)
    rec = picked[1]
    raw_scale = rec.get("scale")
    scale = [float(x) for x in raw_scale] if raw_scale else [1.0, 1.0, 1.0]
    return {
        "visual_mode": str(rec.get("visual_mode", "parametric")),
        "shape": str(rec.get("shape", "box")),
        "color": str(rec.get("color", "#4a7c9b")),
        "opacity": float(rec.get("opacity", 0.88)),
        "scale": scale,
        "asset_ref": rec.get("asset_ref"),
        "plugin_url": rec.get("plugin_url"),
        "state_params": copy.deepcopy(dict(rec.get("state_params") or {})),
    }


def _resolve_active_edges(
    snapshot: dict[str, Any],
    *,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> list[dict[str, Any]]:
    chosen: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, rec in enumerate(_records(snapshot, "edges")):
        edge_id = str(rec.get("edge_id") or f"edge_{idx}")
        vis, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if not vis:
            continue
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        if edge_id not in chosen or score > chosen[edge_id][0]:
            chosen[edge_id] = (score, rec)
    return [pair[1] for pair in chosen.values()]


def _resolve_active_hyperedges(
    snapshot: dict[str, Any],
    *,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
) -> list[dict[str, Any]]:
    chosen: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, rec in enumerate(_records(snapshot, "hyperedges")):
        he_id = str(rec.get("hyperedge_id") or f"hyperedge_{idx}")
        vis, b_dist, r_rank = _record_visible(
            rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=t,
            inclusive_end=True,
        )
        if not vis:
            continue
        vf = rec.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        if he_id not in chosen or score > chosen[he_id][0]:
            chosen[he_id] = (score, rec)
    return [pair[1] for pair in chosen.values()]


def _extract_visual_override(payload: dict[str, Any]) -> dict[str, Any] | None:
    if isinstance(payload.get("visual_override"), dict):
        return copy.deepcopy(payload["visual_override"])
    visual_keys = (
        "visual_mode",
        "shape",
        "color",
        "opacity",
        "scale",
        "asset_ref",
        "plugin_url",
        "state_params",
    )
    extracted = {k: copy.deepcopy(payload[k]) for k in visual_keys if k in payload}
    return extracted if extracted else None


def _node_differs(old_node: dict[str, Any], new_node: dict[str, Any]) -> bool:
    for field in (
        "name",
        "in_world_exists",
        "ontological_mode",
        "states",
        "visual_binding",
        "attrs",
        "active_events",
        "grounding_status",
        "contagion_effects",
        "capabilities",
        "zone",
    ):
        if old_node.get(field) != new_node.get(field):
            return True
    old_a = old_node.get("spatial_anchor")
    new_a = new_node.get("spatial_anchor")
    if (old_a is None) != (new_a is None):
        return True
    if old_a is not None and new_a is not None:
        for af in ("coords", "container_id", "stratum", "precision", "w_coords"):
            if old_a.get(af) != new_a.get(af):
                return True
    return False


def project_scene(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    axis_mode: str = "world_time",
    branch_id: str = "main",
    revision_id: str | None = None,
    compare_revision_id: str | None = None,
    observer_id: str = "omniscient",
    root_id: str | None = None,
    w_slice: float | None = None,
    depth_budget: int = 12,
) -> dict[str, Any]:
    """Project a self-describing spatiotemporal scene frame with graded EvaluationReceipt."""
    sandbox_id = str(snapshot.get("sandbox_id", ""))
    receipt = EvaluationReceipt(status="verified")

    branch_distances, fork_cutoffs, branch_by_id = _build_branch_chain(snapshot, branch_id)
    effective_revision_id, rev_rank, revisions_out = _resolve_revisions(
        snapshot, branch_id, revision_id
    )
    time_bounds = _compute_time_bounds(snapshot, branch_id=branch_id, axis_mode=axis_mode)
    query_t = float(t) if t is not None else float(time_bounds[0])
    eval_t = (
        _map_sequence_order_to_world_time(snapshot, query_t)
        if axis_mode == "sequence_order"
        else query_t
    )

    # Identify active branch merges targeting or declared by this branch at eval_t
    active_branch_merges: list[dict[str, Any]] = []
    seen_merge_others: set[str] = set()
    for b_id_key in sorted(branch_by_id.keys()):
        b_rec = branch_by_id[b_id_key]
        src_bid = str(b_rec.get("branch_id") or b_id_key)
        tgt_bid = str(b_rec.get("merge_target_branch_id") or "")
        if not tgt_bid or src_bid == tgt_bid:
            continue
        merge_t = b_rec.get("merge_at_time")
        if merge_t is not None and (eval_t is None or eval_t < float(merge_t)):
            continue
        policy = str(b_rec.get("merge_policy") or "select_winner")
        b_meta = b_rec.get("metadata") if isinstance(b_rec.get("metadata"), dict) else {}
        winner_bid = b_meta.get("winner_branch_id")
        if tgt_bid == branch_id and src_bid not in seen_merge_others:
            seen_merge_others.add(src_bid)
            active_branch_merges.append(
                {
                    "source_branch_id": src_bid,
                    "target_branch_id": tgt_bid,
                    "other_branch_id": src_bid,
                    "other_role": "source",
                    "merge_policy": policy,
                    "merge_at_time": float(merge_t) if merge_t is not None else None,
                    "winner_branch_id": str(winner_bid) if winner_bid is not None else None,
                }
            )
            if policy in ("paraconsistent_union", "braided_layers"):
                receipt.elevate_status("assumed_by_axiom")
                receipt.add_assumption(f"branch_merged:{src_bid}->{tgt_bid}:{policy}")
        elif src_bid == branch_id and tgt_bid not in seen_merge_others:
            seen_merge_others.add(tgt_bid)
            active_branch_merges.append(
                {
                    "source_branch_id": src_bid,
                    "target_branch_id": tgt_bid,
                    "other_branch_id": tgt_bid,
                    "other_role": "target",
                    "merge_policy": policy,
                    "merge_at_time": float(merge_t) if merge_t is not None else None,
                    "winner_branch_id": str(winner_bid) if winner_bid is not None else None,
                }
            )
            if policy in ("paraconsistent_union", "braided_layers"):
                receipt.elevate_status("assumed_by_axiom")
                receipt.add_assumption(f"branch_merged:{src_bid}->{tgt_bid}:{policy}")

    entities_by_id = _resolve_active_entities(
        snapshot,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    entity_ids = set(entities_by_id.keys())

    caps_by_entity = _resolve_active_capabilities(
        snapshot,
        entity_ids=entity_ids,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    anchors_by_entity = _resolve_active_anchors(
        snapshot,
        entity_ids=entity_ids,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    anchors_by_entity = _apply_proper_time_anchors(
        snapshot,
        anchors_by_entity=anchors_by_entity,
        entity_ids=entity_ids,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=query_t if axis_mode == "proper_time" else eval_t,
        axis_mode=axis_mode,
    )
    (
        states_by_entity,
        state_modalities,
        base_state_records,
        paraconsistent_states_by_entity,
        base_visible_state_records,
    ) = _resolve_active_states_detailed(
        snapshot,
        entity_ids=entity_ids,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    active_edges = _resolve_active_edges(
        snapshot,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    active_hyperedges_raw = _resolve_active_hyperedges(
        snapshot,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )

    # Dynamic branch merge projection for unmaterialized (and idempotent for materialized) merges
    if active_branch_merges:
        edge_ids_seen = {str(e.get("edge_id") or "") for e in active_edges}
        he_ids_seen = {str(h.get("hyperedge_id") or "") for h in active_hyperedges_raw}
        for merge_spec in active_branch_merges:
            other_bid = str(merge_spec["other_branch_id"])
            other_role = str(merge_spec["other_role"])
            policy = str(merge_spec["merge_policy"])
            winner_bid = merge_spec.get("winner_branch_id")

            is_paraconsistent = policy in ("paraconsistent_union", "braided_layers")
            if policy in ("prefer_source", "overwrite"):
                prefer_other = other_role == "source"
            elif policy == "prefer_target":
                prefer_other = other_role == "target"
            elif policy == "select_winner":
                if winner_bid is not None:
                    prefer_other = str(winner_bid) == other_bid
                else:
                    prefer_other = other_role == "target"
            else:
                prefer_other = False

            o_bdist, o_fcut, _ = _build_branch_chain(snapshot, other_bid)
            _, o_rev_rank, _ = _resolve_revisions(snapshot, other_bid, revision_id)

            o_entities = _resolve_active_entities(
                snapshot,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=eval_t,
            )
            o_eids = set(o_entities.keys())
            o_caps = _resolve_active_capabilities(
                snapshot,
                entity_ids=o_eids,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=eval_t,
            )
            o_anchors = _resolve_active_anchors(
                snapshot,
                entity_ids=o_eids,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=eval_t,
            )
            o_anchors = _apply_proper_time_anchors(
                snapshot,
                anchors_by_entity=o_anchors,
                entity_ids=o_eids,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=query_t if axis_mode == "proper_time" else eval_t,
                axis_mode=axis_mode,
            )
            o_states, o_modalities, o_state_records, _, _ = _resolve_active_states_detailed(
                snapshot,
                entity_ids=o_eids,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=eval_t,
            )
            o_edges = _resolve_active_edges(
                snapshot,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=eval_t,
            )
            o_hyperedges = _resolve_active_hyperedges(
                snapshot,
                branch_distances=o_bdist,
                fork_cutoffs=o_fcut,
                rev_rank=o_rev_rank,
                t=eval_t,
            )

            # 1) Merge entities
            for eid, o_ent in o_entities.items():
                already_vis, _, _ = _record_visible(
                    o_ent,
                    branch_distances=branch_distances,
                    fork_cutoffs=fork_cutoffs,
                    rev_rank=rev_rank,
                    t=eval_t,
                    inclusive_end=True,
                    allow_post_fork_inheritance=False,
                )
                if already_vis:
                    continue
                if eid not in entities_by_id:
                    entities_by_id[eid] = copy.deepcopy(o_ent)
                    entity_ids.add(eid)
                    states_by_entity.setdefault(eid, {})
                    state_modalities.setdefault(eid, set())
                    caps_by_entity.setdefault(eid, [])
                elif prefer_other:
                    entities_by_id[eid] = copy.deepcopy(o_ent)

            # 2) Merge capabilities (deduplicated)
            for eid, cap_list in o_caps.items():
                if eid not in entity_ids:
                    continue
                cur_caps = caps_by_entity.setdefault(eid, [])
                seen_cap_keys = {
                    (c.get("capability_id"), c.get("capability_type"), c.get("scope_ref"))
                    for c in cur_caps
                }
                for cap in cap_list:
                    ckey = (cap.get("capability_id"), cap.get("capability_type"), cap.get("scope_ref"))
                    if ckey not in seen_cap_keys:
                        cur_caps.append(copy.deepcopy(cap))
                        seen_cap_keys.add(ckey)

            # 3) Merge spatial anchors
            for eid, o_anc in o_anchors.items():
                if eid not in entity_ids:
                    continue
                already_vis, _, _ = _record_visible(
                    o_anc,
                    branch_distances=branch_distances,
                    fork_cutoffs=fork_cutoffs,
                    rev_rank=rev_rank,
                    t=eval_t,
                    inclusive_end=True,
                )
                if already_vis:
                    continue
                if eid not in anchors_by_entity:
                    anchors_by_entity[eid] = copy.deepcopy(o_anc)
                elif prefer_other:
                    anchors_by_entity[eid] = copy.deepcopy(o_anc)
                elif is_paraconsistent:
                    cur_anc = anchors_by_entity[eid]
                    cur_sig = (cur_anc.get("coords"), cur_anc.get("container_id"), cur_anc.get("stratum"))
                    oth_sig = (o_anc.get("coords"), o_anc.get("container_id"), o_anc.get("stratum"))
                    if cur_sig != oth_sig:
                        state_modalities.setdefault(eid, set()).add("paraconsistent_both")

            # 4) Merge states (honoring prefer_target / prefer_source / paraconsistent_union)
            for (eid, mid), o_srec in o_state_records.items():
                if eid not in entity_ids:
                    continue
                already_vis, _, _ = _record_visible(
                    o_srec,
                    branch_distances=branch_distances,
                    fork_cutoffs=fork_cutoffs,
                    rev_rank=rev_rank,
                    t=eval_t,
                    inclusive_end=True,
                )
                if already_vis:
                    continue
                o_val = copy.deepcopy(o_srec.get("value"))
                o_mod = str(o_srec.get("modality", "actual"))
                cur_states = states_by_entity.setdefault(eid, {})
                if mid not in cur_states:
                    cur_states[mid] = o_val
                    base_state_records[(eid, mid)] = o_srec
                    if o_mod != "actual":
                        state_modalities.setdefault(eid, set()).add(o_mod)
                else:
                    cur_val = cur_states[mid]
                    if cur_val != o_val:
                        if prefer_other:
                            cur_states[mid] = o_val
                            base_state_records[(eid, mid)] = o_srec
                            if o_mod != "actual":
                                state_modalities.setdefault(eid, set()).add(o_mod)
                        elif is_paraconsistent:
                            state_modalities.setdefault(eid, set()).add("paraconsistent_both")
                            coexist_list = paraconsistent_states_by_entity.setdefault(eid, {}).setdefault(
                                mid, []
                            )
                            cur_srec = base_state_records.get((eid, mid)) or {}
                            cur_smeta = (
                                cur_srec.get("metadata")
                                if isinstance(cur_srec.get("metadata"), dict)
                                else {}
                            )
                            cur_origin = str(
                                cur_smeta.get("merged_from_branch")
                                or cur_srec.get("branch_id")
                                or branch_id
                            )
                            _append_paraconsistent_state_entry(
                                coexist_list,
                                value=cur_val,
                                branch_id=cur_origin,
                                modality="paraconsistent_both",
                                merge_policy=policy,
                            )
                            _append_paraconsistent_state_entry(
                                coexist_list,
                                value=o_val,
                                branch_id=other_bid,
                                modality="paraconsistent_both",
                                merge_policy=policy,
                            )
                    elif is_paraconsistent:
                        # Handle materialized clone with distinct state_id shadowing target's prior state
                        cur_srec = base_state_records.get((eid, mid)) or {}
                        cur_sid = str(cur_srec.get("state_id") or "")
                        o_sid = str(o_srec.get("state_id") or "")
                        if cur_sid and cur_sid == o_sid:
                            other_base_recs = [
                                r
                                for r in base_visible_state_records.get((eid, mid), [])
                                if str(r.get("state_id") or "") != o_sid and r.get("value") != o_val
                            ]
                            if other_base_recs:
                                orig_rec = other_base_recs[-1]
                                state_modalities.setdefault(eid, set()).add("paraconsistent_both")
                                coexist_list = paraconsistent_states_by_entity.setdefault(
                                    eid, {}
                                ).setdefault(mid, [])
                                _append_paraconsistent_state_entry(
                                    coexist_list,
                                    value=orig_rec.get("value"),
                                    branch_id=str(orig_rec.get("branch_id") or branch_id),
                                    modality="paraconsistent_both",
                                    merge_policy=policy,
                                )
                                _append_paraconsistent_state_entry(
                                    coexist_list,
                                    value=o_val,
                                    branch_id=other_bid,
                                    modality="paraconsistent_both",
                                    merge_policy=policy,
                                )

            # 5) Merge edges & hyperedges (deduplicated by ID)
            for e_rec in o_edges:
                eid_str = str(e_rec.get("edge_id") or "")
                if eid_str and eid_str not in edge_ids_seen:
                    active_edges.append(copy.deepcopy(e_rec))
                    edge_ids_seen.add(eid_str)
            for h_rec in o_hyperedges:
                hid_str = str(h_rec.get("hyperedge_id") or "")
                if hid_str and hid_str not in he_ids_seen:
                    active_hyperedges_raw.append(copy.deepcopy(h_rec))
                    he_ids_seen.add(hid_str)

    # Real Layer 0 grounding cascade & sympathetic contagion back-propagation
    relation_contracts_map = _collect_relation_contracts(snapshot)
    grounding_result = evaluate_grounding_and_contagion(
        entities_by_id=entities_by_id,
        states_by_entity=states_by_entity,
        edges=active_edges,
        relation_contracts=relation_contracts_map,
        branches=branch_by_id,
    )
    grounding_status_map: dict[str, str] = grounding_result.get("grounding_status") or {}
    broken_deps_map: dict[str, list[dict[str, Any]]] = grounding_result.get("broken_dependencies") or {}
    contagion_effects_map: dict[str, list[dict[str, Any]]] = grounding_result.get("contagion_effects") or {}
    for dep_eid, overrides in (grounding_result.get("effective_states_override") or {}).items():
        if dep_eid in states_by_entity and isinstance(overrides, dict):
            states_by_entity[dep_eid].update(copy.deepcopy(overrides))
    if grounding_result.get("receipt", {}).get("status") not in (None, "verified", "exact"):
        receipt = receipt.merge(EvaluationReceipt.from_dict(grounding_result["receipt"]))

    # Real Layer 0 dynamic LawScopeBinding cascade -> effective_temporal_regimes & active_laws
    rule_profiles_map = _collect_rule_profiles(snapshot)
    base_temporal_regimes_map = _resolve_base_temporal_regimes(
        snapshot,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    visible_law_bindings: list[dict[str, Any]] = []
    for lb in _records(snapshot, "law_bindings"):
        vis, _, _ = _record_visible(
            lb,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        lb_copy = copy.deepcopy(lb)
        if lb_copy.get("activation_condition") is not None:
            lb_copy["activation_condition"] = _normalize_law_condition_compat(
                lb_copy["activation_condition"],
                entities_by_id=entities_by_id,
                states_by_entity=states_by_entity,
                caps_by_entity=caps_by_entity,
                t=eval_t,
            )
        visible_law_bindings.append(lb_copy)

    law_cascade_result = evaluate_law_cascade(
        law_bindings=visible_law_bindings,
        rule_profiles=rule_profiles_map,
        entities_by_id=entities_by_id,
        states_by_entity=states_by_entity,
        caps_by_entity=caps_by_entity,
        grounding_result=grounding_result,
        base_temporal_regimes=base_temporal_regimes_map,
    )
    effective_temporal_regimes: dict[str, dict[str, Any]] = law_cascade_result.get(
        "effective_temporal_regimes", {}
    )
    law_cascade_trace: list[dict[str, Any]] = law_cascade_result.get("cascade_trace", [])
    active_domain_effects: dict[str, dict[str, Any]] = law_cascade_result.get(
        "active_domain_effects", {}
    )
    active_laws: list[dict[str, Any]] = law_cascade_result.get("active_laws", [])
    pool_domains: set[str] = {
        did
        for did, rspec in effective_temporal_regimes.items()
        if str(rspec.get("regime") or "").strip().lower() == "partial_order_pool"
    }
    coupling_keys_by_domain: dict[str, set[str]] = {
        did: _coupling_rule_key_set(rspec.get("coupling_rule"))
        for did, rspec in effective_temporal_regimes.items()
    }

    # Build observers list and current observer class
    observer_entries: list[dict[str, Any]] = [
        {"id": "omniscient", "name": "Omniscient Audit", "observer_class": "omniscient"}
    ]
    seen_observers: set[str] = {"omniscient"}
    referenced_observer_ids: set[str] = set()
    for key in ("stances", "scars", "read_events"):
        for rec in _records(snapshot, key):
            oid = rec.get("observer_id")
            if oid:
                referenced_observer_ids.add(str(oid))
    for m_rec in _records(snapshot, "morphisms"):
        tid = m_rec.get("target_id")
        if tid:
            referenced_observer_ids.add(str(tid))

    for eid, ent in entities_by_id.items():
        has_agency = any(c["capability_type"] == "Agency" for c in caps_by_entity.get(eid, []))
        has_obs_class = ent.get("observer_class") is not None
        if (has_obs_class or has_agency or eid in referenced_observer_ids) and eid not in seen_observers:
            seen_observers.add(eid)
            observer_entries.append(
                {
                    "id": eid,
                    "name": str(ent.get("name", eid)),
                    "observer_class": ent.get("observer_class") or ent.get("entity_type"),
                }
            )

    current_observer_class: str | None
    if observer_id == "omniscient":
        current_observer_class = "omniscient"
    else:
        obs_ent = entities_by_id.get(observer_id)
        if obs_ent is not None:
            raw_cls = obs_ent.get("observer_class")
            current_observer_class = str(raw_cls) if raw_cls is not None else str(obs_ent.get("entity_type", ""))
        else:
            current_observer_class = None

    # Manifolds per domain
    manifolds_by_domain: dict[str, ManifoldSpec] = {}
    all_manifolds: list[ManifoldSpec] = []
    for raw_m in _records(snapshot, "manifolds"):
        mspec = ManifoldSpec.from_dict(raw_m)
        manifolds_by_domain[mspec.domain_id] = mspec
        all_manifolds.append(mspec)

    # ScaleFrames & scale_ladders
    scale_frames_by_id: dict[str, ScaleFrame] = {}
    scale_frames_by_domain: dict[str, ScaleFrame] = {}
    all_scale_frames: list[ScaleFrame] = []
    for raw_sf in _records(snapshot, "scale_frames"):
        sf = ScaleFrame.from_dict(raw_sf)
        if sf.frame_id:
            scale_frames_by_id[sf.frame_id] = sf
        if sf.domain_id and sf.domain_id not in scale_frames_by_domain:
            scale_frames_by_domain[sf.domain_id] = sf
        all_scale_frames.append(sf)
    scale_frames_out: list[dict[str, Any]] = [sf.to_dict() for sf in all_scale_frames]
    raw_scale_ladders = (snapshot.get("registries") or {}).get("scale_ladders")
    scale_ladders_out: Any = (
        copy.deepcopy(raw_scale_ladders) if raw_scale_ladders is not None else {}
    )

    has_negative_strata = False
    has_w_dimensions = False
    for mspec in all_manifolds:
        dim_count = mspec.dimension_count()
        if dim_count is not None and dim_count >= 4:
            has_w_dimensions = True
        if mspec.is_infinite_dimensional() or not mspec.bounded:
            receipt.elevate_status("schematic")
            receipt.add_omission(f"manifold_unbounded_or_infinite:{mspec.manifold_id}")
        elif mspec.topology_mode not in ("physical", "conceptual", "flat_pool"):
            receipt.elevate_status("schematic")
            receipt.add_assumption(f"manifold_topology:{mspec.manifold_id}:{mspec.topology_mode}")
        elif dim_count is not None and dim_count > 3:
            receipt.elevate_status("schematic")
            receipt.add_omission(f"higher_dimensional_projection:{mspec.manifold_id}:{dim_count}D")

    for anchor in anchors_by_entity.values():
        if int(anchor.get("stratum", 0)) < 0:
            has_negative_strata = True
        if anchor.get("w_coords"):
            has_w_dimensions = True

    # Check absent plugins for honest receipt
    for p_rec in _records(snapshot, "plugins"):
        if str(p_rec.get("status", "active")) == "plugin_absent_opaque":
            pid = str(p_rec.get("plugin_id", ""))
            if pid:
                receipt.add_absent_plugin(pid)
                receipt.elevate_status("approximate")

    # Build deduplicated containment edges from BOTH explicit edges and spatial_anchor.container_id
    containment_pair_map: dict[tuple[str, str], dict[str, Any]] = {}
    active_relations: list[dict[str, Any]] = []

    for edge in active_edges:
        proj = str(edge.get("projection", "relation"))
        src = str(edge.get("source_id", ""))
        dst = str(edge.get("target_id", ""))
        eid_str = str(edge.get("edge_id", ""))
        if proj == "containment":
            meta = edge.get("metadata") or {}
            cid = str(edge.get("contract_id", ""))
            if meta.get("role") == "child_to_parent" or cid in ("contained_in", "located_in", "inside"):
                parent_id, child_id = dst, src
            else:
                parent_id, child_id = src, dst
            if parent_id in entity_ids and child_id in entity_ids:
                pair = (parent_id, child_id)
                if pair not in containment_pair_map:
                    containment_pair_map[pair] = {
                        "edge_id": eid_str or f"contain:{parent_id}->{child_id}",
                        "parent": parent_id,
                        "child": child_id,
                        "is_cycle": False,
                    }
        else:
            active_relations.append(
                {
                    "edge_id": eid_str,
                    "contract_id": str(edge.get("contract_id", "relation")),
                    "projection": proj,
                    "source": src,
                    "target": dst,
                    "status": str(edge.get("status", "open")),
                    "explanatory_role": edge.get("explanatory_role"),
                    "metadata": copy.deepcopy(dict(edge.get("metadata") or {})),
                }
            )

    for eid, anchor in anchors_by_entity.items():
        cid = anchor.get("container_id")
        if cid is not None:
            parent_id = str(cid)
            if parent_id in entity_ids:
                pair = (parent_id, eid)
                if pair not in containment_pair_map:
                    containment_pair_map[pair] = {
                        "edge_id": f"anchor_contain:{parent_id}->{eid}",
                        "parent": parent_id,
                        "child": eid,
                        "is_cycle": False,
                    }

    containment_edges = list(containment_pair_map.values())

    # Cycle detection (catching BOTH rooted cycles and isolated pure-cycle components)
    adj_all: dict[str, list[dict[str, Any]]] = {eid: [] for eid in entity_ids}
    in_degree: dict[str, int] = {eid: 0 for eid in entity_ids}
    for ce in containment_edges:
        adj_all[ce["parent"]].append(ce)
        in_degree[ce["child"]] += 1

    # 0 = unvisited, 1 = on stack, 2 = finished
    visit_state: dict[str, int] = {eid: 0 for eid in entity_ids}
    cycle_links: list[dict[str, Any]] = []
    cycle_edge_ids: set[str] = set()

    def _dfs_detect(start_node: str) -> None:
        # Iterative DFS preserving exact recursion stack semantics
        visit_state[start_node] = 1
        stack: list[tuple[str, int]] = [(start_node, 0)]
        while stack:
            u, edge_idx = stack[-1]
            out_edges = adj_all.get(u, [])
            if edge_idx < len(out_edges):
                stack[-1] = (u, edge_idx + 1)
                ce = out_edges[edge_idx]
                v = ce["child"]
                if visit_state[v] == 1:
                    ce["is_cycle"] = True
                    if ce["edge_id"] not in cycle_edge_ids:
                        cycle_edge_ids.add(ce["edge_id"])
                        cycle_links.append(
                            {
                                "source": u,
                                "target": v,
                                "edge_id": ce["edge_id"],
                            }
                        )
                elif visit_state[v] == 0:
                    visit_state[v] = 1
                    stack.append((v, 0))
            else:
                visit_state[u] = 2
                stack.pop()

    roots = sorted(eid for eid in entity_ids if in_degree[eid] == 0)
    for root in roots:
        if visit_state[root] == 0:
            _dfs_detect(root)

    # Seed any remaining unreached pure-cycle components deterministically
    while True:
        unreached = [eid for eid in entity_ids if visit_state[eid] == 0]
        if not unreached:
            break
        seed = sorted(unreached)[0]
        _dfs_detect(seed)

    if cycle_links:
        receipt.elevate_status("cyclic_fixedpoint")
        receipt.witness.extend(cycle_links)
        receipt.details["cycle_count"] = len(cycle_links)

    # Build acyclic tree links (parent_id, children, depth)
    parent_of: dict[str, str | None] = {eid: None for eid in entity_ids}
    children_of: dict[str, list[str]] = {eid: [] for eid in entity_ids}
    for ce in containment_edges:
        if ce["is_cycle"]:
            continue
        p, c = ce["parent"], ce["child"]
        if c not in children_of[p]:
            children_of[p].append(c)
        if parent_of[c] is None:
            parent_of[c] = p

    depth_of: dict[str, int] = {}
    depth_clamped = False
    tree_roots = sorted(eid for eid in entity_ids if parent_of[eid] is None)
    queue: list[tuple[str, int]] = [(r, 0) for r in tree_roots]
    while queue:
        cur_id, cur_d = queue.pop(0)
        if cur_id in depth_of:
            continue
        if cur_d > depth_budget:
            depth_clamped = True
            depth_of[cur_id] = depth_budget
        else:
            depth_of[cur_id] = cur_d
        for ch in children_of.get(cur_id, []):
            if ch not in depth_of:
                queue.append((ch, cur_d + 1))
    for eid in entity_ids:
        depth_of.setdefault(eid, 0)

    if depth_clamped:
        receipt.elevate_status("bounded")
        receipt.add_omission(f"containment_depth_exceeded_budget:{depth_budget}")

    # Drill-down breadcrumbs and outside_root calculation
    breadcrumbs: list[dict[str, str]] = []
    outside_root_map: dict[str, bool] = {eid: False for eid in entity_ids}
    if root_id is not None and root_id in entity_ids:
        crumb_chain: list[dict[str, str]] = []
        seen_up: set[str] = set()
        cur_up: str | None = root_id
        while cur_up is not None and cur_up not in seen_up and cur_up in entities_by_id:
            seen_up.add(cur_up)
            crumb_chain.append(
                {"id": cur_up, "name": str(entities_by_id[cur_up].get("name", cur_up))}
            )
            cur_up = parent_of.get(cur_up)
        breadcrumbs = list(reversed(crumb_chain))

        in_subtree: set[str] = set()
        rel_depth: dict[str, int] = {}
        sub_q: list[tuple[str, int]] = [(root_id, 0)]
        while sub_q:
            u, d = sub_q.pop(0)
            if u in in_subtree:
                continue
            in_subtree.add(u)
            rel_depth[u] = min(d, depth_budget)
            if d < depth_budget:
                for ch in children_of.get(u, []):
                    if ch not in in_subtree:
                        sub_q.append((ch, d + 1))
            else:
                if children_of.get(u):
                    receipt.elevate_status("bounded")
                    receipt.add_omission(f"drilldown_depth_budget:{depth_budget}")

        for eid in entity_ids:
            if eid in in_subtree:
                outside_root_map[eid] = False
                depth_of[eid] = rel_depth[eid]
            else:
                outside_root_map[eid] = True

    # Active events (routed to scope & participants + top-level list)
    sandbox_meta_cfg = snapshot.get("metadata") if isinstance(snapshot.get("metadata"), dict) else {}
    tb_span = max(0.0, float(time_bounds[1]) - float(time_bounds[0]))
    configured_event_window = sandbox_meta_cfg.get("event_default_window")
    adaptive_event_window = (
        float(configured_event_window)
        if configured_event_window is not None
        else max(0.5, tb_span * 0.02)
    )
    active_events_top: list[dict[str, Any]] = []
    active_events_participants: list[set[str]] = []
    events_by_node: dict[str, list[dict[str, Any]]] = {eid: [] for eid in entity_ids}
    for ev in _records(snapshot, "events"):
        oa = ev.get("occurred_at")
        oe = ev.get("occurred_end")
        scope_eid = ev.get("scope_entity_id")
        ev_domain = str(ev.get("domain_id") or "")
        if (not ev_domain or ev_domain == "default") and scope_eid is not None and str(scope_eid) in entities_by_id:
            ev_domain = str(entities_by_id[str(scope_eid)].get("domain_id") or ev_domain or "default")
        is_pool_event = ev_domain in pool_domains or "global" in pool_domains
        if oa is not None:
            oa_f = float(oa)
            if oe is not None:
                oe_f: float | None = float(oe)
            else:
                ev_custom_win = ev.get("default_window")
                if ev_custom_win is None:
                    ev_custom_win = ev.get("duration")
                ev_win = float(ev_custom_win) if ev_custom_win is not None else adaptive_event_window
                oe_f = oa_f + ev_win
        else:
            oa_f = None
            oe_f = float(oe) if oe is not None else None
        ev_vis_rec = {
            "branch_id": ev.get("branch_id", "main"),
            "revision_id": ev.get("revision_id", "rev_0"),
            "valid_from": ev.get("valid_from") if ev.get("valid_from") is not None else oa_f,
            "valid_to": ev.get("valid_to") if ev.get("valid_to") is not None else oe_f,
        }
        ev_vis, _, _ = _record_visible(
            ev_vis_rec,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None if (is_pool_event or t is None) else eval_t,
            inclusive_end=True,
            allow_post_fork_inheritance=False,
        )
        if not ev_vis:
            continue
        ev_id = str(ev.get("event_id", ""))
        p_ids = [str(pid) for pid in (ev.get("participant_ids") or [])]
        top_entry = {
            "event_id": ev_id,
            "label": str(ev.get("label", ev_id)),
            "scope_entity_id": str(scope_eid) if scope_eid is not None else None,
            "participant_ids": list(p_ids),
            "plane_id": str(ev.get("plane_id", "objective")),
            "occurred_at": float(oa) if oa is not None else None,
            "modality": str(ev.get("modality", "actual")),
            "pool_concurrent": is_pool_event,
        }
        active_events_top.append(top_entry)
        active_events_participants.append(set(p_ids))
        node_entry = {
            "event_id": ev_id,
            "label": top_entry["label"],
            "occurred_at": top_entry["occurred_at"],
            "modality": top_entry["modality"],
            "pool_concurrent": is_pool_event,
        }
        targets: list[str] = []
        if scope_eid is not None:
            targets.append(str(scope_eid))
        targets.extend(p_ids)
        for tid in _dedupe_str_list(targets):
            if tid in events_by_node:
                events_by_node[tid].append(dict(node_entry))

    # Active residual scars
    active_scars: list[dict[str, Any]] = []
    scarred_entity_ids: set[str] = set()
    for sc in _records(snapshot, "scars"):
        b = str(sc.get("branch_id", "main"))
        if b not in branch_distances:
            continue
        vf = sc.get("valid_from")
        vt = sc.get("valid_to")
        if not is_active_at(
            float(vf) if vf is not None else None,
            float(vt) if vt is not None else None,
            eval_t,
            inclusive_end=True,
        ):
            continue
        sc_obs = str(sc.get("observer_id", ""))
        if observer_id != "omniscient" and sc_obs not in (observer_id, "*"):
            continue
        t_ids = [str(x) for x in (sc.get("target_ids") or [])]
        scar_out = {
            "scar_id": str(sc.get("scar_id", "")),
            "observer_id": sc_obs,
            "from_revision_id": str(sc.get("from_revision_id", "rev_0")),
            "to_revision_id": sc.get("to_revision_id"),
            "target_ids": t_ids,
            "decay_mode": str(sc.get("decay_mode", "gradual")),
            "summary": str(sc.get("summary", "")),
        }
        active_scars.append(scar_out)
        scarred_entity_ids.update(t_ids)
        if sc_obs in entity_ids:
            scarred_entity_ids.add(sc_obs)

    # Fractal generators mapping & symbolic_collection_measures evaluation
    fractal_by_entity: dict[str, str] = {}
    symbolic_collection_measures_out: list[dict[str, Any]] = []
    for raw_col in _records(snapshot, "symbolic_collections"):
        col_vis, _, _ = _record_visible(
            raw_col,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
            allow_post_fork_inheritance=True,
        )
        if not col_vis:
            continue
        col = SymbolicCollection.from_dict(raw_col)
        measure_res = evaluate_symbolic_collection_measure(raw_col)
        symbolic_collection_measures_out.append(measure_res)
        if (raw_col.get("measure_spec") or measure_res.get("ok") is False) and isinstance(
            measure_res.get("receipt"), dict
        ):
            receipt = receipt.merge(EvaluationReceipt.from_dict(measure_res["receipt"]))
        if col.kind == "fractal_recursion" or bool(col.generator_spec):
            if col.parent_id and col.parent_id in entity_ids:
                fractal_by_entity[col.parent_id] = col.collection_id
            if col.collection_id in entity_ids:
                fractal_by_entity[col.collection_id] = col.collection_id
            for eid, ent in entities_by_id.items():
                if (ent.get("attrs") or {}).get("fractal_generator_id") == col.collection_id:
                    fractal_by_entity[eid] = col.collection_id
            receipt.elevate_status("coinductive_streaming")
            receipt.add_assumption(f"fractal_generator_active:{col.collection_id}")

    # Active scoped MathStructures (filtered by branch, revision, and time window)
    chosen_math_structures: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, raw_ms in enumerate(_records(snapshot, "math_structures")):
        if raw_ms.get("active") is False:
            continue
        vis_ms, b_dist_ms, r_rank_ms = _record_visible(
            raw_ms,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
            allow_post_fork_inheritance=True,
        )
        if not vis_ms:
            continue
        sid = str(raw_ms.get("structure_id") or f"ms_{idx}")
        vf_ms = raw_ms.get("valid_from")
        vf_key_ms = float(vf_ms) if vf_ms is not None else float("-inf")
        score_ms = (-b_dist_ms, r_rank_ms, vf_key_ms, idx)
        if sid not in chosen_math_structures or score_ms > chosen_math_structures[sid][0]:
            norm_ms = copy.deepcopy(raw_ms)
            norm_ms.setdefault("structure_id", sid)
            norm_ms.setdefault("kind", "continuum")
            norm_ms.setdefault("scope_ref", "global")
            norm_ms.setdefault("branch_id", "main")
            norm_ms.setdefault("revision_id", "rev_0")
            norm_ms.setdefault("axioms", [])
            norm_ms.setdefault("parameters", {})
            chosen_math_structures[sid] = (score_ms, norm_ms)
    active_math_structures_out = [
        chosen_math_structures[sid][1] for sid in sorted(chosen_math_structures.keys())
    ]

    # Active observer morphisms
    active_morphisms: list[Morphism] = []
    for raw_m in _records(snapshot, "morphisms"):
        vis, _, _ = _record_visible(
            raw_m,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
        )
        if vis:
            active_morphisms.append(Morphism.from_dict(raw_m))

    # Active redaction masks
    active_redactions: list[RedactionMask] = []
    for raw_mask in _records(snapshot, "redactions"):
        vis, _, _ = _record_visible(
            raw_mask,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
        )
        if vis:
            active_redactions.append(RedactionMask.from_dict(raw_mask))

    # Active claims modalities per entity for semantic badges
    claim_modalities: dict[str, set[str]] = {eid: set() for eid in entity_ids}
    for raw_c in _records(snapshot, "claims"):
        subj = str(raw_c.get("subject_id", ""))
        if subj not in entity_ids:
            continue
        subj_dom = str(entities_by_id[subj].get("domain_id", "default"))
        claim_is_pool = subj_dom in pool_domains or "global" in pool_domains
        vis, _, _ = _record_visible(
            raw_c,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None if claim_is_pool else eval_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        if observer_id != "omniscient" and eval_t is not None:
            raw_recv = raw_c.get("received_at_by_observer")
            if (
                isinstance(raw_recv, dict)
                and observer_id in raw_recv
                and raw_recv[observer_id] is not None
                and float(raw_recv[observer_id]) > eval_t
            ):
                continue
        mod = str(raw_c.get("modality", "actual"))
        if mod != "actual":
            claim_modalities[subj].add(mod)

    # Real Layer 0 DerivedDomain evaluation & omnipresent_anchor sync
    raw_derived_domains = _records(snapshot, "derived_domains")
    derived_domain_evaluations = evaluate_derived_domains(
        raw_derived_domains,
        entities_by_id=entities_by_id,
        containment_map=children_of,
        edges=active_edges,
    )
    derived_memberships_by_entity: dict[str, list[dict[str, str]]] = (
        derived_domain_evaluations.get("entity_memberships") or {}
    )

    omnipresent_sync_result = evaluate_omnipresent_sync(
        morphisms=active_morphisms,
        entities_by_id=entities_by_id,
        states_by_entity=states_by_entity,
        domains_by_id=derived_domain_evaluations.get("domains") or {},
    )
    omnipresent_by_source: dict[str, list[dict[str, Any]]] = (
        omnipresent_sync_result.get("by_source") or {}
    )
    omnipresent_by_target: dict[str, list[dict[str, Any]]] = (
        omnipresent_sync_result.get("by_target") or {}
    )

    # Assemble visual bindings, zones, observed_form, and nodes
    raw_visual_bindings = _records(snapshot, "visual_bindings")
    physical_ids: list[str] = []
    conceptual_ids: list[str] = []
    unanchored_ids: list[str] = []
    nodes_out: list[dict[str, Any]] = []
    node_by_id: dict[str, dict[str, Any]] = {}
    hidden_redacted_ids: set[str] = set()

    for eid, ent in entities_by_id.items():
        domain_id = str(ent.get("domain_id", "default"))
        plane_id = str(ent.get("plane_id", "objective"))
        caps = caps_by_entity.get(eid, [])
        has_conceptual_cap = any(c["capability_type"] == "Conceptual" for c in caps)
        raw_anchor = anchors_by_entity.get(eid)
        ent_states = dict(states_by_entity.get(eid, {}))

        domain_manifold = manifolds_by_domain.get(domain_id)
        topo_mode = domain_manifold.topology_mode if domain_manifold is not None else "physical"

        # Classify zone cleanly
        if (
            topo_mode in ("conceptual", "flat_pool")
            or (has_conceptual_cap and (raw_anchor is None or plane_id != "objective"))
            or (plane_id != "objective" and raw_anchor is None)
        ):
            zone = "conceptual"
            conceptual_ids.append(eid)
        elif raw_anchor is None or str(raw_anchor.get("precision", "exact")) == "unknown":
            zone = "unanchored"
            unanchored_ids.append(eid)
        else:
            zone = "physical"
            physical_ids.append(eid)

        anchor_out: dict[str, Any] | None = None
        if raw_anchor is not None:
            raw_c = raw_anchor.get("coords")
            raw_w = raw_anchor.get("w_coords")
            anchor_out = {
                "coords": [float(x) for x in raw_c] if raw_c else [0.0, 0.0, 0.0],
                "w_coords": [float(x) for x in raw_w] if raw_w else [],
                "stratum": int(raw_anchor.get("stratum", 0)),
                "precision": str(raw_anchor.get("precision", "exact")),
                "coarse_radius": (
                    float(raw_anchor["coarse_radius"])
                    if raw_anchor.get("coarse_radius") is not None
                    else None
                ),
                "transit_from": raw_anchor.get("transit_from"),
                "transit_to": raw_anchor.get("transit_to"),
                "transit_progress": (
                    float(raw_anchor["transit_progress"])
                    if raw_anchor.get("transit_progress") is not None
                    else None
                ),
                "container_id": raw_anchor.get("container_id"),
                "scale_frame_id": raw_anchor.get("scale_frame_id"),
            }

        visual_out = _resolve_active_visual(
            raw_visual_bindings,
            entity_id=eid,
            entity_states=ent_states,
            observer_id=observer_id,
            observer_class=current_observer_class,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
        )

        # W-slice cross-section metadata when requested
        if w_slice is not None and anchor_out is not None and anchor_out["w_coords"]:
            base_r = max(visual_out["scale"]) * 0.5 if visual_out["scale"] else 1.0
            if anchor_out["coarse_radius"] is not None:
                base_r = anchor_out["coarse_radius"]
            eff_r, w_vis = w_cross_section_radius(base_r, anchor_out["w_coords"][0], float(w_slice))
            visual_out["state_params"]["w_section_radius"] = round(eff_r, 6)
            visual_out["state_params"]["w_visible"] = w_vis

        # Observer Morphism resolution
        observed_form: dict[str, Any] = {
            "applied_morphism_id": None,
            "fidelity": "exact",
            "label_override": None,
            "redacted": False,
            "redaction_mode": None,
            "visual_override": None,
        }
        best_morph: tuple[int, Morphism] | None = None
        for morph in active_morphisms:
            if morph.source_id != eid:
                continue
            if observer_id == "omniscient":
                if morph.target_id == "omniscient" or morph.target_observer_class == "omniscient":
                    score = 3
                else:
                    continue
            else:
                if morph.target_id == observer_id:
                    score = 3
                elif (
                    morph.target_observer_class is not None
                    and current_observer_class is not None
                    and morph.target_observer_class == current_observer_class
                ):
                    score = 2
                elif (
                    morph.target_id is None
                    and morph.target_observer_class is None
                    and morph.kind in ("perceptual_compression", "perspective_filter")
                ):
                    score = 1
                else:
                    continue
            if best_morph is None or score > best_morph[0]:
                best_morph = (score, morph)

        if best_morph is not None:
            morph = best_morph[1]
            v_override = _extract_visual_override(morph.payload)
            observed_form["applied_morphism_id"] = morph.morphism_id
            observed_form["fidelity"] = morph.fidelity
            observed_form["label_override"] = morph.payload.get("label_override")
            observed_form["visual_override"] = v_override
            if v_override:
                for vk, vv in v_override.items():
                    if vk == "state_params" and isinstance(vv, dict):
                        visual_out["state_params"].update(copy.deepcopy(vv))
                    elif vv is not None:
                        visual_out[vk] = copy.deepcopy(vv)
            receipt = receipt.merge(morph.to_receipt())

        # RedactionMask resolution
        node_events = list(events_by_node.get(eid, []))
        badges: list[str] = []
        for mask in active_redactions:
            if eid not in mask.target_ids:
                continue
            if mask.applies_to(observer_id, current_observer_class):
                observed_form["redacted"] = True
                observed_form["redaction_mode"] = mask.mode
                if mask.mode == "full_redact":
                    observed_form["label_override"] = "[REDACTED]"
                    ent_states = {}
                    node_events = []
                    badges.append("redacted")
                    if mask.author_audit_visible is False:
                        hidden_redacted_ids.add(eid)
                elif mask.mode == "negation_only":
                    observed_form["label_override"] = "[REDACTED_NEGATION_ONLY]"
                    ent_states = {}
                    node_events = []
                    badges.append("negation_only")
                elif mask.mode == "label_only":
                    observed_form["label_override"] = "[MASKED]"
                    badges.append("label_redacted")
                receipt.elevate_status("approximate")
                receipt.add_omission(f"redaction_mask:{mask.mask_id}:{eid}")
            elif observer_id == "omniscient" and mask.author_audit_visible:
                badges.append("audit_redaction_active")

        is_full_redacted = bool(
            observed_form["redacted"] and observed_form["redaction_mode"] == "full_redact"
        )

        # Resolve ScaleFrame, floating-origin rebased_coords, and interior_scale_ratio
        node_scale_frame: dict[str, Any] | None = None
        rebased_coords: list[float] | None = None
        interior_scale_ratio: float | None = None

        if is_full_redacted:
            anchor_out = None
            if zone == "physical":
                if eid in physical_ids:
                    physical_ids.remove(eid)
                zone = "unanchored"
                if eid not in unanchored_ids:
                    unanchored_ids.append(eid)
        else:
            sf_id = anchor_out.get("scale_frame_id") if anchor_out is not None else None
            if sf_id is None and isinstance(ent.get("attrs"), dict):
                sf_id = ent["attrs"].get("scale_frame_id")
            resolved_sf: ScaleFrame | None = (
                scale_frames_by_id.get(str(sf_id))
                if sf_id is not None
                else scale_frames_by_domain.get(domain_id)
            )
            if resolved_sf is not None:
                node_scale_frame = {
                    "frame_id": resolved_sf.frame_id,
                    "domain_id": resolved_sf.domain_id,
                    "label": resolved_sf.label,
                    "parent_frame_id": resolved_sf.parent_frame_id,
                    "scale_order": int(resolved_sf.scale_order),
                    "unit_label": resolved_sf.unit_label,
                    "meters_equivalent": resolved_sf.meters_equivalent,
                    "floating_origin": [float(x) for x in resolved_sf.floating_origin],
                }
                if anchor_out is not None:
                    rebased_coords = rebase_floating_origin(
                        anchor_out["coords"], resolved_sf.floating_origin
                    )
                    anchor_out["rebased_coords"] = list(rebased_coords)

            for cap in caps:
                if cap["capability_type"] == "Container":
                    cfg_ratio = (cap.get("config") or {}).get("interior_scale_ratio")
                    if cfg_ratio is not None:
                        interior_scale_ratio = float(cfg_ratio)
                        break
            if interior_scale_ratio is None:
                if domain_manifold is not None:
                    interior_scale_ratio = float(domain_manifold.interior_scale_ratio)
                else:
                    interior_scale_ratio = 1.0

        in_world_exists = bool(ent.get("in_world_exists", True))
        ontological_mode = str(ent.get("ontological_mode", "existent"))
        predication_policy = str(ent.get("predication_policy", "normal"))
        has_scar = eid in scarred_entity_ids
        fractal_gen_id = fractal_by_entity.get(eid)

        if not in_world_exists:
            badges.append("non_existent_in_world")
        if ontological_mode != "existent":
            badges.append(f"mode:{ontological_mode}")
        if predication_policy != "normal":
            badges.append(f"predication:{predication_policy}")
        if anchor_out is not None:
            if anchor_out["precision"] != "exact":
                badges.append(f"precision:{anchor_out['precision']}")
            if anchor_out["stratum"] < 0:
                badges.append(f"stratum:{anchor_out['stratum']}")
        if observed_form["fidelity"] != "exact":
            badges.append(f"fidelity:{observed_form['fidelity']}")
        if has_scar:
            badges.append("residual_scar")
        if fractal_gen_id is not None:
            badges.append("fractal_streaming")
        if not is_full_redacted:
            for cap in caps:
                if (cap.get("config") or {}).get("polarity") == "negative_void":
                    badges.append("negative_void")
            if isinstance((ent.get("attrs") or {}).get("__dormant_opaque__"), dict):
                badges.append("dormant_bridge_attrs")
            for mod in sorted(state_modalities.get(eid, set()) | claim_modalities.get(eid, set())):
                badges.append(f"modality:{mod}")

        node_attrs = {} if is_full_redacted else copy.deepcopy(dict(ent.get("attrs") or {}))

        # Computed grounding, contagion, derived memberships, omnipresent sync, and local temporal state
        node_grounding_status = grounding_status_map.get(eid, "grounded")
        node_broken_deps = [] if is_full_redacted else copy.deepcopy(broken_deps_map.get(eid, []))
        node_contagion = [] if is_full_redacted else copy.deepcopy(contagion_effects_map.get(eid, []))
        node_derived_memberships = (
            [] if is_full_redacted else copy.deepcopy(derived_memberships_by_entity.get(eid, []))
        )
        src_anchors = [] if is_full_redacted else omnipresent_by_source.get(eid, [])
        node_omni_targets = sorted(
            {
                str(tid)
                for anc_item in src_anchors
                for tid in (anc_item.get("synced_targets") or [])
            }
        )
        node_omni_synced_from = (
            [] if is_full_redacted else copy.deepcopy(omnipresent_by_target.get(eid, []))
        )

        if node_grounding_status == "ungrounded_cascade":
            badges.append("ungrounded_cascade")
        if node_contagion:
            badges.append("contagion_active")
        if node_omni_targets:
            badges.append("omnipresent_anchor")
        if node_omni_synced_from:
            badges.append("omnipresent_synced")

        dom_regime_spec = effective_temporal_regimes.get(domain_id) or effective_temporal_regimes.get("global")
        if dom_regime_spec is not None:
            dom_ckeys = coupling_keys_by_domain.get(str(dom_regime_spec.get("domain_id", domain_id)), set())
            resolved_zone_id = _resolve_coupled_zone_id(
                eid,
                parent_of=parent_of,
                anchor_out=anchor_out,
                coupling_keys=dom_ckeys,
            )
            node_temporal_state = evaluate_domain_temporal_state(
                dom_regime_spec,
                world_time=eval_t,
                entity_id=eid,
                coords=anchor_out["coords"] if anchor_out is not None else None,
                zone_id=resolved_zone_id,
            )
            eff_local_time = node_temporal_state["effective_local_time"]
            node_time_rate = node_temporal_state["time_rate"]
            node_temporal_shift = node_temporal_state["temporal_shift"]
            node_eff_regime = node_temporal_state["effective_regime"]
            node_ordering_enforced = node_temporal_state["ordering_enforced"]
            node_pool_concurrent = node_temporal_state["pool_concurrent"]
        else:
            node_temporal_state = None
            eff_local_time = None
            node_time_rate = 1.0
            node_temporal_shift = "present"
            node_eff_regime = None
            node_ordering_enforced = True
            node_pool_concurrent = False

        node_dict = {
            "id": eid,
            "name": "[REDACTED]" if is_full_redacted else str(ent.get("name", eid)),
            "entity_type": str(ent.get("entity_type", "generic")),
            "domain_id": domain_id,
            "plane_id": plane_id,
            "zone": zone,
            "parent_id": None if is_full_redacted else parent_of.get(eid),
            "children": [] if is_full_redacted else list(children_of.get(eid, [])),
            "depth": int(depth_of.get(eid, 0)),
            "outside_root": bool(outside_root_map.get(eid, False)),
            "in_world_exists": in_world_exists,
            "record_exists": bool(ent.get("record_exists", True)),
            "ontological_mode": ontological_mode,
            "predication_policy": predication_policy,
            "focus_tier": str(ent.get("focus_tier", "standard")),
            "attrs": node_attrs,
            "capabilities": [
                {
                    "capability_type": c["capability_type"],
                    "scope_ref": c["scope_ref"],
                    "config": c["config"],
                }
                for c in caps
            ],
            "states": ent_states,
            "paraconsistent_states": (
                {}
                if is_full_redacted
                else copy.deepcopy(paraconsistent_states_by_entity.get(eid, {}))
            ),
            "grounding_status": node_grounding_status,
            "broken_dependencies": node_broken_deps,
            "contagion_effects": node_contagion,
            "effective_local_time": eff_local_time,
            "time_rate": node_time_rate,
            "temporal_shift": node_temporal_shift,
            "effective_temporal_regime": node_eff_regime,
            "ordering_enforced": node_ordering_enforced,
            "pool_concurrent": node_pool_concurrent,
            "effective_temporal_state": node_temporal_state,
            "derived_memberships": node_derived_memberships,
            "omnipresent_targets": node_omni_targets,
            "omnipresent_synced_from": node_omni_synced_from,
            "spatial_anchor": anchor_out,
            "scale_frame": node_scale_frame,
            "rebased_coords": rebased_coords,
            "interior_scale_ratio": interior_scale_ratio,
            "visual_binding": visual_out,
            "observed_form": observed_form,
            "ghost_from_revision": None,
            "added_in_revision": False,
            "has_residual_scar": has_scar,
            "fractal_generator_id": fractal_gen_id,
            "active_events": node_events,
            "badges": _dedupe_str_list(badges),
        }
        nodes_out.append(node_dict)
        node_by_id[eid] = node_dict

    # Apply full_redact filtering to nodes, containment, events, relations, and zones
    fully_redacted_ids = {
        n["id"]
        for n in nodes_out
        if n["observed_form"]["redacted"] and n["observed_form"]["redaction_mode"] == "full_redact"
    } | hidden_redacted_ids
    if fully_redacted_ids:
        for nd in nodes_out:
            if nd["id"] in fully_redacted_ids:
                nd["name"] = "[REDACTED]"
                nd["spatial_anchor"] = None
                nd["parent_id"] = None
                nd["children"] = []
                nd["scale_frame"] = None
                nd["rebased_coords"] = None
                nd["interior_scale_ratio"] = None
            else:
                if nd.get("parent_id") in fully_redacted_ids:
                    nd["parent_id"] = None
                if nd.get("children"):
                    nd["children"] = [cid for cid in nd["children"] if cid not in fully_redacted_ids]
        if hidden_redacted_ids:
            nodes_out = [nd for nd in nodes_out if nd["id"] not in hidden_redacted_ids]
            for hid in hidden_redacted_ids:
                node_by_id.pop(hid, None)
            conceptual_ids = [eid for eid in conceptual_ids if eid not in hidden_redacted_ids]
            unanchored_ids = [eid for eid in unanchored_ids if eid not in hidden_redacted_ids]
        physical_ids = [eid for eid in physical_ids if eid not in fully_redacted_ids]
        containment_edges = [
            ce
            for ce in containment_edges
            if ce["parent"] not in fully_redacted_ids and ce["child"] not in fully_redacted_ids
        ]
        cycle_links = [
            cl
            for cl in cycle_links
            if cl["source"] not in fully_redacted_ids and cl["target"] not in fully_redacted_ids
        ]
        active_events_top = [
            ev
            for ev, p_set in zip(active_events_top, active_events_participants)
            if ev.get("scope_entity_id") not in fully_redacted_ids
            and not (p_set & fully_redacted_ids)
        ]
        active_relations = [
            rel
            for rel in active_relations
            if rel["source"] not in fully_redacted_ids and rel["target"] not in fully_redacted_ids
        ]

    # Build active_hyperedges with branch/revision/time filtering (already applied) and full_redact filtering
    active_hyperedges_out: list[dict[str, Any]] = []
    for he in active_hyperedges_raw:
        he_id = str(he.get("hyperedge_id", ""))
        raw_roles = he.get("role_bindings") or {}
        norm_roles: dict[str, list[str]] = {}
        he_participants: set[str] = set()
        if isinstance(raw_roles, dict):
            for role_name, members in raw_roles.items():
                if isinstance(members, str):
                    m_list = [members]
                elif isinstance(members, (list, tuple, set)):
                    m_list = [str(m) for m in members]
                else:
                    m_list = []
                norm_roles[str(role_name)] = m_list
                he_participants.update(m_list)

        direct_full_redact = False
        for mask in active_redactions:
            if (
                he_id in mask.target_ids
                and mask.mode == "full_redact"
                and mask.applies_to(observer_id, current_observer_class)
            ):
                direct_full_redact = True
                receipt.elevate_status("approximate")
                receipt.add_omission(f"redaction_mask:{mask.mask_id}:{he_id}")
                break
        if direct_full_redact or (he_participants & fully_redacted_ids):
            continue

        he_meta = copy.deepcopy(dict(he.get("metadata") or {}))
        raw_label = he.get("label")
        if raw_label is None and isinstance(he_meta, dict):
            raw_label = he_meta.get("label")
        active_hyperedges_out.append(
            {
                "hyperedge_id": he_id,
                "contract_id": str(he.get("contract_id", "hyperrelation")),
                "role_bindings": norm_roles,
                "label": str(raw_label) if raw_label is not None else None,
                "valid_from": float(he["valid_from"]) if he.get("valid_from") is not None else None,
                "valid_to": float(he["valid_to"]) if he.get("valid_to") is not None else None,
                "metadata": he_meta,
            }
        )

    # Distributed footprints (ALWAYS a list, aggregating Distributed capabilities + control/ownership edges)
    footprint_spaces: dict[str, list[str]] = {}
    footprint_members: dict[str, list[str]] = {}
    distributed_eids: set[str] = set()

    for eid, caps in caps_by_entity.items():
        for cap in caps:
            if cap["capability_type"] == "Distributed":
                distributed_eids.add(eid)
                cfg = cap.get("config") or {}
                footprint_spaces.setdefault(eid, []).extend(
                    str(s) for s in (cfg.get("controlled_spaces") or [])
                )
                footprint_members.setdefault(eid, []).extend(
                    str(m) for m in (cfg.get("member_ids") or [])
                )

    for rel in active_relations:
        proj = rel["projection"]
        cid = rel["contract_id"]
        src = rel["source"]
        dst = rel["target"]
        if proj in ("controls", "governance") or cid in ("controls", "governance"):
            if src in entity_ids:
                distributed_eids.add(src)
                footprint_spaces.setdefault(src, []).append(dst)
        elif proj == "ownership" or cid == "ownership":
            dst_caps = caps_by_entity.get(dst, [])
            is_space = any(c["capability_type"] == "Container" for c in dst_caps)
            if src in entity_ids and is_space:
                distributed_eids.add(src)
                footprint_spaces.setdefault(src, []).append(dst)
        elif proj == "membership" or cid == "member_of":
            if dst in entity_ids:
                distributed_eids.add(dst)
                footprint_members.setdefault(dst, []).append(src)
        elif cid == "has_member":
            if src in entity_ids:
                distributed_eids.add(src)
                footprint_members.setdefault(src, []).append(dst)

    distributed_footprints: list[dict[str, Any]] = []
    for eid in sorted(distributed_eids):
        if eid not in node_by_id or eid in fully_redacted_ids:
            continue
        nd = node_by_id[eid]
        clean_spaces = [
            s for s in _dedupe_str_list(footprint_spaces.get(eid, [])) if s not in fully_redacted_ids
        ]
        clean_members = [
            m for m in _dedupe_str_list(footprint_members.get(eid, [])) if m not in fully_redacted_ids
        ]
        distributed_footprints.append(
            {
                "entity_id": eid,
                "name": nd["name"],
                "color": nd["visual_binding"]["color"],
                "space_ids": clean_spaces,
                "member_ids": clean_members,
            }
        )

    # Active laws already evaluated via evaluate_law_cascade() above

    # Generic backdrop extraction: drilled root attrs -> domain ManifoldSpec -> sandbox metadata
    backdrop_out: dict[str, Any] | None = None
    if root_id is not None and root_id in entities_by_id:
        root_attrs = entities_by_id[root_id].get("attrs") or {}
        if isinstance(root_attrs, dict) and isinstance(root_attrs.get("backdrop_spec"), dict):
            backdrop_out = copy.deepcopy(root_attrs["backdrop_spec"])

    if backdrop_out is None:
        preferred_domains: list[str] = []
        if root_id is not None and root_id in entities_by_id:
            preferred_domains.append(str(entities_by_id[root_id].get("domain_id", "default")))
        preferred_domains.append("default")
        for dom in preferred_domains:
            ms = manifolds_by_domain.get(dom)
            if ms is not None and ms.backdrop_spec is not None:
                backdrop_out = copy.deepcopy(ms.backdrop_spec)
                break
        if backdrop_out is None:
            for ms in all_manifolds:
                if ms.backdrop_spec is not None:
                    backdrop_out = copy.deepcopy(ms.backdrop_spec)
                    break

    sandbox_meta = snapshot.get("metadata") if isinstance(snapshot.get("metadata"), dict) else {}
    if backdrop_out is None and isinstance(sandbox_meta.get("backdrop_spec"), dict):
        backdrop_out = copy.deepcopy(sandbox_meta["backdrop_spec"])

    raw_presets = sandbox_meta.get("camera_presets")
    camera_presets_out = copy.deepcopy(raw_presets) if isinstance(raw_presets, list) else []
    raw_init_root = sandbox_meta.get("initial_root_id")
    initial_root_id_out = str(raw_init_root) if raw_init_root else None
    derived_domains_out = copy.deepcopy(_records(snapshot, "derived_domains"))
    temporal_regimes_out = copy.deepcopy(_records(snapshot, "temporal_regimes"))

    # Ghost nodes when comparing against compare_revision_id
    ghost_nodes: list[dict[str, Any]] = []
    if compare_revision_id is not None and compare_revision_id != effective_revision_id:
        compare_scene = project_scene(
            snapshot,
            t=query_t,
            axis_mode=axis_mode,
            branch_id=branch_id,
            revision_id=compare_revision_id,
            compare_revision_id=None,
            observer_id=observer_id,
            root_id=root_id,
            w_slice=w_slice,
            depth_budget=depth_budget,
        )
        observer_scarred_targets: set[str] = set()
        for sc in active_scars:
            observer_scarred_targets.update(sc.get("target_ids") or [])

        old_ids = {n["id"] for n in compare_scene["nodes"]}
        for old_node in compare_scene["nodes"]:
            oid = old_node["id"]
            cur_node = node_by_id.get(oid)
            if cur_node is None or _node_differs(old_node, cur_node):
                ghost = copy.deepcopy(old_node)
                if observer_id != "omniscient" and oid not in observer_scarred_targets:
                    hide_ghost = False
                    for mask in active_redactions:
                        if oid not in mask.target_ids:
                            continue
                        if not mask.applies_to(observer_id, current_observer_class):
                            continue
                        ghost["observed_form"]["redacted"] = True
                        ghost["observed_form"]["redaction_mode"] = mask.mode
                        if mask.mode == "full_redact":
                            if mask.author_audit_visible is False:
                                hide_ghost = True
                                break
                            ghost["name"] = "[REDACTED]"
                            ghost["observed_form"]["label_override"] = "[REDACTED]"
                            ghost["attrs"] = {}
                            ghost["states"] = {}
                            ghost["paraconsistent_states"] = {}
                            ghost["spatial_anchor"] = None
                            ghost["parent_id"] = None
                            ghost["children"] = []
                            ghost["scale_frame"] = None
                            ghost["rebased_coords"] = None
                            ghost["interior_scale_ratio"] = None
                            ghost["active_events"] = []
                            ghost["broken_dependencies"] = []
                            ghost["contagion_effects"] = []
                            ghost["derived_memberships"] = []
                            ghost["omnipresent_targets"] = []
                            ghost["omnipresent_synced_from"] = []
                            if ghost.get("zone") == "physical":
                                ghost["zone"] = "unanchored"
                            if "redacted" not in ghost["badges"]:
                                ghost["badges"].append("redacted")
                        elif mask.mode == "negation_only":
                            ghost["observed_form"]["label_override"] = "[REDACTED_NEGATION_ONLY]"
                            ghost["states"] = {}
                            ghost["active_events"] = []
                            if "negation_only" not in ghost["badges"]:
                                ghost["badges"].append("negation_only")
                        elif mask.mode == "label_only":
                            ghost["observed_form"]["label_override"] = "[MASKED]"
                            if "label_redacted" not in ghost["badges"]:
                                ghost["badges"].append("label_redacted")
                    if hide_ghost:
                        continue
                    if ghost.get("parent_id") in fully_redacted_ids:
                        ghost["parent_id"] = None
                    if ghost.get("children"):
                        ghost["children"] = [
                            cid for cid in ghost["children"] if cid not in fully_redacted_ids
                        ]
                ghost["ghost_from_revision"] = compare_revision_id
                if "revision_ghost" not in ghost["badges"]:
                    ghost["badges"].append("revision_ghost")
                ghost_nodes.append(ghost)
                if cur_node is not None:
                    cur_node["ghost_from_revision"] = compare_revision_id
        for cur_id, cur_node in node_by_id.items():
            if cur_id not in old_ids:
                cur_node["added_in_revision"] = True
                if "added_in_revision" not in cur_node["badges"]:
                    cur_node["badges"].append("added_in_revision")

    grounding_summary_out = {
        "ungrounded_count": grounding_result["summary"]["ungrounded_count"],
        "ungrounded_ids": grounding_result["summary"]["ungrounded_ids"],
        "grounding_status": copy.deepcopy(grounding_status_map),
        "broken_dependencies": copy.deepcopy(broken_deps_map),
        "effective_states_override": copy.deepcopy(
            grounding_result.get("effective_states_override") or {}
        ),
        "receipt": copy.deepcopy(grounding_result.get("receipt") or {}),
    }
    contagion_summary_out = {
        "contagion_target_count": grounding_result["summary"]["contagion_target_count"],
        "contagion_target_ids": grounding_result["summary"]["contagion_target_ids"],
        "active_contagion_sources": grounding_result["summary"]["active_contagion_sources"],
        "contagion_effects": copy.deepcopy(contagion_effects_map),
        "receipt": copy.deepcopy(grounding_result.get("receipt") or {}),
    }

    return {
        "sandbox_id": sandbox_id,
        "query": {
            "t": query_t,
            "axis_mode": axis_mode,
            "branch_id": branch_id,
            "revision_id": effective_revision_id,
            "compare_revision_id": compare_revision_id,
            "observer_id": observer_id,
            "root_id": root_id,
            "w_slice": float(w_slice) if w_slice is not None else None,
        },
        "time_bounds": time_bounds,
        "scale_frames": scale_frames_out,
        "scale_ladders": scale_ladders_out,
        "breadcrumbs": breadcrumbs,
        "has_negative_strata": has_negative_strata,
        "has_w_dimensions": has_w_dimensions,
        "backdrop": backdrop_out,
        "backdrop_spec": backdrop_out,
        "initial_root_id": initial_root_id_out,
        "camera_presets": camera_presets_out,
        "derived_domains": derived_domains_out,
        "derived_domain_evaluations": derived_domain_evaluations,
        "temporal_regimes": temporal_regimes_out,
        "effective_temporal_regimes": effective_temporal_regimes,
        "temporal_field_projection": build_temporal_field_projection(
            effective_temporal_regimes,
            rigidity_map=law_cascade_result.get("rigidity_map") if isinstance(law_cascade_result, dict) else None,
            anomalies=law_cascade_result.get("temporal_anomalies") if isinstance(law_cascade_result, dict) else None,
            fracture_intensity=float(law_cascade_result.get("fracture_intensity", 0.0)) if isinstance(law_cascade_result, dict) else 0.0,
            law_override=law_cascade_result.get("law_override") if isinstance(law_cascade_result, dict) else None,
        ),
        "law_cascade_trace": law_cascade_trace,
        "active_domain_effects": active_domain_effects,
        "grounding_summary": grounding_summary_out,
        "contagion_summary": contagion_summary_out,
        "omnipresent_sync": omnipresent_sync_result,
        "zones": {
            "physical_ids": physical_ids,
            "conceptual_ids": conceptual_ids,
            "unanchored_ids": unanchored_ids,
        },
        "nodes": nodes_out,
        "ghost_nodes": ghost_nodes,
        "containment_edges": containment_edges,
        "active_relations": active_relations,
        "active_hyperedges": active_hyperedges_out,
        "active_branch_merges": [
            {
                "source_branch_id": m["source_branch_id"],
                "target_branch_id": m["target_branch_id"],
                "merge_policy": m["merge_policy"],
                "merge_at_time": m["merge_at_time"],
            }
            for m in active_branch_merges
        ],
        "distributed_footprints": distributed_footprints,
        "cycle_links": cycle_links,
        "active_scars": active_scars,
        "active_events": active_events_top,
        "active_laws": active_laws,
        "active_math_structures": active_math_structures_out,
        "symbolic_collection_measures": symbolic_collection_measures_out,
        "revisions": revisions_out,
        "observers": observer_entries,
        "receipt": receipt.to_dict(),
    }


def project_temporal_diff(
    snapshot: dict[str, Any],
    *,
    t_from: float,
    t_to: float,
    branch_id: str = "main",
    revision_id: str | None = None,
    to_branch_id: str | None = None,
    to_revision_id: str | None = None,
    observer_id: str = "omniscient",
    axis_mode: str = "world_time",
) -> dict[str, Any]:
    """Compute SLIDE/JUMP/ENTER/EXIT/MORPH transitions across time, branches, and revisions."""
    tf = float(t_from)
    tt = float(t_to)
    effective_to_branch = to_branch_id if to_branch_id is not None else branch_id
    effective_to_revision_arg = to_revision_id if to_revision_id is not None else revision_id

    scene_from = project_scene(
        snapshot,
        t=tf,
        axis_mode=axis_mode,
        branch_id=branch_id,
        revision_id=revision_id,
        observer_id=observer_id,
    )
    scene_to = project_scene(
        snapshot,
        t=tt,
        axis_mode=axis_mode,
        branch_id=effective_to_branch,
        revision_id=effective_to_revision_arg,
        observer_id=observer_id,
    )

    from_rev_resolved = str(scene_from["query"]["revision_id"])
    to_rev_resolved = str(scene_to["query"]["revision_id"])

    obs_class = "omniscient" if observer_id == "omniscient" else None
    for obs in (scene_from.get("observers") or []) + (scene_to.get("observers") or []):
        if obs.get("id") == observer_id:
            obs_class = obs.get("observer_class")
            break

    full_redacted_ids: set[str] = {
        n["id"]
        for n in scene_from["nodes"]
        if n.get("observed_form", {}).get("redacted")
        and n.get("observed_form", {}).get("redaction_mode") == "full_redact"
    } | {
        n["id"]
        for n in scene_to["nodes"]
        if n.get("observed_form", {}).get("redacted")
        and n.get("observed_form", {}).get("redaction_mode") == "full_redact"
    }
    full_redacted_ids |= _collect_full_redacted_entity_ids(
        snapshot,
        branch_id=branch_id,
        revision_id=from_rev_resolved,
        t=tf,
        observer_id=observer_id,
        observer_class=obs_class,
    )
    full_redacted_ids |= _collect_full_redacted_entity_ids(
        snapshot,
        branch_id=effective_to_branch,
        revision_id=to_rev_resolved,
        t=tt,
        observer_id=observer_id,
        observer_class=obs_class,
    )

    from_map = {n["id"]: n for n in scene_from["nodes"]}
    to_map = {n["id"]: n for n in scene_to["nodes"]}
    all_eids = sorted(set(from_map.keys()) | set(to_map.keys()))

    transitions: list[dict[str, Any]] = []
    coupled_travel_deltas: list[dict[str, Any]] = []
    from_regimes = scene_from.get("effective_temporal_regimes") or {}
    to_regimes = scene_to.get("effective_temporal_regimes") or {}
    from_parents = {n["id"]: n.get("parent_id") for n in scene_from["nodes"]}
    to_parents = {n["id"]: n.get("parent_id") for n in scene_to["nodes"]}

    def _extract_transit(anchor: dict[str, Any] | None) -> dict[str, Any] | None:
        if anchor is None:
            return None
        t_from_loc = anchor.get("transit_from")
        t_to_loc = anchor.get("transit_to")
        t_prog = anchor.get("transit_progress")
        if (
            t_from_loc is None
            and t_to_loc is None
            and t_prog is None
            and anchor.get("precision") != "in_transit"
        ):
            return None
        return {
            "transit_from": t_from_loc,
            "transit_to": t_to_loc,
            "transit_progress": float(t_prog) if t_prog is not None else None,
        }

    for eid in all_eids:
        if eid in full_redacted_ids:
            continue
        nf = from_map.get(eid)
        nt = to_map.get(eid)
        af = nf["spatial_anchor"] if nf else None
        at = nt["spatial_anchor"] if nt else None
        cf = list(af["coords"]) if af else None
        ct = list(at["coords"]) if at else None
        vf = copy.deepcopy(nf["visual_binding"]) if nf else {}
        vt = copy.deepcopy(nt["visual_binding"]) if nt else {}
        pf = af["container_id"] if af else (nf["parent_id"] if nf else None)
        pt = at["container_id"] if at else (nt["parent_id"] if nt else None)
        transit_f = _extract_transit(af)
        transit_t = _extract_transit(at)
        active_transit = transit_t or transit_f

        from_exists = bool(
            nf is not None
            and (
                nf.get("in_world_exists", True)
                or str(nf.get("ontological_mode") or "") == "non_existent_active"
            )
        )
        to_exists = bool(
            nt is not None
            and (
                nt.get("in_world_exists", True)
                or str(nt.get("ontological_mode") or "") == "non_existent_active"
            )
        )

        kind: str | None = None
        if not from_exists and to_exists:
            kind = "ENTER"
        elif from_exists and not to_exists:
            kind = "EXIT"
        elif nf is not None and nt is not None:
            stratum_f = af["stratum"] if af else 0
            stratum_t = at["stratum"] if at else 0
            if pf != pt or stratum_f != stratum_t:
                kind = "JUMP"
            elif cf is not None and ct is not None and euclidean_distance(cf, ct) > 1e-6:
                kind = "SLIDE"
            elif (cf is None) != (ct is None):
                kind = "JUMP"
            elif vf != vt or nf.get("states") != nt.get("states"):
                kind = "MORPH"
            elif active_transit is not None:
                kind = "TRANSIT"

        if kind is not None:
            coupled_delta: dict[str, Any] | None = None
            if kind in ("JUMP", "SLIDE"):
                dom_id = str((nt or nf).get("domain_id", "default"))
                eff_reg = to_regimes.get(dom_id) or from_regimes.get(dom_id) or to_regimes.get("global")
                if (
                    isinstance(eff_reg, dict)
                    and str(eff_reg.get("regime") or "").strip().lower() == "coupled_spacetime"
                ):
                    ckeys = _coupling_rule_key_set(eff_reg.get("coupling_rule"))
                    from_zone = _resolve_coupled_zone_id(
                        eid, parent_of=from_parents, anchor_out=af, coupling_keys=ckeys
                    )
                    to_zone = _resolve_coupled_zone_id(
                        eid, parent_of=to_parents, anchor_out=at, coupling_keys=ckeys
                    )
                    coupled_delta = compute_coupled_travel_delta(
                        eff_reg,
                        from_entity_id=from_zone or pf or eid,
                        to_entity_id=to_zone or pt or eid,
                        from_coords=cf,
                        to_coords=ct,
                        base_world_time=tf,
                        travel_duration=tt - tf,
                    )
                    coupled_travel_deltas.append(
                        {
                            "entity_id": eid,
                            "name": (nt or nf)["name"],
                            "from_container": pf,
                            "to_container": pt,
                            **coupled_delta,
                        }
                    )

            sf = copy.deepcopy(nf.get("states") or {}) if nf else {}
            st = copy.deepcopy(nt.get("states") or {}) if nt else {}
            state_delta: dict[str, dict[str, Any]] = {}
            for sm_key in sorted(set(sf.keys()) | set(st.keys())):
                if sf.get(sm_key) != st.get(sm_key):
                    state_delta[sm_key] = {"from": sf.get(sm_key), "to": st.get(sm_key)}

            tr_entry: dict[str, Any] = {
                "entity_id": eid,
                "name": (nt or nf)["name"],
                "kind": kind,
                "from_container": pf,
                "to_container": pt,
                "from_coords": cf,
                "to_coords": ct,
                "from_visual": vf,
                "to_visual": vt,
                "from_states": sf,
                "to_states": st,
                "state_changes": state_delta,
            }
            if coupled_delta is not None:
                tr_entry["coupled_travel_delta"] = coupled_delta
            if active_transit is not None:
                tr_entry["transit"] = {
                    "transit_from": active_transit["transit_from"],
                    "transit_to": active_transit["transit_to"],
                    "transit_progress": active_transit["transit_progress"],
                    "from_progress": transit_f["transit_progress"] if transit_f is not None else None,
                    "to_progress": transit_t["transit_progress"] if transit_t is not None else None,
                }
            transitions.append(tr_entry)

    # Compute continuous trajectories across [min(tf, tt), max(tf, tt)]
    same_lineage = (effective_to_branch == branch_id) and (to_rev_resolved == from_rev_resolved)

    lo_t, hi_t = (tf, tt) if tf <= tt else (tt, tf)
    points_by_entity: dict[str, list[dict[str, Any]]] = {}
    if same_lineage:
        branch_distances, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
        _, rev_rank, _ = _resolve_revisions(snapshot, branch_id, revision_id)
        visible_pt_steps = _collect_visible_proper_time_steps(
            snapshot,
            entity_ids=set(all_eids) - full_redacted_ids,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
        )
        for eid, pt_steps in visible_pt_steps.items():
            for step in pt_steps:
                step_t = (
                    float(step.get("tau", 0.0))
                    if axis_mode == "proper_time"
                    else float(step.get("world_time", 0.0))
                )
                if lo_t <= step_t <= hi_t:
                    points_by_entity.setdefault(eid, []).append(
                        {
                            "t": step_t,
                            "coords": _pad_coords_3d(step.get("coords")),
                            "stratum": 0,
                            "container_id": step.get("container_id"),
                            "tau": float(step.get("tau", 0.0)),
                            "world_time": float(step.get("world_time", 0.0)),
                        }
                    )
        for rec in _records(snapshot, "spatial_anchors"):
            eid = str(rec.get("entity_id", ""))
            if eid not in all_eids or eid in full_redacted_ids or eid in visible_pt_steps:
                continue
            b = str(rec.get("branch_id", "main"))
            r = str(rec.get("revision_id", "rev_0"))
            if b not in branch_distances or r not in rev_rank:
                continue
            vf_raw = rec.get("valid_from")
            anchor_t = float(vf_raw) if vf_raw is not None else lo_t
            if lo_t <= anchor_t <= hi_t:
                pt_rec: dict[str, Any] = {
                    "t": anchor_t,
                    "coords": [float(x) for x in (rec.get("coords") or [0.0, 0.0, 0.0])],
                    "stratum": int(rec.get("stratum", 0)),
                    "container_id": rec.get("container_id"),
                }
                pt_transit = _extract_transit(rec)
                if pt_transit is not None:
                    pt_rec["transit"] = pt_transit
                points_by_entity.setdefault(eid, []).append(pt_rec)

    trajectories: list[dict[str, Any]] = []
    for eid in all_eids:
        if eid in full_redacted_ids:
            continue
        pts = list(points_by_entity.get(eid, []))
        nf = from_map.get(eid)
        nt = to_map.get(eid)
        if nf and nf["spatial_anchor"] is not None:
            if not any(abs(p["t"] - tf) <= 1e-9 for p in pts):
                pts.append(
                    {
                        "t": tf,
                        "coords": list(nf["spatial_anchor"]["coords"]),
                        "stratum": nf["spatial_anchor"]["stratum"],
                        "container_id": nf["spatial_anchor"]["container_id"],
                    }
                )
        if nt and nt["spatial_anchor"] is not None:
            if not any(abs(p["t"] - tt) <= 1e-9 for p in pts):
                pts.append(
                    {
                        "t": tt,
                        "coords": list(nt["spatial_anchor"]["coords"]),
                        "stratum": nt["spatial_anchor"]["stratum"],
                        "container_id": nt["spatial_anchor"]["container_id"],
                    }
                )
        if pts:
            pts.sort(key=lambda p: p["t"])
            trajectories.append(
                {
                    "entity_id": eid,
                    "name": (nt or nf)["name"],
                    "points": pts,
                }
            )

    diff_scope = {
        "from_branch_id": branch_id,
        "to_branch_id": effective_to_branch,
        "from_revision_id": from_rev_resolved,
        "to_revision_id": to_rev_resolved,
        "t_from": tf,
        "t_to": tt,
        "axis_mode": axis_mode,
        "observer_id": observer_id,
        "cross_branch": effective_to_branch != branch_id,
        "cross_revision": to_rev_resolved != from_rev_resolved,
        "cross_time": abs(tt - tf) > 1e-9,
    }
    summary = {
        "added": [tr["entity_id"] for tr in transitions if tr["kind"] == "ENTER"],
        "removed": [tr["entity_id"] for tr in transitions if tr["kind"] == "EXIT"],
        "state_changed": [
            tr["entity_id"]
            for tr in transitions
            if tr["kind"] == "MORPH" or bool(tr.get("state_changes"))
        ],
        "moved": [tr["entity_id"] for tr in transitions if tr["kind"] in ("JUMP", "SLIDE")],
    }

    receipt = EvaluationReceipt.from_dict(scene_from["receipt"]).merge(
        EvaluationReceipt.from_dict(scene_to["receipt"])
    )
    return {
        "t_from": tf,
        "t_to": tt,
        "diff_scope": diff_scope,
        "summary": summary,
        "transitions": transitions,
        "coupled_travel_deltas": coupled_travel_deltas,
        "trajectories": trajectories,
        "receipt": receipt.to_dict(),
    }


def project_multiverse(
    snapshot: dict[str, Any],
    *,
    observer_id: str = "omniscient",
    revision_id: str | None = None,
    t: float | None = None,
) -> dict[str, Any]:
    """Project timeline branches, forks, merges, cross-branch bridges, and proper-time ribbons."""
    receipt = EvaluationReceipt(status="verified")

    raw_branches = _records(snapshot, "branches")
    branch_map: dict[str, dict[str, Any]] = {}
    branch_order: list[str] = []

    for rec in raw_branches:
        bid = str(rec.get("branch_id", "main"))
        if bid not in branch_map:
            branch_order.append(bid)
        branch_map[bid] = dict(rec)

    if "main" not in branch_map:
        branch_map["main"] = {
            "branch_id": "main",
            "label": "Main",
            "parent_branch_id": None,
            "fork_at_time": None,
            "merge_target_branch_id": None,
            "merge_at_time": None,
            "merge_policy": None,
        }
        branch_order.insert(0, "main")

    # Discover any branches referenced in records but not explicitly registered
    for key in ("entities", "spatial_anchors", "proper_time_steps", "events"):
        for rec in _records(snapshot, key):
            bid = str(rec.get("branch_id", "main"))
            if bid not in branch_map:
                branch_order.append(bid)
                branch_map[bid] = {
                    "branch_id": bid,
                    "label": bid,
                    "parent_branch_id": "main" if bid != "main" else None,
                    "fork_at_time": None,
                    "merge_target_branch_id": None,
                    "merge_at_time": None,
                    "merge_policy": None,
                }

    # Ensure "main" is lane 0
    if "main" in branch_order:
        branch_order.remove("main")
        branch_order.insert(0, "main")

    entities_all = _records(snapshot, "entities")
    entity_names: dict[str, str] = {}
    entity_classes: dict[str, str | None] = {}
    for ent in entities_all:
        eid = str(ent.get("entity_id", ""))
        if eid:
            entity_names[eid] = str(ent.get("name", eid))
            entity_classes[eid] = (
                str(ent["observer_class"]) if ent.get("observer_class") is not None else None
            )

    current_obs_cls = (
        "omniscient" if observer_id == "omniscient" else entity_classes.get(observer_id)
    )
    applicable_masks: list[tuple[dict[str, Any], RedactionMask]] = []
    for raw_mask in _records(snapshot, "redactions"):
        mask = RedactionMask.from_dict(raw_mask)
        if mask.applies_to(observer_id, current_obs_cls):
            applicable_masks.append((raw_mask, mask))

    branch_chain_cache: dict[str, tuple[dict[str, int], dict[str, float | None], dict[str, int]]] = {}
    branches_out: list[dict[str, Any]] = []
    forks_out: list[dict[str, Any]] = []
    merges_out: list[dict[str, Any]] = []

    for lane_idx, bid in enumerate(branch_order):
        rec = branch_map[bid]
        b_dists, cutoffs, _ = _build_branch_chain(snapshot, bid)
        _, rev_rank, _ = _resolve_revisions(snapshot, bid, revision_id)
        branch_chain_cache[bid] = (b_dists, cutoffs, rev_rank)
        b_entities = _resolve_active_entities(
            snapshot,
            branch_distances=b_dists,
            fork_cutoffs=cutoffs,
            rev_rank=rev_rank,
            t=t,
        )
        t_bounds = _compute_time_bounds(snapshot, branch_id=bid)
        branches_out.append(
            {
                "branch_id": bid,
                "label": str(rec.get("label") or bid),
                "parent_branch_id": rec.get("parent_branch_id"),
                "fork_at_time": (
                    float(rec["fork_at_time"]) if rec.get("fork_at_time") is not None else None
                ),
                "merge_target_branch_id": rec.get("merge_target_branch_id"),
                "merge_at_time": (
                    float(rec["merge_at_time"]) if rec.get("merge_at_time") is not None else None
                ),
                "merge_policy": rec.get("merge_policy"),
                "entity_count": len(b_entities),
                "time_bounds": t_bounds,
                "lane_index": lane_idx,
            }
        )
        if rec.get("parent_branch_id") is not None:
            forks_out.append(
                {
                    "from_branch": str(rec["parent_branch_id"]),
                    "to_branch": bid,
                    "at_time": (
                        float(rec["fork_at_time"]) if rec.get("fork_at_time") is not None else None
                    ),
                }
            )
        if rec.get("merge_target_branch_id") is not None:
            policy = str(rec.get("merge_policy") or "select_winner")
            merges_out.append(
                {
                    "from_branch": bid,
                    "to_branch": str(rec["merge_target_branch_id"]),
                    "at_time": (
                        float(rec["merge_at_time"])
                        if rec.get("merge_at_time") is not None
                        else None
                    ),
                    "policy": policy,
                }
            )
            if policy in ("paraconsistent_union", "braided_layers"):
                receipt.elevate_status("assumed_by_axiom")
                receipt.add_assumption(f"merge_policy:{bid}->{rec['merge_target_branch_id']}:{policy}")

    def _get_branch_context(
        bid: str,
        req_rev: str | None = None,
    ) -> tuple[dict[str, int], dict[str, float | None], dict[str, int]]:
        if req_rev is None and bid in branch_chain_cache:
            return branch_chain_cache[bid]
        b_dists_c, cutoffs_c, _ = _build_branch_chain(snapshot, bid)
        eff_req = req_rev if req_rev is not None else revision_id
        _, rev_rank_c, _ = _resolve_revisions(snapshot, bid, eff_req)
        return b_dists_c, cutoffs_c, rev_rank_c

    recorded_omissions: set[str] = set()

    def _resolve_redaction_mode(
        entity_id: str,
        *,
        ctx_branch: str,
        ctx_rev: str | None = None,
        t_point: float | None = None,
        t_start: float | None = None,
        t_end: float | None = None,
    ) -> str | None:
        if not applicable_masks:
            return None
        b_dists_c, cutoffs_c, rev_rank_c = _get_branch_context(ctx_branch, ctx_rev)
        matched_mode: str | None = None
        for raw_mask, mask in applicable_masks:
            if entity_id not in mask.target_ids:
                continue
            vis, _, _ = _record_visible(
                raw_mask,
                branch_distances=b_dists_c,
                fork_cutoffs=cutoffs_c,
                rev_rank=rev_rank_c,
                t=t_point,
                inclusive_end=True,
            )
            if not vis:
                continue
            if t_point is None and (t_start is not None or t_end is not None):
                m_vf = mask.valid_from
                m_vt = mask.valid_to
                if m_vf is not None and t_end is not None and m_vf > t_end:
                    continue
                if m_vt is not None and t_start is not None and m_vt < t_start:
                    continue
            if mask.mask_id not in recorded_omissions:
                recorded_omissions.add(mask.mask_id)
                receipt.elevate_status("approximate")
                receipt.add_omission(f"redaction_mask:{mask.mask_id}")
            if mask.mode == "full_redact":
                return "full_redact"
            matched_mode = mask.mode
        return matched_mode

    # Cross-branch bridges (respecting branch/revision/time-window RedactionMasks)
    cross_bridges: list[dict[str, Any]] = []
    for edge in _records(snapshot, "edges"):
        sb = edge.get("source_branch_id")
        tb = edge.get("target_branch_id")
        if sb is not None and tb is not None and str(sb) != str(tb):
            sb_s = str(sb)
            tb_s = str(tb)
            src_e = str(edge.get("source_id", ""))
            dst_e = str(edge.get("target_id", ""))
            e_vf = float(edge["valid_from"]) if edge.get("valid_from") is not None else None
            e_vt = float(edge["valid_to"]) if edge.get("valid_to") is not None else None
            e_rev = revision_id if revision_id is not None else None
            src_mode = _resolve_redaction_mode(
                src_e, ctx_branch=sb_s, ctx_rev=e_rev, t_point=t, t_start=e_vf, t_end=e_vt
            )
            dst_mode = _resolve_redaction_mode(
                dst_e, ctx_branch=tb_s, ctx_rev=e_rev, t_point=t, t_start=e_vf, t_end=e_vt
            )
            if src_mode == "full_redact" or dst_mode == "full_redact":
                continue
            cross_bridges.append(
                {
                    "edge_id": str(edge.get("edge_id", "")),
                    "source_branch": sb_s,
                    "source_entity": "[REDACTED]" if src_mode is not None else src_e,
                    "target_branch": tb_s,
                    "target_entity": "[REDACTED]" if dst_mode is not None else dst_e,
                    "kind": str(edge.get("projection") or edge.get("contract_id") or "bridge"),
                }
            )

    # Proper-time ribbons grouped by entity and ordered by tau
    steps_by_entity: dict[str, list[dict[str, Any]]] = {}
    for step in _records(snapshot, "proper_time_steps"):
        eid = str(step.get("entity_id", ""))
        if not eid:
            continue
        steps_by_entity.setdefault(eid, []).append(step)

    proper_time_ribbons: list[dict[str, Any]] = []
    retrograde_entities: list[str] = []
    for eid in sorted(steps_by_entity.keys()):
        sorted_steps = sorted(steps_by_entity[eid], key=lambda s: float(s.get("tau", 0.0)))
        prev_wt: float | None = None
        is_retro = False
        formatted_steps: list[dict[str, Any]] = []
        any_redacted = False
        all_full_redacted = True if sorted_steps else False
        for s in sorted_steps:
            wt = float(s.get("world_time", 0.0))
            s_branch = str(s.get("branch_id", "main"))
            step_mode = _resolve_redaction_mode(
                eid, ctx_branch=s_branch, ctx_rev=revision_id, t_point=wt
            )
            if step_mode == "full_redact":
                any_redacted = True
                continue
            all_full_redacted = False
            if step_mode is not None:
                any_redacted = True
            if prev_wt is not None and wt < prev_wt:
                is_retro = True
            prev_wt = wt
            formatted_steps.append(
                {
                    "tau": float(s.get("tau", 0.0)),
                    "world_time": wt,
                    "branch_id": s_branch,
                    "coords": [float(x) for x in (s.get("coords") or [0.0, 0.0, 0.0])],
                    "label": "[REDACTED]" if step_mode is not None else str(s.get("label", "")),
                }
            )
        if is_retro:
            retrograde_entities.append(eid)
        display_name = (
            "[REDACTED]"
            if (all_full_redacted or any_redacted)
            else entity_names.get(eid, eid)
        )
        proper_time_ribbons.append(
            {
                "entity_id": eid,
                "name": display_name,
                "steps": formatted_steps,
            }
        )

    if retrograde_entities:
        receipt.details["retrograde_entities"] = retrograde_entities

    return {
        "branches": branches_out,
        "forks": forks_out,
        "merges": merges_out,
        "cross_bridges": cross_bridges,
        "proper_time_ribbons": proper_time_ribbons,
        "receipt": receipt.to_dict(),
    }


def project_slice(
    snapshot: dict[str, Any],
    *,
    axis: str = "xyt",
    branch_id: str = "main",
    revision_id: str | None = None,
    observer_id: str = "omniscient",
    t_min: float | None = None,
    t_max: float | None = None,
    w_slice: float = 0.0,
) -> dict[str, Any]:
    """Project X-Y-T spacetime trajectories, Z/stratum cuts, and 4D W-axis cross-sections."""
    w_val = float(w_slice)
    base_scene = project_scene(
        snapshot,
        t=t_min,
        branch_id=branch_id,
        revision_id=revision_id,
        observer_id=observer_id,
        w_slice=w_val,
    )
    receipt = EvaluationReceipt.from_dict(base_scene["receipt"])

    branch_distances, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
    _, rev_rank, _ = _resolve_revisions(snapshot, branch_id, revision_id)

    tb = base_scene.get("time_bounds") or [0.0, 10.0]
    eff_t_min = float(t_min) if t_min is not None else float(tb[0])
    eff_t_max = float(t_max) if t_max is not None else float(tb[1])
    if eff_t_min > eff_t_max:
        eff_t_min, eff_t_max = eff_t_max, eff_t_min

    node_map: dict[str, dict[str, Any]] = {n["id"]: n for n in base_scene["nodes"]}

    # Collect late-entering entities active anywhere in [eff_t_min, eff_t_max]
    missing_sample_times: set[float] = set()
    for ent in _records(snapshot, "entities"):
        eid = str(ent.get("entity_id", ""))
        if not eid or eid in node_map:
            continue
        b = str(ent.get("branch_id", "main"))
        r = str(ent.get("revision_id", "rev_0"))
        if b not in branch_distances or r not in rev_rank:
            continue
        vf = ent.get("valid_from")
        vt = ent.get("valid_to")
        vf_f = float(vf) if vf is not None else None
        vt_f = float(vt) if vt is not None else None
        if vf_f is not None and vf_f > eff_t_max:
            continue
        if vt_f is not None and vt_f < eff_t_min:
            continue
        sample_t = max(eff_t_min, vf_f) if vf_f is not None else eff_t_min
        missing_sample_times.add(sample_t)

    for sample_t in sorted(missing_sample_times):
        extra_scene = project_scene(
            snapshot,
            t=sample_t,
            branch_id=branch_id,
            revision_id=revision_id,
            observer_id=observer_id,
            w_slice=w_val,
        )
        receipt = receipt.merge(EvaluationReceipt.from_dict(extra_scene["receipt"]))
        for nd in extra_scene["nodes"]:
            if nd["id"] not in node_map:
                node_map[nd["id"]] = nd

    fully_redacted_ids = {
        eid
        for eid, nd in node_map.items()
        if nd["observed_form"]["redacted"] and nd["observed_form"]["redaction_mode"] == "full_redact"
    }

    points: list[dict[str, Any]] = []
    segments: list[dict[str, Any]] = []

    # Proper-time steps first (supports retrograde world_time detection)
    proper_by_entity: dict[str, list[dict[str, Any]]] = {}
    for step in _records(snapshot, "proper_time_steps"):
        eid = str(step.get("entity_id", ""))
        b = str(step.get("branch_id", "main"))
        r = str(step.get("revision_id", "rev_0"))
        if eid not in node_map or eid in fully_redacted_ids or b not in branch_distances or r not in rev_rank:
            continue
        wt = float(step.get("world_time", 0.0))
        b_dist = branch_distances[b]
        if b_dist > 0:
            cutoff = fork_cutoffs.get(b)
            if cutoff is not None and wt > cutoff:
                continue
        if t_min is not None and wt < float(t_min):
            continue
        if t_max is not None and wt > float(t_max):
            continue
        proper_by_entity.setdefault(eid, []).append(step)

    for eid, step_list in sorted(proper_by_entity.items()):
        nd = node_map[eid]
        color = nd["visual_binding"]["color"]
        ordered = sorted(step_list, key=lambda s: float(s.get("tau", 0.0)))
        prev_pt: dict[str, Any] | None = None
        for s in ordered:
            coords = [float(x) for x in (s.get("coords") or [0.0, 0.0, 0.0])]
            x = coords[0] if len(coords) > 0 else 0.0
            y = coords[1] if len(coords) > 1 else 0.0
            z = coords[2] if len(coords) > 2 else 0.0
            wt = float(s.get("world_time", 0.0))
            tau = float(s.get("tau", 0.0))
            retro = prev_pt is not None and wt < prev_pt["t"]
            cid = (
                s.get("container_id")
                if s.get("container_id") is not None
                else (nd["spatial_anchor"]["container_id"] if nd["spatial_anchor"] else nd.get("parent_id"))
            )
            st_val = (
                int(s["stratum"])
                if s.get("stratum") is not None
                else (nd["spatial_anchor"]["stratum"] if nd["spatial_anchor"] else 0)
            )
            pt = {
                "entity_id": eid,
                "name": nd["name"],
                "x": x,
                "y": y,
                "z": z,
                "t": wt,
                "tau": tau,
                "stratum": st_val,
                "container_id": cid,
                "w": (
                    nd["spatial_anchor"]["w_coords"][0]
                    if nd["spatial_anchor"] and nd["spatial_anchor"]["w_coords"]
                    else 0.0
                ),
                "color": color,
                "retrograde": retro,
            }
            points.append(pt)
            if prev_pt is not None:
                segments.append(
                    {
                        "entity_id": eid,
                        "from": [prev_pt["x"], prev_pt["y"], prev_pt["t"]],
                        "to": [pt["x"], pt["y"], pt["t"]],
                        "from_z": prev_pt["z"],
                        "to_z": pt["z"],
                        "z": pt["z"],
                        "from_stratum": prev_pt["stratum"],
                        "to_stratum": pt["stratum"],
                        "stratum": pt["stratum"],
                        "from_container_id": prev_pt["container_id"],
                        "to_container_id": pt["container_id"],
                        "container_id": pt["container_id"],
                        "retrograde": retro,
                        "color": color,
                    }
                )
            prev_pt = pt

    # Spatial anchor trajectories for entities without proper_time_steps
    anchors_by_entity: dict[str, list[tuple[float, dict[str, Any]]]] = {}
    for rec in _records(snapshot, "spatial_anchors"):
        eid = str(rec.get("entity_id", ""))
        if eid not in node_map or eid in fully_redacted_ids or eid in proper_by_entity:
            continue
        b = str(rec.get("branch_id", "main"))
        r = str(rec.get("revision_id", "rev_0"))
        if b not in branch_distances or r not in rev_rank:
            continue
        vf = rec.get("valid_from")
        vt = rec.get("valid_to")
        vf_f = float(vf) if vf is not None else None
        vt_f = float(vt) if vt is not None else None
        b_dist = branch_distances[b]
        if b_dist > 0:
            cutoff = fork_cutoffs.get(b)
            if cutoff is not None and vf_f is not None and vf_f > cutoff:
                continue
        at_t = vf_f if vf_f is not None else eff_t_min
        if t_min is not None and at_t < float(t_min):
            if vt_f is None or vt_f >= float(t_min):
                at_t = float(t_min)
            else:
                continue
        if t_max is not None and at_t > float(t_max):
            continue
        anchors_by_entity.setdefault(eid, []).append((at_t, rec))

    for eid, anchor_pairs in sorted(anchors_by_entity.items()):
        nd = node_map[eid]
        color = nd["visual_binding"]["color"]
        anchor_pairs.sort(key=lambda pair: pair[0])
        prev_pt = None
        for at_t, rec in anchor_pairs:
            coords = [float(x) for x in (rec.get("coords") or [0.0, 0.0, 0.0])]
            w_list = [float(x) for x in (rec.get("w_coords") or [])]
            x = coords[0] if len(coords) > 0 else 0.0
            y = coords[1] if len(coords) > 1 else 0.0
            z = coords[2] if len(coords) > 2 else 0.0
            st_val = int(rec.get("stratum", 0))
            cid = rec.get("container_id")
            pt = {
                "entity_id": eid,
                "name": nd["name"],
                "x": x,
                "y": y,
                "z": z,
                "t": at_t,
                "tau": None,
                "stratum": st_val,
                "container_id": cid,
                "w": w_list[0] if w_list else 0.0,
                "color": color,
                "retrograde": False,
            }
            points.append(pt)
            if prev_pt is not None:
                segments.append(
                    {
                        "entity_id": eid,
                        "from": [prev_pt["x"], prev_pt["y"], prev_pt["t"]],
                        "to": [pt["x"], pt["y"], pt["t"]],
                        "from_z": prev_pt["z"],
                        "to_z": pt["z"],
                        "z": pt["z"],
                        "from_stratum": prev_pt["stratum"],
                        "to_stratum": pt["stratum"],
                        "stratum": pt["stratum"],
                        "from_container_id": prev_pt["container_id"],
                        "to_container_id": pt["container_id"],
                        "container_id": pt["container_id"],
                        "retrograde": False,
                        "color": color,
                    }
                )
            prev_pt = pt

    # Stratum slices (across all active nodes in [eff_t_min, eff_t_max])
    stratum_buckets: dict[int, list[str]] = {}
    for nd in node_map.values():
        anchor = nd["spatial_anchor"]
        if anchor is None:
            continue
        st = int(anchor["stratum"])
        stratum_buckets.setdefault(st, []).append(nd["id"])

    strata = [
        {
            "stratum": st,
            "label": f"Stratum {st}",
            "entity_ids": stratum_buckets[st],
        }
        for st in sorted(stratum_buckets.keys())
    ]

    # W-axis 4D cross-sections (across all active nodes in [eff_t_min, eff_t_max])
    manifolds_by_domain = {
        str(m.get("domain_id", "default")): ManifoldSpec.from_dict(m)
        for m in _records(snapshot, "manifolds")
    }
    w_sections: list[dict[str, Any]] = []
    for nd in node_map.values():
        anchor = nd["spatial_anchor"]
        if anchor is None:
            continue
        mspec = manifolds_by_domain.get(nd["domain_id"])
        dim_count = mspec.dimension_count() if mspec is not None else 3
        has_w = bool(anchor["w_coords"]) or (dim_count is not None and dim_count >= 4)
        if not has_w:
            continue
        ent_w = float(anchor["w_coords"][0]) if anchor["w_coords"] else 0.0
        scale = nd["visual_binding"]["scale"] or [1.0, 1.0, 1.0]
        base_r = anchor["coarse_radius"] if anchor["coarse_radius"] is not None else max(scale) * 0.5
        if base_r <= 0.0:
            base_r = 1.0
        r_eff, visible = w_cross_section_radius(base_r, ent_w, w_val)
        w_sections.append(
            {
                "entity_id": nd["id"],
                "name": nd["name"],
                "center": list(anchor["coords"]),
                "radius_at_w": round(r_eff, 6),
                "visible": visible,
                "color": nd["visual_binding"]["color"],
            }
        )

    if axis == "w":
        receipt.add_assumption(f"hyperplane_slice:w={w_val}")

    return {
        "axis": axis,
        "w_slice": w_val,
        "points": points,
        "segments": segments,
        "strata": strata,
        "w_sections": w_sections,
        "receipt": receipt.to_dict(),
    }


def unfold_fractal(
    snapshot: dict[str, Any],
    *,
    generator_id: str,
    depth: int = 2,
    path: str = "",
    window_limit: int = 32,
) -> dict[str, Any]:
    """Deterministic O(1)-budget coinductive fractal generator unfolding with sparse overrides."""
    target_col: SymbolicCollection | None = None
    for raw in _records(snapshot, "symbolic_collections"):
        if str(raw.get("collection_id", "")) == generator_id:
            target_col = SymbolicCollection.from_dict(raw)
            break

    norm_path = path.strip("/")
    eff_depth = max(0, min(int(depth), 6))
    eff_limit = max(1, min(int(window_limit), 256))

    if target_col is None:
        return {
            "generator_id": generator_id,
            "path": norm_path,
            "depth": eff_depth,
            "nodes": [],
            "edges": [],
            "overrides_applied": [],
            "receipt": EvaluationReceipt(
                status="unsupported",
                details={"error": "generator_not_found", "generator_id": generator_id},
            ).to_dict(),
        }

    spec = target_col.generator_spec
    branching = max(1, min(int(spec.get("branching_factor", 2)), 8))
    scale_ratio = float(spec.get("scale_ratio", 0.45))
    radial_spread = float(spec.get("radial_spread", 2.0))
    label_prefix = str(spec.get("label_prefix") or target_col.label or generator_id)

    base_level = 0 if not norm_path else len(norm_path.split("/"))
    base_scale = scale_ratio ** base_level

    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, str]] = []
    overrides_applied: list[str] = []
    truncated = False

    def _make_node(
        node_path: str,
        rel_level: int,
        scale: float,
        coords: list[float],
    ) -> dict[str, Any]:
        attrs = copy.deepcopy(target_col.member_template)
        attrs["depth"] = base_level + rel_level
        label = f"{label_prefix} [{node_path or 'root'}]"
        overridden = False
        override = target_col.resolve_override(node_path)
        if override is not None:
            overridden = True
            overrides_applied.append(node_path)
            if "label" in override:
                label = str(override["label"])
            if "scale" in override:
                scale = float(override["scale"])
            if "coords" in override and isinstance(override["coords"], (list, tuple)):
                coords = _pad_coords_3d(override["coords"])
            for k, v in override.items():
                if k not in ("label", "scale", "coords"):
                    attrs[k] = copy.deepcopy(v)
        return {
            "node_path": node_path,
            "label": label,
            "scale": round(scale, 6),
            "coords": [round(float(c), 6) for c in coords],
            "overridden": overridden,
            "attrs": attrs,
        }

    # BFS queue: (node_path, rel_level, scale, coords)
    root_node = _make_node(norm_path, 0, base_scale, [0.0, 0.0, 0.0])
    nodes.append(root_node)
    bfs: list[tuple[str, int, float, list[float]]] = [
        (norm_path, 0, root_node["scale"], list(root_node["coords"]))
    ]

    while bfs:
        cur_path, rel_lvl, cur_scale, cur_coords = bfs.pop(0)
        if rel_lvl >= eff_depth:
            continue
        child_scale = cur_scale * scale_ratio
        radius = cur_scale * radial_spread
        for idx in range(branching):
            if len(nodes) >= eff_limit:
                truncated = True
                break
            child_path = f"{cur_path}/{idx}" if cur_path else str(idx)
            angle = (2.0 * math.pi * idx) / float(branching) + (rel_lvl * 0.6180339887)
            safe_coords = _pad_coords_3d(cur_coords)
            cx = safe_coords[0] + math.cos(angle) * radius
            cy = safe_coords[1] + (child_scale * 0.8) * (1.0 if idx % 2 == 0 else -1.0)
            cz = safe_coords[2] + math.sin(angle) * radius
            child_node = _make_node(child_path, rel_lvl + 1, child_scale, [cx, cy, cz])
            nodes.append(child_node)
            edges.append({"parent": cur_path, "child": child_path})
            bfs.append((child_path, rel_lvl + 1, child_node["scale"], list(child_node["coords"])))
        if truncated:
            break

    receipt = EvaluationReceipt(
        status="coinductive_streaming",
        assumptions=[
            f"bounded_coinductive_window:depth={eff_depth},limit={eff_limit}",
        ],
        details={
            "generator_id": generator_id,
            "branching_factor": branching,
            "scale_ratio": scale_ratio,
            "truncated_by_window": truncated,
            "emitted_count": len(nodes),
        },
    )
    if truncated:
        receipt.add_omission(f"fractal_window_truncated_at:{eff_limit}")

    return {
        "generator_id": generator_id,
        "path": norm_path,
        "depth": eff_depth,
        "nodes": nodes,
        "edges": edges,
        "overrides_applied": overrides_applied,
        "receipt": receipt.to_dict(),
    }


def project_provenance(
    snapshot: dict[str, Any],
    *,
    entity_id: str,
    branch_id: str | None = None,
    revision_id: str | None = None,
    t: float | None = None,
) -> dict[str, Any]:
    """Project physical containment history separately from ownership/custody history."""
    receipt = EvaluationReceipt(status="verified")
    allowed_branches: set[str] | None = None
    b_dists: dict[str, int] = {}
    fork_cutoffs: dict[str, float | None] = {}
    if branch_id is not None:
        b_dists, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
        allowed_branches = set(b_dists.keys())

    allowed_revisions: set[str] | None = None
    rev_rank: dict[str, int] = {}
    if revision_id is not None:
        _, rev_rank, _ = _resolve_revisions(snapshot, branch_id or "main", revision_id)
        allowed_revisions = set(rev_rank.keys())

    cutoff_t = float(t) if t is not None else None

    def _rec_allowed(rec: dict[str, Any], *, time_field: str = "valid_from") -> bool:
        b = str(rec.get("branch_id", "main"))
        if allowed_branches is not None and b not in allowed_branches:
            return False
        rev = str(rec.get("revision_id", "rev_0"))
        if allowed_revisions is not None and rev not in allowed_revisions:
            return False
        raw_time = rec.get(time_field)
        if raw_time is None and time_field != "valid_from":
            raw_time = rec.get("valid_from")
        if raw_time is not None:
            rt_f = float(raw_time)
            if b_dists.get(b, 0) > 0:
                f_cut = fork_cutoffs.get(b)
                if f_cut is not None and rt_f > f_cut:
                    return False
            if cutoff_t is not None and rt_f > cutoff_t:
                return False
        return True

    entity_names: dict[str, str] = {}
    entity_name_scores: dict[str, tuple[int, int, int]] = {}
    revisions_touched: set[str] = set()
    entity_found = False

    for idx, ent in enumerate(_records(snapshot, "entities")):
        if not _rec_allowed(ent, time_field="valid_from"):
            continue
        eid = str(ent.get("entity_id", ""))
        if eid:
            b = str(ent.get("branch_id", "main"))
            r = str(ent.get("revision_id", "rev_0"))
            score = (-b_dists.get(b, 0), rev_rank.get(r, 0), idx)
            if eid not in entity_name_scores or score > entity_name_scores[eid]:
                entity_name_scores[eid] = score
                entity_names[eid] = str(ent.get("name", eid))
        if eid == entity_id:
            entity_found = True
            revisions_touched.add(str(ent.get("revision_id", "rev_0")))

    physical_history: list[dict[str, Any]] = []
    for anc in _records(snapshot, "spatial_anchors"):
        if str(anc.get("entity_id", "")) != entity_id:
            continue
        if not _rec_allowed(anc, time_field="valid_from"):
            continue
        b = str(anc.get("branch_id", "main"))
        cid = anc.get("container_id")
        rev = str(anc.get("revision_id", "rev_0"))
        revisions_touched.add(rev)
        physical_history.append(
            {
                "anchor_id": str(anc.get("anchor_id", "")),
                "valid_from": float(anc["valid_from"]) if anc.get("valid_from") is not None else None,
                "valid_to": float(anc["valid_to"]) if anc.get("valid_to") is not None else None,
                "container_id": str(cid) if cid is not None else None,
                "container_name": entity_names.get(str(cid), str(cid)) if cid is not None else None,
                "coords": [float(x) for x in (anc.get("coords") or [0.0, 0.0, 0.0])],
                "stratum": int(anc.get("stratum", 0)),
                "precision": str(anc.get("precision", "exact")),
                "branch_id": b,
                "revision_id": rev,
            }
        )

    custody_history: list[dict[str, Any]] = []
    for edge in _records(snapshot, "edges"):
        if not _rec_allowed(edge, time_field="valid_from"):
            continue
        b = str(edge.get("branch_id", "main"))
        proj = str(edge.get("projection", "relation"))
        cid = str(edge.get("contract_id", ""))
        src = str(edge.get("source_id", ""))
        dst = str(edge.get("target_id", ""))
        rev = str(edge.get("revision_id", "rev_0"))

        if proj in ("ownership", "custody", "controls", "governance") or cid in (
            "owns",
            "ownership",
            "custody",
            "controls",
        ):
            if dst == entity_id:
                revisions_touched.add(rev)
                custody_history.append(
                    {
                        "edge_id": str(edge.get("edge_id", "")),
                        "holder_id": src,
                        "holder_name": entity_names.get(src, src),
                        "projection": proj,
                        "contract_id": cid,
                        "status": str(edge.get("status", "open")),
                        "valid_from": (
                            float(edge["valid_from"]) if edge.get("valid_from") is not None else None
                        ),
                        "valid_to": (
                            float(edge["valid_to"]) if edge.get("valid_to") is not None else None
                        ),
                        "branch_id": b,
                        "revision_id": rev,
                        "metadata": copy.deepcopy(dict(edge.get("metadata") or {})),
                    }
                )
        elif proj == "containment" and dst == entity_id:
            revisions_touched.add(rev)
            # Include explicit containment edges not duplicated by anchors
            if not any(
                ph["container_id"] == src
                and ph["branch_id"] == b
                and ph["revision_id"] == rev
                and ph["valid_from"] == (float(edge["valid_from"]) if edge.get("valid_from") is not None else None)
                for ph in physical_history
            ):
                physical_history.append(
                    {
                        "anchor_id": str(edge.get("edge_id", "")),
                        "valid_from": (
                            float(edge["valid_from"]) if edge.get("valid_from") is not None else None
                        ),
                        "valid_to": (
                            float(edge["valid_to"]) if edge.get("valid_to") is not None else None
                        ),
                        "container_id": src,
                        "container_name": entity_names.get(src, src),
                        "coords": [0.0, 0.0, 0.0],
                        "stratum": 0,
                        "precision": "exact",
                        "branch_id": b,
                        "revision_id": rev,
                    }
                )

    lineage_history: list[dict[str, Any]] = []
    for lin in _records(snapshot, "lineages"):
        if not _rec_allowed(lin, time_field="at_time"):
            continue
        srcs = [str(x) for x in (lin.get("source_ids") or [])]
        dsts = [str(x) for x in (lin.get("target_ids") or [])]
        if entity_id in srcs or entity_id in dsts:
            revisions_touched.add(str(lin.get("revision_id", "rev_0")))
            lineage_history.append(copy.deepcopy(lin))

    def _sort_key(item: dict[str, Any]) -> tuple[str, str, float]:
        vf = item.get("valid_from")
        return (
            str(item.get("branch_id", "main")),
            str(item.get("revision_id", "rev_0")),
            float(vf) if vf is not None else float("-inf"),
        )

    def _lineage_sort_key(item: dict[str, Any]) -> tuple[float, str, str, str]:
        at_t = item.get("at_time")
        if at_t is None:
            at_t = item.get("valid_from")
        return (
            float(at_t) if at_t is not None else float("-inf"),
            str(item.get("branch_id", "main")),
            str(item.get("revision_id", "rev_0")),
            str(item.get("lineage_id", "")),
        )

    physical_history.sort(key=_sort_key)
    custody_history.sort(key=_sort_key)
    lineage_history.sort(key=_lineage_sort_key)

    if not entity_found and not physical_history and not custody_history:
        receipt.elevate_status("unknown")
        receipt.details["error"] = "entity_not_found"

    return {
        "entity_id": entity_id,
        "entity_name": entity_names.get(entity_id, entity_id),
        "physical_history": physical_history,
        "custody_history": custody_history,
        "lineage_history": lineage_history,
        "revisions_touched": sorted(revisions_touched),
        "receipt": receipt.to_dict(),
    }


def project_entity_lens(
    snapshot: dict[str, Any],
    *,
    entity_id: str,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    observer_id: str = "omniscient",
) -> dict[str, Any]:
    """Four-in-one entity lens: coordinates, inventory, epistemics/scars, proper time, provenance."""
    scene = project_scene(
        snapshot,
        t=t,
        branch_id=branch_id,
        revision_id=revision_id,
        observer_id=observer_id,
    )
    receipt = EvaluationReceipt.from_dict(scene["receipt"])
    eval_t = scene["query"]["t"]
    eff_rev = scene["query"]["revision_id"]

    node_by_id = {n["id"]: n for n in scene["nodes"]}
    target_node = node_by_id.get(entity_id)

    if target_node is None:
        obs_class_missing = "omniscient" if observer_id == "omniscient" else None
        for obs in scene.get("observers") or []:
            if obs.get("id") == observer_id:
                obs_class_missing = obs.get("observer_class")
                break
        hidden_by_redaction = entity_id in _collect_full_redacted_entity_ids(
            snapshot,
            branch_id=branch_id,
            revision_id=eff_rev,
            t=eval_t,
            observer_id=observer_id,
            observer_class=obs_class_missing,
        )
        missing_receipt = EvaluationReceipt(
            status="approximate" if hidden_by_redaction else "unknown",
            details={"error": "entity_redacted" if hidden_by_redaction else "entity_not_found", "entity_id": entity_id},
        )
        if hidden_by_redaction:
            missing_receipt.add_omission(f"redaction_mask:hidden:{entity_id}")
            missing_prov = {
                "entity_id": entity_id,
                "entity_name": "[REDACTED]",
                "physical_history": [],
                "custody_history": [],
                "lineage_history": [],
                "revisions_touched": [],
                "receipt": missing_receipt.to_dict(),
            }
        else:
            missing_prov = project_provenance(
                snapshot,
                entity_id=entity_id,
                branch_id=branch_id,
                revision_id=eff_rev,
                t=eval_t,
            )
        return {
            "entity": None,
            "spatial_anchor": None,
            "capabilities": [],
            "states": {},
            "inventory": [],
            "claims": [],
            "stances": [],
            "scars": [],
            "morphisms": [],
            "proper_time": [],
            "events": [],
            "provenance": missing_prov,
            "derived_domains": [],
            "derived_memberships": [],
            "temporal_regime": None,
            "effective_temporal_state": None,
            "grounding_status": "grounded",
            "broken_dependencies": [],
            "contagion_effects": [],
            "omnipresent_sync": {"as_source": [], "as_target": [], "synced_targets": []},
            "cardinal_rank": None,
            "law_bindings": [],
            "law_cascade_effects": [],
            "state_machine_definitions": {},
            "related_edges": [],
            "attrs": {},
            "nested_children": [],
            "receipt": missing_receipt.to_dict(),
        }

    branch_distances, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
    _, rev_rank, _ = _resolve_revisions(snapshot, branch_id, eff_rev)

    # Determine observer class for redaction checks
    obs_class = "omniscient" if observer_id == "omniscient" else None
    for obs in scene["observers"]:
        if obs["id"] == observer_id:
            obs_class = obs.get("observer_class")
            break

    redacted = bool(target_node["observed_form"]["redacted"])
    redaction_mode = target_node["observed_form"]["redaction_mode"]
    is_full_redacted = bool(redacted and redaction_mode == "full_redact")

    # Inventory = direct children contained inside entity_id
    inventory = [
        {
            "id": child_id,
            "name": node_by_id[child_id]["name"],
            "entity_type": node_by_id[child_id]["entity_type"],
            "states": node_by_id[child_id]["states"],
            "spatial_anchor": node_by_id[child_id]["spatial_anchor"],
        }
        for child_id in target_node["children"]
        if child_id in node_by_id
    ]

    # Claims about or from entity_id respecting received_at latency, pool_concurrent, and redaction
    entity_domain_id = str(target_node["domain_id"])
    eff_regimes_map = scene.get("effective_temporal_regimes") or {}
    entity_eff_regime_spec = eff_regimes_map.get(entity_domain_id) or eff_regimes_map.get("global")
    entity_is_pool = (
        isinstance(entity_eff_regime_spec, dict)
        and str(entity_eff_regime_spec.get("regime") or "").strip().lower() == "partial_order_pool"
    )
    claims_out: list[dict[str, Any]] = []
    if not (redacted and redaction_mode == "full_redact"):
        for raw_c in _records(snapshot, "claims"):
            c = IndexedClaim.from_dict(raw_c)
            if c.subject_id != entity_id and c.source_id != entity_id:
                continue
            vis, _, _ = _record_visible(
                raw_c,
                branch_distances=branch_distances,
                fork_cutoffs=fork_cutoffs,
                rev_rank=rev_rank,
                t=None if entity_is_pool else eval_t,
                inclusive_end=True,
            )
            if not vis:
                continue
            if not entity_is_pool and not c.is_received_by(observer_id, eval_t):
                continue
            cd = c.to_dict()
            if entity_is_pool:
                cd["pool_concurrent"] = True
            claims_out.append(cd)

    # Epistemic stances held by or targeting entity_id
    stances_out: list[dict[str, Any]] = []
    if not is_full_redacted:
        for st in _records(snapshot, "stances"):
            if str(st.get("observer_id", "")) != entity_id and str(st.get("target_id", "")) != entity_id:
                continue
            vis, _, _ = _record_visible(
                st,
                branch_distances=branch_distances,
                fork_cutoffs=fork_cutoffs,
                rev_rank=rev_rank,
                t=eval_t,
                inclusive_end=True,
            )
            if vis:
                stances_out.append(copy.deepcopy(st))

    # Scars involving entity_id
    scars_out = [
        sc
        for sc in scene["active_scars"]
        if sc["observer_id"] == entity_id or entity_id in sc["target_ids"]
    ]

    # Morphisms involving entity_id
    morphisms_out: list[dict[str, Any]] = []
    if not is_full_redacted:
        for raw_m in _records(snapshot, "morphisms"):
            if str(raw_m.get("source_id", "")) != entity_id and str(raw_m.get("target_id", "")) != entity_id:
                continue
            vis, _, _ = _record_visible(
                raw_m,
                branch_distances=branch_distances,
                fork_cutoffs=fork_cutoffs,
                rev_rank=rev_rank,
                t=eval_t,
                inclusive_end=True,
            )
            if vis:
                morphisms_out.append(copy.deepcopy(raw_m))

    # Proper time steps for entity_id (filtered by branch/revision visibility & full_redact)
    proper_time_out: list[dict[str, Any]] = []
    if not is_full_redacted:
        visible_pt = _collect_visible_proper_time_steps(
            snapshot,
            entity_ids={entity_id},
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
        )
        proper_time_out = [copy.deepcopy(step) for step in visible_pt.get(entity_id, [])]
        proper_time_out.sort(key=lambda s: float(s.get("tau", 0.0)))

    if is_full_redacted:
        provenance = {
            "entity_id": entity_id,
            "entity_name": "[REDACTED]",
            "physical_history": [],
            "custody_history": [],
            "lineage_history": [],
            "revisions_touched": [],
            "receipt": receipt.to_dict(),
        }
    else:
        provenance = project_provenance(
            snapshot,
            entity_id=entity_id,
            branch_id=branch_id,
            revision_id=eff_rev,
            t=eval_t,
        )
        receipt = receipt.merge(EvaluationReceipt.from_dict(provenance["receipt"]))

    # Pull raw entity attributes for full inspection (masked when full_redact)
    raw_entities = _resolve_active_entities(
        snapshot,
        branch_distances=branch_distances,
        fork_cutoffs=fork_cutoffs,
        rev_rank=rev_rank,
        t=eval_t,
    )
    raw_ent = raw_entities.get(entity_id, {})
    entity_summary = {
        "id": target_node["id"],
        "name": "[REDACTED]" if is_full_redacted else (target_node["observed_form"]["label_override"] or target_node["name"]),
        "raw_name": "[REDACTED]" if is_full_redacted else target_node["name"],
        "entity_type": target_node["entity_type"],
        "domain_id": target_node["domain_id"],
        "plane_id": target_node["plane_id"],
        "zone": target_node["zone"],
        "in_world_exists": target_node["in_world_exists"],
        "record_exists": target_node["record_exists"],
        "ontological_mode": target_node["ontological_mode"],
        "predication_policy": target_node["predication_policy"],
        "focus_tier": target_node["focus_tier"],
        "observer_class": None if is_full_redacted else raw_ent.get("observer_class"),
        "reifies_ref": None if is_full_redacted else copy.deepcopy(raw_ent.get("reifies_ref")),
        "substrate_binding": None if is_full_redacted else copy.deepcopy(raw_ent.get("substrate_binding")),
        "tags": [] if is_full_redacted else list(raw_ent.get("tags") or []),
        "attrs": {} if is_full_redacted else copy.deepcopy(dict(raw_ent.get("attrs") or {})),
        "observed_form": target_node["observed_form"],
        "visual_binding": target_node["visual_binding"],
        "fractal_generator_id": target_node["fractal_generator_id"],
        "badges": target_node["badges"],
    }

    # Structural context for rich inspection of cosmic, abstract, and container entities
    entity_derived_domains: list[dict[str, Any]] = []
    if not is_full_redacted:
        dd_evals_map = (scene.get("derived_domain_evaluations") or {}).get("domains") or {}
        for dd in _records(snapshot, "derived_domains"):
            vis_dd, _, _ = _record_visible(
                dd,
                branch_distances=branch_distances,
                fork_cutoffs=fork_cutoffs,
                rev_rank=rev_rank,
                t=eval_t,
                inclusive_end=True,
                allow_post_fork_inheritance=True,
            )
            if not vis_dd:
                continue
            dd_id = str(dd.get("domain_id", ""))
            dd_host = str(dd.get("host_ref") or "")
            dd_ops = [str(x) for x in (dd.get("operands") or [])]
            dd_minus = [str(x) for x in (dd.get("minus_refs") or [])]
            dd_eval = dd_evals_map.get(dd_id)
            is_member = isinstance(dd_eval, dict) and entity_id in (dd_eval.get("derived_members") or [])
            if entity_id in (dd_id, dd_host) or entity_id in dd_ops or entity_id in dd_minus or is_member:
                dd_out = copy.deepcopy(dd)
                if isinstance(dd_eval, dict):
                    dd_out["evaluation"] = copy.deepcopy(dd_eval)
                entity_derived_domains.append(dd_out)

    entity_temporal_regime: dict[str, Any] | None = (
        copy.deepcopy(entity_eff_regime_spec) if isinstance(entity_eff_regime_spec, dict) else None
    )
    if entity_temporal_regime is None:
        best_tr: tuple[tuple[int, int, int], dict[str, Any]] | None = None
        for idx, tr in enumerate(_records(snapshot, "temporal_regimes")):
            if str(tr.get("domain_id", "")) != entity_domain_id:
                continue
            vis_tr, b_dist_tr, r_rank_tr = _record_visible(
                tr,
                branch_distances=branch_distances,
                fork_cutoffs=fork_cutoffs,
                rev_rank=rev_rank,
                t=eval_t,
                inclusive_end=True,
                allow_post_fork_inheritance=True,
            )
            if not vis_tr:
                continue
            score_tr = (-b_dist_tr, r_rank_tr, idx)
            if best_tr is None or score_tr > best_tr[0]:
                best_tr = (score_tr, tr)
        if best_tr is not None:
            entity_temporal_regime = copy.deepcopy(best_tr[1])

    entity_law_bindings: list[dict[str, Any]] = []
    if not is_full_redacted:
        for lb in _records(snapshot, "law_bindings"):
            if not bool(lb.get("active", True)):
                continue
            vis, _, _ = _record_visible(
                lb,
                branch_distances=branch_distances,
                fork_cutoffs=fork_cutoffs,
                rev_rank=rev_rank,
                t=eval_t,
                inclusive_end=True,
            )
            if not vis:
                continue
            src_h = str(lb.get("source_handle_id") or "")
            scope_r = str(lb.get("scope_ref") or "")
            if src_h == entity_id or scope_r in (entity_id, entity_domain_id):
                entity_law_bindings.append(copy.deepcopy(lb))

    entity_law_cascade_effects: list[dict[str, Any]] = (
        []
        if is_full_redacted
        else [
            copy.deepcopy(entry)
            for entry in (scene.get("law_cascade_trace") or [])
            if str(entry.get("source_handle_id") or "") == entity_id
            or str(entry.get("scope_ref") or "") in (entity_id, entity_domain_id, "global")
        ]
    )

    entity_domain_manifold: ManifoldSpec | None = None
    best_mf: tuple[tuple[int, int, int], dict[str, Any]] | None = None
    for idx, raw_m in enumerate(_records(snapshot, "manifolds")):
        if str(raw_m.get("domain_id", "")) != entity_domain_id:
            continue
        vis_m, b_dist_m, r_rank_m = _record_visible(
            raw_m,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
            allow_post_fork_inheritance=True,
        )
        if not vis_m:
            continue
        score_m = (-b_dist_m, r_rank_m, idx)
        if best_mf is None or score_m > best_mf[0]:
            best_mf = (score_m, raw_m)
    if best_mf is not None:
        entity_domain_manifold = ManifoldSpec.from_dict(best_mf[1])
    cardinal_rank_out = (
        None
        if (redacted and redaction_mode == "full_redact")
        else _extract_cardinal_rank(raw_ent, entity_domain_manifold)
    )

    omni_all = scene.get("omnipresent_sync") or {}
    entity_omnipresent_sync = {
        "as_source": (
            []
            if (redacted and redaction_mode == "full_redact")
            else copy.deepcopy((omni_all.get("by_source") or {}).get(entity_id, []))
        ),
        "as_target": (
            []
            if (redacted and redaction_mode == "full_redact")
            else copy.deepcopy((omni_all.get("by_target") or {}).get(entity_id, []))
        ),
        "synced_targets": list(target_node.get("omnipresent_targets") or []),
    }

    reg_sms = (snapshot.get("registries") or {}).get("state_machines") or {}
    entity_sm_defs: dict[str, dict[str, Any]] = {}
    if isinstance(reg_sms, dict) and not (redacted and redaction_mode == "full_redact"):
        for mid in (target_node.get("states") or {}).keys():
            if mid in reg_sms and isinstance(reg_sms[mid], dict):
                entity_sm_defs[str(mid)] = copy.deepcopy(reg_sms[mid])

    related_edges_out: list[dict[str, Any]] = []
    if not (redacted and redaction_mode == "full_redact"):
        for rel in scene["active_relations"]:
            src = str(rel.get("source", ""))
            dst = str(rel.get("target", ""))
            if src != entity_id and dst != entity_id:
                continue
            direction = "outgoing" if src == entity_id else "incoming"
            related_edges_out.append(
                {
                    **copy.deepcopy(rel),
                    "direction": direction,
                    "source_name": node_by_id[src]["name"] if src in node_by_id else src,
                    "target_name": node_by_id[dst]["name"] if dst in node_by_id else dst,
                }
            )

    nested_children_out = [
        {
            "id": child_id,
            "name": node_by_id[child_id]["name"],
            "entity_type": node_by_id[child_id]["entity_type"],
        }
        for child_id in target_node["children"]
        if child_id in node_by_id
    ]

    return {
        "entity": entity_summary,
        "spatial_anchor": target_node["spatial_anchor"],
        "capabilities": target_node["capabilities"],
        "states": target_node["states"],
        "state_machine_definitions": entity_sm_defs,
        "inventory": inventory,
        "claims": claims_out,
        "stances": stances_out,
        "scars": scars_out,
        "morphisms": morphisms_out,
        "proper_time": proper_time_out,
        "events": target_node["active_events"],
        "provenance": provenance,
        "derived_domains": entity_derived_domains,
        "derived_memberships": copy.deepcopy(target_node.get("derived_memberships") or []),
        "temporal_regime": entity_temporal_regime,
        "effective_temporal_state": copy.deepcopy(target_node.get("effective_temporal_state")),
        "grounding_status": target_node.get("grounding_status", "grounded"),
        "broken_dependencies": copy.deepcopy(target_node.get("broken_dependencies") or []),
        "contagion_effects": copy.deepcopy(target_node.get("contagion_effects") or []),
        "omnipresent_sync": entity_omnipresent_sync,
        "cardinal_rank": cardinal_rank_out,
        "law_bindings": entity_law_bindings,
        "law_cascade_effects": entity_law_cascade_effects,
        "related_edges": related_edges_out,
        "attrs": copy.deepcopy(entity_summary["attrs"]),
        "nested_children": nested_children_out,
        "receipt": receipt.to_dict(),
    }


def project_factions(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    observer_id: str = "omniscient",
) -> dict[str, Any]:
    """Project distributed groups/factions with controlled spaces, members, and claim counts."""
    scene = project_scene(
        snapshot,
        t=t,
        branch_id=branch_id,
        revision_id=revision_id,
        observer_id=observer_id,
    )
    eval_t = scene["query"]["t"]
    eff_rev = scene["query"]["revision_id"]
    branch_distances, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
    _, rev_rank, _ = _resolve_revisions(snapshot, branch_id, eff_rev)

    obs_class = "omniscient" if observer_id == "omniscient" else None
    for obs in scene.get("observers") or []:
        if obs.get("id") == observer_id:
            obs_class = obs.get("observer_class")
            break
    full_redacted_ids = _collect_full_redacted_entity_ids(
        snapshot,
        branch_id=branch_id,
        revision_id=eff_rev,
        t=eval_t,
        observer_id=observer_id,
        observer_class=obs_class,
    )

    node_by_id = {n["id"]: n for n in scene["nodes"]}
    chosen_claims: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, raw_c in enumerate(_records(snapshot, "claims")):
        vis, b_dist, r_rank = _record_visible(
            raw_c,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eval_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        cid = str(raw_c.get("claim_id") or "")
        src_id = str(raw_c.get("source_id", ""))
        subj_id = str(raw_c.get("subject_id", ""))
        if observer_id != "omniscient":
            if (cid and cid in full_redacted_ids) or src_id in full_redacted_ids or subj_id in full_redacted_ids:
                continue
            if not IndexedClaim.from_dict(raw_c).is_received_by(observer_id, eval_t):
                continue
        dedupe_key = cid if cid else f"__claim_{idx}"
        vf = raw_c.get("valid_from")
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        if dedupe_key not in chosen_claims or score > chosen_claims[dedupe_key][0]:
            chosen_claims[dedupe_key] = (score, raw_c)
    active_claims = [pair[1] for pair in chosen_claims.values()]

    groups: list[dict[str, Any]] = []
    for fp in scene["distributed_footprints"]:
        gid = fp["entity_id"]
        members = list(fp["member_ids"])
        member_set = set(members) | {gid}
        claims_count = sum(
            1
            for c in active_claims
            if str(c.get("source_id", "")) in member_set or str(c.get("subject_id", "")) == gid
        )
        groups.append(
            {
                "entity_id": gid,
                "name": fp["name"],
                "color": fp["color"],
                "controlled_spaces": list(fp["space_ids"]),
                "controlled_space_names": [
                    node_by_id[sid]["name"] if sid in node_by_id else sid
                    for sid in fp["space_ids"]
                ],
                "members": members,
                "member_names": [
                    node_by_id[mid]["name"] if mid in node_by_id else mid
                    for mid in members
                ],
                "claims_count": claims_count,
            }
        )

    return {
        "groups": groups,
        "receipt": scene["receipt"],
    }


def project_order_window(
    snapshot: dict[str, Any],
    *,
    order_id: str | None = None,
    start: float = 0.0,
    end: float = 10.0,
    samples: int = 16,
    branch_id: str | None = None,
    revision_id: str | None = None,
) -> dict[str, Any]:
    """Sample a discrete or dense OrderStructure over the interval [start, end]."""
    lo, hi = (float(start), float(end)) if float(start) <= float(end) else (float(end), float(start))
    raw_orders = _records(snapshot, "order_structures")
    chosen: OrderStructure | None = None

    if order_id is not None:
        for raw in raw_orders:
            if str(raw.get("order_id", "")) == order_id:
                chosen = OrderStructure.from_dict(raw)
                break
        if chosen is None:
            return {
                "order_id": order_id,
                "kind": "unknown",
                "start": lo,
                "end": hi,
                "samples": int(samples),
                "items": [],
                "receipt": EvaluationReceipt(
                    status="unsupported",
                    details={"error": "order_structure_not_found", "order_id": order_id},
                ).to_dict(),
            }
    elif raw_orders:
        chosen = OrderStructure.from_dict(raw_orders[0])
    else:
        # Synthesize a discrete order from snapshot events if no OrderStructure is declared
        b_dists: dict[str, int] = {}
        fork_cutoffs: dict[str, float | None] = {}
        if branch_id is not None:
            b_dists, fork_cutoffs, _ = _build_branch_chain(snapshot, branch_id)
        rev_rank: dict[str, int] | None = None
        if revision_id is not None:
            _, rev_rank, _ = _resolve_revisions(snapshot, branch_id or "main", revision_id)

        synth_items: list[dict[str, Any]] = []
        for idx, ev in enumerate(_records(snapshot, "events")):
            if branch_id is not None:
                ev_b = str(ev.get("branch_id", "main"))
                if ev_b not in b_dists:
                    continue
                if b_dists[ev_b] > 0:
                    f_cut = fork_cutoffs.get(ev_b)
                    oa_raw = ev.get("occurred_at")
                    if f_cut is not None and oa_raw is not None and float(oa_raw) > f_cut:
                        continue
            if rev_rank is not None:
                ev_r = str(ev.get("revision_id", "rev_0"))
                if ev_r not in rev_rank:
                    continue
            ok = ev.get("order_key")
            oa = ev.get("occurred_at")
            key_val = float(ok) if ok is not None else (float(oa) if oa is not None else float(idx))
            synth_items.append(
                {
                    "id": str(ev.get("event_id", f"ev_{idx}")),
                    "order_key": key_val,
                    "label": str(ev.get("label", "")),
                    "world_time": float(oa) if oa is not None else None,
                    "chapter_id": (ev.get("metadata") or {}).get("chapter_id"),
                }
            )
        chosen = OrderStructure(
            order_id="default_events",
            kind="discrete",
            items=synth_items,
        )

    items, receipt = chosen.sample_window(start=lo, end=hi, samples=samples)
    return {
        "order_id": chosen.order_id,
        "kind": chosen.kind,
        "start": lo,
        "end": hi,
        "samples": int(samples),
        "items": items,
        "receipt": receipt.to_dict(),
    }
