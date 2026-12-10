"""Zone B Layer 2 Mechanism Plugin: Redaction Propagation & Retroactive Revision.

Domain-neutral 7-slot mechanism plugin:
- Enforces `RedactionMask` propagation across observers (detecting direct or transitive
  information leaks from masked targets to non-exempt observers).
- Audits `WorldRevision` retroactive overwrites and parent-chain integrity.
- Validates `ResidualScar` cross-revision memory retention and decay modes.
- Supplies Slot 5 `BriefAdapterPort` strictly honoring observer redaction boundaries
  while injecting scar traces ONLY for scarred observers.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.epistemics import RedactionMask
from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.ports import BriefAdapterPort
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.runtime.evaluator_pipeline import (
    matches_branch_revision,
    resolve_branch_ancestors,
)
from world_sandbox.runtime.plugin_loader import PluginBundle

PLUGIN_ID = "antimemetic_and_revision"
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


def is_target_redacted_for_observer(
    snapshot: dict[str, Any],
    target_id: str,
    observer_id: str,
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
) -> dict[str, Any] | None:
    """Slot 2 logic operator returning the active RedactionMask dict if target is masked."""
    obs_cls: str | None = None
    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict) and str(ent.get("entity_id") or "") == observer_id:
            obs_cls = ent.get("observer_class") or ent.get("entity_type")
            break
    for raw_m in snapshot.get("redactions") or []:
        if not isinstance(raw_m, dict):
            continue
        if not _matches_branch_rev(raw_m, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        mask = RedactionMask.from_dict(raw_m)
        if not is_active_at(mask.valid_from, mask.valid_to, t, inclusive_end=True):
            continue
        if target_id in mask.target_ids and mask.applies_to(observer_id, obs_cls):
            return mask.to_dict()
    return None


def project_revision_audit(
    snapshot: dict[str, Any],
    *,
    branch_id: str = "main",
) -> dict[str, Any]:
    """Slot 4 query projection summarizing revisions, redactions, and observer scars."""
    branch_ancestors = resolve_branch_ancestors(snapshot, branch_id)
    revs = [
        r
        for r in (snapshot.get("revisions") or [])
        if isinstance(r, dict) and str(r.get("branch_id") or "main") in branch_ancestors
    ]
    rev_ids = {str(r.get("revision_id")) for r in revs}
    rev_ids.add("rev_0")

    changed_entities_by_rev: dict[str, list[str]] = {}
    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict) and str(ent.get("branch_id") or "main") in branch_ancestors:
            rid = str(ent.get("revision_id") or "rev_0")
            if rid != "rev_0":
                changed_entities_by_rev.setdefault(rid, []).append(str(ent.get("entity_id") or ""))

    scars = [
        s
        for s in (snapshot.get("scars") or [])
        if isinstance(s, dict) and str(s.get("branch_id") or "main") in branch_ancestors
    ]
    masks = [
        m
        for m in (snapshot.get("redactions") or [])
        if isinstance(m, dict) and str(m.get("branch_id") or "main") in branch_ancestors
    ]
    return {
        "branch_id": branch_id,
        "revision_ids": sorted(rev_ids),
        "revision_count": len(revs),
        "changed_entities_by_revision": changed_entities_by_rev,
        "redaction_mask_count": len(masks),
        "scar_count": len(scars),
    }


def evaluate(
    snapshot: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Slot 3 pure-snapshot evaluator auditing redaction propagation, revisions, and scars."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")

    diags: list[RuleDiagnostic] = []
    proposals: list[RuleProposal] = []
    receipt = EvaluationReceipt(status="verified", details={"plugin_id": PLUGIN_ID})

    entities_by_id: dict[str, dict[str, Any]] = {}
    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict):
            eid = str(ent.get("entity_id") or "")
            if eid:
                entities_by_id[eid] = ent

    def _obs_class(obs_id: str) -> str | None:
        ent = entities_by_id.get(obs_id)
        if not ent:
            return None
        return ent.get("observer_class") or ent.get("entity_type")

    # 1. Active RedactionMasks and propagation audit
    active_masks: list[RedactionMask] = []
    for raw_m in snapshot.get("redactions") or []:
        if not isinstance(raw_m, dict):
            continue
        if not _matches_branch_rev(raw_m, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        mask = RedactionMask.from_dict(raw_m)
        if is_active_at(mask.valid_from, mask.valid_to, t, inclusive_end=True):
            active_masks.append(mask)

    # Check if any claim attempts to propagate redacted target facts to non-exempt recipients
    for raw_c in snapshot.get("claims") or []:
        if not isinstance(raw_c, dict):
            continue
        if not _matches_branch_rev(raw_c, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        subj = str(raw_c.get("subject_id") or "")
        src = str(raw_c.get("source_id") or "")
        cid = str(raw_c.get("claim_id") or "claim")
        recv_map = raw_c.get("received_at_by_observer") or {}
        for mask in active_masks:
            if subj not in mask.target_ids:
                continue
            # Direct propagation leak: non-exempt recipients listed on a claim about a redacted target
            for obs_id, recv_t in recv_map.items():
                obs_s = str(obs_id)
                if t is not None and float(recv_t) > float(t):
                    continue
                if mask.applies_to(obs_s, _obs_class(obs_s)):
                    diags.append(
                        RuleDiagnostic(
                            code="REDACTION_PROPAGATION_BREACH",
                            severity="error",
                            message=(
                                f"Claim '{cid}' propagates redacted target '{subj}' (mask '{mask.mask_id}') "
                                f"to non-exempt observer '{obs_s}'."
                            ),
                            entity_ids=[obs_s, subj],
                            rule_id=PLUGIN_ID,
                            receipt_status="counterexample",
                        )
                    )
                    proposals.append(
                        RuleProposal(
                            proposal_id=f"redact_stance_{obs_s}_{subj}",
                            command_type="add_stance",
                            payload={
                                "observer_id": obs_s,
                                "target_id": subj,
                                "stance": "redacted",
                                "summary": f"Redacted by mask '{mask.mask_id}' propagation.",
                                "at_time": t,
                                "branch_id": branch_id,
                                "revision_id": revision_id or "rev_0",
                            },
                            reason=f"Enforce RedactionMask '{mask.mask_id}' on observer '{obs_s}'.",
                            source_rule_id=PLUGIN_ID,
                        )
                    )
            # Secondary leak: non-exempt observer acts as source asserting literal truth about redacted target
            if src and src != "omniscient" and mask.applies_to(src, _obs_class(src)):
                if mask.mode == "full_redact" or (
                    mask.mode == "negation_only"
                    and str(raw_c.get("truth_value") or "true").lower() == "true"
                ):
                    diags.append(
                        RuleDiagnostic(
                            code="REDACTION_SOURCE_BREACH",
                            severity="error",
                            message=(
                                f"Non-exempt observer '{src}' authored claim '{cid}' referencing "
                                f"redacted target '{subj}' under mask '{mask.mask_id}' ({mask.mode})."
                            ),
                            entity_ids=[src, subj],
                            rule_id=PLUGIN_ID,
                            receipt_status="counterexample",
                        )
                    )

    # 2. WorldRevision lineage audit
    branch_ancestors = resolve_branch_ancestors(snapshot, branch_id)
    known_revs: set[str] = {"rev_0"}
    rev_records: list[dict[str, Any]] = []
    for raw_r in snapshot.get("revisions") or []:
        if not isinstance(raw_r, dict):
            continue
        if str(raw_r.get("branch_id") or "main") not in branch_ancestors:
            continue
        rid = str(raw_r.get("revision_id") or "")
        if rid:
            known_revs.add(rid)
            rev_records.append(raw_r)

    for raw_r in rev_records:
        rid = str(raw_r.get("revision_id") or "")
        parent = raw_r.get("parent_revision_id")
        if parent is not None and str(parent) not in known_revs:
            diags.append(
                RuleDiagnostic(
                    code="REVISION_ORPHAN_PARENT",
                    severity="error",
                    message=(
                        f"WorldRevision '{rid}' references unknown parent_revision_id '{parent}'."
                    ),
                    entity_ids=[rid],
                    rule_id=PLUGIN_ID,
                    receipt_status="counterexample",
                )
            )

    # 3. ResidualScar memory retention audit
    active_scars: list[dict[str, Any]] = []
    for raw_sc in snapshot.get("scars") or []:
        if not isinstance(raw_sc, dict):
            continue
        if str(raw_sc.get("branch_id") or "main") not in branch_ancestors:
            continue
        if not is_active_at(raw_sc.get("valid_from"), raw_sc.get("valid_to"), t, inclusive_end=True):
            continue
        active_scars.append(raw_sc)
        scar_id = str(raw_sc.get("scar_id") or "scar")
        obs_id = str(raw_sc.get("observer_id") or "")
        from_rev = str(raw_sc.get("from_revision_id") or "rev_0")
        to_rev = raw_sc.get("to_revision_id")
        if from_rev not in known_revs:
            diags.append(
                RuleDiagnostic(
                    code="RESIDUAL_SCAR_MISSING_SOURCE_REVISION",
                    severity="warning",
                    message=(
                        f"ResidualScar '{scar_id}' for observer '{obs_id}' references undeclared "
                        f"from_revision_id '{from_rev}'."
                    ),
                    entity_ids=[obs_id] if obs_id else [],
                    rule_id=PLUGIN_ID,
                )
            )
        if to_rev is not None and str(to_rev) not in known_revs:
            diags.append(
                RuleDiagnostic(
                    code="RESIDUAL_SCAR_MISSING_TARGET_REVISION",
                    severity="warning",
                    message=(
                        f"ResidualScar '{scar_id}' for observer '{obs_id}' references undeclared "
                        f"to_revision_id '{to_rev}'."
                    ),
                    entity_ids=[obs_id] if obs_id else [],
                    rule_id=PLUGIN_ID,
                )
            )

    receipt.details.update(
        {
            "active_redaction_masks": len(active_masks),
            "revisions_audited": len(rev_records),
            "active_scars": len(active_scars),
        }
    )
    if any(d.severity == "error" for d in diags):
        receipt.elevate_status("counterexample")
    elif active_masks or active_scars:
        receipt.elevate_status("approximate")
        if active_masks:
            receipt.add_assumption(f"redaction_masks_active:{len(active_masks)}")
    return diags, proposals, receipt


class AntimemeticAndRevisionBriefAdapter(BriefAdapterPort):
    """Slot 5 writer brief adapter summarizing redaction boundaries & scar memories."""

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
        entities_by_id = {
            str(e.get("entity_id")): e
            for e in (snapshot.get("entities") or [])
            if isinstance(e, dict) and e.get("entity_id")
        }
        obs_ent = entities_by_id.get(observer_id)
        obs_cls = (
            (obs_ent.get("observer_class") or obs_ent.get("entity_type"))
            if obs_ent
            else None
        )

        notes: list[str] = []
        constraints: list[str] = []
        redacted_count = 0

        for raw_m in snapshot.get("redactions") or []:
            if not isinstance(raw_m, dict):
                continue
            if not _matches_branch_rev(raw_m, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            mask = RedactionMask.from_dict(raw_m)
            if not is_active_at(mask.valid_from, mask.valid_to, t, inclusive_end=True):
                continue
            if mask.applies_to(observer_id, obs_cls):
                redacted_count += len(mask.target_ids)
                # Strictly DO NOT leak masked target IDs/names to non-exempt observer!
                constraints.append(
                    f"RedactionMask '{mask.mask_id}' ({mask.mode}) conceals {len(mask.target_ids)} "
                    f"target(s) from observer '{observer_id}'; do not mention or infer redacted details."
                )
            elif observer_id == "omniscient":
                notes.append(
                    f"[Author Audit] RedactionMask '{mask.mask_id}' ({mask.mode}) masks "
                    f"{', '.join(mask.target_ids)} (reason: {mask.reason or 'unspecified'})."
                )

        # Residual scars: inject ONLY for the scarred observer (or omniscient audit)
        visible_scars: list[dict[str, Any]] = []
        brief_branch_ancestors = resolve_branch_ancestors(snapshot, branch_id)
        for raw_sc in snapshot.get("scars") or []:
            if not isinstance(raw_sc, dict):
                continue
            if str(raw_sc.get("branch_id") or "main") not in brief_branch_ancestors:
                continue
            if not is_active_at(raw_sc.get("valid_from"), raw_sc.get("valid_to"), t, inclusive_end=True):
                continue
            sc_obs = str(raw_sc.get("observer_id") or "")
            if observer_id == "omniscient" or sc_obs == observer_id:
                visible_scars.append(raw_sc)
                notes.append(
                    f"ResidualScar '{raw_sc.get('scar_id')}' ({raw_sc.get('decay_mode', 'gradual')}): "
                    f"retains trace from {raw_sc.get('from_revision_id')} -> "
                    f"{raw_sc.get('summary') or 'prior revision residue'}."
                )

        audit = project_revision_audit(snapshot, branch_id=branch_id)
        if audit["revision_count"] > 0:
            notes.append(
                f"Active revision layer: {revision_id or audit['revision_ids'][-1]} "
                f"({audit['revision_count']} declared revision(s) on branch '{branch_id}')."
            )

        summary = (
            f"Redaction & Revision: {redacted_count} redacted slot(s) for '{observer_id}', "
            f"{len(visible_scars)} residual scar memory(s), {audit['revision_count']} revision(s)."
        )
        return {
            "plugin_id": PLUGIN_ID,
            "adapter_id": self.adapter_id,
            "summary": summary,
            "notes": notes,
            "constraints": constraints,
            "redacted_slot_count": redacted_count,
            "visible_scar_count": len(visible_scars),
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
        title=str(manifest.get("title") or "Redaction Propagation & Retroactive Revision"),
        description=str(manifest.get("description") or ""),
        scope_refs=list(manifest.get("scope_refs") or ["global"]),
        source_path=str(_MANIFEST_PATH),
        schemas_and_registries=dict(manifest.get("schemas_and_registries") or {}),
        math_and_logic_operators={
            "is_target_redacted_for_observer": is_target_redacted_for_observer,
        },
        rule_evaluators={PLUGIN_ID: evaluate},
        query_projections={"revision_audit": project_revision_audit},
        brief_adapters=[AntimemeticAndRevisionBriefAdapter()],
        visual_metadata=dict(manifest.get("visual_metadata") or {}),
        composition_and_bridges={"traits": dict(manifest.get("traits") or {})},
        traits=dict(manifest.get("traits") or {}),
        incompatible_traits=list(manifest.get("incompatible_traits") or []),
        rule_profiles=list(manifest.get("rule_profiles") or [PLUGIN_ID]),
    )


get_plugin_bundle = create_plugin_bundle
