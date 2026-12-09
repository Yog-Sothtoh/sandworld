"""Zone B Layer 2 Mechanism Plugin: Modal Collapse, Braided History & Bounded Recursion.

Domain-neutral 7-slot mechanism plugin:
- Validates `potential` / `superposed` modal collapse (flagging unobserved collapse into
  `actual` when no `ObservationReadEvent` or explicit collapse event justifies it).
- Handles `paraconsistent_both` / `braided_layers` coexistence cleanly WITHOUT false
  conflict errors.
- Evaluates non-well-founded grounding/containment cycles via Layer 0 `FixedpointSolver`,
  clearly distinguishing `coinductive_streaming` (productive fractal/generative streams)
  from `counterexample` (forbidden paradox cycles).
- Evaluates proportional mixtures via Layer 0 `evaluate_dominant_proportion`.
- Supplies Slot 5 `BriefAdapterPort` reminding writers NOT to collapse uncollapsed
  possibilities prematurely and NOT to erase dual-truth branches.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.grounding import FixedpointSolver
from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.math_spi import evaluate_dominant_proportion
from world_sandbox.kernel.ports import BriefAdapterPort
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.runtime.evaluator_pipeline import (
    matches_branch_revision,
    resolve_branch_ancestors,
)
from world_sandbox.runtime.plugin_loader import PluginBundle

PLUGIN_ID = "modal_and_braided_history"
_PLUGIN_DIR = Path(__file__).resolve().parent
_MANIFEST_PATH = _PLUGIN_DIR / "manifest.yaml"

_UNCOLLAPSED_MODALITIES = frozenset({"potential", "superposed"})
_BRAIDED_MERGE_POLICIES = frozenset({"paraconsistent_union", "braided_layers"})
_GENERATIVE_COLLECTION_KINDS = frozenset(
    {"fractal_recursion", "nested_chain", "intensional_infinite_set"}
)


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


def dialectical_combine(axiom_truth: str, hypothesis_truth: str) -> str:
    """Slot 2 logic operator combining an axiom truth signal with a hypothesis signal.

    Axiom truth takes precedence over tentative hypotheses; opposing axioms yield `both`.
    """
    ax = str(axiom_truth or "unknown").strip().lower()
    hy = str(hypothesis_truth or "unknown").strip().lower()
    if ax in ("true", "false"):
        return ax
    if ax == "both":
        return "both"
    return hy if hy in ("true", "false", "both") else "unknown"


def evaluate_proportion_mixture(vector: dict[str, float]) -> dict[str, Any]:
    """Slot 2 math operator returning dominant component, share, and receipt."""
    dominant, share, receipt = evaluate_dominant_proportion(vector)
    return {
        "dominant": dominant,
        "share": share,
        "receipt": receipt.to_dict(),
    }


def project_modal_and_grounding_summary(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    max_iterations: int = 256,
) -> dict[str, Any]:
    """Slot 4 query projection summarizing modal states, braided branches, mixtures, and cycles."""
    uncollapsed: list[dict[str, Any]] = []
    paraconsistent_items: list[dict[str, Any]] = []

    for cl in snapshot.get("claims") or []:
        if not isinstance(cl, dict):
            continue
        if not _matches_branch_rev(cl, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            cl.get("valid_from"), cl.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        mod = str(cl.get("modality") or "actual")
        if mod in _UNCOLLAPSED_MODALITIES:
            uncollapsed.append(
                {
                    "kind": "claim",
                    "id": str(cl.get("claim_id") or ""),
                    "subject_id": str(cl.get("subject_id") or ""),
                    "predicate": str(cl.get("predicate") or ""),
                    "value": cl.get("value"),
                    "modality": mod,
                }
            )
        elif mod == "paraconsistent_both":
            paraconsistent_items.append(
                {
                    "kind": "claim",
                    "id": str(cl.get("claim_id") or ""),
                    "subject_id": str(cl.get("subject_id") or ""),
                    "predicate": str(cl.get("predicate") or ""),
                    "value": cl.get("value"),
                    "modality": mod,
                }
            )

    for st in snapshot.get("states") or []:
        if not isinstance(st, dict):
            continue
        if not _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            st.get("valid_from"), st.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        mod = str(st.get("modality") or "actual")
        if mod in _UNCOLLAPSED_MODALITIES:
            uncollapsed.append(
                {
                    "kind": "state",
                    "id": str(st.get("state_id") or ""),
                    "subject_id": str(st.get("entity_id") or ""),
                    "predicate": str(st.get("machine_id") or ""),
                    "value": st.get("value"),
                    "modality": mod,
                }
            )
        elif mod == "paraconsistent_both":
            paraconsistent_items.append(
                {
                    "kind": "state",
                    "id": str(st.get("state_id") or ""),
                    "subject_id": str(st.get("entity_id") or ""),
                    "predicate": str(st.get("machine_id") or ""),
                    "value": st.get("value"),
                    "modality": mod,
                }
            )

    braided_branches: list[dict[str, Any]] = []
    for br in snapshot.get("branches") or []:
        if isinstance(br, dict) and str(br.get("merge_policy") or "") in _BRAIDED_MERGE_POLICIES:
            braided_branches.append(
                {
                    "branch_id": str(br.get("branch_id") or ""),
                    "merge_target_branch_id": br.get("merge_target_branch_id"),
                    "merge_policy": str(br.get("merge_policy") or ""),
                    "merge_at_time": br.get("merge_at_time"),
                }
            )

    # Bounded non-well-founded grounding check via FixedpointSolver
    coinductive_nodes: set[str] = set()
    for coll in snapshot.get("symbolic_collections") or []:
        if not isinstance(coll, dict):
            continue
        if str(coll.get("kind") or "") in _GENERATIVE_COLLECTION_KINDS:
            cid = str(coll.get("collection_id") or "")
            if cid:
                coinductive_nodes.add(cid)
            if coll.get("parent_id"):
                coinductive_nodes.add(str(coll["parent_id"]))
            for mid in coll.get("materialized_ids") or []:
                coinductive_nodes.add(str(mid))

    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict):
            attrs = ent.get("attrs") or {}
            if attrs.get("coinductive") is True or attrs.get("fractal_generator_id"):
                eid = str(ent.get("entity_id") or "")
                if eid:
                    coinductive_nodes.add(eid)

    nodes_set: set[str] = set()
    deps: dict[str, list[str]] = {}
    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        proj = str(edge.get("projection") or "")
        if proj not in ("grounding", "containment"):
            continue
        src = str(edge.get("source_id") or "")
        dst = str(edge.get("target_id") or "")
        if not src or not dst:
            continue
        nodes_set.add(src)
        nodes_set.add(dst)
        deps.setdefault(dst, []).append(src)

    # Check if strict acyclic grounding was requested via MathStructure/LawScopeBinding
    policy = "strict" if any(
        isinstance(ms, dict) and "strict_well_founded" in (ms.get("axioms") or [])
        for ms in (snapshot.get("math_structures") or [])
    ) else "well_founded"

    if nodes_set:
        grounded_map, fp_receipt = FixedpointSolver.solve(
            sorted(nodes_set),
            deps,
            policy=policy,
            max_iterations=max_iterations,
            coinductive_nodes=coinductive_nodes,
        )
    else:
        grounded_map = {}
        fp_receipt = EvaluationReceipt(status="verified", details={"node_count": 0})

    # Proportional mixture evaluations across entities & MathStructures
    mixtures: list[dict[str, Any]] = []
    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict):
            continue
        eid = str(ent.get("entity_id") or "")
        attrs = ent.get("attrs") or {}
        vec = attrs.get("proportion_vector")
        if isinstance(vec, dict) and vec:
            dom, share, m_rec = evaluate_dominant_proportion(vec)
            mixtures.append(
                {
                    "owner_id": eid,
                    "source": "entity_attrs",
                    "dominant": dom,
                    "share": share,
                    "receipt": m_rec.to_dict(),
                }
            )
    for ms in snapshot.get("math_structures") or []:
        if not isinstance(ms, dict):
            continue
        if str(ms.get("kind") or "") == "proportion_measure":
            params = ms.get("parameters") or {}
            vec = params.get("vector") or params.get("proportion_vector")
            if isinstance(vec, dict) and vec:
                dom, share, m_rec = evaluate_dominant_proportion(vec)
                mixtures.append(
                    {
                        "owner_id": str(ms.get("structure_id") or ""),
                        "source": "math_structure",
                        "dominant": dom,
                        "share": share,
                        "receipt": m_rec.to_dict(),
                    }
                )

    return {
        "uncollapsed_modalities": uncollapsed,
        "paraconsistent_facts": paraconsistent_items,
        "braided_branches": braided_branches,
        "grounding_map": grounded_map,
        "grounding_receipt": fp_receipt.to_dict(),
        "mixtures": mixtures,
    }


def evaluate(
    snapshot: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Slot 3 pure-snapshot rule evaluator for Modal & Braided History."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    params = ctx.get("parameters") or {}
    max_iters = int(params.get("max_fixedpoint_iterations", 256))

    summary = project_modal_and_grounding_summary(
        snapshot,
        t=t,
        branch_id=branch_id,
        revision_id=revision_id,
        max_iterations=max_iters,
    )

    diags: list[RuleDiagnostic] = []
    proposals: list[RuleProposal] = []
    receipt = EvaluationReceipt(status="verified", details={"plugin_id": PLUGIN_ID})

    # Index ObservationReadEvents (witnesses that justify modal collapse into actual)
    observed_targets: set[str] = set()
    branch_ancestors = resolve_branch_ancestors(snapshot, branch_id)
    for re_ev in snapshot.get("read_events") or []:
        if isinstance(re_ev, dict) and str(re_ev.get("branch_id") or "main") in branch_ancestors:
            if t is None or float(re_ev.get("at_time", 0.0)) <= float(t):
                if re_ev.get("target_id"):
                    observed_targets.add(str(re_ev["target_id"]))
    for ev in snapshot.get("events") or []:
        if isinstance(ev, dict) and _matches_branch_rev(ev, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            meta = ev.get("metadata") or {}
            if meta.get("collapses_target_id"):
                observed_targets.add(str(meta["collapses_target_id"]))
            if meta.get("triggers_collapse") and ev.get("scope_entity_id"):
                observed_targets.add(str(ev["scope_entity_id"]))

    # 1. Potential/Superposed collapse validation
    # Detect if the same (subject_id, predicate) simultaneously has BOTH an uncollapsed
    # (`potential`/`superposed`) record AND an `actual` record without an ObservationReadEvent!
    modal_by_key: dict[tuple[str, str], set[str]] = {}
    for cl in snapshot.get("claims") or []:
        if isinstance(cl, dict) and _matches_branch_rev(cl, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            if t is None or is_active_at(cl.get("valid_from"), cl.get("valid_to"), float(t), inclusive_end=True):
                key = (str(cl.get("subject_id") or ""), str(cl.get("predicate") or ""))
                modal_by_key.setdefault(key, set()).add(str(cl.get("modality") or "actual"))
    for st in snapshot.get("states") or []:
        if isinstance(st, dict) and _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            if t is None or is_active_at(st.get("valid_from"), st.get("valid_to"), float(t), inclusive_end=True):
                key = (str(st.get("entity_id") or ""), str(st.get("machine_id") or ""))
                modal_by_key.setdefault(key, set()).add(str(st.get("modality") or "actual"))

    for (subj, pred), mods in sorted(modal_by_key.items()):
        if "actual" in mods and bool(mods & _UNCOLLAPSED_MODALITIES):
            if subj not in observed_targets:
                strict_collapse = bool(params.get("strict_modal_collapse", False))
                sev = "error" if strict_collapse else "warning"
                diags.append(
                    RuleDiagnostic(
                        code="UNOBSERVED_MODAL_COLLAPSE",
                        severity=sev,
                        message=(
                            f"Target '{subj}' ({pred}) transitioned/coexisted across uncollapsed "
                            f"{sorted(mods & _UNCOLLAPSED_MODALITIES)} and 'actual' without a recorded "
                            f"ObservationReadEvent."
                        ),
                        entity_ids=[subj] if subj else [],
                        rule_id=PLUGIN_ID,
                        receipt_status="counterexample" if sev == "error" else "assumed_by_axiom",
                    )
                )
                proposals.append(
                    RuleProposal(
                        proposal_id=f"collapse_obs_{subj}_{pred}",
                        command_type="add_read_event",
                        payload={
                            "observer_id": str(ctx.get("observer_id") or "system_observer"),
                            "target_id": subj,
                            "at_time": float(t) if t is not None else 0.0,
                            "branch_id": branch_id,
                            "notes": f"Modal collapse witness for {subj}.{pred}",
                        },
                        reason="Record ObservationReadEvent justifying modal collapse into actual.",
                        source_rule_id=PLUGIN_ID,
                    )
                )

    # 2. Paraconsistent / braided history coexistence (NEVER emit false conflict errors!)
    if summary["paraconsistent_facts"] or summary["braided_branches"]:
        receipt.elevate_status("assumed_by_axiom")
        receipt.add_assumption(
            f"paraconsistent_braided_coexistence:{len(summary['paraconsistent_facts'])}facts,"
            f"{len(summary['braided_branches'])}branches"
        )
        diags.append(
            RuleDiagnostic(
                code="PARACONSISTENT_COEXISTENCE_ACTIVE",
                severity="info",
                message=(
                    f"Coexisting dual-truth/braided histories validated cleanly "
                    f"({len(summary['paraconsistent_facts'])} paraconsistent fact(s), "
                    f"{len(summary['braided_branches'])} braided merge(s))."
                ),
                entity_ids=sorted(
                    {
                        item["subject_id"]
                        for item in summary["paraconsistent_facts"]
                        if item.get("subject_id")
                    }
                ),
                rule_id=PLUGIN_ID,
                receipt_status="assumed_by_axiom",
            )
        )

    # 3. Non-well-founded grounding receipt (coinductive_streaming vs counterexample vs cyclic_fixedpoint)
    fp_receipt = EvaluationReceipt.from_dict(summary["grounding_receipt"])
    receipt = receipt.merge(fp_receipt)
    if fp_receipt.status == "coinductive_streaming":
        diags.append(
            RuleDiagnostic(
                code="COINDUCTIVE_STREAMING_GROUNDED",
                severity="info",
                message="Generative recursive/fractal cycle validated as productive coinductive_streaming.",
                entity_ids=[],
                rule_id=PLUGIN_ID,
                receipt_status="coinductive_streaming",
            )
        )
    elif fp_receipt.status == "counterexample":
        diags.append(
            RuleDiagnostic(
                code="FORBIDDEN_NON_WELL_FOUNDED_CYCLE",
                severity="error",
                message=(
                    f"Forbidden ungrounded cycle detected under strict grounding policy: "
                    f"{fp_receipt.witness}"
                ),
                entity_ids=[
                    str(n)
                    for comp in fp_receipt.witness
                    for n in (comp if isinstance(comp, list) else [comp])
                ],
                rule_id=PLUGIN_ID,
                receipt_status="counterexample",
            )
        )
    elif fp_receipt.status == "cyclic_fixedpoint":
        diags.append(
            RuleDiagnostic(
                code="CYCLIC_GROUNDING_FIXEDPOINT",
                severity="warning",
                message=f"Non-well-founded grounding cycle settled as cyclic_fixedpoint: {fp_receipt.witness}",
                entity_ids=[],
                rule_id=PLUGIN_ID,
                receipt_status="cyclic_fixedpoint",
            )
        )

    # 4. Proportional mixture dominant-component evaluation
    for mix in summary["mixtures"]:
        m_rec = EvaluationReceipt.from_dict(mix["receipt"])
        receipt = receipt.merge(m_rec)
        if m_rec.status == "counterexample":
            diags.append(
                RuleDiagnostic(
                    code="PROPORTION_MIXTURE_INVALID",
                    severity="error",
                    message=(
                        f"Proportional mixture on '{mix['owner_id']}' contains invalid negative weight."
                    ),
                    entity_ids=[mix["owner_id"]],
                    rule_id=PLUGIN_ID,
                    receipt_status="counterexample",
                )
            )

    receipt.details["mixtures_evaluated"] = len(summary["mixtures"])
    receipt.details["uncollapsed_count"] = len(summary["uncollapsed_modalities"])
    if any(d.severity == "error" for d in diags):
        receipt.elevate_status("counterexample")
    return diags, proposals, receipt


class ModalAndBraidedHistoryBriefAdapter(BriefAdapterPort):
    """Slot 5 writer brief adapter surfacing uncollapsed possibilities & dual-truth branches."""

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
        summary_data = project_modal_and_grounding_summary(
            snapshot, t=t, branch_id=branch_id, revision_id=revision_id
        )
        notes: list[str] = []
        constraints: list[str] = []

        uncollapsed = summary_data["uncollapsed_modalities"]
        if uncollapsed:
            constraints.append(
                f"DO NOT prematurely collapse {len(uncollapsed)} uncollapsed potential/superposed "
                f"fact(s) into actual without an explicit observation event."
            )
            for item in uncollapsed[:8]:
                notes.append(
                    f"[{item['modality']}] {item['subject_id']}.{item['predicate']} = {item['value']!r}"
                )

        paraconsistent = summary_data["paraconsistent_facts"]
        braided = summary_data["braided_branches"]
        if paraconsistent or braided:
            constraints.append(
                "DO NOT erase or reconcile paraconsistent_both / braided_layers histories into a "
                "single exclusive outcome; preserve both coexisting truths."
            )
            for item in paraconsistent[:8]:
                notes.append(
                    f"[paraconsistent_both] {item['subject_id']}.{item['predicate']} = {item['value']!r}"
                )
            for br in braided:
                notes.append(
                    f"Braided branch merge: '{br['branch_id']}' -> '{br['merge_target_branch_id']}' "
                    f"({br['merge_policy']})."
                )

        for mix in summary_data["mixtures"][:6]:
            if mix.get("dominant") is not None:
                notes.append(
                    f"Mixture '{mix['owner_id']}': dominant component '{mix['dominant']}' "
                    f"({mix['share'] * 100.0:.1f}%)."
                )

        g_status = summary_data["grounding_receipt"].get("status", "verified")
        if g_status == "coinductive_streaming":
            notes.append(
                "Generative recursive structure active (coinductive_streaming): unfold locally without forcing finite termination."
            )

        headline = (
            f"Modal & Braided History: {len(uncollapsed)} uncollapsed possibility(ies), "
            f"{len(paraconsistent)} dual-truth fact(s), {len(braided)} braided merge(s), "
            f"{len(summary_data['mixtures'])} proportion mixture(s), grounding={g_status}."
        )
        return {
            "plugin_id": PLUGIN_ID,
            "adapter_id": self.adapter_id,
            "summary": headline,
            "notes": notes,
            "constraints": constraints,
            "uncollapsed_count": len(uncollapsed),
            "paraconsistent_count": len(paraconsistent),
            "grounding_status": g_status,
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
        title=str(manifest.get("title") or "Modal Collapse, Braided History & Bounded Recursion"),
        description=str(manifest.get("description") or ""),
        scope_refs=list(manifest.get("scope_refs") or ["global"]),
        source_path=str(_MANIFEST_PATH),
        schemas_and_registries=dict(manifest.get("schemas_and_registries") or {}),
        math_and_logic_operators={
            "dialectical_combine": dialectical_combine,
            "evaluate_proportion_mixture": evaluate_proportion_mixture,
        },
        rule_evaluators={PLUGIN_ID: evaluate},
        query_projections={"modal_and_grounding_summary": project_modal_and_grounding_summary},
        brief_adapters=[ModalAndBraidedHistoryBriefAdapter()],
        visual_metadata=dict(manifest.get("visual_metadata") or {}),
        composition_and_bridges={"traits": dict(manifest.get("traits") or {})},
        traits=dict(manifest.get("traits") or {}),
        incompatible_traits=list(manifest.get("incompatible_traits") or []),
        rule_profiles=list(manifest.get("rule_profiles") or [PLUGIN_ID]),
    )


get_plugin_bundle = create_plugin_bundle
