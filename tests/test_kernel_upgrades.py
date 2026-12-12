"""Zone A kernel upgrade tests: tombstones, persistent ASP, event/state intervals,
auto-synced geospatial backdrop sites, and unified provenance queries.
"""

from __future__ import annotations

from pathlib import Path

from world_sandbox.api.sdk import WorldSandboxSDK
from world_sandbox.plugins.asp_runner import HAS_CLINGO, snapshot_to_asp_facts


def test_retire_anchor_and_record_tombstone(tmp_path: Path) -> None:
    db = tmp_path / "tombstone.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_tomb", title="Tombstone Test")
        sdk.commit(
            "sb_tomb",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "a1", "name": "Actor One", "entity_type": "character"}},
                {"command_type": "upsert_entity", "payload": {"entity_id": "loc1", "name": "Site One", "entity_type": "facility"}},
                {"command_type": "set_anchor", "payload": {"anchor_id": "anc_old", "entity_id": "a1", "container_id": "loc1", "valid_from": 0.0, "valid_to": 5.0}},
            ],
        )
        assert len(sdk.get_snapshot("sb_tomb")["spatial_anchors"]) == 1

        # Retire anchor via CommandBus alias
        r = sdk.commit("sb_tomb", [{"command_type": "retire_anchor", "payload": {"anchor_id": "anc_old", "reason": "superseded"}}])
        assert r["committed"] is True
        assert sdk.get_snapshot("sb_tomb")["spatial_anchors"] == []

        # Retire entity via SDK helper
        r2 = sdk.retire_record("sb_tomb", "entities", "loc1", reason="removed")
        assert r2["committed"] is True
        ids = [e["entity_id"] for e in sdk.get_snapshot("sb_tomb")["entities"]]
        assert "loc1" not in ids and "a1" in ids


def test_auto_sync_geo_sites_in_manifold(tmp_path: Path) -> None:
    db = tmp_path / "geosync.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_geo", title="Geo Sync Test")
        sdk.commit(
            "sb_geo",
            [
                {
                    "command_type": "add_manifold",
                    "payload": {
                        "manifold_id": "mf_planet",
                        "label": "Planet Surface",
                        "backdrop_spec": {
                            "provider_id": "cesium_earth",
                            "params": {"sites": "auto", "auto_sync_geo_sites": True},
                        },
                    },
                },
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": "site_alpha",
                        "name": "Alpha Base",
                        "entity_type": "facility",
                        "attrs": {"geo": {"lat": 12.34, "lon": 56.78, "alt_m": 100}},
                    },
                },
            ],
        )
        snap = sdk.get_snapshot("sb_geo")
        sites = snap["manifolds"][0]["backdrop_spec"]["params"]["sites"]
        assert len(sites) == 1 and sites[0]["entity_id"] == "site_alpha"

        # Add a second site and retire the first -> auto-synced without touching manifold!
        sdk.commit(
            "sb_geo",
            [
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": "site_beta",
                        "name": "Beta Port",
                        "entity_type": "city",
                        "attrs": {"geo": {"lat": -20.5, "lon": 140.2, "alt_m": 15}},
                    },
                },
                {"command_type": "retire_record", "payload": {"kind": "entities", "record_id": "site_alpha"}},
            ],
        )
        snap2 = sdk.get_snapshot("sb_geo")
        sites2 = snap2["manifolds"][0]["backdrop_spec"]["params"]["sites"]
        assert [s["entity_id"] for s in sites2] == ["site_beta"]


def test_persistent_declarative_asp_events_and_intervals(tmp_path: Path) -> None:
    if not HAS_CLINGO:
        return
    db = tmp_path / "asp_persist.db"
    rules = """
    violation(dead_actor_in_event, E, Ev, DTime) :-
        entity(E, "character", _),
        entity_state_interval(E, "vital_status", "dead", DTime, _),
        event_participant(Ev, E),
        event_span(Ev, _, _, T1),
        T1 > DTime.
    #show violation/4.
    """
    with WorldSandboxSDK(db_path=str(db)) as sdk1:
        sdk1.create_sandbox("sb_asp", title="ASP Persist Test")
        sdk1.commit(
            "sb_asp",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "c1", "name": "Hero", "entity_type": "character"}},
                {"command_type": "upsert_entity", "payload": {"entity_id": "l1", "name": "Hall", "entity_type": "facility"}},
                {"command_type": "set_state", "payload": {"state_id": "st_dead", "entity_id": "c1", "machine_id": "vital_status", "value": "dead", "valid_from": 2.0, "valid_to": 10.0}},
            ],
        )
        facts_lp = snapshot_to_asp_facts(sdk1.get_snapshot("sb_asp"), t=None)
        assert 'entity_state_interval("c1", "vital_status", "dead", 2000, 10000).' in facts_lp

        mres = sdk1.mount_plugin("sb_asp", {"plugin_id": "dead_guard", "title": "Dead Guard", "asp_rules": [rules]})
        assert mres["committed"] is True

    # Reopen brand-new SDK instance to prove declarative ASP rules persist across restarts
    with WorldSandboxSDK(db_path=str(db)) as sdk2:
        bad = sdk2.rehearse(
            "sb_asp",
            [
                {
                    "command_type": "add_event",
                    "payload": {
                        "event_id": "ev_postmortem",
                        "label": "Postmortem Meeting",
                        "scope_entity_id": "l1",
                        "participant_ids": ["c1"],
                        "occurred_at": 4.0,
                        "occurred_end": 5.0,
                    },
                }
            ],
            t=4.5,
        )
        err_codes = [d.get("code") for d in (bad.get("diagnostics") or []) if d.get("severity") == "error"]
        assert "dead_actor_in_event" in err_codes


def test_unified_provenance_query(tmp_path: Path) -> None:
    db = tmp_path / "prov.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_prov", title="Provenance Test")
        sdk.commit(
            "sb_prov",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "e1", "name": "Relay", "entity_type": "facility", "attrs": {"source_ref": "Vol1 L10-L20"}}},
                {"command_type": "add_event", "payload": {"event_id": "ev1", "label": "Activation", "occurred_at": 1.0, "metadata": {"source_ref": "Vol1 L25"}}},
                {"command_type": "add_claim", "payload": {"claim_id": "cl1", "subject_id": "e1", "predicate": "status", "value": "online", "metadata": {"source_ref": "Vol2 L88"}}},
            ],
        )
        all_prov = sdk.query_provenance("sb_prov")
        assert len(all_prov) == 3
        vol1 = sdk.query_provenance("sb_prov", "Vol1")
        assert {item["record_id"] for item in vol1} == {"e1", "ev1"}


