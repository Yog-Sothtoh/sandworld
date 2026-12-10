"""Scene feasibility checker and chapter delta proposer with graded EvaluationReceipts.

Zone A writer module: rehearses proposed scene commands against either a live CommandBus
or an isolated read-only snapshot + EvaluatorPipeline without mutating persisted state.
"""

from __future__ import annotations

import copy
import uuid
from typing import Any

from world_sandbox.kernel.epistemics import evaluate_epistemic_frame_access, IndexedClaim, RedactionMask
from world_sandbox.kernel.grounding import evaluate_grounding_and_contagion
from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal, evaluate_law_cascade
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import (
    evaluate_phase_field_point,
    integrate_coupled_transit,
    compute_coupled_travel_delta,
    evaluate_domain_temporal_state,
    is_active_at,
)
from world_sandbox.runtime.evaluator_pipeline import EvaluatorPipeline
from world_sandbox.runtime.rustworkx_graph import RustworkxGraphIndex

_CMD_COLLECTION_MAP: dict[str, tuple[str, str]] = {
    "upsert_entity": ("entities", "entity_id"),
    "add_entity": ("entities", "entity_id"),
    "add_capability": ("capabilities", "capability_id"),
    "upsert_capability": ("capabilities", "capability_id"),
    "set_capability": ("capabilities", "capability_id"),
    "set_anchor": ("spatial_anchors", "anchor_id"),
    "add_anchor": ("spatial_anchors", "anchor_id"),
    "upsert_anchor": ("spatial_anchors", "anchor_id"),
    "set_state": ("states", "state_id"),
    "add_state": ("states", "state_id"),
    "upsert_state": ("states", "state_id"),
    "add_visual_binding": ("visual_bindings", "binding_id"),
    "set_visual_binding": ("visual_bindings", "binding_id"),
    "add_edge": ("edges", "edge_id"),
    "upsert_edge": ("edges", "edge_id"),
    "add_hyperedge": ("hyperedges", "hyperedge_id"),
    "add_morphism": ("morphisms", "morphism_id"),
    "add_bridge": ("bridges", "bridge_id"),
    "add_event": ("events", "event_id"),
    "upsert_event": ("events", "event_id"),
    "add_read_event": ("read_events", "read_id"),
    "add_claim": ("claims", "claim_id"),
    "add_stance": ("stances", "stance_id"),
    "add_redaction": ("redactions", "mask_id"),
    "add_scar": ("scars", "scar_id"),
    "add_proper_time_step": ("proper_time_steps", "step_id"),
    "add_lineage": ("lineages", "lineage_id"),
    "add_law_binding": ("law_bindings", "law_binding_id"),
    "set_temporal_regime": ("temporal_regimes", "domain_id"),
    "add_derived_domain": ("derived_domains", "domain_id"),
    "add_math_structure": ("math_structures", "structure_id"),
    "add_relation_contract": ("relation_contracts", "contract_id"),
    "fork_branch": ("branches", "branch_id"),
    "create_revision": ("revisions", "revision_id"),
    "upsert_chapter": ("chapters", "chapter_id"),
}


