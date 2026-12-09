"""Clingo ASP Runner, 5 Builtin Plugins, Dual-Track PluginLoader, Trait Negotiation, and 3 Layer 2 Mechanics Plugins."""

from __future__ import annotations

import pytest

from world_sandbox.plugins.asp_runner import (
    _unquote_asp_term,
    asp_fact,
    asp_int,
    asp_quote,
    parse_asp_diagnostics,
    run_asp_program,
    validate_asp_rules_static,
)
from world_sandbox.plugins.builtin import (
    BUILTIN_PLUGIN_IDS,
    conservation,
    epistemic_hygiene,
    get_builtin_plugins,
    identity_policies,
    spatial_continuity,
    state_machines,
)
from world_sandbox.plugins.mechanics import (
    MECHANICS_PLUGIN_IDS,
    antimemetic_and_revision,
    dynamic_law_field,
    get_mechanics_plugins,
    modal_and_braided_history,
)
from world_sandbox.runtime import (
    EvaluatorPipeline,
    PluginBundle,
    PluginLoader,
    PluginSecurityError,
    TraitConflictError,
)


# ======================================================================
# 1. Clingo ASP Runner & Static Guard
# ======================================================================


def test_clingo_asp_runner_returns_real_models_and_parses_diagnostics() -> None:
    """Clingo 5.8.3 runner MUST yield real non-empty models (iterating handle before handle.get())."""
    facts = 'item("k1").\nheld_by("k1", "p1").\nheld_by("k1", "p2").\n'
    rules = (
        'violation("DUAL_HOLD", I, P1, P2) :- '
        'item(I), held_by(I, P1), held_by(I, P2), P1 < P2.\n'
        '#show violation/4.\n'
    )
    models, receipt = run_asp_program(facts, rules, max_models=1)
    assert receipt.status == "verified"
    assert len(models) == 1
    assert len(models[0]) >= 1, "Clingo models list must NOT be empty!"
    assert any("DUAL_HOLD" in atom for atom in models[0])

    diags = parse_asp_diagnostics(models, rule_id="test_asp")
    assert len(diags) == 1
    assert diags[0].code == "DUAL_HOLD"
    assert diags[0].severity == "error"


@pytest.mark.parametrize(
    "bad_lp",
    [
        '#script (python)\ndef f(): return 1\n#end.\n',
        '#script (lua)\nfunction f() return 1 end\n#end.\n',
        'p(X) :- q(@evil(X)).\n',
        '#include "../../../etc/passwd".\n',
        '#include "other.lp".\n',
    ],
)
def test_clingo_static_guard_blocks_unsafe_directives(bad_lp: str) -> None:
    """Static guard must reject #script, python, lua, @-calls, and #include before invoking Clingo."""
    violations = validate_asp_rules_static(bad_lp)
    assert violations, f"Static guard should have rejected: {bad_lp!r}"

    models, receipt = run_asp_program("", bad_lp)
    assert models == []
    assert receipt.status == "unsupported"
    assert receipt.details.get("reason") == "static_asp_guard_rejected"


# ======================================================================
# 2. All 5 Opt-In Builtin Plugins (Violation Detection + Trait Exemptions)
# ======================================================================


def test_builtin_spatial_continuity_violation_and_trait_exemption() -> None:
    """spatial_continuity detects simultaneous dual occupancy & respects non-exclusive RelationContract trait."""
    base_snap = {
        "entities": [
            {"entity_id": "r1", "name": "Room 1"},
            {"entity_id": "r2", "name": "Room 2"},
            {"entity_id": "agent", "name": "Agent"},
        ],
        "spatial_anchors": [
            {"anchor_id": "a1", "entity_id": "agent", "container_id": "r1", "valid_from": 0.0, "valid_to": 5.0},
            {"anchor_id": "a2", "entity_id": "agent", "container_id": "r2", "valid_from": 2.0, "valid_to": 6.0},
        ],
        "edges": [],
        "capabilities": [],
    }
    diags, _, receipt = spatial_continuity.evaluate(base_snap, {"t": 3.0})
    assert len(diags) >= 1, "Expected spatial continuity violation for simultaneous dual occupancy"
    assert receipt.status == "counterexample"

    # Exempt via RelationContract co_occupancy='interpenetrating'
    exempt_snap = {
        **base_snap,
        "relation_contracts": [
            {"contract_id": "containment", "co_occupancy": "interpenetrating"}
        ],
    }
    diags_ex, _, receipt_ex = spatial_continuity.evaluate(exempt_snap, {"t": 3.0})
    assert not [d for d in diags_ex if d.severity == "error"]
    assert receipt_ex.status == "verified"