def test_evaluator_strips_chapter_prose_without_mutating_snapshot(tmp_path: Path) -> None:
    from world_sandbox.runtime.evaluator_pipeline import EvaluatorPipeline

    db = tmp_path / "prose_strip.db"
    big_text = "x" * 200_000
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_prose", title="Prose Strip Test")
        sdk.commit(
            "sb_prose",
            [
                {
                    "command_type": "upsert_chapter",
                    "payload": {
                        "chapter_id": "ch_01",
                        "title": "Chapter One",
                        "order_index": 1,
                        "content": big_text,
                    },
                }
            ],
        )
        snap = sdk.get_snapshot("sb_prose")
        assert len(snap["chapters"][0]["content"]) == 200_000

        seen_chapters: list[dict] = []

        def spy_eval(eval_snap: dict, _ctx: dict) -> dict:
            seen_chapters.extend(eval_snap.get("chapters") or [])
            return {"diagnostics": [], "proposals": []}

        pipe = EvaluatorPipeline()
        pipe.register_evaluator("spy_prose", spy_eval, always_on=True)
        pipe.evaluate(snap)

        assert len(seen_chapters) == 1
        assert "content" not in seen_chapters[0]
        assert seen_chapters[0]["content_length"] == 200_000
        assert seen_chapters[0]["title"] == "Chapter One"
        # Caller snapshot must remain completely untouched
        assert len(snap["chapters"][0]["content"]) == 200_000


def test_dangling_reference_warning_on_retired_entity(tmp_path: Path) -> None:
    db = tmp_path / "dangling.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_dang", title="Dangling Reference Test")
        sdk.commit(
            "sb_dang",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "a1", "name": "Scout", "entity_type": "character"}},
                {"command_type": "upsert_entity", "payload": {"entity_id": "loc1", "name": "Outpost", "entity_type": "facility"}},
                {"command_type": "set_anchor", "payload": {"anchor_id": "anc1", "entity_id": "a1", "container_id": "loc1", "valid_from": 0.0, "valid_to": 10.0}},
                {"command_type": "add_edge", "payload": {"edge_id": "ed1", "projection": "assigned_to", "source_id": "a1", "target_id": "loc1"}},
                {"command_type": "add_event", "payload": {"event_id": "ev1", "label": "Patrol", "scope_entity_id": "loc1", "participant_ids": ["a1"], "occurred_at": 1.0}},
                {"command_type": "add_claim", "payload": {"claim_id": "cl1", "subject_id": "loc1", "predicate": "status", "value": "secure", "source_id": "a1"}},
            ],
        )
        clean = sdk.rehearse("sb_dang", [], t=1.0)
        assert not [d for d in clean["diagnostics"] if d.get("code") == "dangling_reference"]

        # Retire loc1 without retiring downstream references
        ret = sdk.retire_record("sb_dang", "entities", "loc1", reason="demolished")
        assert ret["committed"] is True

        check = sdk.rehearse("sb_dang", [], t=1.0)
        dangling = [d for d in check["diagnostics"] if d.get("code") == "dangling_reference"]
        assert len(dangling) == 4
        assert all(d.get("severity") == "warning" for d in dangling)
        msgs = " ".join(d.get("message", "") for d in dangling)
        assert "anc1" in msgs and "ed1" in msgs and "ev1" in msgs and "cl1" in msgs


def test_asp_claim_meta_edge_interval_and_geo_pos(tmp_path: Path) -> None:
    db = tmp_path / "asp_ext.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_asp_ext", title="ASP Extended Predicates Test")
        sdk.commit(
            "sb_asp_ext",
            [
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": "site1",
                        "name": "Station One",
                        "entity_type": "facility",
                        "attrs": {"geo": {"lat": 31.234, "lon": 121.473, "alt_m": 12}},
                    },
                },
                {"command_type": "upsert_entity", "payload": {"entity_id": "u1", "name": "Witness", "entity_type": "character"}},
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": "e_link",
                        "projection": "allied",
                        "source_id": "u1",
                        "target_id": "site1",
                        "valid_from": 1.0,
                        "valid_to": 5.0,
                    },
                },
                {
                    "command_type": "add_claim",
                    "payload": {
                        "claim_id": "c_true",
                        "subject_id": "site1",
                        "predicate": "power_state",
                        "value": "online",
                        "truth_value": "true",
                        "source_id": "u1",
                        "valid_from": 2.0,
                        "valid_to": 4.0,
                    },
                },
            ],
        )
        facts = snapshot_to_asp_facts(sdk.get_snapshot("sb_asp_ext"), t=None)
        assert 'geo_pos("site1", 31234, 121473, 12).' in facts
        assert 'relation_edge_interval("e_link", "allied", "u1", "site1", 1000, 5000).' in facts
        assert 'claim_meta("c_true", "u1", 2000, 4000).' in facts

        if HAS_CLINGO:
            rules = """
            violation(source_self_contradiction, Src, Subj, Pred) :-
                claim(C1, Subj, Pred, V1, "true"),
                claim(C2, Subj, Pred, V2, "true"),
                C1 < C2, V1 != V2,
                claim_meta(C1, Src, F1, T1),
                claim_meta(C2, Src, F2, T2),
                Src != "",
                F1 < T2, F2 < T1.
            #show violation/4.
            """
            mres = sdk.mount_plugin("sb_asp_ext", {"plugin_id": "claim_guard", "title": "Claim Guard", "asp_rules": [rules]})
            assert mres["committed"] is True
            res = sdk.rehearse(
                "sb_asp_ext",
                [
                    {
                        "command_type": "add_claim",
                        "payload": {
                            "claim_id": "c_false",
                            "subject_id": "site1",
                            "predicate": "power_state",
                            "value": "offline",
                            "truth_value": "true",
                            "source_id": "u1",
                            "valid_from": 3.0,
                            "valid_to": 6.0,
                        },
                    }
                ],
                t=3.5,
            )
            codes = [d.get("code") for d in res["diagnostics"] if d.get("severity") == "error"]
            assert "source_self_contradiction" in codes


