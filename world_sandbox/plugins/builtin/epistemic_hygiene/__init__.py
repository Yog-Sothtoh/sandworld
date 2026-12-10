"""Builtin Zone A Plugin: Epistemic Hygiene (Clingo ASP).

Audits:
- Belnap four-valued truth conflicts (exempting `paraconsistent_both`)
- `received_at_by_observer` premature knowledge leaks
- `RedactionMask` breaches by non-exempt observers
- `apophatic_only` forbidden positive literal assertions
- `quality_neutral_immutable` / `mutates_target_qualities=False` target mutation attempts
- Bounded metanarrative depth (`reifies_ref` / `meta_narrative` nesting chains)
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.epistemics import (
    IndexedClaim,
    RedactionMask,
    is_apophatic_negated_assertion,
)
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

PLUGIN_ID = "epistemic_hygiene"
_PLUGIN_DIR = Path(__file__).resolve().parent
_RULES_PATH = _PLUGIN_DIR / "rules.lp"
_MANIFEST_PATH = _PLUGIN_DIR / "manifest.yaml"

_AFFIRMATIVE_STANCES = frozenset({"believes", "denies", "knows", "asserts"})
_NON_QUALITATIVE_ATTR_KEYS = frozenset(
    {
        "apophatic_negation_prefixes",
        "apophatic_prefixes",
        "negation_prefixes",
        "quality_neutral_immutable",
        "metanarrative_depth",
        "narrative_level",
        "scale_frame_id",
        "obligation_status",
        "obligation",
    }
)


def _extract_entity_negation_prefixes(ent: dict[str, Any]) -> tuple[str, ...]:
    out: list[str] = []
    attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
    meta = ent.get("metadata") if isinstance(ent.get("metadata"), dict) else {}
    for container in (ent, attrs, meta):
        for key in ("apophatic_negation_prefixes", "apophatic_prefixes", "negation_prefixes"):
            val = container.get(key)
            if isinstance(val, (list, tuple, set)):
                for item in val:
                    text = str(item or "").strip()
                    if text and text not in out:
                        out.append(text)
    return tuple(out)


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
    """Evaluate epistemic hygiene and predication rules against a read-only snapshot."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    params = ctx.get("parameters") or {}
    max_meta_depth = int(params.get("max_metanarrative_depth", 4))
    timeout_ms = int(ctx.get("timeout_ms") or 2000)

    fact_lines: list[str] = []

    # Index entities and versions
    entity_versions: dict[str, list[dict[str, Any]]] = {}
    entities_by_id: dict[str, dict[str, Any]] = {}
    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict):
            continue
        if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        eid = str(ent.get("entity_id") or ent.get("id") or "")
        if not eid:
            continue
        entity_versions.setdefault(eid, []).append(ent)
        entities_by_id[eid] = ent

    # Build RelationContract lookup
    contracts: dict[str, dict[str, Any]] = {}
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            contracts[str(rc["contract_id"])] = rc
    for cid, rc in ((snapshot.get("registries") or {}).get("relation_contracts") or {}).items():
        if isinstance(rc, dict) and str(cid) not in contracts:
            contracts[str(cid)] = rc

    # Active RedactionMasks
    masks: list[RedactionMask] = []
    for raw_m in snapshot.get("redactions") or []:
        if not isinstance(raw_m, dict):
            continue
        if not _matches_branch_rev(raw_m, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        masks.append(RedactionMask.from_dict(raw_m))

    def _observer_class(obs_id: str) -> str | None:
        ent = entities_by_id.get(obs_id)
        if not ent:
            return None
        return ent.get("observer_class") or ent.get("entity_type")

    def _is_redacted_for(target_id: str, obs_id: str, at_t: float | None) -> RedactionMask | None:
        obs_cls = _observer_class(obs_id)
        for mask in masks:
            if target_id not in mask.target_ids:
                continue
            if not is_active_at(mask.valid_from, mask.valid_to, at_t, inclusive_end=True):
                continue
            if mask.applies_to(obs_id, obs_cls):
                return mask
        return None

    # Claims analysis: Belnap conflicts, apophatic_only guard, redaction breach by source_id
    claims: list[IndexedClaim] = []
    for raw_c in snapshot.get("claims") or []:
        if not isinstance(raw_c, dict):
            continue
        if not _matches_branch_rev(raw_c, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        if t is not None and not is_active_at(
            raw_c.get("valid_from"), raw_c.get("valid_to"), float(t), inclusive_end=True
        ):
            continue
        claim = IndexedClaim.from_dict(raw_c)
        claims.append(claim)

        if claim.claim_kind == "literal":
            fact_lines.append(
                asp_fact(
                    "literal_claim",
                    claim.claim_id,
                    claim.subject_id,
                    claim.predicate,
                    str(claim.value),
                    str(claim.truth_value).lower(),
                    str(claim.modality),
                )
            )

        # Check apophatic_only positive literal assertion (aligned with kernel.epistemics)
        subj_ent = entities_by_id.get(claim.subject_id)
        if subj_ent and str(subj_ent.get("predication_policy") or "normal") == "apophatic_only":
            ent_extra_prefixes = _extract_entity_negation_prefixes(subj_ent)
            is_negated = is_apophatic_negated_assertion(
                claim.predicate,
                claim.truth_value,
                claim.metadata,
                extra_prefixes=ent_extra_prefixes,
            )
            if claim.claim_kind == "literal" and not is_negated:
                fact_lines.append(
                    asp_fact("apophatic_positive", claim.subject_id, claim.claim_id, claim.predicate)
                )

        # Check RedactionMask breach when a non-exempt observer asserts a claim about a redacted target
        if claim.source_id and claim.source_id != "omniscient":
            at_t = claim.occurred_at if claim.occurred_at is not None else claim.valid_from
            mask = _is_redacted_for(claim.subject_id, claim.source_id, at_t)
            if mask is not None:
                if mask.mode == "full_redact":
                    fact_lines.append(
                        asp_fact("redaction_breach", claim.source_id, claim.subject_id, claim.claim_id)
                    )
                elif mask.mode == "negation_only" and str(claim.truth_value).lower() == "true":
                    fact_lines.append(
                        asp_fact("redaction_breach", claim.source_id, claim.subject_id, claim.claim_id)
                    )

    # EpistemicStance checks: premature knowledge leaks (received_at) & RedactionMask breaches
    claims_by_id = {c.claim_id: c for c in claims}
    claims_by_subject: dict[str, list[IndexedClaim]] = {}
    for c in claims:
        claims_by_subject.setdefault(c.subject_id, []).append(c)

    for raw_s in snapshot.get("stances") or []:
        if not isinstance(raw_s, dict):
            continue
        if not _matches_branch_rev(raw_s, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        obs = str(raw_s.get("observer_id") or "")
        tgt = str(raw_s.get("target_id") or "")
        stance_val = str(raw_s.get("stance") or "believes").lower()
        stance_id = str(raw_s.get("stance_id") or f"stance:{obs}:{tgt}")
        at_t = (
            float(raw_s["at_time"])
            if raw_s.get("at_time") is not None
            else (float(raw_s["valid_from"]) if raw_s.get("valid_from") is not None else None)
        )
        if not obs or not tgt or obs == "omniscient":
            continue

        if stance_val in _AFFIRMATIVE_STANCES:
            # 1. Check RedactionMask breach (negation_only permits explicit `denies` stances)
            mask = _is_redacted_for(tgt, obs, at_t)
            if mask is not None and not (mask.mode == "negation_only" and stance_val == "denies"):
                fact_lines.append(asp_fact("redaction_breach", obs, tgt, stance_id))

            # 2. Check received_at premature knowledge leak
            if at_t is not None:
                if tgt in claims_by_id:
                    target_claim = claims_by_id[tgt]
                    if not target_claim.is_received_by(obs, at_t):
                        fact_lines.append(
                            asp_fact("premature_knowledge", obs, tgt, target_claim.claim_id)
                        )
                elif tgt in claims_by_subject:
                    sub_claims = claims_by_subject[tgt]
                    # Flag if observer holds an affirmative stance before ANY delayed claim targeted at them arrives
                    delayed_for_obs = [
                        c
                        for c in sub_claims
                        if obs in c.received_at_by_observer and not c.is_received_by(obs, at_t)
                    ]
                    received_for_obs = [
                        c
                        for c in sub_claims
                        if obs in c.received_at_by_observer and c.is_received_by(obs, at_t)
                    ]
                    if delayed_for_obs and not received_for_obs:
                        fact_lines.append(
                            asp_fact("premature_knowledge", obs, tgt, delayed_for_obs[0].claim_id)
                        )

    # Also check TemporalEvent metadata referencing claims before received_at
    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict):
            continue
        if not _matches_branch_rev(ev, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        ev_t = float(ev["occurred_at"]) if ev.get("occurred_at") is not None else None
        if ev_t is None:
            continue
        meta = ev.get("metadata") or {}
        relied_claims = [str(cid) for cid in (meta.get("relies_on_claim_ids") or [])]
        if not relied_claims:
            continue
        actors = [str(meta["actor_id"])] if meta.get("actor_id") else [
            str(p) for p in (ev.get("participant_ids") or [])
        ]
        for actor in actors:
            if actor == "omniscient":
                continue
            for cid in relied_claims:
                cl = claims_by_id.get(cid)
                if cl is not None and not cl.is_received_by(actor, ev_t):
                    fact_lines.append(asp_fact("premature_knowledge", actor, cl.subject_id, cid))

    # Check apophatic_only states & qualitative attrs (aligned with kernel.epistemics)
    apophatic_entities: dict[str, tuple[str, ...]] = {}
    for eid, ent in entities_by_id.items():
        if str(ent.get("predication_policy") or "normal") == "apophatic_only":
            extra_p = _extract_entity_negation_prefixes(ent)
            apophatic_entities[eid] = extra_p
            ent_attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
            for ak, av in ent_attrs.items():
                ak_str = str(ak)
                if ak_str.startswith("_") or ak_str in _NON_QUALITATIVE_ATTR_KEYS:
                    continue
                if av is None or av is False:
                    continue
                if not is_apophatic_negated_assertion(
                    ak_str, "true", None, extra_prefixes=extra_p
                ) and not is_apophatic_negated_assertion(
                    str(av), "true", None, extra_prefixes=extra_p
                ):
                    fact_lines.append(
                        asp_fact("apophatic_positive", eid, f"attr:{ak_str}", ak_str)
                    )

    if apophatic_entities:
        for st in snapshot.get("states") or []:
            if not isinstance(st, dict):
                continue
            if not _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            if t is not None and not is_active_at(
                st.get("valid_from"), st.get("valid_to"), float(t), inclusive_end=True
            ):
                continue
            eid = str(st.get("entity_id") or "")
            if eid not in apophatic_entities:
                continue
            mid = str(st.get("machine_id") or "state")
            val = str(st.get("value") or "")
            meta = st.get("metadata") if isinstance(st.get("metadata"), dict) else {}
            extra_p = apophatic_entities[eid]
            if not is_apophatic_negated_assertion(
                val, "true", meta, extra_prefixes=extra_p
            ) and not is_apophatic_negated_assertion(
                mid, "true", meta, extra_prefixes=extra_p
            ):
                fact_lines.append(
                    asp_fact("apophatic_positive", eid, f"state:{mid}", f"{mid}={val}")
                )

    # Check quality_neutral_immutable & receptacle_neutral targets
    immutable_targets: dict[str, str] = {}
    receptacle_neutral_ids: set[str] = set()
    for eid, ent in entities_by_id.items():
        attrs = ent.get("attrs") or {}
        tags = set(str(x) for x in (ent.get("tags") or []))
        if str(ent.get("ontological_mode") or "") == "receptacle_neutral":
            immutable_targets[eid] = "receptacle_neutral"
            receptacle_neutral_ids.add(eid)
        elif attrs.get("quality_neutral_immutable") is True or "quality_neutral_immutable" in tags:
            immutable_targets[eid] = "entity_flag"

    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
            continue
        cid = str(edge.get("contract_id") or "")
        rc = contracts.get(cid) or {}
        if rc.get("mutates_target_qualities") is False:
            dst = str(edge.get("target_id") or "")
            if dst:
                immutable_targets[dst] = str(edge.get("edge_id") or cid)
            # Also check explicit mutation metadata attached to the edge itself
            emeta = edge.get("metadata") or {}
            if emeta.get("mutates_target") is True or emeta.get("target_attr_changes"):
                fact_lines.append(
                    asp_fact("immutable_mutation", dst, str(edge.get("edge_id") or cid), "edge_mutation")
                )

    # Detect actual state or attribute mutations on immutable targets
    states_by_entity: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for st in snapshot.get("states") or []:
        if isinstance(st, dict) and _matches_branch_rev(
            st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot
        ):
            eid = str(st.get("entity_id") or "")
            mid = str(st.get("machine_id") or "")
            if eid in immutable_targets and mid:
                states_by_entity.setdefault(eid, {}).setdefault(mid, []).append(st)

    for eid, ref_label in immutable_targets.items():
        is_receptacle = eid in receptacle_neutral_ids
        # State mutations (receptacle_neutral forbids even first qualitative state write)
        for mid, recs in states_by_entity.get(eid, {}).items():
            distinct_vals = {str(r.get("value")) for r in recs}
            if (is_receptacle and len(recs) >= 1) or len(distinct_vals) > 1:
                state_ref = f"{ref_label}:state:{mid}" if is_receptacle else ref_label
                fact_lines.append(asp_fact("immutable_mutation", eid, state_ref, f"state:{mid}"))
        # Attribute mutations (receptacle_neutral forbids even first qualitative attr write)
        vers = entity_versions.get(eid) or []
        if is_receptacle:
            emitted_attr_keys: set[str] = set()
            for ver in vers:
                v_attrs = ver.get("attrs") if isinstance(ver.get("attrs"), dict) else {}
                for ak, av in v_attrs.items():
                    ak_str = str(ak)
                    if ak_str.startswith("_") or ak_str in _NON_QUALITATIVE_ATTR_KEYS:
                        continue
                    if av is None:
                        continue
                    if ak_str not in emitted_attr_keys:
                        emitted_attr_keys.add(ak_str)
                        fact_lines.append(
                            asp_fact("immutable_mutation", eid, f"{ref_label}:attr:{ak_str}", f"attr:{ak_str}")
                        )
        if len(vers) > 1:
            base_attrs = vers[0].get("attrs") or {}
            for later in vers[1:]:
                if (later.get("attrs") or {}) != base_attrs:
                    fact_lines.append(asp_fact("immutable_mutation", eid, ref_label, "attrs_changed"))
                    break

    # Bounded metanarrative depth check (reifies_ref chains & attrs.metanarrative_depth)
    for eid, ent in entities_by_id.items():
        attrs = ent.get("attrs") or {}
        declared_depth = attrs.get("metanarrative_depth") or attrs.get("narrative_level")
        if isinstance(declared_depth, (int, float)) and int(declared_depth) > max_meta_depth:
            fact_lines.append(
                asp_fact("meta_depth_exceeded", eid, int(declared_depth), max_meta_depth)
            )
            continue
        # Walk reifies_ref chain cycle-safely
        depth = 0
        cur_id: str | None = eid
        visited: set[str] = {eid}
        while cur_id is not None:
            cur_ent = entities_by_id.get(cur_id)
            if not cur_ent:
                break
            ref = cur_ent.get("reifies_ref")
            if not isinstance(ref, dict):
                break
            nxt = ref.get("entity_id") or ref.get("target_id") or ref.get("handle_id")
            if not nxt:
                break
            depth += 1
            if depth > max_meta_depth:
                fact_lines.append(asp_fact("meta_depth_exceeded", eid, depth, max_meta_depth))
                break
            nxt_s = str(nxt)
            if nxt_s in visited:
                fact_lines.append(
                    asp_fact("meta_depth_exceeded", eid, max_meta_depth + 1, max_meta_depth)
                )
                break
            visited.add(nxt_s)
            cur_id = nxt_s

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
    asp_receipt.details["max_metanarrative_depth"] = max_meta_depth
    return diags, [], asp_receipt


def create_plugin_bundle() -> PluginBundle:
    manifest = _load_manifest_dict()
    rules_lp = _load_rules_lp()
    return PluginBundle(
        plugin_id=PLUGIN_ID,
        plugin_semver=str(manifest.get("plugin_semver") or "1.0.0"),
        schema_version=str(manifest.get("schema_version") or "1.0.0"),
        track="trusted_code",
        title=str(manifest.get("title") or "Epistemic Hygiene & Predication Guard"),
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