def test_builtin_state_machines_violation_and_valid_transition() -> None:
    """state_machines detects undeclared values, invalid transitions, and blocking-state actions."""
    snap_bad = {
        "registries": {
            "state_machines": {
                "vitality": {
                    "states": ["alive", "unconscious", "deceased"],
                    "transitions": {"alive": ["unconscious", "deceased"], "unconscious": ["alive", "deceased"], "deceased": []},
                    "blocking_states": ["deceased"],
                }
            }
        },
        "entities": [{"entity_id": "p1", "name": "Person 1"}],
        "states": [
            {"state_id": "s1", "entity_id": "p1", "machine_id": "vitality", "value": "deceased", "valid_from": 0.0, "valid_to": 5.0},
            {"state_id": "s2", "entity_id": "p1", "machine_id": "vitality", "value": "alive", "valid_from": 5.0},
            {"state_id": "s3", "entity_id": "p1", "machine_id": "vitality", "value": "bogus_val", "valid_from": 6.0},
        ],
        "events": [
            {"event_id": "ev1", "label": "Runs", "participant_ids": ["p1"], "occurred_at": 2.0},
        ],
    }
    diags, _, receipt = state_machines.evaluate(snap_bad, {})
    assert len(diags) >= 2
    assert receipt.status == "counterexample"

    snap_ok = {
        "registries": snap_bad["registries"],
        "entities": [{"entity_id": "p1", "name": "Person 1"}],
        "states": [
            {"state_id": "s1", "entity_id": "p1", "machine_id": "vitality", "value": "alive", "valid_from": 0.0, "valid_to": 5.0},
            {"state_id": "s2", "entity_id": "p1", "machine_id": "vitality", "value": "unconscious", "valid_from": 5.0},
        ],
        "events": [
            {"event_id": "ev1", "label": "Walks", "participant_ids": ["p1"], "occurred_at": 2.0},
        ],
    }
    diags_ok, _, receipt_ok = state_machines.evaluate(snap_ok, {})
    assert not diags_ok
    assert receipt_ok.status == "verified"


def test_builtin_identity_policies_violation_and_substrate_decoupled_exemption() -> None:
    """identity_policies flags physical_continuous substrate swap and exempts substrate_decoupled."""
    snap_bad = {
        "entities": [
            {
                "entity_id": "mind_1",
                "name": "Mind 1",
                "attrs": {"identity_policy": "physical_continuous"},
                "substrate_binding": {"substrate_id": "body_a"},
                "valid_from": 0.0,
                "valid_to": 2.0,
            },
            {
                "entity_id": "mind_1",
                "name": "Mind 1",
                "attrs": {"identity_policy": "physical_continuous"},
                "substrate_binding": {"substrate_id": "body_b"},
                "valid_from": 2.0,
            },
        ],
        "lineages": [],
    }
    diags, _, receipt = identity_policies.evaluate(snap_bad, {})
    assert len(diags) >= 1
    assert receipt.status == "counterexample"

    snap_ok = {
        "entities": [
            {
                "entity_id": "mind_1",
                "name": "Mind 1",
                "attrs": {"identity_policy": "substrate_decoupled"},
                "substrate_binding": {"substrate_id": "body_a", "decoupled": True},
                "valid_from": 0.0,
                "valid_to": 2.0,
            },
            {
                "entity_id": "mind_1",
                "name": "Mind 1",
                "attrs": {"identity_policy": "substrate_decoupled"},
                "substrate_binding": {"substrate_id": "body_b", "decoupled": True},
                "valid_from": 2.0,
            },
        ],
        "lineages": [],
    }
    diags_ok, _, receipt_ok = identity_policies.evaluate(snap_ok, {})
    assert not [d for d in diags_ok if d.severity == "error"]
    assert receipt_ok.status == "verified"