def test_discrete_atomic_and_partial_order_pool() -> None:
    from world_sandbox.kernel.temporal import evaluate_domain_temporal_state, evaluate_partial_order

    res = evaluate_domain_temporal_state(
        {"domain_id": "d_atom", "regime": "discrete_atomic", "coupling_rule": {"atom_step": 0.5}},
        world_time=2.7,
    )
    assert res["effective_regime"] == "discrete_atomic"
    assert res["discrete_step"] == 5
    assert res["atomic_recreation"] is True

    po = evaluate_partial_order(
        events=[{"event_id": "e1"}, {"event_id": "e2"}, {"event_id": "e3"}, {"event_id": "e4"}],
        order_edges=[
            {"from_id": "e1", "to_id": "e2", "relation": "before"},
            {"from_id": "e2", "to_id": "e3", "relation": "before"},
        ],
        query_pairs=[("e1", "e3"), ("e3", "e1"), ("e1", "e4")],
    )
    assert po["has_cycle"] is False
    assert po["relations"]["e1::e3"] == "before"
    assert po["relations"]["e3::e1"] == "after"
    assert po["relations"]["e1::e4"] == "incomparable"

    po_cyc = evaluate_partial_order(
        events=[{"event_id": "a"}, {"event_id": "b"}],
        order_edges=[
            {"from_id": "a", "to_id": "b", "relation": "before"},
            {"from_id": "b", "to_id": "a", "relation": "before"},
        ],
    )
    assert po_cyc["has_cycle"] is True
    assert po_cyc["receipt"]["status"] == "counterexample"


def test_asp_high_order_primitives_compilation(tmp_path: Path) -> None:
    db = tmp_path / "asp_ho.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_ho", title="ASP High Order Test")
        sdk.commit(
            "sb_ho",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "x1", "name": "Node X", "entity_type": "actor", "plane_id": "memory"}},
                {"command_type": "upsert_entity", "payload": {"entity_id": "r1", "name": "Room R", "entity_type": "space"}},
                {"command_type": "set_anchor", "payload": {"anchor_id": "a1", "entity_id": "x1", "container_id": "r1", "stratum": -2, "precision_mode": "coarse", "plane_id": "memory"}},
                {"command_type": "add_edge", "payload": {"edge_id": "ed1", "projection": "causal", "source_id": "x1", "target_id": "r1", "cause_role": "efficient", "explanatory_role": "emanation"}},
                {"command_type": "add_claim", "payload": {"claim_id": "c1", "subject_id": "x1", "predicate": "state", "value": "awake", "modality": "potential", "plane_id": "memory"}},
                {"command_type": "add_event", "payload": {"event_id": "ev1", "label": "Shift", "scope_entity_id": "r1", "occurred_at": 1.0, "modality": "superposed", "proper_time": 3.5}},
                {"command_type": "set_temporal_regime", "payload": {"domain_id": "default", "regime": "discrete_atomic", "time_dilation_rate": 2.0}},
                {"command_type": "add_stance", "payload": {"stance_id": "st1", "observer_id": "x1", "target_id": "c1", "stance": "suspend"}},
                {"command_type": "add_redaction", "payload": {"mask_id": "rm1", "target_id": "x1", "mask_mode": "negation_only"}},
                {"command_type": "add_scar", "payload": {"scar_id": "sc1", "observer_id": "x1", "from_revision_id": "rev_0", "subject_id": "ev1"}},
                {"command_type": "add_morphism", "payload": {"morphism_id": "mp1", "source_id": "r1", "target_id": "x1", "kind": "perceptual_compression", "fidelity": "lossy"}},
                {"command_type": "add_lineage", "payload": {"lineage_id": "ln1", "relation_kind": "split_from", "source_id": "x1", "target_id": "r1"}},
            ],
        )
        facts = snapshot_to_asp_facts(sdk.get_snapshot("sb_ho"), t=None)
        for expected in (
            'entity_plane("x1", "memory").',
            'anchor_meta("a1", "x1", "r1", -2, "coarse", "memory").',
            'edge_meta("ed1", "efficient", "emanation", "objective", "actual").',
            'claim_modality("c1", "potential", "memory").',
            'event_meta("ev1", "objective", "superposed", 3500).',
            'temporal_regime("default", "discrete_atomic", 2000).',
            'epistemic_stance("st1", "x1", "c1", "suspend").',
            'redaction_mask("rm1", "x1", "negation_only").',
            'residual_scar("sc1", "x1", "rev_0", "ev1").',
            'morphism_fact("mp1", "r1", "x1", "perceptual_compression", "lossy").',
            'lineage_fact("ln1", "split_from", "x1", "r1").',
        ):
            assert expected in facts, f"Missing ASP fact: {expected}"


