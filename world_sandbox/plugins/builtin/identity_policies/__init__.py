"""Builtin Zone A Plugin: Identity Policies (Clingo ASP).

Validates configurable identity continuity policies declared via entity/capability/contract
metadata: `physical_continuous`, `memory_continuous`, `substrate_decoupled`,
`inseparable_co_principle`, and `shared_mind_group`.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.receipt import EvaluationReceipt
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

PLUGIN_ID = "identity_policies"
_PLUGIN_DIR = Path(__file__).resolve().parent
_RULES_PATH = _PLUGIN_DIR / "rules.lp"
_MANIFEST_PATH = _PLUGIN_DIR / "manifest.yaml"

SUPPORTED_IDENTITY_POLICIES: tuple[str, ...] = (
    "physical_continuous",
    "memory_continuous",
    "substrate_decoupled",
    "inseparable_co_principle",
    "shared_mind_group",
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


def _load_rules_lp() -> str:
    return _RULES_PATH.read_text(encoding="utf-8")


def _load_manifest_dict() -> dict[str, Any]:
    return yaml.safe_load(_MANIFEST_PATH.read_text(encoding="utf-8")) or {}


def evaluate(
    snapshot: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Evaluate identity continuity policies against a read-only WorldSnapshot."""
    ctx = context or {}
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    timeout_ms = int(ctx.get("timeout_ms") or 2000)
    default_policy = (ctx.get("parameters") or {}).get("default_identity_policy")

    fact_lines: list[str] = []

    # Collect all versions of each entity across valid_from to inspect continuity
    entity_versions: dict[str, list[dict[str, Any]]] = {}
    latest_entity: dict[str, dict[str, Any]] = {}
    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict):
            continue
        if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(ent.get("entity_id") or ent.get("id") or "")
        if not eid:
            continue
        entity_versions.setdefault(eid, []).append(ent)

    for eid, versions in entity_versions.items():
        versions.sort(
            key=lambda e: float(e["valid_from"]) if e.get("valid_from") is not None else float("-inf")
        )
        latest_entity[eid] = versions[-1]
        ent = versions[-1]
        fact_lines.append(asp_fact("entity_exists", eid, 1 if ent.get("in_world_exists", True) else 0))
        fact_lines.append(asp_fact("entity_domain", eid, str(ent.get("domain_id") or "default")))

    # Index lineages (including MEMORY_CARRYOVER and physical transfers)
    memory_carryover_targets: set[str] = set()
    physical_lineage_targets: set[str] = set()
    for lin in snapshot.get("lineages") or []:
        if not isinstance(lin, dict):
            continue
        if not _matches_branch_rev(lin, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        kind = str(lin.get("kind") or "")
        targets = [str(x) for x in (lin.get("target_ids") or [])]
        sources = [str(x) for x in (lin.get("source_ids") or [])]
        if kind == "MEMORY_CARRYOVER":
            memory_carryover_targets.update(targets)
            memory_carryover_targets.update(sources)
        if kind in ("SPLIT_FROM", "MERGED_INTO", "CLONE_OF", "REINCARNATION_OF", "AVATAR_OF"):
            physical_lineage_targets.update(targets)
            physical_lineage_targets.update(sources)

    # Resolve declared identity policies per entity and detect substrate/memory shifts
    for eid, versions in sorted(entity_versions.items()):
        latest = versions[-1]
        attrs = latest.get("attrs") or {}
        sub = latest.get("substrate_binding") or {}
        policy = (
            attrs.get("identity_policy")
            or sub.get("policy")
            or sub.get("identity_policy")
            or default_policy
        )
        if not policy and isinstance(sub, dict) and sub.get("decoupled") is True:
            policy = "substrate_decoupled"

        if policy:
            fact_lines.append(asp_fact("entity_policy", eid, str(policy)))

        # Check substrate changes across versions OR explicit previous_substrate_id metadata
        substrates: list[str] = []
        for v in versions:
            vs = v.get("substrate_binding") or {}
            sid = vs.get("substrate_id") or vs.get("host_id") or (v.get("attrs") or {}).get("substrate_id")
            if sid:
                substrates.append(str(sid))
        prev_sub_hint = sub.get("previous_substrate_id") or attrs.get("previous_substrate_id")
        cur_sub_hint = sub.get("substrate_id") or sub.get("host_id") or attrs.get("substrate_id")
        if prev_sub_hint and cur_sub_hint and str(prev_sub_hint) != str(cur_sub_hint):
            has_lin = 1 if (eid in physical_lineage_targets or sub.get("transfer_verified")) else 0
            fact_lines.append(
                asp_fact("substrate_change", eid, str(prev_sub_hint), str(cur_sub_hint), has_lin)
            )
        for s1, s2 in zip(substrates, substrates[1:]):
            if s1 != s2:
                has_lin = 1 if (eid in physical_lineage_targets or sub.get("transfer_verified")) else 0
                fact_lines.append(asp_fact("substrate_change", eid, s1, s2, has_lin))

        # Check required host for substrate_decoupled when flagged
        if str(policy) == "substrate_decoupled" and isinstance(sub, dict):
            if sub.get("required_anchor") is True:
                host_id = sub.get("host_id") or sub.get("substrate_id")
                if not host_id or (str(host_id) in latest_entity and not latest_entity[str(host_id)].get("in_world_exists", True)):
                    fact_lines.append(
                        asp_fact("decoupled_missing_required_host", eid, str(host_id or "none"))
                    )

        # Check memory continuity breaks
        mem_sigs: list[str] = []
        for v in versions:
            va = v.get("attrs") or {}
            ms = va.get("memory_hash") or va.get("memory_signature")
            if ms is not None:
                mem_sigs.append(str(ms))
        prev_mem = attrs.get("previous_memory_hash")
        cur_mem = attrs.get("memory_hash") or attrs.get("memory_signature")
        if prev_mem is not None and cur_mem is not None and str(prev_mem) != str(cur_mem):
            has_carry = 1 if (eid in memory_carryover_targets or attrs.get("memory_carryover")) else 0
            fact_lines.append(asp_fact("memory_break", eid, str(prev_mem), str(cur_mem), has_carry))
        for m1, m2 in zip(mem_sigs, mem_sigs[1:]):
            if m1 != m2:
                has_carry = 1 if (eid in memory_carryover_targets or attrs.get("memory_carryover")) else 0
                fact_lines.append(asp_fact("memory_break", eid, m1, m2, has_carry))

        # Shared mind group via attrs
        grp_id = attrs.get("shared_mind_group_id")
        if grp_id:
            fact_lines.append(asp_fact("shared_group_member", str(grp_id), eid))

    # Shared mind groups via Distributed capability config
    for cap in snapshot.get("capabilities") or []:
        if not isinstance(cap, dict):
            continue
        if not _matches_branch_rev(cap, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if cap.get("capability_type") == "Distributed":
            cfg = cap.get("config") or {}
            members = cfg.get("member_ids") or []
            is_shared_mind = (
                cfg.get("identity_policy") == "shared_mind_group"
                or cfg.get("shared_mind") is True
            )
            if is_shared_mind and members:
                gid = str(cap.get("entity_id") or cap.get("capability_id") or "shared_group")
                for m in members:
                    fact_lines.append(asp_fact("shared_group_member", gid, str(m)))

    # RelationContracts with separability == "inseparable_co_principle"
    contracts: dict[str, dict[str, Any]] = {}
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            contracts[str(rc["contract_id"])] = rc
    for cid, rc in ((snapshot.get("registries") or {}).get("relation_contracts") or {}).items():
        if isinstance(rc, dict) and str(cid) not in contracts:
            contracts[str(cid)] = rc

    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        cid = str(edge.get("contract_id") or "")
        rc = contracts.get(cid) or {}
        sep = str(rc.get("separability") or (edge.get("metadata") or {}).get("separability") or "separable")
        if sep == "inseparable_co_principle":
            eid_edge = str(edge.get("edge_id") or "edge")
            src = str(edge.get("source_id") or "")
            dst = str(edge.get("target_id") or "")
            if src and dst:
                fact_lines.append(asp_fact("inseparable_pair", eid_edge, src, dst))

    # Epistemic stances for shared_mind_group divergence check
    for st in snapshot.get("stances") or []:
        if not isinstance(st, dict):
            continue
        if not _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        obs = str(st.get("observer_id") or "")
        tgt = str(st.get("target_id") or "")
        stance = str(st.get("stance") or "")
        if obs and tgt and stance in ("believes", "denies"):
            fact_lines.append(asp_fact("member_stance", obs, tgt, stance))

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
        title=str(manifest.get("title") or "Identity Continuity Policy Guard"),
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
