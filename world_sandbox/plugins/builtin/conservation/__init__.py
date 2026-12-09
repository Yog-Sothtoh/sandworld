"""Builtin Zone A Plugin: Conservation & Custody (Clingo ASP).

Validates:
- Unique-item simultaneous dual ownership or dual custody
- `ResourceField` individual `[min_value, max_value]` bounds & pooled `conserved_total`
- Cross-branch isolation unless bridged via open traversal/BridgeContract or paraconsistent merge
- Honors `paraconsistent_both` modality and explicit `exemption_proofs`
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

PLUGIN_ID = "conservation"
_PLUGIN_DIR = Path(__file__).resolve().parent
_RULES_PATH = _PLUGIN_DIR / "rules.lp"
_MANIFEST_PATH = _PLUGIN_DIR / "manifest.yaml"

_NON_EXCLUSIVE_CO_OCCUPANCY = frozenset(
    {"shared", "overlapping_multilayer", "interpenetrating"}
)
_NON_LINEAR_TEMPORAL_REGIMES = frozenset({"atemporal", "partial_order_pool"})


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


def _intervals_overlap(
    vf1: float | None,
    vt1: float | None,
    vf2: float | None,
    vt2: float | None,
) -> bool:
    s1 = float("-inf") if vf1 is None else float(vf1)
    e1 = float("inf") if vt1 is None else float(vt1)
    s2 = float("-inf") if vf2 is None else float(vf2)
    e2 = float("inf") if vt2 is None else float(vt2)
    return not (e1 <= s2 or e2 <= s1)




def _resolve_domain_regimes(
    snapshot: dict[str, Any],
    ctx: dict[str, Any],
    *,
    branch_id: str,
    revision_id: str | None,
    t: float | None,
) -> dict[str, str]:
    """Extract normalized domain_id -> temporal regime from ctx and snapshot."""
    regimes: dict[str, str] = {}
    for tr in snapshot.get("temporal_regimes") or []:
        if not isinstance(tr, dict):
            continue
        if not _matches_branch_rev(tr, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            tr.get("valid_from"), tr.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        did = str(tr.get("domain_id") or "")
        if did:
            regimes[did] = str(tr.get("regime") or tr.get("temporal_regime") or "linear").strip().lower()

    eff = ctx.get("effective_temporal_regimes")
    if isinstance(eff, dict):
        for did_raw, spec in eff.items():
            did = str(did_raw or "")
            if isinstance(spec, dict):
                did = str(spec.get("domain_id") or did)
                rname = str(spec.get("regime") or spec.get("temporal_regime") or "linear").strip().lower()
            elif isinstance(spec, str):
                rname = spec.strip().lower()
            else:
                continue
            if did:
                regimes[did] = rname
    elif isinstance(eff, (list, tuple)):
        for spec in eff:
            if isinstance(spec, dict):
                did = str(spec.get("domain_id") or "")
                if did:
                    regimes[did] = str(
                        spec.get("regime") or spec.get("temporal_regime") or "linear"
                    ).strip().lower()
    return regimes


def _is_non_linear_domain(domain_id: str | None, domain_regimes: dict[str, str]) -> bool:
    if not domain_regimes:
        return False
    did = str(domain_id or "default")
    regime = domain_regimes.get(did) or domain_regimes.get("global")
    return bool(regime and regime in _NON_LINEAR_TEMPORAL_REGIMES)


def _load_rules_lp() -> str:
    return _RULES_PATH.read_text(encoding="utf-8")


def _load_manifest_dict() -> dict[str, Any]:
    return yaml.safe_load(_MANIFEST_PATH.read_text(encoding="utf-8")) or {}


def evaluate(
    snapshot: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Evaluate ownership/custody uniqueness, resource conservation, and branch isolation."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    params = ctx.get("parameters") or {}
    timeout_ms = int(ctx.get("timeout_ms") or 2000)
    domain_regimes = _resolve_domain_regimes(
        snapshot,
        ctx,
        branch_id=branch_id,
        revision_id=revision_id,
        t=float(t) if t is not None else None,
    )

    # Inline exemption proofs passed via binding parameters
    inline_proofs = list(params.get("exemption_proofs") or [])
    exempt_entities: set[str] = set()
    for proof in inline_proofs:
        if isinstance(proof, dict):
            if proof.get("entity_id"):
                exempt_entities.add(str(proof["entity_id"]))
            for eid in proof.get("entity_ids") or []:
                exempt_entities.add(str(eid))

    entities_by_id: dict[str, dict[str, Any]] = {}
    unique_items: set[str] = set()
    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict):
            continue
        if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(ent.get("entity_id") or ent.get("id") or "")
        if not eid:
            continue
        entities_by_id[eid] = ent
        attrs = ent.get("attrs") or {}
        tags = set(str(x) for x in (ent.get("tags") or []))
        if attrs.get("unique") is True or "unique" in tags:
            unique_items.add(eid)
        if attrs.get("conservation_exempt") is True or attrs.get("exemption_proof"):
            exempt_entities.add(eid)

    # Contracts lookup
    contracts: dict[str, dict[str, Any]] = {}
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            contracts[str(rc["contract_id"])] = rc
    for cid, rc in ((snapshot.get("registries") or {}).get("relation_contracts") or {}).items():
        if isinstance(rc, dict) and str(cid) not in contracts:
            contracts[str(cid)] = rc

    # Merged paraconsistent branch pairs
    paraconsistent_branch_pairs: set[tuple[str, str]] = set()
    for br in snapshot.get("branches") or []:
        if not isinstance(br, dict):
            continue
        pol = str(br.get("merge_policy") or "")
        if pol in ("paraconsistent_union", "braided_layers"):
            b1 = str(br.get("branch_id") or "")
            b2 = str(br.get("merge_target_branch_id") or "")
            if b1 and b2:
                paraconsistent_branch_pairs.add((b1, b2))
                paraconsistent_branch_pairs.add((b2, b1))

    # Open cross-branch traversal bridges
    open_cross_branch_pairs: set[tuple[str, str]] = set()
    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        sb = edge.get("source_branch_id")
        tb = edge.get("target_branch_id")
        if sb and tb and str(sb) != str(tb):
            proj = str(edge.get("projection") or "")
            st = str(edge.get("status") or "open").lower()
            if proj == "traversal" and st in ("open", "active"):
                open_cross_branch_pairs.add((str(sb), str(tb)))
                open_cross_branch_pairs.add((str(tb), str(sb)))

    fact_lines: list[str] = []

    # 1. Unique item dual ownership / dual custody check + cross-branch isolation check
    holdings: dict[tuple[str, str], list[dict[str, Any]]] = {}  # (item_id, role) -> edges
    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        proj = str(edge.get("projection") or "relation")
        meta = edge.get("metadata") or {}

        # Cross-branch check (inspect across all edges)
        sb = edge.get("source_branch_id")
        tb = edge.get("target_branch_id")
        if sb and tb and str(sb) != str(tb) and proj != "traversal":
            pair = (str(sb), str(tb))
            is_exempt = (
                meta.get("modality") == "paraconsistent_both"
                or bool(meta.get("exemption_proof"))
                or pair in open_cross_branch_pairs
                or pair in paraconsistent_branch_pairs
            )
            if not is_exempt:
                fact_lines.append(
                    asp_fact(
                        "unbridged_cross_branch",
                        str(edge.get("edge_id") or "edge"),
                        str(sb),
                        str(tb),
                    )
                )

        if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            edge.get("valid_from"), edge.get("valid_to"), float(t), inclusive_end=True
        ):
            continue

        if proj in ("ownership", "custody"):
            cid = str(edge.get("contract_id") or proj)
            rc = contracts.get(cid) or {}
            co_occ = str(rc.get("co_occupancy") or "exclusive")
            if co_occ in _NON_EXCLUSIVE_CO_OCCUPANCY:
                continue
            if meta.get("modality") == "paraconsistent_both" or meta.get("exemption_proof"):
                continue
            holder = str(edge.get("source_id") or "")
            item = str(edge.get("target_id") or "")
            if not holder or not item:
                continue
            # Check either item explicitly unique OR exclusive contract
            if item in unique_items or co_occ == "exclusive":
                holdings.setdefault((item, proj), []).append(edge)

    # Also treat simultaneous exclusive custody via SpatialAnchor for unique items
    anchors_by_item: dict[str, list[dict[str, Any]]] = {}
    for anc in snapshot.get("spatial_anchors") or []:
        if not isinstance(anc, dict):
            continue
        if not _matches_branch_rev(anc, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            anc.get("valid_from"), anc.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        eid = str(anc.get("entity_id") or "")
        if eid in unique_items and anc.get("container_id"):
            anchors_by_item.setdefault(eid, []).append(anc)

    def _entity_domain(eid_str: str) -> str:
        ent = entities_by_id.get(eid_str)
        if isinstance(ent, dict) and ent.get("domain_id"):
            return str(ent["domain_id"])
        return "default"

    slot_id = 0
    for (item, role), elist in sorted(holdings.items()):
        item_dom = _entity_domain(item)
        item_non_linear = _is_non_linear_domain(item_dom, domain_regimes)
        for i in range(len(elist)):
            e1 = elist[i]
            h1 = str(e1.get("source_id") or "")
            d1 = str(e1.get("domain_id") or _entity_domain(h1) or item_dom)
            for j in range(i + 1, len(elist)):
                e2 = elist[j]
                h2 = str(e2.get("source_id") or "")
                if h1 == h2:
                    continue
                d2 = str(e2.get("domain_id") or _entity_domain(h2) or item_dom)
                if (
                    item_non_linear
                    or _is_non_linear_domain(d1, domain_regimes)
                    or _is_non_linear_domain(d2, domain_regimes)
                ):
                    continue
                if _intervals_overlap(
                    e1.get("valid_from"),
                    e1.get("valid_to"),
                    e2.get("valid_from"),
                    e2.get("valid_to"),
                ):
                    slot_id += 1
                    fact_lines.append(asp_fact("unique_holder", item, role, h1, slot_id))
                    fact_lines.append(asp_fact("unique_holder", item, role, h2, slot_id))

    for item, alist in sorted(anchors_by_item.items()):
        item_dom = _entity_domain(item)
        item_non_linear = _is_non_linear_domain(item_dom, domain_regimes)
        for i in range(len(alist)):
            a1 = alist[i]
            c1 = str(a1["container_id"])
            d1 = str(a1.get("domain_id") or _entity_domain(c1) or item_dom)
            for j in range(i + 1, len(alist)):
                a2 = alist[j]
                c2 = str(a2["container_id"])
                if c1 == c2:
                    continue
                d2 = str(a2.get("domain_id") or _entity_domain(c2) or item_dom)
                if (
                    item_non_linear
                    or _is_non_linear_domain(d1, domain_regimes)
                    or _is_non_linear_domain(d2, domain_regimes)
                ):
                    continue
                if _intervals_overlap(
                    a1.get("valid_from"),
                    a1.get("valid_to"),
                    a2.get("valid_from"),
                    a2.get("valid_to"),
                ):
                    slot_id += 1
                    fact_lines.append(asp_fact("unique_holder", item, "physical_custody", c1, slot_id))
                    fact_lines.append(asp_fact("unique_holder", item, "physical_custody", c2, slot_id))

    for eid in sorted(exempt_entities):
        fact_lines.append(asp_fact("exempt_item", eid))

    # 2. ResourceField individual bounds and pooled conservation checks
    # Pick active ResourceField per (entity_id, field_name)
    active_fields: dict[tuple[str, str], dict[str, Any]] = {}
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
        prev = active_fields.get(key)
        cur_vf = float(cap["valid_from"]) if cap.get("valid_from") is not None else float("-inf")
        prev_vf = (
            float(prev["valid_from"])
            if prev is not None and prev.get("valid_from") is not None
            else float("-inf")
        )
        if prev is None or cur_vf >= prev_vf:
            active_fields[key] = cap

    pools: dict[str, dict[str, Any]] = {}
    for (eid, fname), cap in sorted(active_fields.items()):
        cfg = cap.get("config") or {}
        if cfg.get("modality") == "paraconsistent_both" or cfg.get("exemption_proof"):
            continue
        raw_val = cfg.get("value")
        if raw_val is None:
            continue
        try:
            val = float(raw_val)
        except (TypeError, ValueError):
            continue

        min_v = cfg.get("min_value")
        max_v = cfg.get("max_value")
        if min_v is not None and val < float(min_v) - 1e-9:
            fact_lines.append(
                asp_fact("field_out_of_bounds", eid, fname, f"{val} < min {min_v}")
            )
        if max_v is not None and val > float(max_v) + 1e-9:
            fact_lines.append(
                asp_fact("field_out_of_bounds", eid, fname, f"{val} > max {max_v}")
            )

        pool_id = cfg.get("pool_id")
        if pool_id:
            pid = str(pool_id)
            p = pools.setdefault(
                pid,
                {
                    "sum": 0.0,
                    "expected": None,
                    "epsilon": float(cfg.get("tolerance", 1e-6)),
                },
            )
            p["sum"] += val
            if cfg.get("conserved_total") is not None:
                p["expected"] = float(cfg["conserved_total"])

    for pid, pinfo in sorted(pools.items()):
        if pinfo["expected"] is not None:
            diff = abs(pinfo["sum"] - pinfo["expected"])
            if diff > pinfo["epsilon"]:
                fact_lines.append(
                    asp_fact(
                        "pool_conservation_breach",
                        pid,
                        f"sum={pinfo['sum']:.4f} != conserved_total={pinfo['expected']:.4f}",
                    )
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
        title=str(manifest.get("title") or "Conservation & Custody Guard"),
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
