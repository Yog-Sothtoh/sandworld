"""Fractal unfolding, provenance, entity lens, and faction footprint projections."""

from __future__ import annotations

import copy
import math
from typing import Any

from world_sandbox.kernel.epistemics import IndexedClaim, RedactionMask
from world_sandbox.kernel.handles import SymbolicCollection
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.packs.standard.spacetime import ManifoldSpec, ScaleFrame, rebase_floating_origin
from world_sandbox.packs.standard.projection._common import (
    _as_dict,
    _build_branch_chain,
    _dedupe_str_list,
    _pad_coords_3d,
    _record_visible,
    _records,
    _resolve_revisions,
)
from world_sandbox.packs.standard.projection._resolvers import (
    _apply_proper_time_anchors,
    _collect_full_redacted_entity_ids,
    _collect_visible_proper_time_steps,
    _extract_cardinal_rank,
    _resolve_active_anchors,
    _resolve_active_capabilities,
    _resolve_active_edges,
    _resolve_active_entities,
    _resolve_active_hyperedges,
    _resolve_active_states,
    _resolve_active_states_detailed,
    _resolve_active_visual,
)
from world_sandbox.packs.standard.projection.scene import project_scene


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

