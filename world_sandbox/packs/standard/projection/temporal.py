"""Temporal diff, multiverse branching, Z/W cross-section slice, and order-window projections."""

from __future__ import annotations

import copy
import math
from typing import Any

from world_sandbox.kernel.epistemics import RedactionMask
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import (
    OrderStructure,
    compute_coupled_travel_delta,
    evaluate_domain_temporal_state,
    is_active_at,
)
from world_sandbox.packs.standard.spacetime import ManifoldSpec, euclidean_distance, w_cross_section_radius
from world_sandbox.packs.standard.projection._common import (
    _as_dict,
    _build_branch_chain,
    _compute_time_bounds,
    _coupling_rule_key_set,
    _dedupe_str_list,
    _map_sequence_order_to_world_time,
    _pad_coords_3d,
    _record_visible,
    _records,
    _resolve_coupled_zone_id,
    _resolve_revisions,
)
from world_sandbox.packs.standard.projection._resolvers import (
    _apply_proper_time_anchors,
    _collect_full_redacted_entity_ids,
    _collect_visible_proper_time_steps,
    _node_differs,
    _resolve_active_anchors,
    _resolve_active_entities,
    _resolve_active_states,
    _resolve_active_visual,
)
from world_sandbox.packs.standard.projection.scene import project_scene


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