def test_declarative_rules_hard_invariant_and_supersedes(tmp_path: Path) -> None:
    import pytest
    from world_sandbox.runtime.evaluator_pipeline import EvaluatorPipeline
    from world_sandbox.runtime.plugin_loader import PluginError, PluginLoader

    db = tmp_path / "decl_rules.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_decl", title="Declarative Rules Test")
        sdk.commit(
            "sb_decl",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "s1", "name": "Root1", "ontological_mode": "sole_substance", "attrs": {"aspect": "ext", "temp": 10}}},
                {"command_type": "upsert_entity", "payload": {"entity_id": "s2", "name": "Root2", "ontological_mode": "sole_substance", "attrs": {"aspect": "thought"}}},
                {"command_type": "add_edge", "payload": {"edge_id": "e1", "projection": "causal", "source_id": "s1", "target_id": "s2", "cause_role": "efficient"}},
            ],
        )
        snap = sdk.get_snapshot("sb_decl")
        pipe = EvaluatorPipeline()
        pipe.register_evaluator(
            "sole_cap",
            {"rule_id": "sole_cap", "type": "cardinality_limit", "ontological_mode": "sole_substance", "max_count": 1, "code": "SOLE_LIMIT", "policy_class": "hard_invariant"},
            always_on=True,
        )
        pipe.register_evaluator(
            "no_cross_causal",
            {"rule_id": "no_cross_causal", "type": "forbid_edge", "cause_role": "efficient", "forbid_cross_attr": "aspect", "code": "CROSS_ASPECT_CAUSE"},
            always_on=True,
        )
        pipe.register_evaluator(
            "no_temp_attr",
            {"rule_id": "no_temp_attr", "type": "require_attr_invariant", "ontological_mode": "sole_substance", "forbidden_attrs": ["temp"], "code": "FORBIDDEN_ATTR"},
            always_on=True,
        )
        diags, _, receipt = pipe.evaluate(
            snap,
            exemption_proofs=[
                {"proof_id": "p_try_hard", "code": "SOLE_LIMIT"},
                {"proof_id": "p_ok_soft", "code": "CROSS_ASPECT_CAUSE"},
            ],
        )
        by_code = {d.code: d for d in diags}
        assert "SOLE_LIMIT" in by_code and by_code["SOLE_LIMIT"].exempted is False
        assert "CROSS_ASPECT_CAUSE" in by_code and by_code["CROSS_ASPECT_CAUSE"].exempted is True
        assert "FORBIDDEN_ATTR" in by_code
        assert any("exemption_denied_hard_invariant:SOLE_LIMIT" in a for a in receipt.assumptions)

    # PluginLoader supersedes & duplicate rule_id & hard_invariant protection
    loader = PluginLoader()
    loader.mount_plugin(
        {
            "plugin_id": "p_base",
            "rule_evaluators": {
                "r_hard": {"rule_id": "r_hard", "type": "forbid_state", "policy_class": "hard_invariant"},
                "r_soft": {"rule_id": "r_soft", "type": "forbid_state", "policy_class": "exemptible_default"},
            },
        },
        sandbox_id="sb_pl",
    )
    # Duplicate rule_id without supersedes -> blocked
    with pytest.raises(PluginError, match="Duplicate rule_id"):
        loader.mount_plugin(
            {"plugin_id": "p_dup", "rule_evaluators": {"r_soft": {"rule_id": "r_soft", "type": "forbid_state"}}},
            sandbox_id="sb_pl",
        )
    # Attempting to supersede hard_invariant -> blocked
    with pytest.raises(PluginError, match="hard_invariant"):
        loader.mount_plugin(
            {"plugin_id": "p_bad_sup", "rule_evaluators": {"r_override": {"rule_id": "r_override", "type": "forbid_state", "supersedes": ["r_hard"]}}},
            sandbox_id="sb_pl",
        )
    # Valid supersedes -> old r_soft removed from active evaluators
    loader.mount_plugin(
        {"plugin_id": "p_good_sup", "rule_evaluators": {"r_soft_v2": {"rule_id": "r_soft_v2", "type": "forbid_state", "supersedes": ["r_soft"]}}},
        sandbox_id="sb_pl",
    )
    active_evals = loader.get_rule_evaluators(sandbox_id="sb_pl")
    assert "r_soft_v2" in active_evals and "r_soft" not in active_evals and "r_hard" in active_evals


def test_observer_driven_backdrop_override(tmp_path: Path) -> None:
    from world_sandbox.packs.standard.projection.scene import project_scene

    db = tmp_path / "obs_bd.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox(
            "sb_bd",
            title="Observer Backdrop Test",
            metadata={"backdrop_spec": {"provider_id": "parametric_void", "params": {"mode": "cosmic_cylinder"}}},
        )
        sdk.commit(
            "sb_bd",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "obs_skeptic", "name": "Skeptic", "entity_type": "character", "observer_class": "skeptic"}},
                {
                    "command_type": "add_morphism",
                    "payload": {
                        "morphism_id": "m_clinic",
                        "source_id": "global",
                        "target_id": "obs_skeptic",
                        "kind": "backdrop_lens",
                        "fidelity": "lossy",
                        "payload": {"backdrop_override": {"provider_id": "interior_room", "params": {"mode": "calm_office"}}},
                    },
                },
            ],
        )
        snap = sdk.get_snapshot("sb_bd")
        omni_scene = project_scene(snap, observer_id="omniscient")
        assert omni_scene["backdrop_spec"]["provider_id"] == "parametric_void"

        obs_scene = project_scene(snap, observer_id="obs_skeptic")
        assert obs_scene["backdrop_spec"]["provider_id"] == "interior_room"
        assert obs_scene["backdrop_spec"]["params"]["mode"] == "calm_office"
        assert obs_scene["backdrop_spec"]["applied_observer_morphism_id"] == "m_clinic"


