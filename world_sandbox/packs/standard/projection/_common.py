"""Shared helpers, branch/revision visibility, and law condition evaluators for Layer 1 projections."""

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
    OrderStructure,
    build_temporal_field_projection,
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



def _pad_coords_3d(raw_coords: Any) -> list[float]:
    if not isinstance(raw_coords, (list, tuple)):
        return [0.0, 0.0, 0.0]
    vals = [float(x) for x in raw_coords]
    while len(vals) < 3:
        vals.append(0.0)
    return vals