def test_builtin_epistemic_hygiene_violations_and_paraconsistent_exemption() -> None:
    """epistemic_hygiene detects apophatic positive literal assertions, premature knowledge, and redaction leaks."""
    snap = {
        "entities": [
            {"entity_id": "obs_1", "name": "Observer 1", "observer_class": "mortal"},
            {"entity_id": "secret_1", "name": "Secret", "predication_policy": "normal"},
            {"entity_id": "ineffable", "name": "Ineffable", "predication_policy": "apophatic_only"},
        ],
        "redactions": [
            {"mask_id": "m1", "target_ids": ["secret_1"], "mode": "full_redact", "observer_classes": ["mortal"]},
        ],
        "claims": [
            {
                "claim_id": "c_apo",
                "subject_id": "ineffable",
                "predicate": "color",
                "value": "crimson",
                "source_id": "obs_1",
                "claim_kind": "literal",
                "truth_value": "true",
            },
            {
                "claim_id": "c_late",
                "subject_id": "obs_1",
                "predicate": "alert",
                "value": "storm",
                "source_id": "obs_1",
                "received_at_by_observer": {"obs_1": 10.0},
            },
        ],
        "stances": [
            {"stance_id": "st_red", "observer_id": "obs_1", "target_id": "secret_1", "stance": "believes", "at_time": 2.0},
            {"stance_id": "st_prem", "observer_id": "obs_1", "target_id": "c_late", "stance": "believes", "at_time": 2.0},
        ],
    }
    diags, _, receipt = epistemic_hygiene.evaluate(snap, {"t": 2.0})
    codes = {d.code for d in diags}
    assert len(codes) >= 2, f"Expected >=2 epistemic hygiene violations, got {codes}"
    assert receipt.status == "counterexample"

    # Paraconsistent modality exempts dual-truth conflict
    snap_para = {
        "entities": [{"entity_id": "s1", "name": "Subject"}],
        "claims": [
            {"claim_id": "p1", "subject_id": "s1", "predicate": "fate", "value": "won", "source_id": "a", "truth_value": "true", "modality": "paraconsistent_both"},
            {"claim_id": "p2", "subject_id": "s1", "predicate": "fate", "value": "lost", "source_id": "b", "truth_value": "true", "modality": "paraconsistent_both"},
        ],
        "stances": [],
        "redactions": [],
    }
    diags_p, _, _ = epistemic_hygiene.evaluate(snap_para, {"t": 1.0})
    assert not [d for d in diags_p if d.severity == "error"]


def test_builtin_conservation_dual_ownership_and_exemption() -> None:
    """conservation catches simultaneous dual ownership of unique items and honors conservation_exempt."""
    snap = {
        "entities": [
            {"entity_id": "h1", "name": "Holder 1"},
            {"entity_id": "h2", "name": "Holder 2"},
            {"entity_id": "crown", "name": "Unique Artifact", "tags": ["unique"], "attrs": {"unique": True}},
        ],
        "edges": [
            {"edge_id": "o1", "projection": "ownership", "source_id": "h1", "target_id": "crown", "valid_from": 0.0, "valid_to": 5.0},
            {"edge_id": "o2", "projection": "ownership", "source_id": "h2", "target_id": "crown", "valid_from": 1.0, "valid_to": 5.0},
        ],
        "capabilities": [],
    }
    diags, _, receipt = conservation.evaluate(snap, {"t": 2.0})
    assert len(diags) >= 1
    assert receipt.status == "counterexample"

    # Mark entity exempt
    snap_ex = {
        **snap,
        "entities": [
            snap["entities"][0],
            snap["entities"][1],
            {"entity_id": "crown", "name": "Unique Artifact", "tags": ["unique"], "attrs": {"unique": True, "conservation_exempt": True}},
        ],
    }
    diags_ex, _, receipt_ex = conservation.evaluate(snap_ex, {"t": 2.0})
    assert not [d for d in diags_ex if d.severity == "error"]
    assert receipt_ex.status == "verified"