def test_narrative_arcs_scene_transitions_source_span_staging_vectors_and_cascade(tmp_path: Path) -> None:
    import pytest
    from world_sandbox.runtime.command_bus import CommandError
    from world_sandbox.runtime.evaluator_pipeline import EvaluatorPipeline

    db = tmp_path / "full_suite.db"
    with WorldSandboxSDK(db_path=str(db)) as sdk:
        sdk.create_sandbox("sb_full", title="Full Upgrade Suite")
        sdk.commit(
            "sb_full",
            [
                {"command_type": "upsert_chapter", "payload": {"chapter_id": "ch1", "title": "Ch1", "order_index": 1, "world_time": 10.0, "content": "Alpha met Beta at the harbor."}},
                {"command_type": "upsert_chapter", "payload": {"chapter_id": "ch2", "title": "Ch2", "order_index": 2, "world_time": 15.0, "content": "Later at the tower."}},
                {"command_type": "upsert_narrative_arc", "payload": {"arc_id": "arc_a", "label": "Main Arc", "chapter_ids": ["ch1"], "arc_role": "arc_terminus"}},
                {"command_type": "add_scene_transition", "payload": {"transition_id": "tr_12", "from_chapter_id": "ch1", "to_chapter_id": "ch2", "kind": "seamless_next"}},
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": "e_alpha",
                        "name": "Alpha",
                        "attrs": {"source_span": {"chapter_id": "ch1", "char_start": 0, "char_end": 5, "quote": "Alpha"}},
                    },
                },
            ],
        )
        snap = sdk.get_snapshot("sb_full")
        assert len(snap["narrative_arcs"]) == 1
        assert len(snap["scene_transitions"]) == 1

        # seamless_next continuity rule catches delta_t = 5.0 > 0
        pipe = EvaluatorPipeline()
        pipe.register_evaluator("tr_check", {"rule_id": "tr_check", "type": "scene_transition_continuity", "max_delta_t": 0.0}, always_on=True)
        diags, _, _ = pipe.evaluate(snap)
        assert any(d.code == "SEAMLESS_TRANSITION_GAP" for d in diags)

        # Invalid source_span quote is rejected by CommandBus
        with pytest.raises(CommandError, match="source_span quote mismatch"):
            sdk.commit(
                "sb_full",
                [
                    {
                        "command_type": "upsert_entity",
                        "payload": {
                            "entity_id": "e_bad",
                            "name": "Bad",
                            "attrs": {"source_span": {"chapter_id": "ch1", "char_start": 0, "char_end": 5, "quote": "Wrong"}},
                        },
                    }
                ],
            )

        # Staging queue approve/reject lifecycle
        stg = sdk.stage_commands(
            "sb_full",
            [
                {"command_type": "add_event", "payload": {"event_id": "ev_h", "label": "Illusion", "occurred_at": 10.0}},
                {"command_type": "set_state", "payload": {"state_id": "st_h", "entity_id": "e_alpha", "machine_id": "mood", "value": "shocked", "source_event_id": "ev_h"}},
            ],
            reason="low_confidence_extraction",
            confidence=0.45,
        )
        assert len(sdk.list_staging("sb_full", status="pending")) == 1
        assert len(sdk.get_snapshot("sb_full")["events"]) == 0
        appr = sdk.approve_staging("sb_full", stg["staging_id"])
        assert appr["commit_result"]["committed"] is True
        assert len(sdk.list_staging("sb_full", status="approved")) == 1

        # Cascade downgrade_to_plane moves both ev_h and linked state st_h off objective plane
        dg = sdk.commit(
            "sb_full",
            [
                {
                    "command_type": "downgrade_to_plane",
                    "payload": {
                        "event_id": "ev_h",
                        "target_plane_id": "hallucination",
                        "observer_id": "e_alpha",
                        "cascade_related": True,
                    },
                }
            ],
        )
        assert dg["committed"] is True
        snap2 = sdk.get_snapshot("sb_full")
        ev_h = [e for e in snap2["events"] if e["event_id"] == "ev_h"][0]
        st_h = [s for s in snap2["states"] if s["state_id"] == "st_h"][0]
        assert ev_h["plane_id"] == "hallucination" and ev_h["observer_id"] == "e_alpha"
        assert st_h["plane_id"] == "hallucination" and st_h["observer_id"] == "e_alpha"

        # Float16 vector store & symbol-filtered cosine search
        sdk.upsert_vector("sb_full", "entities", "e_alpha", [1.0, 0.0, 0.0])
        sdk.upsert_vector("sb_full", "entities", "e_other", [0.0, 1.0, 0.0])
        hits = sdk.search_vectors("sb_full", [0.9, 0.1, 0.0], kinds=["entities"], allowed_record_ids={"e_alpha", "e_other"}, top_k=2)
        assert hits[0]["record_id"] == "e_alpha" and hits[0]["score"] > 0.9


# ---------------------------------------------------------------------------
# End-to-End Integration Tests ("打通" 5 cross-layer wiring & persistence gaps)
# ---------------------------------------------------------------------------

def test_declarative_rule_evaluators_persist_across_restarts(tmp_path):
    """Declarative rule_evaluators persist in SQLite and remain enforced after SDK restart."""
    from world_sandbox.api.sdk import WorldSandboxSDK
    from world_sandbox.runtime.plugin_loader import PluginBundle

    db_file = tmp_path / "restart_rules.db"
    sdk1 = WorldSandboxSDK(db_path=str(db_file))
    sdk1.create_sandbox("sb_restart")
    sdk1.add_entity("sb_restart", "e_t1", "Target1", entity_type="unique_crown")

    bundle = PluginBundle.from_dict(
        {
            "plugin_id": "decl_card_plugin",
            "title": "Declarative Cardinality Plugin",
            "rule_evaluators": {
                "max_one_crown": {
                    "type": "cardinality_limit",
                    "entity_type": "unique_crown",
                    "max_count": 1,
                    "severity": "error",
                    "policy_class": "hard_invariant",
                    "code": "crown_cardinality_exceeded",
                    "message": "World cannot contain more than one unique_crown.",
                }
            },
        },
        track="declarative",
    )
    sdk1.mount_plugin("sb_restart", bundle)
    sdk1.add_law_binding(
        "sb_restart",
        "law_crown_limit",
        scope_ref="global",
        rule_profile_id="max_one_crown",
        priority=200,
    )
    sdk1.close()

    # Reopen brand-new SDK instance without re-mounting plugin in memory
    sdk2 = WorldSandboxSDK(db_path=str(db_file))
    try:
        r2 = sdk2.add_entity("sb_restart", "e_t2", "Target2", entity_type="unique_crown")
        assert r2["committed"] is False
        codes = [d.get("code") for d in r2.get("diagnostics", [])]
        assert "crown_cardinality_exceeded" in codes
    finally:
        sdk2.close()


def test_portable_export_import_preserves_staging_and_vectors():
    """Portable export/import round-trips staging_items and float16 fact_vectors losslessly."""
    from world_sandbox.api.sdk import WorldSandboxSDK

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_src")
        sdk.add_entity("sb_src", "ent_alpha", "Alpha", entity_type="character")
        sdk.add_entity("sb_src", "ent_beta", "Beta", entity_type="character")

        stg = sdk.stage_commands(
            "sb_src",
            [{"command_type": "add_entity", "payload": {"entity_id": "ent_staged", "name": "Staged"}}],
            reason="needs review",
            confidence=0.72,
        )
        sdk.upsert_vector("sb_src", "entity", "ent_alpha", [1.0, 0.0, 0.0, 0.0])
        sdk.upsert_vector("sb_src", "entity", "ent_beta", [0.0, 1.0, 0.0, 0.0])

        exported = sdk.export_sandbox("sb_src")
        assert len(exported.get("staging_items", [])) == 1
        assert len(exported.get("fact_vectors", [])) == 2

        imp = sdk.import_sandbox(exported, target_sandbox_id="sb_dst")
        assert imp["imported_staging_items"] == 1
        assert imp["imported_vectors"] == 2

        dst_staging = sdk.list_staging("sb_dst", status="pending")
        assert len(dst_staging) == 1
        assert dst_staging[0]["reason"] == "needs review"

        # Approve imported staging item into canonical facts
        appr = sdk.approve_staging("sb_dst", dst_staging[0]["staging_id"])
        assert appr["commit_result"]["committed"] is True

        # Vector search in imported sandbox works
        hits = sdk.search_vectors("sb_dst", [0.99, 0.01, 0.0, 0.0], top_k=1)
        assert len(hits) == 1
        assert hits[0]["record_id"] == "ent_alpha"
    finally:
        sdk.close()


