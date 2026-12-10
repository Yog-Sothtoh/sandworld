"""Active entity, anchor, proper-time, state, capability, visual, and edge resolvers."""

from __future__ import annotations

import copy
import math
from typing import Any

from world_sandbox.kernel.epistemics import IndexedClaim, RedactionMask
from world_sandbox.kernel.grounding import compare_cardinals
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.packs.standard.spacetime import ManifoldSpec
from world_sandbox.packs.standard.projection._common import (
    DEFAULT_VISUAL_BINDING,
    _as_dict,
    _build_branch_chain,
    _condition_state_matches,
    _dedupe_str_list,
    _pad_coords_3d,
    _record_visible,
    _records,
    _resolve_revisions,
)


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