# ======================================================================
# 3. Dual-Track PluginLoader, Trait Negotiation & 3 Layer 2 Mechanics
# ======================================================================


def test_dual_track_plugin_loader_security_and_trait_conflict_resolution(tmp_path) -> None:
    """PluginLoader rejects executable keys in declarative YAML/JSON, catches TraitConflictError, resolves via LawScopeBinding."""
    loader = PluginLoader()

    # Reject forbidden executable keys in declarative payload
    for bad_key in ("python_module", "exec", "eval", "entrypoint", "code"):
        with pytest.raises(PluginSecurityError):
            loader.load_declarative({"plugin_id": "malicious", bad_key: "os.system('echo hi')"})

    # Reject trusted Python load when trusted=False
    with pytest.raises(PluginSecurityError):
        loader.load_trusted_python("world_sandbox.plugins.mechanics.dynamic_law_field", trusted=False)

    # Mount conflicting plugins on overlapping scope WITHOUT LawScopeBinding -> TraitConflictError
    p_a = PluginBundle(
        plugin_id="law_strict",
        traits={"co_occupancy_mode": "strict_exclusive", "exclusive_group": "space_law"},
        scope_refs=["dom_1"],
    )
    p_b = PluginBundle(
        plugin_id="law_blend",
        traits={"co_occupancy_mode": "interpenetrating", "exclusive_group": "space_law"},
        scope_refs=["dom_1"],
    )
    loader.mount_plugin(p_a)
    with pytest.raises(TraitConflictError):
        loader.mount_plugin(p_b)

    # Resolve conflict with explicit LawScopeBinding priorities
    law_bindings = [
        {"law_binding_id": "lb_a", "rule_profile_id": "law_strict", "scope_ref": "dom_1", "priority": 100, "active": True},
        {"law_binding_id": "lb_b", "rule_profile_id": "law_blend", "scope_ref": "dom_1", "priority": 200, "active": True},
    ]
    mounted = loader.mount_plugin(p_b, law_bindings=law_bindings)
    assert mounted["status"] == "active"
    assert "law_blend" in loader.active_plugin_ids()