def test_scene_and_brief_consume_arcs_transitions_observer_isolation_and_vectors():
    """Scene projection & writing brief expose arcs/transitions, isolate downgraded planes, and attach vector_hits."""
    from world_sandbox.api.sdk import WorldSandboxSDK

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_narr")
        sdk.add_entity("sb_narr", "alice", "Alice", entity_type="character")
        sdk.add_entity("sb_narr", "bob", "Bob", entity_type="character")
        sdk.add_event("sb_narr", "ev_obj", "Public Council", occurred_at=10.0, participant_ids=["alice", "bob"])
        sdk.add_event("sb_narr", "ev_hal", "Private Hallucination", occurred_at=11.0, participant_ids=["alice"])

        # Downgrade ev_hal to hallucination plane owned by alice
        dg = sdk.downgrade_to_plane(
            "sb_narr",
            "ev_hal",
            "hallucination",
            target_kind="event",
            observer_id="alice",
        )
        assert dg["committed"] is True

        # Add narrative arc and scene transitions
        res_narr = sdk.commit(
            "sb_narr",
            [
                {
                    "command_type": "upsert_narrative_arc",
                    "payload": {"arc_id": "arc_1", "title": "First Arc", "order_key": 1, "status": "active"},
                },
                {
                    "command_type": "add_scene_transition",
                    "payload": {
                        "transition_id": "tr_1",
                        "from_scene_id": "sc_1",
                        "to_scene_id": "sc_2",
                        "transition_kind": "seamless_next",
                        "from_role": "body",
                        "to_role": "body",
                    },
                },
                {
                    "command_type": "add_scene_transition",
                    "payload": {
                        "transition_id": "tr_2",
                        "from_scene_id": "sc_9",
                        "to_scene_id": "sc_10",
                        "transition_kind": "cut",
                        "from_role": "arc_terminus",
                        "to_role": "arc_opening",
                    },
                },
            ],
        )
        assert res_narr["committed"] is True

        sdk.upsert_vector("sb_narr", "entity", "alice", [1.0, 0.0, 0.0])

        scene = sdk.view_scene("sb_narr", t=12.0)
        assert len(scene["narrative_arcs"]) == 1
        assert len(scene["scene_transitions"]) == 2

        brief_bob = sdk.compile_writing_brief(
            "sb_narr",
            observer_id="bob",
            t=12.0,
            query_vector=[1.0, 0.0, 0.0],
        )
        bob_ev_ids = {e["event_id"] for e in brief_bob["recent_events"]}
        assert "ev_obj" in bob_ev_ids
        assert "ev_hal" not in bob_ev_ids  # Isolated from bob!
        assert len(brief_bob["narrative_arcs"]) == 1
        assert len(brief_bob["scene_transitions"]) == 2
        assert any("seamless_next" in c for c in brief_bob["constraints"])
        assert any("arc_boundary" in g for g in brief_bob["anti_spoiler_guards"])
        assert len(brief_bob["vector_hits"]) == 1
        assert brief_bob["vector_hits"][0]["record_id"] == "alice"

        brief_alice = sdk.compile_writing_brief("sb_narr", observer_id="alice", t=12.0)
        alice_ev_ids = {e["event_id"] for e in brief_alice["recent_events"]}
        assert "ev_hal" in alice_ev_ids  # Visible to owning observer alice!
    finally:
        sdk.close()


