"""Zone B Layer 2 Mechanism Plugin: Dynamic Law Field.

Domain-neutral 7-slot mechanism plugin:
- Monitors `ResourceField` capabilities in scope to dynamically recommend/enforce local
  `RuleProfile` activation when field thresholds are crossed.
- Emits anomaly/backlash diagnostics and corrective proposals when actions occur outside
  the active field's governing `RuleProfile` or exceed local tolerance thresholds.
- Supplies Slot 5 `BriefAdapterPort` summarizing active field strengths, local law regimes,
  and backlash warnings for the writer brain.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.ports import BriefAdapterPort
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.runtime.evaluator_pipeline import (
    _find_entity,
    _find_resource_field_value,
    _find_state_value,
    evaluate_activation_condition,
    matches_branch_revision,
    resolve_branch_ancestors,
)
from world_sandbox.runtime.plugin_loader import PluginBundle

PLUGIN_ID = "dynamic_law_field"
_PLUGIN_DIR = Path(__file__).resolve().parent
_MANIFEST_PATH = _PLUGIN_DIR / "manifest.yaml"


def _matches_branch_rev(
    rec: dict[str, Any],
    *,
    branch_id: str,
    revision_id: str | None,
    snapshot: dict[str, Any] | None = None,
    branch_ancestors: set[str] | None = None,
    revision_ancestors: set[str] | None = None,
) -> bool:
    return matches_branch_revision(
        rec,
        branch_id=branch_id,
        revision_id=revision_id,
        snapshot=snapshot,
        branch_ancestors=branch_ancestors,
        revision_ancestors=revision_ancestors,
    )


def _is_law_binding_condition_met(
    lb: dict[str, Any],
    snapshot: dict[str, Any],
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> bool:
    """Evaluate a LawScopeBinding's declarative activation_condition."""
    cond = lb.get("activation_condition")
    if cond is None or cond == {}:
        return True
    src_id = lb.get("source_handle_id")
    scope_ref = str(lb.get("scope_ref") or "global")
    if not evaluate_activation_condition(
        cond,
        snapshot,
        source_handle_id=str(src_id) if src_id is not None else None,
        scope_ref=scope_ref,
        t=t,
        branch_id=branch_id,
        revision_id=revision_id,
    ):
        return False
    if isinstance(cond, dict):
        default_eid = str(cond.get("entity_id") or src_id or scope_ref or "")
        # Shorthand state_machine / machine_id predicate compatibility
        sm = cond.get("state_machine") or cond.get("machine_id")
        if sm and default_eid:
            actual = _find_state_value(
                snapshot,
                default_eid,
                str(sm),
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if "equals" in cond and actual != cond["equals"]:
                return False
            if "not_equals" in cond and actual == cond["not_equals"]:
                return False
            if "in" in cond and actual not in (cond["in"] or []):
                return False
            if "not_in" in cond and actual in (cond["not_in"] or []):
                return False
        # Shorthand resource_field string + min_value/max_value compatibility
        if isinstance(cond.get("resource_field"), str) and default_eid:
            rf_val = _find_resource_field_value(
                snapshot,
                default_eid,
                cond["resource_field"],
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if rf_val is None:
                return False
            try:
                rf_num = float(rf_val)
            except (TypeError, ValueError):
                return False
            if cond.get("min_value") is not None and rf_num < float(cond["min_value"]):
                return False
            if cond.get("max_value") is not None and rf_num > float(cond["max_value"]):
                return False
        # Shorthand exists predicate compatibility
        if "exists" in cond:
            tgt = str(cond.get("exists") or default_eid)
            ent = _find_entity(
                snapshot,
                tgt,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if ent is None or (
                not bool(ent.get("in_world_exists", True))
                and str(ent.get("ontological_mode") or "") != "non_existent_active"
            ):
                return False
    return True


def _compare_threshold(value: float, op: str, threshold: float) -> bool:
    norm = str(op or "gte").strip().lower()
    if norm in ("gte", ">="):
        return value >= threshold
    if norm in ("gt", ">"):
        return value > threshold
    if norm in ("lte", "<="):
        return value <= threshold
    if norm in ("lt", "<"):
        return value < threshold
    if norm in ("eq", "=="):
        return abs(value - threshold) <= 1e-9
    return False


def evaluate_field_threshold(
    value: float,
    threshold: float,
    op: str = "gte",
) -> bool:
    """Slot 2 math/logic operator evaluating whether a field value triggers a regime."""
    return _compare_threshold(float(value), op, float(threshold))


def project_active_field_regimes(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
) -> list[dict[str, Any]]:
    """Slot 4 query projection returning active ResourceFields and their implied RuleProfiles."""
    latest_fields: dict[tuple[str, str], dict[str, Any]] = {}
    for cap in snapshot.get("capabilities") or []:
        if not isinstance(cap, dict):
            continue
        if cap.get("capability_type") != "ResourceField":
            continue
        if not _matches_branch_rev(cap, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            cap.get("valid_from"), cap.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        eid = str(cap.get("entity_id") or "")
        cfg = cap.get("config") or {}
        fname = str(cfg.get("name") or cap.get("capability_id") or "field")
        key = (eid, fname)
        prev = latest_fields.get(key)
        cur_vf = float(cap["valid_from"]) if cap.get("valid_from") is not None else float("-inf")
        prev_vf = (
            float(prev["valid_from"])
            if prev is not None and prev.get("valid_from") is not None
            else float("-inf")
        )
        if prev is None or cur_vf >= prev_vf:
            latest_fields[key] = cap

    regimes: list[dict[str, Any]] = []
    for (eid, fname), cap in sorted(latest_fields.items()):
        cfg = cap.get("config") or {}
        raw_val = cfg.get("value")
        try:
            val = float(raw_val) if raw_val is not None else None
        except (TypeError, ValueError):
            val = None
        scope = str(cap.get("scope_ref") or eid or "global")
        if scope == "self":
            scope = eid or "global"

        triggered_profiles: list[str] = []
        rules = cfg.get("law_thresholds") or []
        if isinstance(rules, list):
            for r in rules:
                if not isinstance(r, dict) or val is None:
                    continue
                if "threshold" in r and r.get("rule_profile_id"):
                    op = str(r.get("op") or "gte")
                    if _compare_threshold(val, op, float(r["threshold"])):
                        triggered_profiles.append(str(r["rule_profile_id"]))
        # Also support single-threshold shorthand in config
        if val is not None and cfg.get("activates_profile") and cfg.get("threshold") is not None:
            op = str(cfg.get("threshold_op") or "gte")
            if _compare_threshold(val, op, float(cfg["threshold"])):
                prof = str(cfg["activates_profile"])
                if prof not in triggered_profiles:
                    triggered_profiles.append(prof)

        regimes.append(
            {
                "entity_id": eid,
                "scope_ref": scope,
                "field_name": fname,
                "value": val,
                "unit": cfg.get("unit"),
                "baseline": cfg.get("baseline"),
                "backlash_threshold": cfg.get("backlash_threshold"),
                "allowed_profiles": list(cfg.get("allowed_profiles") or []),
                "forbidden_profiles": list(cfg.get("forbidden_profiles") or []),
                "triggered_profiles": triggered_profiles,
            }
        )
    return regimes


def evaluate(
    snapshot: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Slot 3 pure-snapshot rule evaluator for Dynamic Law Field."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")

    regimes = project_active_field_regimes(
        snapshot, t=t, branch_id=branch_id, revision_id=revision_id
    )

    # Index currently active LawScopeBindings
    active_bindings: list[dict[str, Any]] = []
    active_profile_by_scope: dict[str, set[str]] = {}
    for lb in snapshot.get("law_bindings") or []:
        if not isinstance(lb, dict) or not lb.get("active", True):
            continue
        if not _matches_branch_rev(lb, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            lb.get("valid_from"), lb.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        if not _is_law_binding_condition_met(
            lb,
            snapshot,
            t=float(t) if t is not None else None,
            branch_id=branch_id,
            revision_id=revision_id,
        ):
            continue
        active_bindings.append(lb)
        sc = str(lb.get("scope_ref") or "global")
        rp = str(lb.get("rule_profile_id") or "")
        if rp:
            active_profile_by_scope.setdefault(sc, set()).add(rp)

    # Map entity -> container/domain for scope matching
    entity_scope_map: dict[str, set[str]] = {}
    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict):
            eid = str(ent.get("entity_id") or "")
            if eid:
                scopes = {"global", eid}
                if ent.get("domain_id"):
                    scopes.add(str(ent["domain_id"]))
                entity_scope_map[eid] = scopes
    for anc in snapshot.get("spatial_anchors") or []:
        if isinstance(anc, dict) and _matches_branch_rev(
            anc, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot
        ):
            if t is None or is_active_at(
                anc.get("valid_from"), anc.get("valid_to"), float(t), inclusive_end=True
            ):
                eid = str(anc.get("entity_id") or "")
                cid = anc.get("container_id")
                if eid and cid:
                    entity_scope_map.setdefault(eid, {"global", eid}).add(str(cid))

    diags: list[RuleDiagnostic] = []
    proposals: list[RuleProposal] = []
    receipt = EvaluationReceipt(
        status="verified",
        details={"plugin_id": PLUGIN_ID, "monitored_fields": len(regimes)},
    )

    # 1. Check threshold-triggered profiles vs currently mounted LawScopeBindings
    for reg in regimes:
        scope = reg["scope_ref"]
        eid = reg["entity_id"]
        val = reg["value"]
        fname = reg["field_name"]

        for prof in reg["triggered_profiles"]:
            already_bound = (
                prof in active_profile_by_scope.get(scope, set())
                or prof in active_profile_by_scope.get("global", set())
            )
            if not already_bound:
                diags.append(
                    RuleDiagnostic(
                        code="LAW_FIELD_PROFILE_ACTIVATION_RECOMMENDED",
                        severity="warning",
                        message=(
                            f"Field '{fname}' on '{eid}' (value={val}) crossed threshold for "
                            f"RuleProfile '{prof}' in scope '{scope}', but no active LawScopeBinding exists."
                        ),
                        entity_ids=[eid] if eid else [],
                        rule_id=PLUGIN_ID,
                    )
                )
                proposals.append(
                    RuleProposal(
                        proposal_id=f"activate_law_{eid}_{prof}",
                        command_type="add_law_binding",
                        payload={
                            "source_handle_id": eid,
                            "scope_ref": scope,
                            "rule_profile_id": prof,
                            "priority": 120,
                            "valid_from": t,
                            "branch_id": branch_id,
                            "revision_id": revision_id or "rev_0",
                            "parameters": {"triggered_by_field": fname, "field_value": val},
                        },
                        reason=f"Field '{fname}'={val} triggered RuleProfile '{prof}'.",
                        source_rule_id=PLUGIN_ID,
                    )
                )

        # Check backlash threshold on the field itself
        b_thresh = reg.get("backlash_threshold")
        if val is not None and b_thresh is not None and val < float(b_thresh):
            diags.append(
                RuleDiagnostic(
                    code="LAW_FIELD_INSTABILITY_ANOMALY",
                    severity="warning",
                    message=(
                        f"Field '{fname}' on '{eid}' dropped to {val} below stability floor {b_thresh}."
                    ),
                    entity_ids=[eid] if eid else [],
                    rule_id=PLUGIN_ID,
                )
            )

    # 2. Check events attempting out-of-profile actions in a governed field scope
    regimes_by_scope: dict[str, list[dict[str, Any]]] = {}
    for reg in regimes:
        regimes_by_scope.setdefault(reg["scope_ref"], []).append(reg)

    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict):
            continue
        if not _matches_branch_rev(ev, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and ev.get("occurred_at") is not None:
            if float(ev["occurred_at"]) > float(t):
                continue
        meta = ev.get("metadata") or {}
        action_profile = meta.get("action_profile") or meta.get("requires_rule_profile")
        if not action_profile:
            continue
        ev_id = str(ev.get("event_id") or "event")
        ev_scopes = {"global"}
        if ev.get("scope_entity_id"):
            ev_scopes.add(str(ev["scope_entity_id"]))
        if ev.get("domain_id"):
            ev_scopes.add(str(ev["domain_id"]))
        for pid in ev.get("participant_ids") or []:
            ev_scopes.update(entity_scope_map.get(str(pid), {str(pid)}))

        for sc in ev_scopes:
            for reg in regimes_by_scope.get(sc, []):
                forbidden = set(str(x) for x in reg["forbidden_profiles"])
                allowed = set(str(x) for x in reg["allowed_profiles"])
                is_violation = (str(action_profile) in forbidden) or (
                    bool(allowed) and str(action_profile) not in allowed
                )
                if is_violation:
                    severity = "error" if meta.get("strict_law_enforcement") else "warning"
                    diags.append(
                        RuleDiagnostic(
                            code="LAW_FIELD_BACKLASH_ANOMALY",
                            severity=severity,
                            message=(
                                f"Event '{ev_id}' invokes out-of-profile action '{action_profile}' "
                                f"inside scope '{sc}' governed by field '{reg['field_name']}' "
                                f"(value={reg['value']}); backlash risk triggered."
                            ),
                            entity_ids=[
                                str(x)
                                for x in ([ev.get("scope_entity_id"), *(ev.get("participant_ids") or [])])
                                if x
                            ],
                            rule_id=PLUGIN_ID,
                            receipt_status="counterexample" if severity == "error" else "assumed_by_axiom",
                        )
                    )
                    proposals.append(
                        RuleProposal(
                            proposal_id=f"backlash_{ev_id}",
                            command_type="add_event",
                            payload={
                                "label": f"Field backlash from {ev_id}",
                                "description": (
                                    f"Anomaly feedback triggered by out-of-profile action '{action_profile}' "
                                    f"under field '{reg['field_name']}'."
                                ),
                                "scope_entity_id": sc if sc != "global" else ev.get("scope_entity_id"),
                                "participant_ids": list(ev.get("participant_ids") or []),
                                "occurred_at": ev.get("occurred_at", t),
                                "branch_id": branch_id,
                                "revision_id": revision_id or "rev_0",
                                "metadata": {
                                    "kind": "field_backlash",
                                    "caused_by_event": ev_id,
                                    "field_name": reg["field_name"],
                                },
                            },
                            reason="Record field backlash consequence for out-of-profile action.",
                            source_rule_id=PLUGIN_ID,
                        )
                    )

    if any(d.severity == "error" for d in diags):
        receipt.elevate_status("counterexample")
    elif diags:
        receipt.elevate_status("assumed_by_axiom")
    return diags, proposals, receipt


class DynamicLawFieldBriefAdapter(BriefAdapterPort):
    """Slot 5 writer brief adapter surfacing active field strengths & local law constraints."""

    adapter_id: str = PLUGIN_ID

    def summarize_for_brief(
        self,
        snapshot: dict[str, Any],
        *,
        observer_id: str,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        focus_entity_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        regimes = project_active_field_regimes(
            snapshot, t=t, branch_id=branch_id, revision_id=revision_id
        )
        focus_set = set(focus_entity_ids or [])
        notes: list[str] = []
        constraints: list[str] = []

        for reg in regimes:
            if focus_set and reg["entity_id"] not in focus_set and reg["scope_ref"] not in focus_set and reg["scope_ref"] != "global":
                continue
            unit_str = f" {reg['unit']}" if reg.get("unit") else ""
            prof_str = (
                f" -> active profiles: {', '.join(reg['triggered_profiles'])}"
                if reg["triggered_profiles"]
                else ""
            )
            notes.append(
                f"Field '{reg['field_name']}' at scope '{reg['scope_ref']}' = {reg['value']}{unit_str}{prof_str}"
            )
            if reg["forbidden_profiles"]:
                constraints.append(
                    f"Avoid out-of-profile actions ({', '.join(reg['forbidden_profiles'])}) in '{reg['scope_ref']}' "
                    f"or account for field backlash."
                )
            if reg["allowed_profiles"]:
                constraints.append(
                    f"Scope '{reg['scope_ref']}' currently permits rule profiles: {', '.join(reg['allowed_profiles'])}."
                )

        active_laws = [
            lb
            for lb in (snapshot.get("law_bindings") or [])
            if isinstance(lb, dict)
            and lb.get("active", True)
            and _matches_branch_rev(lb, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot)
            and (t is None or is_active_at(lb.get("valid_from"), lb.get("valid_to"), float(t), inclusive_end=True))
            and _is_law_binding_condition_met(
                lb,
                snapshot,
                t=float(t) if t is not None else None,
                branch_id=branch_id,
                revision_id=revision_id,
            )
        ]
        for lb in active_laws:
            notes.append(
                f"Active LawScopeBinding '{lb.get('rule_profile_id')}' on scope '{lb.get('scope_ref')}' "
                f"(priority={lb.get('priority', 100)})."
            )

        summary = (
            f"Dynamic Law Field: {len(regimes)} active field(s), {len(active_laws)} active scoped law(s)."
            if (regimes or active_laws)
            else "Dynamic Law Field: no active ResourceFields or scoped law overrides at this timestamp."
        )
        return {
            "plugin_id": PLUGIN_ID,
            "adapter_id": self.adapter_id,
            "summary": summary,
            "notes": notes,
            "constraints": constraints,
            "active_fields": regimes,
        }


def _load_manifest_dict() -> dict[str, Any]:
    return yaml.safe_load(_MANIFEST_PATH.read_text(encoding="utf-8")) or {}


def create_plugin_bundle() -> PluginBundle:
    manifest = _load_manifest_dict()
    return PluginBundle(
        plugin_id=PLUGIN_ID,
        plugin_semver=str(manifest.get("plugin_semver") or "1.0.0"),
        schema_version=str(manifest.get("schema_version") or "1.0.0"),
        track="trusted_code",
        title=str(manifest.get("title") or "Dynamic Law Field Mechanism"),
        description=str(manifest.get("description") or ""),
        scope_refs=list(manifest.get("scope_refs") or ["global"]),
        source_path=str(_MANIFEST_PATH),
        schemas_and_registries=dict(manifest.get("schemas_and_registries") or {}),
        math_and_logic_operators={"evaluate_field_threshold": evaluate_field_threshold},
        rule_evaluators={PLUGIN_ID: evaluate},
        query_projections={"active_field_regimes": project_active_field_regimes},
        brief_adapters=[DynamicLawFieldBriefAdapter()],
        visual_metadata=dict(manifest.get("visual_metadata") or {}),
        composition_and_bridges={"traits": dict(manifest.get("traits") or {})},
        traits=dict(manifest.get("traits") or {}),
        incompatible_traits=list(manifest.get("incompatible_traits") or []),
        rule_profiles=list(manifest.get("rule_profiles") or [PLUGIN_ID]),
    )


get_plugin_bundle = create_plugin_bundle