def test_all_builtin_and_layer2_mechanics_plugins_mount_and_evaluate() -> None:
    """Verify all 5 builtin + all 3 Layer 2 mechanics plugins mount cleanly and evaluate real scenarios."""
    assert len(BUILTIN_PLUGIN_IDS) == 5
    assert len(MECHANICS_PLUGIN_IDS) == 3

    loader = PluginLoader()
    for bundle in get_builtin_plugins() + get_mechanics_plugins():
        res = loader.mount_plugin(bundle)
        assert res["status"] == "active"

    # 1. dynamic_law_field: backlash detection when field exceeds backlash_threshold
    snap_field = {
        "entities": [{"entity_id": "zone_1", "name": "Zone 1"}],
        "capabilities": [
            {
                "capability_id": "rf_1",
                "entity_id": "zone_1",
                "capability_type": "ResourceField",
                "scope_ref": "zone_1",
                "config": {
                    "name": "stability",
                    "value": 9.5,
                    "threshold": 5.0,
                    "activates_profile": "high_coherence",
                    "backlash_threshold": 8.0,
                },
            }
        ],
        "law_bindings": [],
    }
    d_dlf, p_dlf, r_dlf = dynamic_law_field.evaluate(snap_field, {"t": 1.0})
    assert len(d_dlf) >= 1 or len(p_dlf) >= 1
    assert r_dlf.status in ("verified", "assumed_by_axiom", "counterexample", "approximate", "bounded")

    # 2. antimemetic_and_revision: detects claim propagation leak of redacted target to non-exempt recipient
    snap_anti = {
        "entities": [
            {"entity_id": "obs_a", "name": "Observer A", "observer_class": "mortal"},
            {"entity_id": "masked_x", "name": "Masked X"},
        ],
        "redactions": [
            {"mask_id": "rm_1", "target_ids": ["masked_x"], "mode": "full_redact", "observer_classes": ["mortal"]},
        ],
        "claims": [
            {
                "claim_id": "cl_leak",
                "subject_id": "masked_x",
                "predicate": "location",
                "value": "vault",
                "source_id": "obs_a",
                "received_at_by_observer": {"obs_a": 0.0},
            }
        ],
        "revisions": [{"revision_id": "rev_0"}, {"revision_id": "rev_1", "parent_revision_id": "rev_0"}],
        "scars": [{"scar_id": "sc_1", "observer_id": "obs_a", "from_revision_id": "rev_0", "target_ids": ["masked_x"], "summary": "Faint trace"}],
    }
    d_anti, _, _ = antimemetic_and_revision.evaluate(snap_anti, {"t": 1.0})
    assert len(d_anti) >= 1

    # 3. modal_and_braided_history: flags unobserved modal collapse AND allows braided paraconsistent coexistence
    snap_modal = {
        "entities": [{"entity_id": "box_1", "name": "Box 1"}],
        "states": [
            {"state_id": "ms_1", "entity_id": "box_1", "machine_id": "phase", "value": "superposed_mix", "modality": "superposed", "valid_from": 0.0, "valid_to": 2.0},
            {"state_id": "ms_2", "entity_id": "box_1", "machine_id": "phase", "value": "collapsed_val", "modality": "actual", "valid_from": 2.0},
        ],
        "read_events": [],
        "claims": [
            {"claim_id": "pc1", "subject_id": "box_1", "predicate": "history", "value": "branch_a", "source_id": "s", "modality": "paraconsistent_both"},
            {"claim_id": "pc2", "subject_id": "box_1", "predicate": "history", "value": "branch_b", "source_id": "s", "modality": "paraconsistent_both"},
        ],
        "branches": [
            {"branch_id": "main"},
            {"branch_id": "alt", "parent_branch_id": "main", "merge_target_branch_id": "main", "merge_policy": "braided_layers"},
        ],
    }
    d_mod, _, r_mod = modal_and_braided_history.evaluate(snap_modal, {"t": 3.0})
    assert len(d_mod) >= 1, "Expected diagnostic for unobserved collapse from superposed -> actual"
    assert r_mod.status in ("verified", "assumed_by_axiom", "counterexample", "approximate", "cyclic_fixedpoint", "coinductive_streaming")
    assert any("paraconsistent_braided_coexistence" in a for a in r_mod.assumptions)

    # Verify all 3 mechanics plugins expose Slot-5 brief adapters
    adapters = loader.get_brief_adapters()
    adapter_pids = {a["plugin_id"] for a in adapters}
    assert set(MECHANICS_PLUGIN_IDS).issubset(adapter_pids)


# ======================================================================
# 4. ASP Lexer Hardening, Edge Cases, Grounding Timeout & 5 Plugin Fixes
# ======================================================================


@pytest.mark.parametrize(
    "bypass_lp",
    [
        # Bypass 1: line comment hiding `%*` to swallow subsequent #script
        '% innocent line comment with %*\n#script (python)\ndef f(): return 1\n#end.\n% *%\n',
        # Bypass 2: string literal hiding `%*` to swallow subsequent #script
        'a("%*").\n#script (python)\ndef f(): return 1\n#end.\n% *%\n',
        # Bypass 3: string literal hiding `%` to swallow rest of line
        'a("%"). #script (python)\ndef f(): return 1\n#end.\n',
        # Bypass 4: escaped quote inside string followed by @-call
        'a("escaped \\"%*\\" quote"). p(X) :- q(@evil(X)).\n',
        # Bypass 5: nested block comment closed before forbidden #include
        '%* outer %* inner *% still outer *% #include "secret.lp".\n',
    ],
)
def test_clingo_static_guard_blocks_comment_and_string_smuggling_bypasses(bypass_lp: str) -> None:
    """Single-pass Clingo-aligned lexer must block all comment/string smuggling bypasses."""
    violations = validate_asp_rules_static(bypass_lp)
    assert violations, f"Expected static guard to reject bypass: {bypass_lp!r}"
    models, receipt = run_asp_program("", bypass_lp)
    assert models == []
    assert receipt.status == "unsupported"
    assert receipt.details.get("reason") == "static_asp_guard_rejected"