def test_mcp_and_rest_expose_new_kernel_capabilities():
    """MCP adapter and HTTP REST server expose staging, vectors, provenance, retire, and partial-order."""
    import json
    import threading
    import urllib.request
    from world_sandbox.api.mcp_adapter import MCPServerAdapter
    from world_sandbox.api.sdk import WorldSandboxSDK
    from world_sandbox.api.server import create_server

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_api")
        sdk.add_entity("sb_api", "e1", "Entity One", entity_type="character", provenance={"chapter_id": "ch_01"})
        sdk.add_event("sb_api", "ev1", "First", occurred_at=1.0)
        sdk.add_event("sb_api", "ev2", "Second", occurred_at=2.0)

        # --- MCP checks ---
        mcp = MCPServerAdapter(sdk)
        tool_names = {t["name"] for t in mcp.list_tools()}
        for expected in (
            "sandbox_stage_commands",
            "sandbox_list_staging",
            "sandbox_approve_staging",
            "sandbox_reject_staging",
            "sandbox_upsert_vector",
            "sandbox_search_vectors",
            "sandbox_query_provenance",
            "sandbox_retire_record",
            "sandbox_evaluate_partial_order",
        ):
            assert expected in tool_names

        stg_resp = mcp.call_tool(
            "sandbox_stage_commands",
            {
                "sandbox_id": "sb_api",
                "commands": [{"command_type": "add_entity", "payload": {"entity_id": "e_mcp", "name": "MCP"}}],
                "reason": "mcp stage",
            },
        )
        stg_id = stg_resp["staging_id"]
        assert len(mcp.call_tool("sandbox_list_staging", {"sandbox_id": "sb_api"})["staging_items"]) == 1
        appr = mcp.call_tool("sandbox_approve_staging", {"sandbox_id": "sb_api", "staging_id": stg_id})
        assert appr["commit_result"]["committed"] is True

        mcp.call_tool(
            "sandbox_upsert_vector",
            {"sandbox_id": "sb_api", "kind": "entity", "record_id": "e1", "vector": [0.5, 0.5]},
        )
        vhits = mcp.call_tool(
            "sandbox_search_vectors",
            {"sandbox_id": "sb_api", "query_vector": [0.5, 0.5], "top_k": 3},
        )["hits"]
        assert vhits and vhits[0]["record_id"] == "e1"

        po = mcp.call_tool(
            "sandbox_evaluate_partial_order",
            {
                "sandbox_id": "sb_api",
                "events": [{"event_id": "ev1"}, {"event_id": "ev2"}],
                "order_edges": [{"source_id": "ev1", "target_id": "ev2", "relation": "before"}],
                "query_pairs": [["ev1", "ev2"]],
            },
        )
        assert po["has_cycle"] is False
        assert po["relations"]["ev1::ev2"] == "before"

        # --- HTTP REST checks ---
        srv = create_server(sdk=sdk, host="127.0.0.1", port=0, quiet=True)
        port = srv.server_address[1]
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        try:
            def _req(method: str, path: str, body=None):
                data = json.dumps(body).encode("utf-8") if body is not None else None
                headers = {"Content-Type": "application/json"} if data is not None else {}
                req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
                with urllib.request.urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))

            st, staged = _req(
                "POST",
                "/api/sandboxes/sb_api/staging",
                {
                    "commands": [{"command_type": "add_entity", "payload": {"entity_id": "e_rest", "name": "REST"}}],
                    "reason": "rest stage",
                },
            )
            assert st == 201
            rest_stg_id = staged["staging_id"]

            st, listed = _req("GET", "/api/sandboxes/sb_api/staging?status=pending")
            assert st == 200 and any(x["staging_id"] == rest_stg_id for x in listed["staging_items"])

            st, rej = _req("POST", f"/api/sandboxes/sb_api/staging/{rest_stg_id}/reject", {"resolution_note": "skip"})
            assert st == 200 and rej["rejected"] is True

            st, vup = _req(
                "POST",
                "/api/sandboxes/sb_api/vectors",
                {"kind": "entity", "record_id": "e_mcp", "vector": [1.0, 0.0]},
            )
            assert st == 201
            st, vs = _req(
                "POST",
                "/api/sandboxes/sb_api/vectors/search",
                {"query_vector": [1.0, 0.0], "top_k": 1},
            )
            assert st == 200 and vs["hits"][0]["record_id"] == "e_mcp"

            st, prov = _req("GET", "/api/sandboxes/sb_api/provenance?q=ch_01")
            assert st == 200 and isinstance(prov["records"], list)

            st, po_http = _req(
                "POST",
                "/api/sandboxes/sb_api/partial-order",
                {
                    "events": [{"event_id": "a"}, {"event_id": "b"}],
                    "order_edges": [{"source_id": "a", "target_id": "b", "relation": "before"}],
                    "query_pairs": [["a", "b"]],
                },
            )
            assert st == 200 and po_http["relations"]["a::b"] == "before"

            st, ret = _req(
                "POST",
                "/api/sandboxes/sb_api/retire",
                {"kind": "entity", "record_id": "e_mcp", "reason": "done"},
            )
            assert st == 200 and ret["committed"] is True
        finally:
            srv.shutdown()
            srv.server_close()
    finally:
        sdk.close()


def test_partial_order_causal_relation_aliases_from_sandbox_edges():
    """SDK evaluate_partial_order honors causes/precedes/triggers edges via kernel temporal module."""
    from world_sandbox.api.sdk import WorldSandboxSDK

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_po_alias")
        sdk.add_event("sb_po_alias", "ev_a", "Trigger")
        sdk.add_event("sb_po_alias", "ev_b", "Effect")
        sdk.add_event("sb_po_alias", "ev_c", "Aftermath")
        sdk.add_edge("sb_po_alias", "ed_1", "causes", "ev_a", "ev_b")
        sdk.add_edge("sb_po_alias", "ed_2", "triggers", "ev_b", "ev_c")

        res = sdk.evaluate_partial_order("sb_po_alias", query_pairs=[("ev_a", "ev_c"), ("ev_c", "ev_a")])
        assert res["has_cycle"] is False
        assert res["relations"]["ev_a::ev_c"] == "before"
        assert res["relations"]["ev_c::ev_a"] == "after"
    finally:
        sdk.close()


def test_vector_hits_anti_spoiler_and_retired_record_exclusion():
    """Vector search excludes retired records, and brief vector_hits block future & cross-plane leaks."""
    from world_sandbox.api.sdk import WorldSandboxSDK

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_vec_guard")
        sdk.add_entity("sb_vec_guard", "alice", "Alice", entity_type="character")
        sdk.add_entity("sb_vec_guard", "bob", "Bob", entity_type="character")
        sdk.add_entity("sb_vec_guard", "e_retired", "Retired Relic", entity_type="artifact")
        sdk.add_event("sb_vec_guard", "ev_past", "Past Event", occurred_at=5.0, participant_ids=["alice", "bob"])
        sdk.add_event("sb_vec_guard", "ev_future", "Future Spoiler", occurred_at=50.0, participant_ids=["alice"])
        sdk.add_event("sb_vec_guard", "ev_hal", "Alice Private Dream", occurred_at=6.0, participant_ids=["alice"])
        sdk.downgrade_to_plane("sb_vec_guard", "ev_hal", "dream", target_kind="event", observer_id="alice")

        # Upsert identical vectors so all would match without guards
        for kind, rid in (
            ("entity", "e_retired"),
            ("event", "ev_past"),
            ("event", "ev_future"),
            ("event", "ev_hal"),
        ):
            sdk.upsert_vector("sb_vec_guard", kind, rid, [1.0, 0.0, 0.0])

        # Retire e_retired -> must disappear from search_vectors
        sdk.retire_record("sb_vec_guard", "entity", "e_retired", reason="destroyed")
        raw_hits = sdk.search_vectors("sb_vec_guard", [1.0, 0.0, 0.0], top_k=10)
        assert "e_retired" not in {h["record_id"] for h in raw_hits}

        # Bob at t=10 must NOT see ev_future or alice's ev_hal in brief vector_hits
        brief_bob = sdk.compile_writing_brief(
            "sb_vec_guard",
            observer_id="bob",
            t=10.0,
            query_vector=[1.0, 0.0, 0.0],
            vector_top_k=10,
        )
        bob_vids = {h["record_id"] for h in brief_bob["vector_hits"]}
        assert "ev_past" in bob_vids
        assert "ev_future" not in bob_vids
        assert "ev_hal" not in bob_vids
        assert "e_retired" not in bob_vids

        # Alice at t=10 sees her own ev_hal, still not ev_future
        brief_alice = sdk.compile_writing_brief(
            "sb_vec_guard",
            observer_id="alice",
            t=10.0,
            query_vector=[1.0, 0.0, 0.0],
            vector_top_k=10,
        )
        alice_vids = {h["record_id"] for h in brief_alice["vector_hits"]}
        assert "ev_hal" in alice_vids
        assert "ev_future" not in alice_vids
    finally:
        sdk.close()


