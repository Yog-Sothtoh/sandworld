"""Builtin Zone A Plugin: Spatial Continuity (Clingo ASP + Trait Protocol).

Collaborates strictly via Trait protocol (`RelationContract.co_occupancy`, `Distributed`
capability, `Passage`/`traversal` open edges, `BridgeContract`, `ProperTimeStep`
self-coexistence, higher-dimensional `w_coords` shifts, and `omnipresent_anchor`
morphisms). Never references other plugins by name.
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

PLUGIN_ID = "spatial_continuity"
_PLUGIN_DIR = Path(__file__).resolve().parent
_RULES_PATH = _PLUGIN_DIR / "rules.lp"
_MANIFEST_PATH = _PLUGIN_DIR / "manifest.yaml"

_NON_EXCLUSIVE_CO_OCCUPANCY = frozenset(
    {"shared", "overlapping_multilayer", "interpenetrating"}
)
_BLOCKED_STATUSES = frozenset({"collapsed", "flooded", "sealed", "blocked", "closed"})
_OPEN_STATUSES = frozenset({"open", "active"})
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
    # Half-open [s, e) intervals touching at a boundary (e1 == s2) do not overlap
    if e1 <= s2 or e2 <= s1:
        return False
    return True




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
    """Evaluate spatial continuity constraints against a read-only WorldSnapshot."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    timeout_ms = int(ctx.get("timeout_ms") or 2000)
    domain_regimes = _resolve_domain_regimes(
        snapshot,
        ctx,
        branch_id=branch_id,
        revision_id=revision_id,
        t=float(t) if t is not None else None,
    )

    entities_by_id: dict[str, dict[str, Any]] = {}
    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict) and _matches_branch_rev(
            ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot
        ):
            eid = str(ent.get("entity_id") or ent.get("id") or "")
            if eid:
                entities_by_id[eid] = ent

    # Inspect RelationContract co_occupancy traits (never hardcoded by plugin name)
    contracts: dict[str, dict[str, Any]] = {}
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            contracts[str(rc["contract_id"])] = rc
    reg_contracts = ((snapshot.get("registries") or {}).get("relation_contracts") or {})
    for cid, rc in reg_contracts.items():
        if isinstance(rc, dict) and str(cid) not in contracts:
            contracts[str(cid)] = rc

    containment_contract = contracts.get("containment") or {}
    global_non_exclusive_co_occ = (
        str(containment_contract.get("co_occupancy") or "exclusive")
        in _NON_EXCLUSIVE_CO_OCCUPANCY
    )

    # Entities exempt from exclusive co-occupancy via capabilities, contracts, morphisms, or tau
    exempt_co_occ: set[str] = set()
    omnipresent_entities: set[str] = set()
    cross_realm_entities: set[str] = set()

    if global_non_exclusive_co_occ:
        exempt_co_occ.update(entities_by_id.keys())

    # Check Distributed capabilities and Passage capabilities
    fact_lines: list[str] = []
    open_links: set[tuple[str, str]] = set()
    blocked_links: set[tuple[str, str]] = set()
    domains_with_passages: set[str] = set()
    container_parent: dict[str, str] = {}
    container_domains: dict[str, str] = {}

    for eid, ent in entities_by_id.items():
        dom = str(ent.get("domain_id") or "default")
        container_domains[eid] = dom
        fact_lines.append(asp_fact("entity_domain", eid, dom))

    for cap in snapshot.get("capabilities") or []:
        if not isinstance(cap, dict):
            continue
        if not _matches_branch_rev(cap, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(cap.get("entity_id") or "")
        ctype = str(cap.get("capability_type") or "")
        cfg = cap.get("config") or {}
        if ctype == "Distributed" and eid:
            exempt_co_occ.add(eid)
        elif ctype == "Passage":
            if t is not None and not is_active_at(
                cap.get("valid_from"), cap.get("valid_to"), float(t), inclusive_end=True
            ):
                continue
            src = cfg.get("from_id")
            dst = cfg.get("to_id")
            if src and dst:
                s_id, d_id = str(src), str(dst)
                status = str(cfg.get("status") or "open").lower()
                bidir = bool(cfg.get("bidirectional", True))
                src_dom = container_domains.get(s_id, "default")
                dst_dom = container_domains.get(d_id, "default")
                domains_with_passages.add(src_dom)
                domains_with_passages.add(dst_dom)
                if status in _OPEN_STATUSES:
                    open_links.add((s_id, d_id))
                    if bidir:
                        open_links.add((d_id, s_id))
                elif status in _BLOCKED_STATUSES:
                    blocked_links.add((s_id, d_id))
                    if bidir:
                        blocked_links.add((d_id, s_id))

    # Edges: containment hierarchy, traversal links, and per-edge non-exclusive contracts
    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            edge.get("valid_from"), edge.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        proj = str(edge.get("projection") or "relation")
        src = str(edge.get("source_id") or "")
        dst = str(edge.get("target_id") or "")
        status = str(edge.get("status") or "open").lower()
        cid = str(edge.get("contract_id") or "")
        rc = contracts.get(cid) or {}
        if str(rc.get("co_occupancy") or "exclusive") in _NON_EXCLUSIVE_CO_OCCUPANCY:
            if dst:
                exempt_co_occ.add(dst)
        if proj == "containment" and src and dst:
            if status in _OPEN_STATUSES:
                container_parent[dst] = src
                open_links.add((src, dst))
                open_links.add((dst, src))
            elif status in _BLOCKED_STATUSES:
                blocked_links.add((src, dst))
                blocked_links.add((dst, src))
        elif proj == "traversal" and src and dst:
            domains_with_passages.add(container_domains.get(src, "default"))
            domains_with_passages.add(container_domains.get(dst, "default"))
            if status in _OPEN_STATUSES:
                open_links.add((src, dst))
                if (edge.get("metadata") or {}).get("bidirectional", True):
                    open_links.add((dst, src))
            elif status in _BLOCKED_STATUSES:
                blocked_links.add((src, dst))
                if (edge.get("metadata") or {}).get("bidirectional", True):
                    blocked_links.add((dst, src))

    # Morphisms: omnipresent_anchor & cross_realm_manifestation
    for morph in snapshot.get("morphisms") or []:
        if not isinstance(morph, dict):
            continue
        if not _matches_branch_rev(morph, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        kind = str(morph.get("kind") or "")
        src = str(morph.get("source_id") or "")
        if not src:
            continue
        if kind == "omnipresent_anchor":
            exempt_co_occ.add(src)
            omnipresent_entities.add(src)
        elif kind == "cross_realm_manifestation":
            cross_realm_entities.add(src)

    # ProperTimeStep self-coexistence: entity with 2+ distinct tau at overlapping world_time
    steps_by_entity: dict[str, list[dict[str, Any]]] = {}
    for step in snapshot.get("proper_time_steps") or []:
        if not isinstance(step, dict):
            continue
        if not _matches_branch_rev(step, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(step.get("entity_id") or "")
        if eid:
            steps_by_entity.setdefault(eid, []).append(step)

    proper_time_exempt_entities: set[str] = set()
    for eid, steps in steps_by_entity.items():
        if len(steps) >= 2:
            # Check if any two distinct tau revisit the same world_time or reverse world_time
            ordered = sorted(steps, key=lambda s: float(s.get("tau", 0.0)))
            seen_wt: dict[float, float] = {}
            for st in ordered:
                wt = float(st.get("world_time", 0.0))
                tau = float(st.get("tau", 0.0))
                if wt in seen_wt and abs(seen_wt[wt] - tau) > 1e-9:
                    proper_time_exempt_entities.add(eid)
                    exempt_co_occ.add(eid)
                    break
                seen_wt[wt] = tau
            # Retrograde proper-time loop also allows non-contiguous spatial reappearance
            for prev, nxt in zip(ordered, ordered[1:]):
                if float(nxt.get("world_time", 0.0)) <= float(prev.get("world_time", 0.0)):
                    proper_time_exempt_entities.add(eid)
                    exempt_co_occ.add(eid)
                    break

    # BridgeContracts between domains
    for br in snapshot.get("bridges") or []:
        if not isinstance(br, dict):
            continue
        sd = br.get("source_domain")
        td = br.get("target_domain")
        if sd and td:
            fact_lines.append(asp_fact("bridged_domains", str(sd), str(td)))

    # Collect spatial anchors per entity on active branch/revision
    anchors_by_entity: dict[str, list[dict[str, Any]]] = {}
    for anchor in snapshot.get("spatial_anchors") or []:
        if not isinstance(anchor, dict):
            continue
        if not _matches_branch_rev(anchor, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(anchor.get("entity_id") or "")
        cid = anchor.get("container_id")
        if not eid:
            continue
        if cid:
            container_parent.setdefault(eid, str(cid))
            # Ensure anchor domain is registered if container entity wasn't listed separately
            adom = str(anchor.get("domain_id") or container_domains.get(str(cid)) or "default")
            if str(cid) not in container_domains:
                container_domains[str(cid)] = adom
                fact_lines.append(asp_fact("entity_domain", str(cid), adom))
        anchors_by_entity.setdefault(eid, []).append(anchor)

    # Emit open_link, blocked_link, same_open_parent, has_passage_graph
    for a, b in sorted(open_links):
        fact_lines.append(asp_fact("open_link", a, b))
    for a, b in sorted(blocked_links):
        fact_lines.append(asp_fact("blocked_link", a, b))
    for dom in sorted(domains_with_passages):
        fact_lines.append(asp_fact("has_passage_graph", dom))

    # Containers sharing the same parent container (siblings without blocked links)
    by_parent: dict[str, list[str]] = {}
    for child, parent in container_parent.items():
        by_parent.setdefault(parent, []).append(child)
    for parent, children in by_parent.items():
        for c1 in children:
            fact_lines.append(asp_fact("same_open_parent", parent, c1))
            fact_lines.append(asp_fact("same_open_parent", c1, parent))
            for c2 in children:
                if c1 != c2:
                    fact_lines.append(asp_fact("same_open_parent", c1, c2))

    for eid in sorted(exempt_co_occ):
        fact_lines.append(asp_fact("exempt_co_occupancy", eid))

    # Build entity_at_slot and transition facts
    slot_counter = 0
    for eid, anchors in sorted(anchors_by_entity.items()):
        ent_dom = container_domains.get(eid, "default")
        ent_non_linear = _is_non_linear_domain(ent_dom, domain_regimes)

        # Sort anchors chronologically by valid_from
        valid_anchors = [a for a in anchors if a.get("container_id")]
        valid_anchors.sort(
            key=lambda a: (
                float(a["valid_from"]) if a.get("valid_from") is not None else float("-inf"),
                float(a["valid_to"]) if a.get("valid_to") is not None else float("inf"),
                str(a.get("anchor_id") or ""),
            )
        )

        # Pairwise overlap check for simultaneous co-occupancy
        for i in range(len(valid_anchors)):
            ai = valid_anchors[i]
            ci = str(ai["container_id"])
            di = str(ai.get("domain_id") or container_domains.get(ci) or ent_dom)
            for j in range(i + 1, len(valid_anchors)):
                aj = valid_anchors[j]
                cj = str(aj["container_id"])
                if ci == cj:
                    continue
                dj = str(aj.get("domain_id") or container_domains.get(cj) or ent_dom)
                if (
                    ent_non_linear
                    or _is_non_linear_domain(di, domain_regimes)
                    or _is_non_linear_domain(dj, domain_regimes)
                ):
                    continue
                if _intervals_overlap(
                    ai.get("valid_from"),
                    ai.get("valid_to"),
                    aj.get("valid_from"),
                    aj.get("valid_to"),
                ):
                    if t is not None and not (
                        is_active_at(ai.get("valid_from"), ai.get("valid_to"), float(t))
                        and is_active_at(aj.get("valid_from"), aj.get("valid_to"), float(t))
                    ):
                        continue
                    slot_counter += 1
                    fact_lines.append(asp_fact("entity_at_slot", eid, ci, slot_counter))
                    fact_lines.append(asp_fact("entity_at_slot", eid, cj, slot_counter))

        # Consecutive transition check
        for idx in range(len(valid_anchors) - 1):
            a1 = valid_anchors[idx]
            a2 = valid_anchors[idx + 1]
            c1 = str(a1["container_id"])
            c2 = str(a2["container_id"])
            if c1 == c2:
                continue
            d1 = str(a1.get("domain_id") or container_domains.get(c1) or ent_dom)
            d2 = str(a2.get("domain_id") or container_domains.get(c2) or ent_dom)
            if (
                ent_non_linear
                or _is_non_linear_domain(d1, domain_regimes)
                or _is_non_linear_domain(d2, domain_regimes)
            ):
                continue
            # Skip overlapping anchors here (handled by co-occupancy above)
            if _intervals_overlap(
                a1.get("valid_from"),
                a1.get("valid_to"),
                a2.get("valid_from"),
                a2.get("valid_to"),
            ):
                continue
            s1 = idx
            s2 = idx + 1
            fact_lines.append(asp_fact("transition", eid, c1, c2, s1, s2))

            # Check transition-level exemptions:
            # - omnipresent_anchor or cross_realm_manifestation or proper-time loop
            # - explicit transit precision
            # - higher-dimensional w_coords shift
            w1 = list(a1.get("w_coords") or [])
            w2 = list(a2.get("w_coords") or [])
            has_w_shift = bool((w1 or w2) and w1 != w2)
            is_transit = str(a1.get("precision") or "") == "transit" or str(a2.get("precision") or "") == "transit"
            if (
                eid in omnipresent_entities
                or eid in cross_realm_entities
                or eid in proper_time_exempt_entities
                or has_w_shift
                or is_transit
            ):
                fact_lines.append(asp_fact("exempt_transition", eid, s1, s2))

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
        title=str(manifest.get("title") or "Spatial Continuity Guard"),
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