def test_clingo_static_guard_allows_safe_string_facts_and_nested_comments() -> None:
    """Fact strings containing %, @, #include, #script, python, lua must NOT be falsely rejected."""
    safe_facts = (
        'metric("50%").\n'
        'contact("alice@example.com").\n'
        'doc("#include").\n'
        'snippet("#script").\n'
        'label("python and lua").\n'
        'escaped("quote \\" 50% @ #include").\n'
        '%* outer %* #script (python) *% still inside outer comment *%\n'
        'ok(1).\n'
    )
    assert validate_asp_rules_static(safe_facts) == []
    models, receipt = run_asp_program(safe_facts, "#show ok/1.\n", max_models=1)
    assert receipt.status == "verified"
    assert models == [["ok(1)"]]


def test_parse_asp_diagnostics_preserves_distinct_4_tuples_and_unquotes_newlines() -> None:
    """dedup_key must include all args (including args[3]) and _unquote_asp_term must restore \n."""
    models = [[
        'violation("UNIQUE_ITEM_DUAL_HOLD","crown","h1","h2")',
        'violation("UNIQUE_ITEM_DUAL_HOLD","crown","h1","h3")',
        'violation("UNIQUE_ITEM_DUAL_HOLD","crown","h2","h3")',
        'violation("UNIQUE_ITEM_DUAL_HOLD","crown","h1","h2")',  # exact duplicate
        'violation("UNDECLARED_STATE_VALUE","p1","vitality","bogus_a")',
        'violation("UNDECLARED_STATE_VALUE","p1","vitality","bogus_b")',
    ]]
    diags = parse_asp_diagnostics(models, rule_id="test_4tuple")
    assert len(diags) == 5
    dual_msgs = [d.message for d in diags if d.code == "UNIQUE_ITEM_DUAL_HOLD"]
    assert len(dual_msgs) == 3
    assert any("h1, h2" in m for m in dual_msgs)
    assert any("h1, h3" in m for m in dual_msgs)
    assert any("h2, h3" in m for m in dual_msgs)

    state_msgs = [d.message for d in diags if d.code == "UNDECLARED_STATE_VALUE"]
    assert len(state_msgs) == 2

    # Round-trip newline and literal backslash-n unquoting
    assert _unquote_asp_term(asp_quote("line1\nline2")) == "line1\nline2"
    assert _unquote_asp_term(asp_quote(r"line1\nline2")) == r"line1\nline2"
    assert _unquote_asp_term(asp_quote('say "hi"')) == 'say "hi"'


def test_asp_int_and_asp_fact_handle_nan_and_infinity_safely() -> None:
    """asp_int and asp_fact must intercept NaN/Infinity without raising OverflowError/ValueError."""
    for bad in (float("nan"), float("inf"), float("-inf")):
        assert asp_int(bad) == 0
        assert asp_int(bad, scale=1000) == 0
        assert asp_fact("metric", "e1", bad) == 'metric("e1", 0).'
    assert asp_int(1e308, scale=1000) == 0
    assert asp_fact("metric", "e1", 1e308) == 'metric("e1", 0).'


def test_run_asp_program_timeout_covers_grounding_phase() -> None:
    """Timeout timer started before ctl.ground() must fire during slow grounding and abort before solve."""
    heavy_grounding = (
        "d(1..55).\n"
        "p(A,B,C) :- d(A), d(B), d(C).\n"
        "#show d/1.\n"
    )
    models, receipt = run_asp_program("", heavy_grounding, max_models=1, timeout_ms=10)
    assert receipt.status == "budget_exceeded"
    assert receipt.details.get("timed_out") is True
    assert receipt.details.get("reason") == "asp_grounding_timeout"
    assert models == []