def test_scene_projection_isolates_observer_owned_non_objective_planes_and_openapi_sync():
    """view_scene isolates non-objective plane nodes/events by observer_id, and OpenAPI exposes new routes."""
    from world_sandbox.api.sdk import WorldSandboxSDK
    from world_sandbox.api.server import build_openapi_schema

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_scene_iso")
        sdk.add_entity("sb_scene_iso", "alice", "Alice", entity_type="character")
        sdk.add_entity("sb_scene_iso", "bob", "Bob", entity_type="character")
        sdk.add_entity("sb_scene_iso", "phantom", "Phantom", entity_type="spirit")
        sdk.add_event("sb_scene_iso", "ev_hal", "Phantom Whisper", occurred_at=5.0, participant_ids=["alice"])

        sdk.downgrade_to_plane("sb_scene_iso", "phantom", "hallucination", target_kind="entity", observer_id="alice")
        sdk.downgrade_to_plane("sb_scene_iso", "ev_hal", "hallucination", target_kind="event", observer_id="alice")

        scene_bob = sdk.view_scene("sb_scene_iso", t=5.0, observer_id="bob")
        assert "phantom" not in {n["id"] for n in scene_bob["nodes"]}
        assert "ev_hal" not in {e["event_id"] for e in scene_bob["active_events"]}

        scene_alice = sdk.view_scene("sb_scene_iso", t=5.0, observer_id="alice")
        assert "phantom" in {n["id"] for n in scene_alice["nodes"]}
        assert "ev_hal" in {e["event_id"] for e in scene_alice["active_events"]}

        scene_omni = sdk.view_scene("sb_scene_iso", t=5.0, observer_id="omniscient")
        assert "phantom" in {n["id"] for n in scene_omni["nodes"]}
        assert "ev_hal" in {e["event_id"] for e in scene_omni["active_events"]}

        spec = build_openapi_schema()
        paths = spec.get("paths") or {}
        for expected_path in (
            "/api/sandboxes/{sandbox_id}/staging",
            "/api/sandboxes/{sandbox_id}/staging/{staging_id}/approve",
            "/api/sandboxes/{sandbox_id}/staging/{staging_id}/reject",
            "/api/sandboxes/{sandbox_id}/vectors",
            "/api/sandboxes/{sandbox_id}/vectors/search",
            "/api/sandboxes/{sandbox_id}/provenance",
            "/api/sandboxes/{sandbox_id}/retire",
            "/api/sandboxes/{sandbox_id}/partial-order",
        ):
            assert expected_path in paths
    finally:
        sdk.close()


def test_agent_discoverability_mcp_openapi_and_self_correcting_errors():
    """Verify 100% MCP param descriptions, OpenAPI requestBodies, describe_commands, and typo hints."""
    import json
    import threading
    import urllib.request
    import pytest
    from world_sandbox.api.mcp_adapter import MCPServerAdapter
    from world_sandbox.api.sdk import WorldSandboxSDK
    from world_sandbox.api.server import build_openapi_schema, create_server
    from world_sandbox.runtime.command_bus import CommandError

    sdk = WorldSandboxSDK(db_path=":memory:")
    try:
        sdk.create_sandbox("sb_disc")
        mcp = MCPServerAdapter(sdk)
        tools = mcp.list_tools()
        assert len(tools) >= 40

        # 100% of MCP input properties must have non-empty descriptions
        missing_desc = []
        for t in tools:
            for pname, pspec in (t.get("inputSchema", {}).get("properties") or {}).items():
                if not str(pspec.get("description") or "").strip():
                    missing_desc.append(f"{t['name']}.{pname}")
        assert missing_desc == []

        # sandbox_describe_commands returns catalog, single spec, and suggestions
        full_cat = mcp.call_tool("sandbox_describe_commands", {})
        assert full_cat["total_commands"] >= 40
        assert "tool_routing_guide" in full_cat

        edge_spec = mcp.call_tool("sandbox_describe_commands", {"command_type": "add_edge"})
        assert "contract_id" in edge_spec["spec"]["required_fields"]

        bad_spec = mcp.call_tool("sandbox_describe_commands", {"command_type": "add_entty"})
        assert bad_spec["found"] is False
        assert "add_entity" in bad_spec["suggestions"]

        # Self-correcting CommandError on typo command_type
        with pytest.raises(CommandError) as exc_info:
            sdk.commit("sb_disc", [{"command_type": "add_entty", "payload": {"entity_id": "e1", "name": "X"}}])
        msg = str(exc_info.value)
        assert "add_entity" in msg and "sandbox_describe_commands" in msg

        # OpenAPI must define requestBody on every POST op and parameters on every {param} path
        spec = build_openapi_schema()
        for path, methods in (spec.get("paths") or {}).items():
            for m, op in methods.items():
                if m == "post":
                    assert "requestBody" in op, f"Missing requestBody on POST {path}"
                if "{" in path:
                    assert "parameters" in op, f"Missing path parameters on {m.upper()} {path}"

        # HTTP GET /api/schema/commands
        srv = create_server(sdk=sdk, host="127.0.0.1", port=0, quiet=True)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/schema/commands?command_type=downgrade_to_plane", timeout=5) as resp:
                assert resp.status == 200
                data = json.loads(resp.read().decode("utf-8"))
                assert "target_plane_id" in data["spec"]["required_fields"]
        finally:
            srv.shutdown()
            srv.server_close()
    finally:
        sdk.close()
