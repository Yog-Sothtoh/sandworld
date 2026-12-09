"""Builtin Zone A Plugin: Declarative State Machines (Clingo ASP).

Validates undeclared state values, forbidden state transitions, and active actions
performed while an entity is in any state listed in `registries.state_machines[m].blocking_states`.
Zero hardcoded state vocabulary!
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.plugins.asp_runner import (
    asp_fact,
    parse_asp_diagnostics,
    run_asp_program,
)
from world_sandbox.runtime.evaluator_pipeline import (
    matches_branch_revision,
    resolve_branch_ancestors,
)
from world_sandbox.runtime.plugin_loader import PluginBundle

PLUGIN_ID = "state_machines"
_PLUGIN_DIR = Path(__file__).resolve().parent
_RULES_PATH = _PLUGIN_DIR / "rules.lp"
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


def _load_rules_lp() -> str:
    return _RULES_PATH.read_text(encoding="utf-8")


def _load_manifest_dict() -> dict[str, Any]:
    return yaml.safe_load(_MANIFEST_PATH.read_text(encoding="utf-8")) or {}


def evaluate(
    snapshot: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Validate entity state records and actions against declared state_machines."""
    ctx = context or {}
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    timeout_ms = int(ctx.get("timeout_ms") or 2000)

    machines = ((snapshot.get("registries") or {}).get("state_machines") or {})
    if not machines:
        return (
            [],
            [],
            EvaluationReceipt(
                status="verified",
                details={"plugin_id": PLUGIN_ID, "declared_machines": 0},
            ),
        )

    fact_lines: list[str] = []
    blocking_by_machine: dict[str, set[str]] = {}

    for mid_raw, spec in machines.items():
        if not isinstance(spec, dict):
            continue
        mid = str(mid_raw)
        fact_lines.append(asp_fact("declared_machine", mid))

        allowed_vals = spec.get("states") or spec.get("allowed_values") or spec.get("values") or []
        for val in allowed_vals:
            fact_lines.append(asp_fact("allowed_state", mid, str(val)))

        transitions = spec.get("transitions")
        if transitions is not None:
            fact_lines.append(asp_fact("has_transition_table", mid))
            if isinstance(transitions, dict):
                for from_v, targets in transitions.items():
                    if isinstance(targets, (list, tuple, set)):
                        for to_v in targets:
                            fact_lines.append(
                                asp_fact("allowed_transition", mid, str(from_v), str(to_v))
                            )
                    elif targets is not None:
                        fact_lines.append(
                            asp_fact("allowed_transition", mid, str(from_v), str(targets))
                        )
            elif isinstance(transitions, list):
                for pair in transitions:
                    if isinstance(pair, (list, tuple)) and len(pair) == 2:
                        fact_lines.append(
                            asp_fact("allowed_transition", mid, str(pair[0]), str(pair[1]))
                        )
                    elif isinstance(pair, dict) and "from" in pair and "to" in pair:
                        fact_lines.append(
                            asp_fact("allowed_transition", mid, str(pair["from"]), str(pair["to"]))
                        )

        blocking = [str(b) for b in (spec.get("blocking_states") or [])]
        blocking_by_machine[mid] = set(blocking)
        for bval in blocking:
            fact_lines.append(asp_fact("blocking_state", mid, bval))

    # Group states by (entity_id, machine_id) ordered chronologically
    grouped_states: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for st in snapshot.get("states") or []:
        if not isinstance(st, dict):
            continue
        if not _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(st.get("entity_id") or "")
        mid = str(st.get("machine_id") or "")
        if not eid or not mid:
            continue
        grouped_states.setdefault((eid, mid), []).append(st)

    for (eid, mid), records in sorted(grouped_states.items()):
        records.sort(
            key=lambda r: (
                float(r["valid_from"]) if r.get("valid_from") is not None else float("-inf"),
                float(r["valid_to"]) if r.get("valid_to") is not None else float("inf"),
                str(r.get("state_id") or ""),
            )
        )
        for idx, rec in enumerate(records):
            val = str(rec.get("value"))
            fact_lines.append(asp_fact("entity_state_at", eid, mid, val, idx))
            if idx > 0:
                prev_val = str(records[idx - 1].get("value"))
                fact_lines.append(asp_fact("state_step", eid, mid, prev_val, val, idx))

    def _active_state_at(eid: str, mid: str, act_t: float | None) -> str | None:
        recs = grouped_states.get((eid, mid)) or []
        best: dict[str, Any] | None = None
        best_vf = float("-inf")
        for r in recs:
            vf = r.get("valid_from")
            vt = r.get("valid_to")
            vf_f = float(vf) if vf is not None else None
            vt_f = float(vt) if vt is not None else None
            if is_active_at(vf_f, vt_f, act_t, inclusive_end=False):
                vf_k = vf_f if vf_f is not None else float("-inf")
                if best is None or vf_k >= best_vf:
                    best = r
                    best_vf = vf_k
        return str(best.get("value")) if best is not None else None

    # Check active events involving entities in blocking states
    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict):
            continue
        if not _matches_branch_rev(ev, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        meta = ev.get("metadata") or {}
        if meta.get("passive") is True or meta.get("exempt_blocking") is True:
            continue
        if str(ev.get("modality") or "actual") in ("counterfactual", "potential"):
            continue
        ev_t = float(ev["occurred_at"]) if ev.get("occurred_at") is not None else None
        ev_id = str(ev.get("event_id") or "event")
        actors: list[str] = []
        if meta.get("actor_id"):
            actors.append(str(meta["actor_id"]))
        else:
            for pid in ev.get("participant_ids") or []:
                actors.append(str(pid))

        for eid in actors:
            for mid, bset in blocking_by_machine.items():
                if not bset:
                    continue
                cur_val = _active_state_at(eid, mid, ev_t)
                if cur_val is not None and cur_val in bset:
                    # Do not flag the exact event that caused entry into the blocking state at boundary time
                    recs = grouped_states.get((eid, mid)) or []
                    is_entry_boundary = any(
                        str(r.get("value")) == cur_val
                        and r.get("valid_from") is not None
                        and ev_t is not None
                        and abs(float(r["valid_from"]) - ev_t) <= 1e-9
                        and meta.get("causes_blocking_state") is True
                        for r in recs
                    )
                    if not is_entry_boundary:
                        fact_lines.append(
                            asp_fact("action_while_in_state", eid, mid, cur_val, ev_id)
                        )

    # Also check voluntary movement anchors initiated strictly after entering a blocking state
    anchors_by_entity: dict[str, list[dict[str, Any]]] = {}
    for anc in snapshot.get("spatial_anchors") or []:
        if isinstance(anc, dict) and _matches_branch_rev(
            anc, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot
        ):
            eid = str(anc.get("entity_id") or "")
            if eid:
                anchors_by_entity.setdefault(eid, []).append(anc)

    for eid, ancs in anchors_by_entity.items():
        if len(ancs) < 2:
            continue
        ancs.sort(
            key=lambda a: float(a["valid_from"]) if a.get("valid_from") is not None else float("-inf")
        )
        for prev_a, cur_a in zip(ancs, ancs[1:]):
            if prev_a.get("container_id") == cur_a.get("container_id") and prev_a.get("coords") == cur_a.get("coords"):
                continue
            move_t = float(cur_a["valid_from"]) if cur_a.get("valid_from") is not None else None
            if move_t is None:
                continue
            for mid, bset in blocking_by_machine.items():
                if not bset:
                    continue
                # Query latest active state at move_t so recovery from a prior blocking state is respected
                cur_val = _active_state_at(eid, mid, move_t)
                if cur_val is not None and cur_val in bset:
                    recs = grouped_states.get((eid, mid)) or []
                    active_blocking_vf = max(
                        (
                            float(r["valid_from"]) if r.get("valid_from") is not None else float("-inf")
                            for r in recs
                            if str(r.get("value")) == cur_val
                            and is_active_at(
                                float(r["valid_from"]) if r.get("valid_from") is not None else None,
                                float(r["valid_to"]) if r.get("valid_to") is not None else None,
                                move_t,
                                inclusive_end=False,
                            )
                        ),
                        default=float("inf"),
                    )
                    if active_blocking_vf < move_t:
                        act_ref = str(cur_a.get("anchor_id") or f"move@{move_t}")
                        fact_lines.append(
                            asp_fact("action_while_in_state", eid, mid, cur_val, act_ref)
                        )

    facts_lp = "\n".join(fact_lines) + ("\n" if fact_lines else "")
    rules_lp = _load_rules_lp()
    models, asp_receipt = run_asp_program(
        facts_lp,
        rules_lp,
        max_models=1,
        timeout_ms=timeout_ms,
    )
    diags = parse_asp_diagnostics(models, rule_id=PLUGIN_ID)
    if any(d.severity == "error" for d in diags):
        asp_receipt.elevate_status("counterexample")
    asp_receipt.details["plugin_id"] = PLUGIN_ID
    return diags, [], asp_receipt


def create_plugin_bundle() -> PluginBundle:
    manifest = _load_manifest_dict()
    rules_lp = _load_rules_lp()
    return PluginBundle(
        plugin_id=PLUGIN_ID,
        plugin_semver=str(manifest.get("plugin_semver") or "1.0.0"),
        schema_version=str(manifest.get("schema_version") or "1.0.0"),
        track="trusted_code",
        title=str(manifest.get("title") or "Declarative State Machine Guard"),
        description=str(manifest.get("description") or ""),
        scope_refs=list(manifest.get("scope_refs") or ["global"]),
        source_path=str(_MANIFEST_PATH),
        rule_evaluators={PLUGIN_ID: evaluate},
        asp_rules=[rules_lp],
        asp_files=[str(_RULES_PATH)],
        rule_profiles=list(manifest.get("rule_profiles") or [PLUGIN_ID]),
        traits=dict(manifest.get("traits") or {}),
        incompatible_traits=list(manifest.get("incompatible_traits") or []),
        visual_metadata=dict(manifest.get("visual_metadata") or {}),
        composition_and_bridges={"traits": dict(manifest.get("traits") or {})},
    )


get_plugin_bundle = create_plugin_bundle