def test_identity_policies_shared_mind_divergence_is_symmetric() -> None:
    """SHARED_MIND_DIVERGENCE must fire both when M1 denies & M2 believes and vice versa."""
    base_entities = [
        {"entity_id": "m_a", "name": "Member A", "attrs": {"shared_mind_group_id": "hive_1"}},
        {"entity_id": "m_b", "name": "Member B", "attrs": {"shared_mind_group_id": "hive_1"}},
    ]
    # M1 < M2 with (denies, believes)
    snap_rev = {
        "entities": base_entities,
        "stances": [
            {"stance_id": "s1", "observer_id": "m_a", "target_id": "claim_1", "stance": "denies"},
            {"stance_id": "s2", "observer_id": "m_b", "target_id": "claim_1", "stance": "believes"},
        ],
    }
    diags_rev, _, _ = identity_policies.evaluate(snap_rev, {})
    assert any(d.code == "SHARED_MIND_DIVERGENCE" for d in diags_rev)

    # M1 < M2 with (believes, denies)
    snap_fwd = {
        "entities": base_entities,
        "stances": [
            {"stance_id": "s1", "observer_id": "m_a", "target_id": "claim_1", "stance": "believes"},
            {"stance_id": "s2", "observer_id": "m_b", "target_id": "claim_1", "stance": "denies"},
        ],
    }
    diags_fwd, _, _ = identity_policies.evaluate(snap_fwd, {})
    assert any(d.code == "SHARED_MIND_DIVERGENCE" for d in diags_fwd)


def test_state_machines_allows_movement_after_recovery_from_open_ended_blocking_state() -> None:
    """Moving after recovering to alive from an open-ended blocking state must NOT false-positive."""
    reg = {
        "state_machines": {
            "vitality": {
                "states": ["alive", "unconscious"],
                "transitions": {"alive": ["unconscious"], "unconscious": ["alive"]},
                "blocking_states": ["unconscious"],
            }
        }
    }
    snap_recovered = {
        "registries": reg,
        "entities": [{"entity_id": "p1", "name": "Person 1"}],
        "states": [
            {"state_id": "s1", "entity_id": "p1", "machine_id": "vitality", "value": "unconscious", "valid_from": 1.0},
            {"state_id": "s2", "entity_id": "p1", "machine_id": "vitality", "value": "alive", "valid_from": 3.0},
        ],
        "spatial_anchors": [
            {"anchor_id": "a1", "entity_id": "p1", "container_id": "r1", "valid_from": 0.0, "valid_to": 5.0},
            {"anchor_id": "a2", "entity_id": "p1", "container_id": "r2", "valid_from": 5.0},
        ],
    }
    diags_ok, _, receipt_ok = state_machines.evaluate(snap_recovered, {})
    assert not diags_ok
    assert receipt_ok.status == "verified"

    # Moving at t=2.0 while STILL unconscious must still be flagged
    snap_still_blocked = {
        **snap_recovered,
        "spatial_anchors": [
            {"anchor_id": "a1", "entity_id": "p1", "container_id": "r1", "valid_from": 0.0, "valid_to": 2.0},
            {"anchor_id": "a2", "entity_id": "p1", "container_id": "r2", "valid_from": 2.0},
        ],
    }
    diags_bad, _, receipt_bad = state_machines.evaluate(snap_still_blocked, {})
    assert any(d.code == "BLOCKING_STATE_ACTION" for d in diags_bad)
    assert receipt_bad.status == "counterexample"


