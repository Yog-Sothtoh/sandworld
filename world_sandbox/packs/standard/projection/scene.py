"""Primary 3D scene projection builder (`project_scene`)."""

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
from world_sandbox.packs.standard.projection._common import (
    DEFAULT_VISUAL_BINDING,
    _COUPLING_RESERVED_KEYS,
    _as_dict,
    _build_branch_chain,
    _collect_relation_contracts,
    _collect_rule_profiles,
    _compute_time_bounds,
    _condition_state_matches,
    _coupling_rule_key_set,
    _dedupe_str_list,
    _evaluate_law_condition,
    _find_resource_field_value,
    _interpolate_linear_samples,
    _map_sequence_order_to_world_time,
    _normalize_law_condition_compat,
    _pad_coords_3d,
    _record_visible,
    _records,
    _resolve_base_temporal_regimes,
    _resolve_coupled_zone_id,
    _resolve_revisions,
)
from world_sandbox.packs.standard.projection._resolvers import (
    _append_paraconsistent_state_entry,
    _apply_proper_time_anchors,
    _collect_full_redacted_entity_ids,
    _collect_visible_proper_time_steps,
    _extract_cardinal_rank,
    _extract_visual_override,
    _node_differs,
    _resolve_active_anchors,
    _resolve_active_capabilities,
    _resolve_active_edges,
    _resolve_active_entities,
    _resolve_active_hyperedges,
    _resolve_active_states,
    _resolve_active_states_detailed,
    _resolve_active_visual,
)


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
        if observer_id != "omniscient" and str(ev.get("plane_id", "objective")) != "objective":
            ev_owner = ev.get("observer_id") or ev.get("owner_observer_id")
            ev_vis_obs = ev.get("visible_to_observers")
            if ev_owner is not None or isinstance(ev_vis_obs, (list, tuple, set)):
                allowed_ev = (
                    (ev_owner is not None and str(ev_owner) == observer_id)
                    or (isinstance(ev_vis_obs, (list, tuple, set)) and observer_id in {str(x) for x in ev_vis_obs})
                )
                if not allowed_ev:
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
        if observer_id != "omniscient" and plane_id != "objective":
            ent_owner = ent.get("observer_id") or ent.get("owner_observer_id")
            ent_vis_obs = ent.get("visible_to_observers")
            if ent_owner is not None or isinstance(ent_vis_obs, (list, tuple, set)):
                allowed_ent = (
                    (ent_owner is not None and str(ent_owner) == observer_id)
                    or (isinstance(ent_vis_obs, (list, tuple, set)) and observer_id in {str(x) for x in ent_vis_obs})
                )
                if not allowed_ent:
                    continue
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

    # Observer-driven backdrop override via Morphism (e.g., observer cosmology/perspective lens)
    if observer_id != "omniscient":
        best_bd_morph: tuple[int, Morphism, dict[str, Any]] | None = None
        for morph in active_morphisms:
            payload = morph.payload if isinstance(morph.payload, dict) else {}
            bd_ov = payload.get("backdrop_override") or payload.get("backdrop_spec")
            if not isinstance(bd_ov, dict):
                continue
            score = 0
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
                and morph.kind in ("perceptual_compression", "perspective_filter", "backdrop_lens")
            ):
                score = 1
            else:
                continue
            if best_bd_morph is None or score > best_bd_morph[0]:
                best_bd_morph = (score, morph, bd_ov)
        if best_bd_morph is not None:
            _, bd_morph, bd_ov = best_bd_morph
            merged_bd = copy.deepcopy(backdrop_out) if isinstance(backdrop_out, dict) else {}
            for k, v in bd_ov.items():
                if k == "params" and isinstance(v, dict) and isinstance(merged_bd.get("params"), dict):
                    merged_bd["params"].update(copy.deepcopy(v))
                else:
                    merged_bd[k] = copy.deepcopy(v)
            merged_bd["applied_observer_morphism_id"] = bd_morph.morphism_id
            merged_bd["fidelity"] = bd_morph.fidelity
            backdrop_out = merged_bd
            receipt = receipt.merge(bd_morph.to_receipt())

    raw_presets = sandbox_meta.get("camera_presets")
    camera_presets_out = copy.deepcopy(raw_presets) if isinstance(raw_presets, list) else []
    raw_init_root = sandbox_meta.get("initial_root_id")
    initial_root_id_out = str(raw_init_root) if raw_init_root else None
    derived_domains_out = copy.deepcopy(_records(snapshot, "derived_domains"))
    temporal_regimes_out = copy.deepcopy(_records(snapshot, "temporal_regimes"))
    narrative_arcs_out = copy.deepcopy(_records(snapshot, "narrative_arcs"))
    scene_transitions_out = copy.deepcopy(_records(snapshot, "scene_transitions"))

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
        "narrative_arcs": narrative_arcs_out,
        "scene_transitions": scene_transitions_out,
        "active_laws": active_laws,
        "active_math_structures": active_math_structures_out,
        "symbolic_collection_measures": symbolic_collection_measures_out,
        "revisions": revisions_out,
        "observers": observer_entries,
        "receipt": receipt.to_dict(),
    }