def _normalize_command(cmd: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    ctype = str(cmd.get("type") or cmd.get("command_type") or cmd.get("command") or "").strip()
    if "payload" in cmd and isinstance(cmd["payload"], dict):
        payload = copy.deepcopy(cmd["payload"])
    else:
        payload = {
            k: copy.deepcopy(v)
            for k, v in cmd.items()
            if k not in ("type", "command_type", "command")
        }
    return ctype, payload


def _flatten_commands(proposed_commands: list[dict[str, Any]] | dict[str, Any] | None) -> list[tuple[str, dict[str, Any]]]:
    if not proposed_commands:
        return []
    items = [proposed_commands] if isinstance(proposed_commands, dict) else list(proposed_commands)
    out: list[tuple[str, dict[str, Any]]] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        ctype, payload = _normalize_command(raw)
        if not ctype:
            continue
        if ctype == "batch":
            out.extend(_flatten_commands(payload.get("commands") or []))
        else:
            out.append((ctype, payload))
    return out


def _apply_commands_in_memory(
    snapshot: dict[str, Any],
    commands: list[tuple[str, dict[str, Any]]],
    *,
    branch_id: str,
    revision_id: str,
    t: float | None,
) -> dict[str, Any]:
    """Project proposed commands onto an isolated deep copy of `snapshot`."""
    projected = copy.deepcopy(snapshot)
    for ctype, payload in commands:
        if ctype in _CMD_COLLECTION_MAP:
            coll, id_field = _CMD_COLLECTION_MAP[ctype]
            rec = copy.deepcopy(payload)
            if not rec.get(id_field):
                rec[id_field] = f"{id_field}_{uuid.uuid4().hex[:8]}"
            rec.setdefault("branch_id", branch_id)
            rec.setdefault("revision_id", revision_id)
            if t is not None and coll in ("spatial_anchors", "states", "edges", "claims"):
                rec.setdefault("valid_from", t)
            if t is not None and coll == "events":
                rec.setdefault("occurred_at", t)
            bucket = projected.setdefault(coll, [])
            if isinstance(bucket, list):
                # Replace matching exact record_id on same branch/revision, else append
                rid = str(rec[id_field])
                replaced = False
                for idx, existing in enumerate(bucket):
                    if (
                        isinstance(existing, dict)
                        and str(existing.get(id_field) or "") == rid
                        and str(existing.get("branch_id") or "main") == str(rec["branch_id"])
                        and str(existing.get("revision_id") or "rev_0") == str(rec["revision_id"])
                    ):
                        bucket[idx] = rec
                        replaced = True
                        break
                if not replaced:
                    bucket.append(rec)
    return projected


def _check_observer_epistemic_feasibility(
    projected_snapshot: dict[str, Any],
    commands: list[tuple[str, dict[str, Any]]],
    *,
    observer_id: str | None,
    t: float | None,
    branch_id: str,
) -> list[RuleDiagnostic]:
    """Quick POV epistemic check on proposed claims/stances for a specific observer."""
    if not observer_id or observer_id == "omniscient":
        return []

    diags: list[RuleDiagnostic] = []
    obs_cls: str | None = None
    for ent in projected_snapshot.get("entities") or []:
        if isinstance(ent, dict) and str(ent.get("entity_id") or "") == observer_id:
            obs_cls = ent.get("observer_class") or ent.get("entity_type")
            break

    active_masks: list[RedactionMask] = []
    for raw_m in projected_snapshot.get("redactions") or []:
        if isinstance(raw_m, dict) and str(raw_m.get("branch_id", "main")) == branch_id:
            mask = RedactionMask.from_dict(raw_m)
            if is_active_at(mask.valid_from, mask.valid_to, t, inclusive_end=True):
                if mask.applies_to(observer_id, obs_cls):
                    active_masks.append(mask)

    claims_by_id = {
        str(c.get("claim_id")): IndexedClaim.from_dict(c)
        for c in (projected_snapshot.get("claims") or [])
        if isinstance(c, dict) and c.get("claim_id")
    }

    for ctype, payload in commands:
        if ctype == "add_stance" and str(payload.get("observer_id") or "") == observer_id:
            tgt = str(payload.get("target_id") or "")
            stance = str(payload.get("stance") or "believes").lower()
            if stance in ("believes", "denies", "knows"):
                for mask in active_masks:
                    if tgt in mask.target_ids:
                        diags.append(
                            RuleDiagnostic(
                                code="POV_REDACTION_VIOLATION",
                                severity="error",
                                message=(
                                    f"Observer '{observer_id}' cannot adopt stance '{stance}' on "
                                    f"redacted target '{tgt}' (mask '{mask.mask_id}')."
                                ),
                                entity_ids=[observer_id, tgt],
                                rule_id="scene_feasibility_pov",
                                receipt_status="counterexample",
                            )
                        )
                cl = claims_by_id.get(tgt)
                if cl is not None and not cl.is_received_by(observer_id, t):
                    diags.append(
                        RuleDiagnostic(
                            code="POV_PREMATURE_KNOWLEDGE",
                            severity="error",
                            message=(
                                f"Observer '{observer_id}' has not yet received claim '{tgt}' at t={t}."
                            ),
                            entity_ids=[observer_id, cl.subject_id],
                            rule_id="scene_feasibility_pov",
                            receipt_status="counterexample",
                        )
                    )
    return diags


def _active_records_simple(
    records: list[Any],
    *,
    branch_id: str,
    revision_id: str | None,
    t: float | None,
    id_field: str | None = None,
) -> list[dict[str, Any]]:
    """Filter snapshot records by branch/revision/time window cleanly."""
    filtered: list[dict[str, Any]] = []
    for raw in records or []:
        if not isinstance(raw, dict):
            continue
        rb = str(raw.get("branch_id") or "main")
        if rb not in (branch_id, "main", "*"):
            continue
        if revision_id is not None:
            rr = str(raw.get("revision_id") or "rev_0")
            if rr not in (revision_id, "rev_0"):
                continue
        vf = raw.get("valid_from")
        vt = raw.get("valid_to")
        if t is not None and not is_active_at(
            float(vf) if vf is not None else None,
            float(vt) if vt is not None else None,
            float(t),
            inclusive_end=True,
        ):
            continue
        filtered.append(raw)
    if id_field is None:
        return filtered
    latest: dict[str, dict[str, Any]] = {}
    for rec in filtered:
        key = str(rec.get(id_field) or "")
        if key:
            latest[key] = rec
    return list(latest.values())


def _evaluate_kernel_causal_feasibility(
    base_snapshot: dict[str, Any],
    projected_snapshot: dict[str, Any],
    flat_cmds: list[tuple[str, dict[str, Any]]],
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> dict[str, Any]:
    """Run executable kernel grounding, contagion, law cascade, and coupled-spacetime travel checks."""
    entities_list = _active_records_simple(
        projected_snapshot.get("entities") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
        id_field="entity_id",
    )
    entities_by_id: dict[str, dict[str, Any]] = {
        str(e["entity_id"]): e for e in entities_list if e.get("entity_id")
    }

    states_by_entity: dict[str, dict[str, Any]] = {eid: {} for eid in entities_by_id}
    state_best_vf: dict[tuple[str, str], float] = {}
    for st in _active_records_simple(
        projected_snapshot.get("states") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
    ):
        eid = str(st.get("entity_id") or "")
        mid = str(st.get("machine_id") or "")
        if not eid or not mid:
            continue
        vf = float(st["valid_from"]) if st.get("valid_from") is not None else float("-inf")
        k = (eid, mid)
        if k not in state_best_vf or vf >= state_best_vf[k]:
            state_best_vf[k] = vf
            states_by_entity.setdefault(eid, {})[mid] = st.get("value")

    caps_by_entity: dict[str, list[dict[str, Any]]] = {eid: [] for eid in entities_by_id}
    for cap in _active_records_simple(
        projected_snapshot.get("capabilities") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
    ):
        eid = str(cap.get("entity_id") or "")
        if eid:
            caps_by_entity.setdefault(eid, []).append(cap)

    edges = _active_records_simple(
        projected_snapshot.get("edges") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
        id_field="edge_id",
    )

    relation_contracts: dict[str, dict[str, Any]] = {}
    reg_rc = (projected_snapshot.get("registries") or {}).get("relation_contracts") or {}
    if isinstance(reg_rc, dict):
        for k, v in reg_rc.items():
            if isinstance(v, dict):
                relation_contracts[str(k)] = v
    for rc in projected_snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            relation_contracts[str(rc["contract_id"])] = rc

    rule_profiles = (projected_snapshot.get("registries") or {}).get("rule_profiles") or {}
    base_regimes = _active_records_simple(
        projected_snapshot.get("temporal_regimes") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
        id_field="domain_id",
    )
    law_bindings = _active_records_simple(
        projected_snapshot.get("law_bindings") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
    )

    grounding_result = evaluate_grounding_and_contagion(
        entities_by_id=entities_by_id,
        states_by_entity=states_by_entity,
        edges=edges,
        relation_contracts=relation_contracts,
        branches=projected_snapshot.get("branches"),
    )
    eff_states = copy.deepcopy(states_by_entity)
    for dep_id, overrides in (grounding_result.get("effective_states_override") or {}).items():
        if isinstance(overrides, dict):
            eff_states.setdefault(dep_id, {}).update(overrides)

    law_cascade_result = evaluate_law_cascade(
        law_bindings=law_bindings,
        rule_profiles=rule_profiles,
        entities_by_id=entities_by_id,
        states_by_entity=eff_states,
        caps_by_entity=caps_by_entity,
        grounding_result=grounding_result,
        base_temporal_regimes=base_regimes,
    )
    effective_temporal_regimes: dict[str, dict[str, Any]] = law_cascade_result.get(
        "effective_temporal_regimes", {}
    )
    law_cascade_trace: list[dict[str, Any]] = law_cascade_result.get("cascade_trace", [])

    diags: list[RuleDiagnostic] = []

    # 1. Grounding cascade warnings
    for dep_id, broken_list in sorted((grounding_result.get("broken_dependencies") or {}).items()):
        if grounding_result.get("grounding_status", {}).get(dep_id) == "ungrounded_cascade":
            reasons = ", ".join(str(b.get("reason") or "") for b in broken_list)
            sources = [str(b.get("source_id") or "") for b in broken_list if b.get("source_id")]
            diags.append(
                RuleDiagnostic(
                    code="GROUNDING_CASCADE_WARNING",
                    severity="warning",
                    message=(
                        f"Grounding cascade: '{dep_id}' is ungrounded ({reasons}); "
                        f"effective states overridden to {grounding_result.get('effective_states_override', {}).get(dep_id)}."
                    ),
                    entity_ids=[dep_id, *sources],
                    rule_id="kernel_grounding_cascade",
                    receipt_status="verified",
                )
            )

    # 2. Contagion back-propagation warnings
    for tgt_id, eff_list in sorted((grounding_result.get("contagion_effects") or {}).items()):
        if not eff_list:
            continue
        summaries = "; ".join(str(item.get("summary") or "") for item in eff_list[:3])
        srcs = sorted({str(item.get("source_id") or "") for item in eff_list if item.get("source_id")})
        diags.append(
            RuleDiagnostic(
                code="CONTAGION_BACKPROP_WARNING",
                severity="warning",
                message=f"Sympathetic contagion active on '{tgt_id}': {summaries}",
                entity_ids=[tgt_id, *srcs],
                rule_id="kernel_contagion_backprop",
                receipt_status="verified",
            )
        )

    # 3. Law cascade deactivation warnings when driven by grounding loss
    for trace in law_cascade_trace:
        if trace.get("status") == "inactive" and trace.get("grounding_status") == "ungrounded_cascade":
            diags.append(
                RuleDiagnostic(
                    code="LAW_CASCADE_DEACTIVATED",
                    severity="warning",
                    message=(
                        f"Law '{trace.get('law_binding_id')}' on scope '{trace.get('scope_ref')}' "
                        f"deactivated due to ungrounded source '{trace.get('source_handle_id')}' "
                        f"({trace.get('reason')})."
                    ),
                    entity_ids=[
                        x
                        for x in (trace.get("source_handle_id"), trace.get("scope_ref"))
                        if x
                    ],
                    rule_id="kernel_law_cascade",
                    receipt_status="verified",
                )
            )

    # 4. Coupled-spacetime & atemporal travel delta evaluation on anchor movement commands
    # Look up latest prior anchor in base_snapshot (valid_from <= t, regardless of valid_to)
    base_anchors_by_entity: dict[str, dict[str, Any]] = {}
    base_anchor_vf: dict[str, float] = {}
    base_parent_of: dict[str, str | None] = {}
    for anc in _active_records_simple(
        base_snapshot.get("spatial_anchors") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=None,
    ):
        eid = str(anc.get("entity_id") or "")
        if not eid:
            continue
        vf_raw = anc.get("valid_from")
        vf = float(vf_raw) if vf_raw is not None else float("-inf")
        if t is not None and vf_raw is not None and vf > float(t):
            continue
        if eid not in base_anchor_vf or vf >= base_anchor_vf[eid]:
            base_anchor_vf[eid] = vf
            base_anchors_by_entity[eid] = anc
            cid = anc.get("container_id")
            if cid is not None:
                base_parent_of[eid] = str(cid)

    # Also build parent map from projected anchors for destination nested zone resolution
    projected_parent_of: dict[str, str | None] = {}
    for anc in _active_records_simple(
        projected_snapshot.get("spatial_anchors") or [],
        branch_id=branch_id,
        revision_id=revision_id,
        t=t,
    ):
        aeid = str(anc.get("entity_id") or "")
        cid = anc.get("container_id")
        if aeid and cid is not None:
            projected_parent_of[aeid] = str(cid)

    coupled_travel_deltas: list[dict[str, Any]] = []
    atemporal_moving_entities: set[str] = set()

    for ctype, payload in flat_cmds:
        if ctype not in ("set_anchor", "add_anchor", "upsert_anchor"):
            continue
        eid = str(payload.get("entity_id") or "")
        if not eid:
            continue
        ent = entities_by_id.get(eid) or {}
        dom_id = str(ent.get("domain_id") or "default")
        eff_regime = effective_temporal_regimes.get(dom_id) or effective_temporal_regimes.get("global")
        if not isinstance(eff_regime, dict):
            continue

        regime_kind = str(eff_regime.get("regime") or "linear").strip().lower()
        old_anc = base_anchors_by_entity.get(eid)
        old_cid = str(old_anc["container_id"]) if (old_anc and old_anc.get("container_id") is not None) else None
        new_cid = str(payload["container_id"]) if payload.get("container_id") is not None else None
        old_coords = [float(x) for x in old_anc["coords"]] if (old_anc and old_anc.get("coords")) else None
        new_coords = [float(x) for x in payload["coords"]] if payload.get("coords") else None

        base_wt = (
            float(old_anc["valid_from"])
            if (old_anc and old_anc.get("valid_from") is not None)
            else (float(t) if t is not None else 0.0)
        )
        new_wt = (
            float(payload["valid_from"])
            if payload.get("valid_from") is not None
            else (float(t) if t is not None else base_wt)
        )
        travel_dur = round(new_wt - base_wt, 6)

        if regime_kind == "atemporal":
            atemporal_moving_entities.add(eid)
            tstate = evaluate_domain_temporal_state(
                eff_regime,
                world_time=new_wt,
                entity_id=eid,
                coords=new_coords,
                zone_id=new_cid,
            )
            coupled_travel_deltas.append(
                {
                    "entity_id": eid,
                    "domain_id": dom_id,
                    "from_container": old_cid,
                    "to_container": new_cid,
                    "base_world_time": base_wt,
                    "travel_duration": 0.0,
                    "arrival_world_time": base_wt,
                    "delta_world_time": 0.0,
                    "from_local_time": None,
                    "to_local_time": None,
                    "arrival_local_time": None,
                    "induced_time_shift": None,
                    "temporal_anomaly": "atemporal_zero_delta_allowed",
                    "atemporal_movement_allowed": True,
                    "arrival_state": tstate,
                }
            )
        elif regime_kind == "coupled_spacetime":
            from_zone = old_cid or eid
            to_zone = new_cid or eid
            # Walk up parent maps if container itself is nested inside a keyed region
            cr = eff_regime.get("coupling_rule") if isinstance(eff_regime.get("coupling_rule"), dict) else {}
            if from_zone not in cr and from_zone in base_parent_of and base_parent_of[from_zone] in cr:
                from_zone = str(base_parent_of[from_zone])
            if to_zone not in cr and to_zone in projected_parent_of and projected_parent_of[to_zone] in cr:
                to_zone = str(projected_parent_of[to_zone])

            delta = compute_coupled_travel_delta(
                eff_regime,
                from_entity_id=from_zone,
                to_entity_id=to_zone,
                from_coords=old_coords,
                to_coords=new_coords,
                base_world_time=base_wt,
                travel_duration=travel_dur,
            )
            coupled_travel_deltas.append(
                {
                    "entity_id": eid,
                    "from_container": old_cid,
                    "to_container": new_cid,
                    **delta,
                }
            )
            if delta["temporal_anomaly"] != "none":
                diags.append(
                    RuleDiagnostic(
                        code="COUPLED_SPACETIME_TRAVEL_SHIFT",
                        severity="warning",
                        message=(
                            f"Coupled-spacetime travel for '{eid}' ({from_zone} -> {to_zone}) induces "
                            f"temporal_anomaly='{delta['temporal_anomaly']}' "
                            f"(induced_time_shift={delta['induced_time_shift']}, "
                            f"from_local={delta['from_local_time']}, to_local={delta['to_local_time']})."
                        ),
                        entity_ids=[eid],
                        rule_id="kernel_coupled_spacetime",
                        receipt_status="verified",
                    )
                )

            # Continuous phase-field & medium path integration diagnostics (when field_spec is declared)
            rigidity_map = law_cascade_result.get("rigidity_map") if isinstance(law_cascade_result, dict) else None
            if isinstance(cr.get("field_spec"), dict):
                wps = payload.get("waypoints")
                if not isinstance(wps, list) or len(wps) < 2:
                    if old_coords and new_coords:
                        wps = [
                            {"coords": old_coords, "zone_id": from_zone, "w_coords": old_anc.get("w_coords") if old_anc else None},
                            {"coords": new_coords, "zone_id": to_zone, "w_coords": payload.get("w_coords")},
                        ]
                if isinstance(wps, list) and len(wps) >= 2:
                    transit = integrate_coupled_transit(
                        eff_regime,
                        waypoints=wps,
                        base_world_time=base_wt,
                        travel_duration=max(0.0, travel_dur),
                        law_rigidity_map=rigidity_map,
                    )
                    coupled_travel_deltas[-1]["path_transit"] = transit.to_dict()
                    if abs(transit.proper_time_delta - max(0.0, travel_dur)) > 1e-4:
                        diags.append(
                            RuleDiagnostic(
                                code="PATH_PROPER_TIME_DRIFT",
                                severity="warning",
                                message=(
                                    f"Path-integrated proper time for '{eid}' drifted "
                                    f"(proper_time_delta={transit.proper_time_delta}, world_duration={travel_dur})."
                                ),
                                entity_ids=[eid],
                                rule_id="kernel_phase_transit",
                                receipt_status="verified",
                            )
                        )
                    if transit.scar_triggered:
                        diags.append(
                            RuleDiagnostic(
                                code="TRANSMEDIUM_MEMORY_DRIFT",
                                severity="warning",
                                message=(
                                    f"Transit for '{eid}' accumulated memory entropy "
                                    f"{transit.memory_entropy_acc}, exceeding scar threshold."
                                ),
                                entity_ids=[eid],
                                rule_id="kernel_phase_transit",
                                receipt_status="verified",
                            )
                        )
                dest_pf = evaluate_phase_field_point(
                    eff_regime,
                    coords=new_coords,
                    w_coords=payload.get("w_coords"),
                    zone_id=to_zone,
                    world_time=new_wt,
                    law_rigidity_map=rigidity_map,
                )
                if dest_pf.get("epistemic_frame_gate"):
                    ent_attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
                    ent_caps = [
                        str(c.get("capability_type") or "")
                        for c in (caps_by_entity.get(eid) or [])
                        if isinstance(c, dict)
                    ]
                    w_c = payload.get("w_coords")
                    w_val = float(w_c[0]) if isinstance(w_c, (list, tuple)) and w_c else None
                    gate_res = evaluate_epistemic_frame_access(
                        dest_pf["epistemic_frame_gate"],
                        observer_id=eid,
                        observer_class=ent_attrs.get("observer_class"),
                        capabilities=ent_caps,
                        w_phase=w_val,
                        exemption_proofs=ent_attrs.get("exemption_proofs"),
                    )
                    if not gate_res["allowed"]:
                        diags.append(
                            RuleDiagnostic(
                                code="FRAME_LOCKED_DESTINATION",
                                severity="error",
                                message=(
                                    f"Destination '{to_zone}' requires epistemic frame access "
                                    f"(fallback={gate_res['fallback_mode']})."
                                ),
                                entity_ids=[eid],
                                rule_id="kernel_epistemic_frame_gate",
                                receipt_status="counterexample",
                            )
                        )

    # Check phase write locks for state transitions in stasis_locked / read_only_echo regions
    rigidity_map_global = law_cascade_result.get("rigidity_map") if isinstance(law_cascade_result, dict) else None
    for ctype, payload in flat_cmds:
        if ctype not in ("set_state", "update_state"):
            continue
        eid = str(payload.get("entity_id") or "")
        if not eid:
            continue
        ent = entities_by_id.get(eid) or {}
        dom_id = str(ent.get("domain_id") or "default")
        eff_regime = effective_temporal_regimes.get(dom_id) or effective_temporal_regimes.get("global")
        if not isinstance(eff_regime, dict):
            continue
        cr = eff_regime.get("coupling_rule") if isinstance(eff_regime.get("coupling_rule"), dict) else {}
        if not isinstance(cr.get("field_spec"), dict):
            continue
        anc = base_anchors_by_entity.get(eid)
        if not isinstance(anc, dict):
            continue
        pf = evaluate_phase_field_point(
            eff_regime,
            coords=anc.get("coords"),
            w_coords=anc.get("w_coords"),
            zone_id=str(anc.get("container_id")) if anc.get("container_id") is not None else None,
            world_time=float(t) if t is not None else 0.0,
            law_rigidity_map=rigidity_map_global,
        )
        policy = str(pf.get("causal_write_policy") or "normal")
        ent_attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
        proofs = {str(x).strip().lower() for x in (ent_attrs.get("exemption_proofs") or [])}
        if policy in ("stasis_locked", "read_only_echo") and not (proofs & {"phase_write_exempt", "atemporal_entity", "ruling_override"}):
            diags.append(
                RuleDiagnostic(
                    code="PHASE_WRITE_LOCKED",
                    severity="error",
                    message=(
                        f"State mutation for '{eid}' blocked by causal_write_policy='{policy}' "
                        f"in phase_operator='{pf.get('phase_operator')}'."
                    ),
                    entity_ids=[eid],
                    rule_id="kernel_phase_write_lock",
                    receipt_status="counterexample",
                )
            )

    return {
        "diagnostics": diags,
        "effective_temporal_regimes": effective_temporal_regimes,
        "law_cascade_trace": law_cascade_trace,
        "grounding_summary": grounding_result.get("summary") or {},
        "contagion_effects": grounding_result.get("contagion_effects") or {},
        "coupled_travel_deltas": coupled_travel_deltas,
        "atemporal_moving_entities": atemporal_moving_entities,
    }


_ATEMPORAL_EXEMPT_CATEGORIES: frozenset[str] = frozenset(
    {
        "temporal",
        "temporal_continuity",
        "spatial_continuity",
        "kinematic",
        "motion",
        "speed_limit",
    }
)
_ATEMPORAL_EXEMPT_TRAITS: frozenset[str] = frozenset(
    {
        "temporal_continuity",
        "spatial_continuity",
        "speed_limit",
        "time_model",
        "linear_time",
        "kinematic",
    }
)
_ATEMPORAL_EXEMPT_RULE_IDS: frozenset[str] = frozenset(
    {
        "spatial_continuity",
        "temporal_continuity",
        "speed_limit",
        "motion_continuity",
        "kinematic_continuity",
    }
)
_ATEMPORAL_EXEMPT_CODES: frozenset[str] = frozenset(
    {
        "TELEPORTATION_VIOLATION",
        "UNCONNECTED_TELEPORT",
        "SPEED_LIMIT_EXCEEDED",
        "TEMPORAL_ORDER_VIOLATION",
        "TEMPORAL_DISCONTINUITY",
        "INSTANT_TELEPORT",
        "ZERO_TIME_MOVEMENT",
    }
)


def _is_atemporal_exempt_diagnostic(diag: dict[str, Any] | RuleDiagnostic) -> bool:
    """Determine whether a diagnostic is exempt in an atemporal (Δworld_time=0) domain.

    Prioritizes structured diagnostic attributes (`atemporal_exempt`, `category`,
    `trait`/`traits`, canonical `rule_id`, canonical `code`), falling back to legacy
    substring matching only when structured category/trait metadata is absent.
    """
    if isinstance(diag, dict):
        meta = diag.get("metadata") if isinstance(diag.get("metadata"), dict) else {}
        explicit = diag.get("atemporal_exempt", diag.get("exempt_in_atemporal", meta.get("atemporal_exempt")))
        category = diag.get("category") or meta.get("category")
        raw_traits = diag.get("traits") or diag.get("trait") or meta.get("traits") or meta.get("trait")
        rule_id = str(diag.get("rule_id") or "")
        code = str(diag.get("code") or "")
    else:
        meta = getattr(diag, "metadata", None)
        meta = meta if isinstance(meta, dict) else {}
        explicit = getattr(
            diag,
            "atemporal_exempt",
            getattr(diag, "exempt_in_atemporal", meta.get("atemporal_exempt")),
        )
        category = getattr(diag, "category", None) or meta.get("category")
        raw_traits = (
            getattr(diag, "traits", None)
            or getattr(diag, "trait", None)
            or meta.get("traits")
            or meta.get("trait")
        )
        rule_id = str(getattr(diag, "rule_id", "") or "")
        code = str(getattr(diag, "code", "") or "")

    if isinstance(explicit, bool):
        return explicit

    if category is not None and str(category).strip():
        return str(category).strip().lower() in _ATEMPORAL_EXEMPT_CATEGORIES

    if raw_traits is not None:
        if isinstance(raw_traits, str):
            trait_set = {raw_traits.strip().lower()} if raw_traits.strip() else set()
        elif isinstance(raw_traits, (list, tuple, set)):
            trait_set = {str(x).strip().lower() for x in raw_traits if str(x).strip()}
        else:
            trait_set = set()
        if trait_set:
            return bool(trait_set & _ATEMPORAL_EXEMPT_TRAITS)

    norm_rule_id = rule_id.strip().lower()
    if norm_rule_id.startswith("asp:"):
        norm_rule_id = norm_rule_id[4:]
    if norm_rule_id in _ATEMPORAL_EXEMPT_RULE_IDS:
        return True

    norm_code = code.strip().upper()
    if norm_code in _ATEMPORAL_EXEMPT_CODES:
        return True

    # Backward-compatible fallback for unstructured third-party diagnostics
    return (
        "SPEED" in norm_code
        or "TELEPORT" in norm_code
        or "TEMPORAL" in norm_code
        or "continuity" in norm_rule_id
    )


def check_scene_feasibility(
    snapshot: dict[str, Any],
    proposed_commands: list[dict[str, Any]] | dict[str, Any] | None,
    *,
    evaluator_pipeline: EvaluatorPipeline | None = None,
    command_bus: Any = None,
    sandbox_id: str | None = None,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    observer_id: str | None = None,
    exemption_proofs: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Rehearse proposed scene commands against active laws without mutating world state."""
    eff_branch = str(branch_id or "main")
    eff_rev = str(revision_id) if revision_id else "rev_0"
    flat_cmds = _flatten_commands(proposed_commands)
    raw_cmd_list = (
        [proposed_commands]
        if isinstance(proposed_commands, dict)
        else list(proposed_commands or [])
    )

    if command_bus is not None and sandbox_id:
        rehearsal = command_bus.rehearse(
            sandbox_id,
            raw_cmd_list,
            t=t,
            branch_id=eff_branch,
            revision_id=revision_id,
            exemption_proofs=exemption_proofs,
            include_snapshot=True,
        )
        proj_snap = rehearsal.get("projected_snapshot") or snapshot
        pov_diags = _check_observer_epistemic_feasibility(
            proj_snap,
            flat_cmds,
            observer_id=observer_id,
            t=t,
            branch_id=eff_branch,
        )
        causal_eval = _evaluate_kernel_causal_feasibility(
            snapshot,
            proj_snap,
            flat_cmds,
            t=t,
            branch_id=eff_branch,
            revision_id=revision_id,
        )
        raw_rehearsal_diags = copy.deepcopy(list(rehearsal.get("diagnostics") or []))
        atemp_ents = causal_eval["atemporal_moving_entities"]
        receipt = EvaluationReceipt.from_dict(rehearsal.get("receipt") or {})
        if atemp_ents:
            for rd in raw_rehearsal_diags:
                if (
                    rd.get("severity") == "error"
                    and not rd.get("exempted")
                    and any(e in atemp_ents for e in (rd.get("entity_ids") or []))
                    and _is_atemporal_exempt_diagnostic(rd)
                ):
                    rd["exempted"] = True
                    rd["message"] = f"[atemporal Δworld_time=0 allowed] {rd.get('message', '')}"
            receipt.add_assumption("atemporal_domain_zero_delta_time_allowed")

        diags = (
            raw_rehearsal_diags
            + [d.to_dict() for d in pov_diags]
            + [d.to_dict() for d in causal_eval["diagnostics"]]
        )
        if any(d.severity == "error" for d in pov_diags):
            receipt.elevate_status("counterexample")
        blocking = [d for d in diags if d.get("severity") == "error" and not d.get("exempted")]
        feasible = len(blocking) == 0
        return {
            "feasible": feasible,
            "ok": feasible,
            "sandbox_id": str(sandbox_id),
            "t": t,
            "branch_id": eff_branch,
            "revision_id": eff_rev,
            "observer_id": observer_id,
            "proposed_command_count": len(flat_cmds),
            "diagnostics": diags,
            "proposals": list(rehearsal.get("proposals") or []),
            "effective_temporal_regimes": causal_eval["effective_temporal_regimes"],
            "law_cascade_trace": causal_eval["law_cascade_trace"],
            "grounding_summary": causal_eval["grounding_summary"],
            "contagion_effects": causal_eval["contagion_effects"],
            "coupled_travel_deltas": causal_eval["coupled_travel_deltas"],
            "receipt": receipt.to_dict(),
        }

    # Pure read-only snapshot evaluation path
    projected = _apply_commands_in_memory(
        snapshot,
        flat_cmds,
        branch_id=eff_branch,
        revision_id=eff_rev,
        t=t,
    )
    graph = RustworkxGraphIndex.from_snapshot(
        projected,
        branch_id=eff_branch,
        revision_id=revision_id,
        t=t,
    )
    pipeline = evaluator_pipeline if evaluator_pipeline is not None else EvaluatorPipeline()
    eval_diags, proposals, receipt = pipeline.evaluate(
        projected,
        t=t,
        branch_id=eff_branch,
        revision_id=revision_id,
        exemption_proofs=exemption_proofs,
        graph_index=graph,
        command_context={
            "observer_id": observer_id,
            "proposed_command_count": len(flat_cmds),
        },
    )
    pov_diags = _check_observer_epistemic_feasibility(
        projected,
        flat_cmds,
        observer_id=observer_id,
        t=t,
        branch_id=eff_branch,
    )
    causal_eval = _evaluate_kernel_causal_feasibility(
        snapshot,
        projected,
        flat_cmds,
        t=t,
        branch_id=eff_branch,
        revision_id=revision_id,
    )
    atemp_ents = causal_eval["atemporal_moving_entities"]
    if atemp_ents:
        for d in eval_diags:
            if (
                d.severity == "error"
                and not d.exempted
                and any(e in atemp_ents for e in (d.entity_ids or []))
                and _is_atemporal_exempt_diagnostic(d)
            ):
                d.exempted = True
                d.message = f"[atemporal Δworld_time=0 allowed] {d.message}"
        receipt.add_assumption("atemporal_domain_zero_delta_time_allowed")

    all_diags = [*eval_diags, *pov_diags, *causal_eval["diagnostics"]]
    if any(d.severity == "error" and not d.exempted for d in all_diags):
        receipt.elevate_status("counterexample")

    blocking = [d for d in all_diags if d.severity == "error" and not d.exempted]
    feasible = len(blocking) == 0
    return {
        "feasible": feasible,
        "ok": feasible,
        "sandbox_id": str(sandbox_id or snapshot.get("sandbox_id") or ""),
        "t": t,
        "branch_id": eff_branch,
        "revision_id": eff_rev,
        "observer_id": observer_id,
        "proposed_command_count": len(flat_cmds),
        "diagnostics": [d.to_dict() for d in all_diags],
        "proposals": [p.to_dict() for p in proposals],
        "effective_temporal_regimes": causal_eval["effective_temporal_regimes"],
        "law_cascade_trace": causal_eval["law_cascade_trace"],
        "grounding_summary": causal_eval["grounding_summary"],
        "contagion_effects": causal_eval["contagion_effects"],
        "coupled_travel_deltas": causal_eval["coupled_travel_deltas"],
        "receipt": receipt.to_dict(),
    }


check_feasibility = check_scene_feasibility


def propose_chapter_delta(
    snapshot: dict[str, Any],
    *,
    chapter_id: str,
    summary_commands: list[dict[str, Any]],
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    title: str | None = None,
    content: str = "",
    entity_ids: list[str] | None = None,
    event_ids: list[str] | None = None,
    evaluator_pipeline: EvaluatorPipeline | None = None,
) -> dict[str, Any]:
    """Assemble a validated candidate CommandBus delta bundle for a newly drafted chapter."""
    eff_branch = str(branch_id or "main")
    eff_rev = str(revision_id) if revision_id else "rev_0"

    prepared: list[dict[str, Any]] = []
    inferred_entities: set[str] = set(str(e) for e in (entity_ids or []))
    inferred_events: set[str] = set(str(e) for e in (event_ids or []))

    for raw in summary_commands or []:
        if not isinstance(raw, dict):
            continue
        ctype, payload = _normalize_command(raw)
        if not ctype:
            continue
        payload.setdefault("branch_id", eff_branch)
        payload.setdefault("revision_id", eff_rev)
        if t is not None and ctype in ("set_anchor", "add_anchor", "set_state", "add_state", "add_edge", "add_claim"):
            payload.setdefault("valid_from", float(t))
        if t is not None and ctype in ("add_event", "upsert_event"):
            payload.setdefault("occurred_at", float(t))
        if payload.get("entity_id"):
            inferred_entities.add(str(payload["entity_id"]))
        if payload.get("subject_id"):
            inferred_entities.add(str(payload["subject_id"]))
        if payload.get("event_id"):
            inferred_events.add(str(payload["event_id"]))
        for pid in payload.get("participant_ids") or []:
            inferred_entities.add(str(pid))
        prepared.append({"command_type": ctype, "payload": payload})

    chapter_cmd = {
        "command_type": "upsert_chapter",
        "payload": {
            "chapter_id": str(chapter_id),
            "title": str(title or chapter_id),
            "content": str(content or ""),
            "world_time": float(t) if t is not None else None,
            "entity_ids": sorted(inferred_entities),
            "event_ids": sorted(inferred_events),
            "branch_id": eff_branch,
            "revision_id": eff_rev,
            "sync_status": "PENDING_STATE_SYNC",
        },
    }
    prepared.append(chapter_cmd)

    feas = check_scene_feasibility(
        snapshot,
        prepared,
        evaluator_pipeline=evaluator_pipeline,
        t=t,
        branch_id=eff_branch,
        revision_id=revision_id,
    )
    return {
        "chapter_id": str(chapter_id),
        "t": t,
        "branch_id": eff_branch,
        "revision_id": eff_rev,
        "commands": prepared,
        "entity_ids": sorted(inferred_entities),
        "event_ids": sorted(inferred_events),
        "feasible": feas["feasible"],
        "ok": feas["ok"],
        "diagnostics": feas["diagnostics"],
        "proposals": feas["proposals"],
        "receipt": feas["receipt"],
    }