def test_spatial_continuity_sealed_containment_does_not_create_open_parent() -> None:
    """Sealed/blocked containment edges must NOT emit same_open_parent or allow free exit."""
    base_entities = [
        {"entity_id": "hall", "name": "Hall"},
        {"entity_id": "vault", "name": "Vault"},
        {"entity_id": "agent", "name": "Agent"},
    ]
    anchors = [
        {"anchor_id": "a1", "entity_id": "agent", "container_id": "vault", "valid_from": 0.0, "valid_to": 2.0},
        {"anchor_id": "a2", "entity_id": "agent", "container_id": "hall", "valid_from": 2.0, "valid_to": 5.0},
    ]
    snap_sealed = {
        "entities": base_entities,
        "edges": [
            {"edge_id": "e1", "projection": "containment", "source_id": "hall", "target_id": "vault", "status": "sealed"},
        ],
        "spatial_anchors": anchors,
        "capabilities": [],
    }
    diags_sealed, _, receipt_sealed = spatial_continuity.evaluate(snap_sealed, {})
    assert any(d.severity == "error" for d in diags_sealed)
    assert receipt_sealed.status == "counterexample"

    snap_open = {
        "entities": base_entities,
        "edges": [
            {"edge_id": "e1", "projection": "containment", "source_id": "hall", "target_id": "vault", "status": "open"},
        ],
        "spatial_anchors": anchors,
        "capabilities": [],
    }
    diags_open, _, receipt_open = spatial_continuity.evaluate(snap_open, {})
    assert not [d for d in diags_open if d.severity == "error"]
    assert receipt_open.status == "verified"


def test_conservation_filters_unique_item_anchors_by_query_time() -> None:
    """Historical overlapping spatial_anchors must NOT false-positive at a later query time t."""
    snap = {
        "entities": [
            {"entity_id": "c1", "name": "Chest 1"},
            {"entity_id": "c2", "name": "Chest 2"},
            {"entity_id": "c3", "name": "Chest 3"},
            {"entity_id": "relic", "name": "Relic", "tags": ["unique"], "attrs": {"unique": True}},
        ],
        "spatial_anchors": [
            {"anchor_id": "a1", "entity_id": "relic", "container_id": "c1", "valid_from": 0.0, "valid_to": 4.0},
            {"anchor_id": "a2", "entity_id": "relic", "container_id": "c2", "valid_from": 1.0, "valid_to": 4.0},
            {"anchor_id": "a3", "entity_id": "relic", "container_id": "c3", "valid_from": 5.0, "valid_to": 15.0},
        ],
        "edges": [],
        "capabilities": [],
    }
    # At t=2.0, historical overlap IS active -> violation
    diags_past, _, receipt_past = conservation.evaluate(snap, {"t": 2.0})
    assert any(d.severity == "error" for d in diags_past)
    assert receipt_past.status == "counterexample"

    # At t=10.0, only c3 is active -> verified
    diags_future, _, receipt_future = conservation.evaluate(snap, {"t": 10.0})
    assert not [d for d in diags_future if d.severity == "error"]
    assert receipt_future.status == "verified"


def test_epistemic_hygiene_negation_only_mask_allows_denies_stance() -> None:
    """Under mask.mode == 'negation_only', `denies` stance is allowed while `believes` is flagged."""
    snap_denies = {
        "entities": [
            {"entity_id": "obs_1", "name": "Observer 1", "observer_class": "mortal"},
            {"entity_id": "secret_1", "name": "Secret"},
        ],
        "redactions": [
            {"mask_id": "m1", "target_ids": ["secret_1"], "mode": "negation_only", "observer_classes": ["mortal"]},
        ],
        "claims": [],
        "stances": [
            {"stance_id": "st_deny", "observer_id": "obs_1", "target_id": "secret_1", "stance": "denies", "at_time": 1.0},
        ],
    }
    diags_deny, _, receipt_deny = epistemic_hygiene.evaluate(snap_denies, {"t": 1.0})
    assert not any(d.code == "REDACTION_MASK_BREACH" for d in diags_deny)
    assert receipt_deny.status == "verified"

    snap_believes = {
        **snap_denies,
        "stances": [
            {"stance_id": "st_bel", "observer_id": "obs_1", "target_id": "secret_1", "stance": "believes", "at_time": 1.0},
        ],
    }
    diags_bel, _, receipt_bel = epistemic_hygiene.evaluate(snap_believes, {"t": 1.0})
    assert any(d.code == "REDACTION_MASK_BREACH" for d in diags_bel)
    assert receipt_bel.status == "counterexample"
