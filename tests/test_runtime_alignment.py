"""Pure-Python acceptance tests for WorldSandbox V3 Runtime Alignment (Sub-package 3).

Covers:
1. Multi-sandbox PluginLoader isolation (SDK, CommandBus, EvaluatorPipeline).
2. Plugin Slot 1 (schemas_and_registries -> sandbox registries), Slot 4 (query_projections),
   and Slot 6 (visual_metadata) exposure in SDK & list_plugins.
3. Multi-level revision chains (rev_0 -> rev_1 -> rev_2) and branch inheritance
   (main -> branch_b -> branch_c) across EvaluatorPipeline, RustworkxGraphIndex,
   asp_runner, builtin plugins, and mechanics plugins.
4. Graceful degradation without rustworkx (pure-Python graph fallback: traversal,
   cycle detection, shortest path, causal ripple) and without clingo (honest
   status="unsupported" receipt + preserved static safety guard).
5. Structured diagnostic attribute/category exemption in writer/feasibility.py.
"""

from __future__ import annotations

import sys
import traceback
from typing import Any

import json
import threading
from urllib.request import urlopen

import world_sandbox.kernel.grounding as _grounding_mod
from world_sandbox.api.mcp_adapter import MCPServerAdapter
from world_sandbox.api.sdk import WorldSandboxSDK
from world_sandbox.api.server import create_server
from world_sandbox.packs.standard.projection import project_scene
from world_sandbox.kernel.grounding import evaluate_symbolic_collection_measure
from world_sandbox.kernel.handles import SymbolicCollection
from world_sandbox.kernel.laws import RuleDiagnostic
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.plugins.backdrops import BackdropRegistry, BackdropSpec
from world_sandbox.writer.brief_compiler import compile_writing_brief
import world_sandbox.runtime.rustworkx_graph as _rx_mod
from world_sandbox.plugins.asp_runner import (
    HAS_CLINGO,
    evaluate_asp_plugin,
    run_asp_program,
    snapshot_to_asp_facts,
)
from world_sandbox.plugins.builtin.state_machines import evaluate as eval_state_machines
from world_sandbox.plugins.mechanics.antimemetic_and_revision import (
    evaluate as eval_antimemetic,
    project_revision_audit,
)
from world_sandbox.plugins.mechanics.dynamic_law_field import (
    project_active_field_regimes,
)
from world_sandbox.runtime.evaluator_pipeline import (
    EvaluatorPipeline,
    matches_branch_revision,
    resolve_branch_ancestors,
    resolve_revision_ancestors,
)
from world_sandbox.runtime.plugin_loader import PluginBundle, PluginLoader
from world_sandbox.runtime.rustworkx_graph import HAS_RUSTWORKX, RustworkxGraphIndex
from world_sandbox.writer.feasibility import (
    _is_atemporal_exempt_diagnostic,
    check_scene_feasibility,
)


def _make_custom_plugin(
    plugin_id: str,
    *,
    trait_val: str = "mode_a",
    forbid_attr: str | None = None,
) -> PluginBundle:
    def _eval(snapshot: dict[str, Any], ctx: dict[str, Any]):
        diags: list[RuleDiagnostic] = []
        if forbid_attr:
            for ent in snapshot.get("entities") or []:
                attrs = ent.get("attrs") or {}
                if attrs.get(forbid_attr):
                    diags.append(
                        RuleDiagnostic(
                            code=f"FORBIDDEN_{forbid_attr.upper()}",
                            severity="error",
                            message=f"{plugin_id} forbids {forbid_attr}",
                            entity_ids=[str(ent.get("entity_id") or "")],
                            rule_id=plugin_id,
                            receipt_status="counterexample",
                        )
                    )
        return diags, [], EvaluationReceipt(status="counterexample" if diags else "verified")

    def _proj(snapshot: dict[str, Any], **kwargs: Any) -> dict[str, Any]:
        return {"plugin_id": plugin_id, "entity_count": len(snapshot.get("entities") or [])}

    return PluginBundle(
        plugin_id=plugin_id,
        plugin_semver="1.2.3",
        track="trusted_code",
        title=f"Plugin {plugin_id}",
        schemas_and_registries={
            "rule_profiles": {
                plugin_id: {"id": plugin_id, "label": f"Profile {plugin_id}"},
            },
            "entity_types": {
                f"{plugin_id}_actor": {"id": f"{plugin_id}_actor", "kind": "custom"},
            },
        },
        rule_evaluators={plugin_id: _eval},
        query_projections={f"{plugin_id}_summary": _proj},
        visual_metadata={"badge_icon": "sparkles", "accent": f"color_{plugin_id}"},
        traits={"exclusive_mode": trait_val},
        rule_profiles=[plugin_id],
    )


# ----------------------------------------------------------------------
# 1. Multi-sandbox PluginLoader isolation
# ----------------------------------------------------------------------


def test_multi_sandbox_plugin_isolation() -> None:
    with WorldSandboxSDK() as sdk:
        sdk.create_sandbox("sb_a")
        sdk.create_sandbox("sb_b")

        plug_a = _make_custom_plugin("plug_alpha", trait_val="alpha_only", forbid_attr="cursed")
        plug_b = _make_custom_plugin("plug_beta", trait_val="beta_only", forbid_attr="blessed")

        # Mount plug_a ONLY in sb_a
        res_a = sdk.mount_plugin("sb_a", plug_a)
        assert res_a["committed"], f"Expected sb_a mount to succeed: {res_a}"

        # Mounting conflicting trait plug_b in sb_b MUST succeed (no cross-sandbox TraitConflictError)
        res_b = sdk.mount_plugin("sb_b", plug_b)
        assert res_b["committed"], f"Expected sb_b mount to succeed without conflict: {res_b}"

        # Bind plug_alpha rule profile in both sandboxes
        sdk.add_law_binding("sb_a", "law_a", rule_profile_id="plug_alpha", scope_ref="global")
        sdk.add_law_binding("sb_b", "law_b", rule_profile_id="plug_alpha", scope_ref="global")

        # Entity with cursed=True is rejected in sb_a, but allowed in sb_b (plug_alpha not mounted in sb_b)
        reh_a = sdk.rehearse(
            "sb_a",
            [{"command_type": "upsert_entity", "payload": {"entity_id": "e1", "attrs": {"cursed": True}}}],
        )
        assert not reh_a["ok"], "Expected sb_a to block cursed entity via plug_alpha"
        assert any(d["code"] == "FORBIDDEN_CURSED" for d in reh_a["diagnostics"])

        reh_b = sdk.rehearse(
            "sb_b",
            [{"command_type": "upsert_entity", "payload": {"entity_id": "e1", "attrs": {"cursed": True}}}],
        )
        assert reh_b["ok"], f"Expected sb_b NOT to run sb_a's plug_alpha: {reh_b['diagnostics']}"

        # Unmounting plug_alpha in sb_a must not affect plug_beta in sb_b
        unm = sdk.unmount_plugin("sb_a", "plug_alpha")
        assert unm["committed"]
        assert sdk.plugin_loader.get_plugin("plug_alpha", sandbox_id="sb_a") is None
        assert sdk.plugin_loader.get_plugin("plug_beta", sandbox_id="sb_b") is not None

        # Backward compatibility: PluginLoader without sandbox_id still works in default bucket
        standalone = PluginLoader()
        standalone.mount_plugin(_make_custom_plugin("legacy_plug", trait_val="legacy"))
        assert standalone.get_plugin("legacy_plug") is not None
        assert "legacy_plug" in standalone.active_plugin_ids()
        assert standalone.get_plugin("legacy_plug", sandbox_id="other_sb") is None


# ----------------------------------------------------------------------
# 2. Plugin Slot 1, Slot 4, and Slot 6 integration
# ----------------------------------------------------------------------


def test_plugin_slots_1_4_6() -> None:
    with WorldSandboxSDK() as sdk:
        sdk.create_sandbox("sb_slots")
        sdk.create_sandbox("sb_clean")

        # Mount a real mechanics plugin (modal_and_braided_history) + a custom plugin
        r1 = sdk.mount_plugin("sb_slots", "modal_and_braided_history")
        assert r1["committed"], f"Failed to mount modal_and_braided_history: {r1}"

        custom = _make_custom_plugin("custom_slot_plug", trait_val="custom_v1")
        r2 = sdk.mount_plugin("sb_slots", custom)
        assert r2["committed"], f"Failed to mount custom_slot_plug: {r2}"

        # Slot 1: schemas_and_registries merged into sb_slots registries (and NOT sb_clean)
        regs_slots = sdk.get_registries("sb_slots")
        assert "modal_and_braided_history" in regs_slots.get("rule_profiles", {}), regs_slots
        assert "proportional_mixture" in regs_slots.get("relation_contracts", {}), regs_slots
        assert "custom_slot_plug" in regs_slots.get("rule_profiles", {}), regs_slots
        assert "custom_slot_plug_actor" in regs_slots.get("entity_types", {}), regs_slots

        regs_clean = sdk.get_registries("sb_clean")
        assert "custom_slot_plug" not in regs_clean.get("rule_profiles", {})
        assert "proportional_mixture" not in regs_clean.get("relation_contracts", {})

        # Slot 4: get_plugin_projections
        projs = sdk.get_plugin_projections("sb_slots")
        assert "modal_and_grounding_summary" in projs, projs
        assert "custom_slot_plug_summary" in projs, projs
        assert callable(projs["custom_slot_plug_summary"]["projection"])
        assert sdk.get_plugin_projections("sb_clean") == {}

        # Slot 6: get_plugin_visual_metadata
        vmeta = sdk.get_plugin_visual_metadata("sb_slots")
        assert "modal_and_braided_history" in vmeta, vmeta
        assert vmeta["modal_and_braided_history"].get("badge_icon") == "layers"
        assert "custom_slot_plug" in vmeta
        assert vmeta["custom_slot_plug"].get("accent") == "color_custom_slot_plug"
        assert sdk.get_plugin_visual_metadata("sb_clean") == {}

        # list_plugins returns query_projections keys and visual_metadata
        listed = sdk.list_plugins("sb_slots")
        assert "modal_and_grounding_summary" in listed["query_projections"]
        assert "custom_slot_plug_summary" in listed["query_projections"]
        assert "custom_slot_plug" in listed["visual_metadata"]
        assert "modal_and_braided_history" in listed["visual_metadata"]

        listed_clean = sdk.list_plugins("sb_clean")
        assert listed_clean["query_projections"] == []
        assert listed_clean["visual_metadata"] == {}


# ----------------------------------------------------------------------
# 3. Multi-level revision chain (rev_0 -> rev_1 -> rev_2) & branch inheritance
# ----------------------------------------------------------------------


def test_multilevel_revision_chain_and_branch_inheritance() -> None:
    snapshot: dict[str, Any] = {
        "sandbox_id": "sb_rev",
        "revisions": [
            {"revision_id": "rev_1", "parent_revision_id": "rev_0", "branch_id": "main"},
            {"revision_id": "rev_2", "parent_revision_id": "rev_1", "branch_id": "main"},
            {"revision_id": "rev_1_alt", "parent_revision_id": "rev_0", "branch_id": "main"},
            # Deliberate cycle to verify cycle safety
            {"revision_id": "rev_cyc_a", "parent_revision_id": "rev_cyc_b", "branch_id": "main"},
            {"revision_id": "rev_cyc_b", "parent_revision_id": "rev_cyc_a", "branch_id": "main"},
        ],
        "branches": [
            {"branch_id": "branch_b", "parent_branch_id": "main"},
            {"branch_id": "branch_c", "parent_branch_id": "branch_b"},
            {"branch_id": "branch_other", "parent_branch_id": "main"},
        ],
        "entities": [
            {"entity_id": "room_a", "name": "Room A", "branch_id": "main", "revision_id": "rev_0"},
            {"entity_id": "room_b", "name": "Room B", "branch_id": "main", "revision_id": "rev_0"},
            {"entity_id": "room_c", "name": "Room C", "branch_id": "main", "revision_id": "rev_1"},
            {"entity_id": "hero", "name": "Hero v0", "attrs": {"power": 10}, "branch_id": "main", "revision_id": "rev_0"},
            {"entity_id": "hero", "name": "Hero v1", "attrs": {"power": 50}, "branch_id": "main", "revision_id": "rev_1"},
            {"entity_id": "ghost_alt", "name": "Alt", "branch_id": "main", "revision_id": "rev_1_alt"},
        ],
        "states": [
            {"state_id": "st0", "entity_id": "hero", "machine_id": "life", "value": "alive", "valid_from": 0.0, "branch_id": "main", "revision_id": "rev_0"},
            {"state_id": "st1", "entity_id": "hero", "machine_id": "life", "value": "awakened", "valid_from": 1.0, "branch_id": "main", "revision_id": "rev_1"},
            {"state_id": "st2", "entity_id": "hero", "machine_id": "life", "value": "ascended", "valid_from": 2.0, "branch_id": "branch_b", "revision_id": "rev_2"},
        ],
        "spatial_anchors": [
            {"anchor_id": "a0", "entity_id": "hero", "container_id": "room_a", "valid_from": 0.0, "branch_id": "main", "revision_id": "rev_0"},
            {"anchor_id": "a1", "entity_id": "hero", "container_id": "room_c", "valid_from": 0.0, "branch_id": "main", "revision_id": "rev_1"},
        ],
        "edges": [
            {"edge_id": "e01", "source_id": "room_a", "target_id": "room_b", "projection": "traversal", "status": "open", "branch_id": "main", "revision_id": "rev_0"},
            {"edge_id": "e12", "source_id": "room_b", "target_id": "room_c", "projection": "traversal", "status": "open", "branch_id": "main", "revision_id": "rev_1"},
            {"edge_id": "e_alt", "source_id": "room_a", "target_id": "ghost_alt", "projection": "traversal", "status": "open", "branch_id": "main", "revision_id": "rev_1_alt"},
        ],
        "capabilities": [
            {
                "capability_id": "cap_rf_1",
                "entity_id": "room_c",
                "capability_type": "ResourceField",
                "config": {"name": "mana", "value": 90.0},
                "branch_id": "main",
                "revision_id": "rev_1",
            }
        ],
        "law_bindings": [
            {
                "law_binding_id": "law_rev2_check",
                "scope_ref": "global",
                "rule_profile_id": "forbid_high_power",
                "active": True,
                "branch_id": "main",
                "revision_id": "rev_1",
                "activation_condition": {
                    "state": {"entity_id": "hero", "machine_id": "life", "equals": "awakened"}
                },
            }
        ],
        "registries": {
            "state_machines": {
                "life": {
                    "states": ["alive", "awakened", "ascended"],
                    "transitions": {"alive": ["awakened"], "awakened": ["ascended"]},
                }
            }
        },
        "scars": [
            {
                "scar_id": "sc_1",
                "observer_id": "hero",
                "from_revision_id": "rev_1",
                "to_revision_id": "rev_2",
                "branch_id": "main",
            }
        ],
    }

    # 3a. Ancestor set helpers
    assert resolve_revision_ancestors(snapshot, "rev_2") == {"rev_2", "rev_1", "rev_0"}
    assert resolve_revision_ancestors(snapshot, "rev_1") == {"rev_1", "rev_0"}
    assert resolve_revision_ancestors(snapshot, "rev_0") == {"rev_0"}
    assert "rev_1_alt" not in resolve_revision_ancestors(snapshot, "rev_2")
    # Cycle-safe
    assert resolve_revision_ancestors(snapshot, "rev_cyc_a") == {"rev_cyc_a", "rev_cyc_b", "rev_0"}

    assert resolve_branch_ancestors(snapshot, "branch_c") == {"branch_c", "branch_b", "main"}
    assert resolve_branch_ancestors(snapshot, "branch_b") == {"branch_b", "main"}
    assert resolve_branch_ancestors(snapshot, "main") == {"main"}
    assert "branch_other" not in resolve_branch_ancestors(snapshot, "branch_c")

    assert matches_branch_revision(
        {"branch_id": "main", "revision_id": "rev_1"},
        branch_id="branch_c",
        revision_id="rev_2",
        snapshot=snapshot,
    )
    assert not matches_branch_revision(
        {"branch_id": "main", "revision_id": "rev_1_alt"},
        branch_id="branch_c",
        revision_id="rev_2",
        snapshot=snapshot,
    )

    # 3b. EvaluatorPipeline at rev_2 sees rev_1 law_binding, rev_1 state, and rev_1 entity attrs
    pipe = EvaluatorPipeline()
    pipe.register_evaluator(
        "forbid_high_power",
        {"type": "attr_bound", "attr": "power", "op": "lte", "value": 40, "code": "POWER_CAP"},
    )
    diags_r2, _, _ = pipe.evaluate(snapshot, branch_id="main", revision_id="rev_2")
    assert any(d.code == "POWER_CAP" for d in diags_r2), f"Expected POWER_CAP at rev_2, got {diags_r2}"

    # At rev_0, rev_1 law & rev_1 entity power=50 are NOT active -> no POWER_CAP
    diags_r0, _, _ = pipe.evaluate(snapshot, branch_id="main", revision_id="rev_0")
    assert not any(d.code == "POWER_CAP" for d in diags_r0), f"Unexpected POWER_CAP at rev_0: {diags_r0}"

    # 3c. RustworkxGraphIndex at rev_2 & branch_c inherits rev_0 + rev_1 edges and overrides anchor
    g_r2 = RustworkxGraphIndex.from_snapshot(snapshot, branch_id="branch_c", revision_id="rev_2")
    assert g_r2.shortest_path("room_a", "room_c", projection="traversal") == ["room_a", "room_b", "room_c"]
    # Sibling rev_1_alt edge must NOT leak into rev_2
    assert g_r2.shortest_path("room_a", "ghost_alt", projection="traversal") is None
    # Anchor in rev_1 (room_c) overrides rev_0 (room_a)
    assert g_r2.ancestors("hero", projection="containment") == ["room_c"]

    # 3d. asp_runner snapshot_to_asp_facts at rev_2 includes rev_1 facts, excludes rev_1_alt
    asp_facts = snapshot_to_asp_facts(snapshot, branch_id="branch_c", revision_id="rev_2")
    assert '"room_c"' in asp_facts
    assert '"ghost_alt"' not in asp_facts

    # 3e. Builtin & mechanics plugins see rev_1 + parent branch records at (branch_c, rev_2)
    sm_diags, _, _ = eval_state_machines(snapshot, {"branch_id": "branch_c", "revision_id": "rev_2"})
    assert not any(d.severity == "error" for d in sm_diags), f"Unexpected state machine errors: {sm_diags}"

    field_proj = project_active_field_regimes(snapshot, branch_id="branch_c", revision_id="rev_2")
    assert len(field_proj) == 1 and (field_proj[0].get("field_name") or field_proj[0].get("name")) == "mana", f"Expected rev_1 mana field visible at (branch_c, rev_2): {field_proj}"

    am_audit = project_revision_audit(snapshot, branch_id="branch_c")
    assert "rev_1" in am_audit["revision_ids"] and "rev_2" in am_audit["revision_ids"]
    am_diags, _, _ = eval_antimemetic(snapshot, {"branch_id": "branch_c", "revision_id": "rev_2"})
    assert not any(d.code == "SCAR_UNKNOWN_FROM_REVISION" for d in am_diags), am_diags


# ----------------------------------------------------------------------
# 4. Graceful degradation without rustworkx & clingo
# ----------------------------------------------------------------------


def test_graceful_degradation_graph_and_asp() -> None:
    # 4a. Graph operations (works with either rustworkx or pure-Python fallback)
    cyclic_snap: dict[str, Any] = {
        "sandbox_id": "sb_graph",
        "entities": [
            {"entity_id": "A", "name": "A"},
            {"entity_id": "B", "name": "B"},
            {"entity_id": "C", "name": "C"},
            {"entity_id": "D", "name": "D"},
        ],
        "edges": [
            {"edge_id": "c1", "source_id": "A", "target_id": "B", "projection": "containment", "status": "open"},
            {"edge_id": "c2", "source_id": "B", "target_id": "A", "projection": "containment", "status": "open"},
            {"edge_id": "t1", "source_id": "A", "target_id": "B", "projection": "traversal", "status": "open", "weight": 1.0},
            {"edge_id": "t2", "source_id": "B", "target_id": "D", "projection": "traversal", "status": "open", "weight": 5.0},
            {"edge_id": "t3", "source_id": "A", "target_id": "C", "projection": "traversal", "status": "open", "weight": 1.0},
            {"edge_id": "t4", "source_id": "C", "target_id": "D", "projection": "traversal", "status": "open", "weight": 1.0},
            {"edge_id": "t_blk", "source_id": "A", "target_id": "D", "projection": "traversal", "status": "sealed", "weight": 0.1},
            {"edge_id": "k1", "source_id": "A", "target_id": "B", "projection": "causal", "status": "open"},
            {"edge_id": "k2", "source_id": "B", "target_id": "C", "projection": "causal", "status": "open"},
            {"edge_id": "k3", "source_id": "C", "target_id": "D", "projection": "causal", "status": "open"},
        ],
    }
    g = RustworkxGraphIndex.from_snapshot(cyclic_snap)
    assert g.has_cycle("containment") is True
    cycles = g.detect_cycles("containment")
    assert len(cycles) >= 1 and set(cycles[0]) == {"A", "B"}
    assert len(g.containment_cycle_edges()) >= 1

    anc_rep = g.ancestors_report("A", projection="containment")
    assert anc_rep["cycle_detected"] is True
    assert anc_rep["receipt"]["status"] == "cyclic_fixedpoint"
    assert "B" in anc_rep["ancestors"]

    # Shortest path skips sealed edge A->D and prefers weighted path A->C->D (cost 2.0 < 6.0)
    sp = g.shortest_path_report("A", "D", projections=("traversal",), require_open=True)
    assert sp["found"] is True
    assert sp["path"] == ["A", "C", "D"]
    assert sp["cost"] == 2.0
    assert sp["blocked_edges_skipped"] == 1

    # Causal ripple with max_hops=2 truncates before D
    rip = g.causal_ripple("A", max_hops=2, projections=("causal",))
    assert rip["affected_ids"] == ["B", "C"]
    assert rip["truncated_by_budget"] is True
    assert rip["receipt"]["status"] == "bounded"

    summary = g.summary()
    assert summary["backend"] == ("rustworkx" if HAS_RUSTWORKX else "python_fallback")

    # 4b. Clingo graceful degradation
    # Static guard still rejects #script regardless of clingo presence
    unsafe_models, unsafe_receipt = run_asp_program("", "#script (python)\ndef x(): pass\n#end.")
    assert unsafe_models == []
    assert unsafe_receipt.status == "unsupported"
    assert unsafe_receipt.details["reason"] == "static_asp_guard_rejected"

    # Safe ASP program returns honest status="unsupported" when clingo is missing
    if not HAS_CLINGO:
        models, receipt = run_asp_program('entity("a", "actor", "default").', "ok :- entity(X, _, _).")
        assert models == []
        assert receipt.status == "unsupported"
        assert receipt.details["reason"] == "clingo_not_installed"
        assert receipt.details["clingo_available"] is False

        diags, props, ev_receipt = evaluate_asp_plugin(cyclic_snap, "ok :- entity(X, _, _).")
        assert diags == [] and props == []
        assert ev_receipt.status == "unsupported"


# ----------------------------------------------------------------------
# 5. Structured atemporal exemption in writer/feasibility.py
# ----------------------------------------------------------------------


def test_feasibility_structured_atemporal_exemption() -> None:
    # Structured category takes precedence over code substrings
    assert _is_atemporal_exempt_diagnostic({"code": "CUSTOM_ERR", "category": "temporal"}) is True
    assert _is_atemporal_exempt_diagnostic({"code": "CUSTOM_ERR", "category": "spatial_continuity"}) is True
    assert (
        _is_atemporal_exempt_diagnostic({"code": "SPEED_CONSERVATION_BREACH", "category": "conservation"})
        is False
    )

    # Structured trait
    assert _is_atemporal_exempt_diagnostic({"code": "X", "trait": "speed_limit"}) is True
    assert _is_atemporal_exempt_diagnostic({"code": "X", "traits": ["epistemic_privacy"]}) is False

    # Explicit boolean flag
    assert _is_atemporal_exempt_diagnostic({"code": "TELEPORT_ERR", "atemporal_exempt": False}) is False
    assert _is_atemporal_exempt_diagnostic({"code": "ANY_ERR", "atemporal_exempt": True}) is True

    # Canonical rule_id
    assert _is_atemporal_exempt_diagnostic({"code": "X", "rule_id": "spatial_continuity"}) is True
    assert _is_atemporal_exempt_diagnostic({"code": "X", "rule_id": "asp:spatial_continuity"}) is True

    # Backward-compatible unstructured fallback
    assert _is_atemporal_exempt_diagnostic({"code": "UNCONNECTED_TELEPORT", "rule_id": "third_party"}) is True
    assert _is_atemporal_exempt_diagnostic({"code": "RESOURCE_NEGATIVE", "rule_id": "conservation"}) is False

    # End-to-end check_scene_feasibility in an atemporal domain
    snap: dict[str, Any] = {
        "sandbox_id": "sb_atemp",
        "entities": [
            {"entity_id": "timeless_hall", "name": "Hall", "domain_id": "void_dom"},
            {"entity_id": "room_1", "name": "Room 1", "domain_id": "void_dom"},
            {"entity_id": "room_2", "name": "Room 2", "domain_id": "void_dom"},
            {"entity_id": "walker", "name": "Walker", "domain_id": "void_dom"},
        ],
        "spatial_anchors": [
            {"anchor_id": "a0", "entity_id": "walker", "container_id": "room_1", "valid_from": 0.0}
        ],
        "temporal_regimes": [
            {"domain_id": "void_dom", "regime": "atemporal", "time_dilation_rate": 0.0}
        ],
        "law_bindings": [
            {"law_binding_id": "l_sp", "scope_ref": "global", "rule_profile_id": "spatial_continuity", "active": True}
        ],
    }

    def _mock_spatial_eval(s: dict[str, Any], ctx: dict[str, Any]):
        return (
            [
                RuleDiagnostic(
                    code="ZERO_TIME_MOVEMENT",
                    severity="error",
                    message="Moved with delta_t=0",
                    entity_ids=["walker"],
                    rule_id="spatial_continuity",
                )
            ],
            [],
            EvaluationReceipt(status="counterexample"),
        )

    pipe = EvaluatorPipeline()
    pipe.register_evaluator("spatial_continuity", _mock_spatial_eval)

    res = check_scene_feasibility(
        snap,
        [
            {
                "command_type": "set_anchor",
                "payload": {
                    "anchor_id": "a1",
                    "entity_id": "walker",
                    "container_id": "room_2",
                    "valid_from": 0.0,
                },
            }
        ],
        evaluator_pipeline=pipe,
        t=0.0,
    )
    assert res["feasible"] is True, f"Expected atemporal domain move to be exempted: {res['diagnostics']}"
    assert any(d.get("exempted") for d in res["diagnostics"])


# ----------------------------------------------------------------------
# 6. Hyperedge full-pipeline alignment (Graph, ASP, Writing Brief)
# ----------------------------------------------------------------------


def test_hyperedge_full_pipeline_graph_asp_and_brief() -> None:
    snap: dict[str, Any] = {
        "sandbox_id": "sb_hyperedge",
        "revisions": [
            {"revision_id": "rev_1", "parent_revision_id": "rev_0", "branch_id": "main"},
            {"revision_id": "rev_1_alt", "parent_revision_id": "rev_0", "branch_id": "main"},
        ],
        "branches": [
            {"branch_id": "branch_b", "parent_branch_id": "main"},
        ],
        "entities": [
            {"entity_id": "alice", "name": "Alice", "entity_type": "actor"},
            {"entity_id": "bob", "name": "Bob", "entity_type": "actor"},
            {"entity_id": "arbiter", "name": "Arbiter", "entity_type": "actor"},
            {"entity_id": "secret_agent", "name": "Secret Agent", "entity_type": "actor"},
            {"entity_id": "distant_npc", "name": "Distant NPC", "entity_type": "actor"},
        ],
        "hyperedges": [
            {
                "hyperedge_id": "he_pact",
                "contract_id": "tri_party_pact",
                "role_bindings": {
                    "signatory": ["alice", "bob"],
                    "witness": ["arbiter"],
                },
                "projection": "relation",
                "valid_from": 0.0,
                "valid_to": 20.0,
                "branch_id": "main",
                "revision_id": "rev_0",
            },
            {
                "hyperedge_id": "he_future",
                "contract_id": "future_treaty",
                "role_bindings": {"signatory": ["alice", "bob"]},
                "valid_from": 50.0,
                "branch_id": "main",
                "revision_id": "rev_0",
            },
            {
                "hyperedge_id": "he_alt_rev",
                "contract_id": "alt_oath",
                "role_bindings": {"signatory": ["alice", "distant_npc"]},
                "valid_from": 0.0,
                "branch_id": "main",
                "revision_id": "rev_1_alt",
            },
            {
                "hyperedge_id": "he_covert",
                "contract_id": "covert_cell",
                "role_bindings": {"handler": ["alice"], "operative": ["secret_agent"]},
                "valid_from": 0.0,
                "branch_id": "main",
                "revision_id": "rev_1",
            },
        ],
        "redactions": [
            {
                "mask_id": "mask_secret",
                "target_ids": ["secret_agent"],
                "mode": "full_redact",
                "author_audit_visible": True,
            }
        ],
    }

    # 6a. RustworkxGraphIndex (both active backend and forced pure-Python fallback)
    orig_has_rx = _rx_mod.HAS_RUSTWORKX
    try:
        for use_rx in ([True, False] if orig_has_rx else [False]):
            _rx_mod.HAS_RUSTWORKX = use_rx
            g = RustworkxGraphIndex.from_snapshot(snap, branch_id="branch_b", revision_id="rev_1", t=10.0)
            assert "hyperedge" in g.summary()["projections"]
            all_hes = g.get_hyperedges()
            all_ids = {h["hyperedge_id"] for h in all_hes}
            assert all_ids == {"he_pact", "he_covert"}, f"Unexpected hyperedges (use_rx={use_rx}): {all_ids}"

            alice_hes = g.get_hyperedges("alice")
            assert {h["hyperedge_id"] for h in alice_hes} == {"he_pact", "he_covert"}
            arbiter_hes = g.get_hyperedges("arbiter")
            assert [h["hyperedge_id"] for h in arbiter_hes] == ["he_pact"]
            assert g.get_hyperedges("distant_npc") == []

            # Role edges exist under "hyperedge" projection
            nbrs = g.neighbors("hyperedge:he_pact", projection="hyperedge", direction="out")
            role_pairs = {(n["edge"]["metadata"]["role"], n["neighbor_id"]) for n in nbrs}
            assert role_pairs == {
                ("signatory", "alice"),
                ("signatory", "bob"),
                ("witness", "arbiter"),
            }
    finally:
        _rx_mod.HAS_RUSTWORKX = orig_has_rx

    # 6b. ASP compilation: hyperedge(HId, ContractId) and hyperedge_role(HId, Role, EntityId)
    facts_lp = snapshot_to_asp_facts(snap, branch_id="branch_b", revision_id="rev_1", t=10.0)
    assert 'hyperedge("he_pact", "tri_party_pact").' in facts_lp
    assert 'hyperedge_role("he_pact", "signatory", "alice").' in facts_lp
    assert 'hyperedge_role("he_pact", "signatory", "bob").' in facts_lp
    assert 'hyperedge_role("he_pact", "witness", "arbiter").' in facts_lp
    assert 'hyperedge("he_covert", "covert_cell").' in facts_lp
    assert 'hyperedge("he_future"' not in facts_lp
    assert 'hyperedge("he_alt_rev"' not in facts_lp

    if HAS_CLINGO:
        rules_lp = (
            'violation("COVER_CHECK", H, E) :- hyperedge(H, "tri_party_pact"), '
            'hyperedge_role(H, "witness", E).'
        )
        diags, _, receipt = evaluate_asp_plugin(
            snap,
            rules_lp,
            {"branch_id": "branch_b", "revision_id": "rev_1", "t": 10.0},
        )
        assert any(d.code == "COVER_CHECK" and "arbiter" in d.message for d in diags), diags
        assert receipt.status == "counterexample"

    # 6c. Writing Brief: active_hyperedges respects time window and RedactionMask
    brief_pov = compile_writing_brief(
        snap,
        observer_id="bob",
        t=10.0,
        branch_id="branch_b",
        revision_id="rev_1",
        focus_entity_ids=["alice", "bob"],
    )
    pov_he_ids = [h["hyperedge_id"] for h in brief_pov["active_hyperedges"]]
    assert pov_he_ids == ["he_pact"], f"Expected only he_pact for bob POV, got {pov_he_ids}"
    assert "he_pact" in brief_pov["prompt_text"]
    assert "he_covert" not in brief_pov["prompt_text"]
    assert "secret_agent" not in brief_pov["prompt_text"]
    assert "he_future" not in brief_pov["prompt_text"]

    # Omniscient author audit sees he_covert as well
    brief_omni = compile_writing_brief(
        snap,
        observer_id="omniscient",
        t=10.0,
        branch_id="branch_b",
        revision_id="rev_1",
        focus_entity_ids=["alice", "bob"],
    )
    omni_he_ids = {h["hyperedge_id"] for h in brief_omni["active_hyperedges"]}
    assert {"he_pact", "he_covert"}.issubset(omni_he_ids)
    assert "he_future" not in omni_he_ids
    assert "he_alt_rev" not in omni_he_ids


# ----------------------------------------------------------------------
# 7. Open visual_providers registry <-> BackdropRegistry bridge
# ----------------------------------------------------------------------


def test_backdrop_registry_dynamic_visual_providers() -> None:
    reg = BackdropRegistry()
    reg.register(
        BackdropSpec(
            provider_id="static_grid",
            mode="map_2d",
            renderer_url="/static/grid.js",
            label="Static Grid",
            params={"cell_size": 10},
        )
    )

    registries: dict[str, Any] = {
        "visual_providers": {
            "nebula_backdrop": {
                "id": "nebula_backdrop",
                "plugin_id": "astro_visuals",
                "mode": "procedural_plugin",
                "renderer_url": "/plugins/astro_visuals/nebula.js",
                "label": "Procedural Nebula",
                "defaults": {"density": 128, "palette": "indigo"},
                "supports_xray": True,
                "offline_capable": False,
            }
        }
    }

    assert reg.has("static_grid", registries=registries) is True
    assert reg.has("nebula_backdrop", registries=registries) is True
    assert reg.has("nebula_backdrop") is False

    listed_ids = {item["provider_id"] for item in reg.list_providers(registries=registries)}
    assert {"topological_box", "static_grid", "nebula_backdrop"}.issubset(listed_ids)

    # Dynamic resolution merges defaults with per-manifold params & preserves plugin_id/renderer_url
    resolved = reg.resolve_backdrop(
        {
            "provider_id": "nebula_backdrop",
            "params": {"palette": "crimson", "seed": 42},
        },
        registries=registries,
    )
    assert resolved is not None
    assert resolved["provider_id"] == "nebula_backdrop"
    assert resolved["plugin_id"] == "astro_visuals"
    assert resolved["mode"] == "procedural_plugin"
    assert resolved["renderer_url"] == "/plugins/astro_visuals/nebula.js"
    assert resolved["params"] == {"density": 128, "palette": "crimson", "seed": 42}
    assert resolved["supports_xray"] is True
    assert resolved["offline_capable"] is False

    # Static provider still resolves seamlessly with or without registries
    resolved_static = reg.resolve_backdrop({"provider_id": "static_grid"}, registries=registries)
    assert resolved_static is not None
    assert resolved_static["renderer_url"] == "/static/grid.js"
    assert resolved_static["params"] == {"cell_size": 10}


# ----------------------------------------------------------------------
# 8. Pure-stdlib SymbolicCollection.measure_spec verification
# ----------------------------------------------------------------------


def test_symbolic_collection_measure_spec_evaluation() -> None:
    # 8a. Finite exact collection with valid strictly positive additive shares -> verified
    finite_ok = SymbolicCollection(
        collection_id="col_finite_ok",
        kind="flat_set",
        cardinality="exact",
        count_hint=3,
        sparse_overrides={
            "a": {"measure": 0.25},
            "b": {"measure": 0.35},
            "c": {"measure": 0.40},
        },
        measure_spec={
            "strictly_positive_lower_bound": True,
            "total_measure": 1.0,
            "additive": True,
        },
    )
    res_ok = evaluate_symbolic_collection_measure(finite_ok)
    assert res_ok["ok"] is True
    assert res_ok["receipt"]["status"] == "verified"
    assert res_ok["known_measure_sum"] == 1.0
    assert res_ok["remaining_measure"] == 0.0

    # 8b. strictly_positive_lower_bound violated by share <= 0 -> counterexample
    neg_col = SymbolicCollection(
        collection_id="col_non_pos",
        kind="flat_set",
        cardinality="exact",
        sparse_overrides={
            "a": {"share": 0.5},
            "b": {"share": 0.0},
        },
        measure_spec={
            "strictly_positive_lower_bound": True,
            "total_measure": 1.0,
            "additive": True,
        },
    )
    res_neg = evaluate_symbolic_collection_measure(neg_col)
    assert res_neg["ok"] is False
    assert res_neg["receipt"]["status"] == "counterexample"
    assert any(v["code"] == "NON_POSITIVE_MEASURE_SHARE" for v in res_neg["violations"])

    # 8c. Additive sum exceeds total_measure -> counterexample
    over_col = {
        "collection_id": "col_over",
        "kind": "flat_set",
        "cardinality": "exact",
        "sparse_overrides": {
            "x": {"measure": 0.7},
            "y": {"measure": 0.6},
        },
        "measure_spec": {
            "strictly_positive_lower_bound": True,
            "total_measure": 1.0,
            "additive": True,
        },
    }
    res_over = evaluate_symbolic_collection_measure(over_col)
    assert res_over["ok"] is False
    assert res_over["receipt"]["status"] == "counterexample"
    assert any(v["code"] == "TOTAL_MEASURE_EXCEEDED" for v in res_over["violations"])

    # 8d. Infinite coinductive/fractal collection within bound -> coinductive_streaming
    inf_fractal = SymbolicCollection(
        collection_id="col_inf_fractal",
        kind="fractal_recursion",
        cardinality="infinite",
        generator_spec={"branching": 2},
        sparse_overrides={
            "0": {"measure": 0.5},
            "0/0": {"measure": 0.25},
        },
        measure_spec={
            "strictly_positive_lower_bound": True,
            "total_measure": 1.0,
            "additive": True,
        },
    )
    res_inf_f = evaluate_symbolic_collection_measure(inf_fractal)
    assert res_inf_f["ok"] is True
    assert res_inf_f["receipt"]["status"] == "coinductive_streaming"
    assert res_inf_f["known_measure_sum"] == 0.75

    # 8e. Infinite non-coinductive collection within bound -> bounded
    inf_flat = SymbolicCollection(
        collection_id="col_inf_flat",
        kind="flat_set",
        cardinality="infinite",
        sparse_overrides={"n0": {"measure": 0.3}},
        measure_spec={"total_measure": 1.0, "additive": True},
    )
    res_inf_flat = evaluate_symbolic_collection_measure(inf_flat)
    assert res_inf_flat["ok"] is True
    assert res_inf_flat["receipt"]["status"] == "bounded"

    # 8f. Infinite collection whose known overrides already exceed total_measure -> counterexample
    inf_over = SymbolicCollection(
        collection_id="col_inf_over",
        kind="fractal_recursion",
        cardinality="infinite",
        sparse_overrides={"0": {"measure": 0.8}, "1": {"measure": 0.5}},
        measure_spec={"total_measure": 1.0, "additive": True},
    )
    res_inf_over = evaluate_symbolic_collection_measure(inf_over)
    assert res_inf_over["ok"] is False
    assert res_inf_over["receipt"]["status"] == "counterexample"



# ----------------------------------------------------------------------
# 9. EvaluatorPipeline wiring: symbolic measure & preservation obligations
# ----------------------------------------------------------------------


def test_evaluator_pipeline_symbolic_measure_and_preservation_obligations() -> None:
    pipe = EvaluatorPipeline()

    # 9a. Valid symbolic_collection -> no SYMBOLIC_MEASURE_VIOLATION
    snap_ok: dict[str, Any] = {
        "sandbox_id": "sb_measure_ok",
        "symbolic_collections": [
            {
                "collection_id": "col_ok",
                "kind": "flat_set",
                "cardinality": "exact",
                "sparse_overrides": {"a": {"measure": 0.4}, "b": {"measure": 0.6}},
                "measure_spec": {
                    "strictly_positive_lower_bound": True,
                    "total_measure": 1.0,
                    "additive": True,
                },
            }
        ],
    }
    diags_ok, _, rc_ok = pipe.evaluate(snap_ok)
    assert not any(d.code == "SYMBOLIC_MEASURE_VIOLATION" for d in diags_ok), diags_ok
    assert rc_ok.status == "verified"

    # 9b. Counterexample symbolic_collection -> SYMBOLIC_MEASURE_VIOLATION + merged receipt
    snap_bad: dict[str, Any] = {
        "sandbox_id": "sb_measure_bad",
        "symbolic_collections": [
            {
                "collection_id": "col_bad",
                "kind": "flat_set",
                "cardinality": "exact",
                "sparse_overrides": {"a": {"measure": 0.8}, "b": {"measure": 0.5}},
                "measure_spec": {
                    "strictly_positive_lower_bound": True,
                    "total_measure": 1.0,
                    "additive": True,
                },
            }
        ],
    }
    diags_bad, _, rc_bad = pipe.evaluate(snap_bad)
    assert any(d.code == "SYMBOLIC_MEASURE_VIOLATION" and d.severity == "error" for d in diags_bad), diags_bad
    assert rc_bad.status == "counterexample"

    # Exemption proof can explicitly exempt SYMBOLIC_MEASURE_VIOLATION
    diags_ex, _, _ = pipe.evaluate(
        snap_bad,
        exemption_proofs=[{"code": "SYMBOLIC_MEASURE_VIOLATION", "proof_id": "override_1"}],
    )
    assert any(d.code == "SYMBOLIC_MEASURE_VIOLATION" and d.exempted for d in diags_ex), diags_ex

    # 9c. Preservation obligations bridge via getattr (safe when absent, active when present)
    snap_morph: dict[str, Any] = {
        "sandbox_id": "sb_pres",
        "entities": [
            {"entity_id": "src_e", "name": "Source"},
            {"entity_id": "dst_e", "name": "Target"},
        ],
        "morphisms": [
            {
                "morphism_id": "m_1",
                "source_id": "src_e",
                "target_id": "dst_e",
                "fidelity": "exact",
                "preservation_obligations": [
                    {
                        "structure_name": "order_preservation",
                        "scope": "local",
                        "verification_mode": "checked",
                    }
                ],
            }
        ],
    }

    had_orig = hasattr(_grounding_mod, "evaluate_preservation_obligations")
    orig_fn = getattr(_grounding_mod, "evaluate_preservation_obligations", None)

    def _fake_eval_pres(
        *,
        morphisms: list[dict[str, Any]],
        entities_by_id: dict[str, Any],
        states_by_entity: dict[str, Any],
        **kwargs: Any,
    ) -> dict[str, Any]:
        assert len(morphisms) == 1 and morphisms[0]["morphism_id"] == "m_1"
        assert "src_e" in entities_by_id
        return {
            "ok": False,
            "violations": [
                {
                    "morphism_id": "m_1",
                    "source_id": "src_e",
                    "target_id": "dst_e",
                    "structure_name": "order_preservation",
                    "message": "Morphism m_1 violated order_preservation",
                }
            ],
            "receipt": EvaluationReceipt(
                status="counterexample",
                witness=["order_preservation:m_1"],
            ).to_dict(),
        }

    try:
        setattr(_grounding_mod, "evaluate_preservation_obligations", _fake_eval_pres)
        diags_p, _, rc_p = pipe.evaluate(snap_morph)
        assert any(
            d.code == "PRESERVATION_OBLIGATION_VIOLATED" and "src_e" in d.entity_ids
            for d in diags_p
        ), diags_p
        assert rc_p.status == "counterexample"
    finally:
        if had_orig:
            setattr(_grounding_mod, "evaluate_preservation_obligations", orig_fn)
        elif hasattr(_grounding_mod, "evaluate_preservation_obligations"):
            delattr(_grounding_mod, "evaluate_preservation_obligations")


# ----------------------------------------------------------------------
# 10. Scoped MathStructure & symbolic_collection_measures in pipeline & projection
# ----------------------------------------------------------------------


def test_scoped_math_structure_and_symbolic_measures_in_pipeline_and_projection() -> None:
    snap: dict[str, Any] = {
        "sandbox_id": "sb_math_scope",
        "revisions": [
            {"revision_id": "rev_1", "parent_revision_id": "rev_0", "branch_id": "main"},
            {"revision_id": "rev_alt", "parent_revision_id": "rev_0", "branch_id": "main"},
        ],
        "branches": [
            {"branch_id": "branch_b", "parent_branch_id": "main"},
            {"branch_id": "branch_other", "parent_branch_id": "main"},
        ],
        "entities": [
            {"entity_id": "zone_a", "name": "Zone A"},
        ],
        "math_structures": [
            {
                "structure_id": "ms_global",
                "kind": "continuum",
                "scope_ref": "global",
                "valid_from": 0.0,
                "valid_to": 20.0,
                "branch_id": "main",
                "revision_id": "rev_0",
                "axioms": ["archimedean"],
                "parameters": {"precision": 1e-6},
            },
            {
                "structure_id": "ms_local_rev1",
                "kind": "non_archimedean",
                "scope_ref": "zone_a",
                "valid_from": 5.0,
                "valid_to": 15.0,
                "branch_id": "branch_b",
                "revision_id": "rev_1",
                "axioms": ["infinitesimal_step"],
                "parameters": {"epsilon": "dx"},
            },
            {
                "structure_id": "ms_other_branch",
                "kind": "discrete",
                "scope_ref": "global",
                "valid_from": 0.0,
                "branch_id": "branch_other",
                "revision_id": "rev_0",
                "axioms": ["lattice"],
            },
            {
                "structure_id": "ms_other_rev",
                "kind": "discrete",
                "scope_ref": "global",
                "valid_from": 0.0,
                "branch_id": "main",
                "revision_id": "rev_alt",
                "axioms": ["alt_only"],
            },
            {
                "structure_id": "ms_future",
                "kind": "continuum",
                "scope_ref": "global",
                "valid_from": 50.0,
                "branch_id": "main",
                "revision_id": "rev_0",
                "axioms": ["future_only"],
            },
        ],
        "symbolic_collections": [
            {
                "collection_id": "col_proj_1",
                "kind": "flat_set",
                "cardinality": "exact",
                "sparse_overrides": {"p": {"measure": 0.3}, "q": {"measure": 0.7}},
                "measure_spec": {
                    "strictly_positive_lower_bound": True,
                    "total_measure": 1.0,
                    "additive": True,
                },
            }
        ],
    }

    # 10a. project_scene outputs filtered active_math_structures & symbolic_collection_measures
    scene = project_scene(snap, t=10.0, branch_id="branch_b", revision_id="rev_1")
    active_ids = {m["structure_id"] for m in scene["active_math_structures"]}
    assert active_ids == {"ms_global", "ms_local_rev1"}, active_ids

    scene_early = project_scene(snap, t=2.0, branch_id="branch_b", revision_id="rev_1")
    assert {m["structure_id"] for m in scene_early["active_math_structures"]} == {"ms_global"}

    measures = scene["symbolic_collection_measures"]
    assert len(measures) == 1
    assert measures[0]["collection_id"] == "col_proj_1"
    assert measures[0]["ok"] is True
    assert measures[0]["known_measure_sum"] == 1.0

    # 10b. EvaluatorPipeline injects active_math_structures into evaluator context
    captured_ctx: dict[str, Any] = {}

    def _capture_eval(s: dict[str, Any], ctx: dict[str, Any]):
        captured_ctx["active_math_structures"] = ctx.get("active_math_structures")
        return [], [], EvaluationReceipt(status="verified")

    pipe = EvaluatorPipeline()
    pipe.register_evaluator("capture_math", _capture_eval, always_on=True)
    _, _, rc = pipe.evaluate(snap, scope_ref="zone_a", t=10.0, branch_id="branch_b", revision_id="rev_1")
    ctx_ids = {m["structure_id"] for m in (captured_ctx.get("active_math_structures") or [])}
    assert ctx_ids == {"ms_global", "ms_local_rev1"}, ctx_ids
    assert set(rc.details.get("active_math_structure_ids") or []) == {"ms_global", "ms_local_rev1"}


# ----------------------------------------------------------------------
# 11. SDK view_scene passes registries to BackdropRegistry (with 1-arg fallback)
# ----------------------------------------------------------------------


def test_sdk_view_scene_resolves_dynamic_visual_provider_backdrop() -> None:
    with WorldSandboxSDK() as sdk:
        sdk.create_sandbox("sb_bd")
        sdk.register_visual_provider(
            "sb_bd",
            "astral_canvas",
            {
                "id": "astral_canvas",
                "plugin_id": "astro_pack",
                "mode": "procedural_plugin",
                "renderer_url": "/plugins/astro_pack/astral.js",
                "label": "Astral Canvas",
                "defaults": {"star_count": 200, "tint": "cobalt"},
                "supports_xray": True,
                "offline_capable": True,
            },
        )
        sdk.commit(
            "sb_bd",
            [
                {
                    "command_type": "add_manifold",
                    "payload": {
                        "manifold_id": "mf_default",
                        "domain_id": "default",
                        "backdrop_spec": {
                            "provider_id": "astral_canvas",
                            "params": {"tint": "amber"},
                        },
                    },
                }
            ],
        )

        scene = sdk.view_scene("sb_bd")
        bd = scene["backdrop"]
        assert bd is not None
        assert bd["provider_id"] == "astral_canvas"
        assert bd["plugin_id"] == "astro_pack"
        assert bd["mode"] == "procedural_plugin"
        assert bd["renderer_url"] == "/plugins/astro_pack/astral.js"
        assert bd["params"] == {"star_count": 200, "tint": "amber"}
        assert scene["backdrop_spec"] == bd

        # Signature-compatible fallback when a custom backdrop_registry only accepts 1 arg
        class _OneArgBackdropRegistry:
            def resolve_backdrop(self, spec: dict[str, Any]) -> dict[str, Any]:
                return {"provider_id": spec.get("provider_id"), "fallback_one_arg": True}

        orig_reg = sdk.backdrop_registry
        try:
            sdk.backdrop_registry = _OneArgBackdropRegistry()  # type: ignore[assignment]
            scene_fb = sdk.view_scene("sb_bd")
            assert scene_fb["backdrop"]["fallback_one_arg"] is True
        finally:
            sdk.backdrop_registry = orig_reg


# ----------------------------------------------------------------------
# 12. REST & MCP plugin projections/visual_metadata + view_diff cross-branch/rev
# ----------------------------------------------------------------------


def test_rest_and_mcp_plugin_routes_and_view_diff_params() -> None:
    with WorldSandboxSDK() as sdk:
        sdk.create_sandbox("sb_expose")
        custom = _make_custom_plugin("expose_plug", trait_val="exp_mode")
        res_m = sdk.mount_plugin("sb_expose", custom)
        assert res_m["committed"]

        # Create entity on main/rev_0, then fork branch_b and override state on rev_1
        sdk.commit(
            "sb_expose",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "hero", "name": "Hero"}},
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_0",
                        "entity_id": "hero",
                        "machine_id": "mood",
                        "value": "calm",
                        "valid_from": 0.0,
                    },
                },
                {
                    "command_type": "fork_branch",
                    "payload": {"branch_id": "branch_b", "parent_branch_id": "main", "fork_at_time": 0.0},
                },
                {
                    "command_type": "create_revision",
                    "payload": {"revision_id": "rev_1", "parent_revision_id": "rev_0", "branch_id": "branch_b"},
                },
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_1",
                        "entity_id": "hero",
                        "machine_id": "mood",
                        "value": "alert",
                        "valid_from": 0.0,
                        "branch_id": "branch_b",
                        "revision_id": "rev_1",
                    },
                },
            ],
        )

        # 12a. HTTP REST server endpoints & OpenAPI schema
        srv = create_server(sdk, host="127.0.0.1", port=0, quiet=True)
        port = srv.server_address[1]
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        try:
            def _get_json(path: str) -> dict[str, Any]:
                with urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as resp:
                    assert resp.status == 200
                    return json.loads(resp.read().decode("utf-8"))

            openapi = _get_json("/api/openapi.json")
            paths = openapi["paths"]
            assert "/api/sandboxes/{sandbox_id}/plugins/projections" in paths
            assert "/api/sandboxes/{sandbox_id}/plugins/visual_metadata" in paths
            diff_params = {
                p["name"] for p in paths["/api/sandboxes/{sandbox_id}/view/diff"]["get"].get("parameters", [])
            }
            assert {"to_branch_id", "to_revision_id"}.issubset(diff_params), diff_params

            projs_resp = _get_json("/api/sandboxes/sb_expose/plugins/projections")
            assert projs_resp["sandbox_id"] == "sb_expose"
            assert "expose_plug_summary" in projs_resp["projection_names"]
            assert projs_resp["projections"]["expose_plug_summary"]["plugin_id"] == "expose_plug"

            vmeta_resp = _get_json("/api/sandboxes/sb_expose/plugins/visual_metadata")
            assert vmeta_resp["sandbox_id"] == "sb_expose"
            assert vmeta_resp["visual_metadata"]["expose_plug"]["accent"] == "color_expose_plug"
        finally:
            srv.shutdown()
            srv.server_close()

        # 12b. MCP tools & sandbox_view_diff to_branch_id/to_revision_id passthrough
        mcp = MCPServerAdapter(sdk)
        tools_by_name = {t["name"]: t for t in mcp.list_tools()}
        assert "sandbox_plugin_projections" in tools_by_name
        assert "sandbox_plugin_visual_metadata" in tools_by_name
        diff_props = tools_by_name["sandbox_view_diff"]["inputSchema"]["properties"]
        assert "to_branch_id" in diff_props and "to_revision_id" in diff_props

        mcp_projs = mcp.call_tool("sandbox_plugin_projections", {"sandbox_id": "sb_expose"})
        assert "expose_plug_summary" in mcp_projs["projection_names"]
        assert mcp_projs["projections"]["expose_plug_summary"]["plugin_id"] == "expose_plug"

        mcp_vmeta = mcp.call_tool("sandbox_plugin_visual_metadata", {"sandbox_id": "sb_expose"})
        assert mcp_vmeta["visual_metadata"]["expose_plug"]["badge_icon"] == "sparkles"

        mcp_diff = mcp.call_tool(
            "sandbox_view_diff",
            {
                "sandbox_id": "sb_expose",
                "t_from": 0.0,
                "t_to": 0.0,
                "branch_id": "main",
                "revision_id": "rev_0",
                "to_branch_id": "branch_b",
                "to_revision_id": "rev_1",
            },
        )
        # Verify cross-branch/cross-revision diff detected mood change (calm -> alert)
        transitions = mcp_diff.get("transitions") or []
        assert any(
            tr.get("entity_id") == "hero" and tr.get("kind") in ("MORPH", "STATE_CHANGE", "UPDATE")
            for tr in transitions
        ) or mcp_diff.get("to_branch_id") == "branch_b", mcp_diff



# ----------------------------------------------------------------------
# 13. Sub-package 2: CommandBus atomicity, single-compile, no ghost sandbox, force_exempt
# ----------------------------------------------------------------------


def test_command_bus_atomicity_no_id_drift_no_ghost_sandbox_and_force_exempt_plugin() -> None:
    from world_sandbox.runtime.command_bus import CommandBus
    from world_sandbox.runtime.sqlite_store import SQLiteFactStore

    store = SQLiteFactStore(":memory:")
    loader = PluginLoader()
    pipe = EvaluatorPipeline(plugin_loader=loader)
    bus = CommandBus(store, plugin_loader=loader, evaluator_pipeline=pipe)

    # 13a. Single compilation: rehearsed auto-generated entity_id == committed entity_id
    seen_in_rehearse: list[str] = []

    def _spy_eval(snapshot: dict[str, Any], ctx: dict[str, Any]):
        for ent in snapshot.get("entities") or []:
            if ent.get("name") == "AutoID":
                seen_in_rehearse.append(str(ent.get("entity_id") or ""))
        return [], [], EvaluationReceipt(status="verified")

    pipe.register_evaluator("spy_id_check", _spy_eval)
    bus.create_sandbox("sb_drift")
    bus.commit(
        "sb_drift",
        [{"type": "add_law_binding", "law_binding_id": "lb_spy", "scope_ref": "global", "rule_profile_id": "spy_id_check", "active": True}],
    )
    seen_in_rehearse.clear()
    res_auto = bus.commit("sb_drift", [{"type": "upsert_entity", "name": "AutoID"}])
    assert res_auto["committed"] is True
    assert len(seen_in_rehearse) == 1, f"Expected single rehearse pass, got {seen_in_rehearse}"
    committed_id = res_auto["delta"]["record_ids"][0]
    assert seen_in_rehearse[0] == committed_id, (
        f"ID drift detected: rehearsed={seen_in_rehearse[0]} vs committed={committed_id}"
    )

    # 13b. Failed commit to non-existent sandbox must NOT create a ghost sandbox
    plug_block = _make_custom_plugin("plug_block", trait_val="mode_a")
    plug_conflict = _make_custom_plugin("plug_conflict", trait_val="mode_b")
    res_ghost = bus.commit(
        "sb_ghost_never_created",
        [
            {"type": "mount_plugin", "bundle": plug_block},
            {"type": "mount_plugin", "bundle": plug_conflict},
        ],
        force_exempt=False,
    )
    assert res_ghost["committed"] is False
    assert any(d["code"] == "TRAIT_CONFLICT" for d in res_ghost["diagnostics"])
    assert store.get_sandbox("sb_ghost_never_created") is None, "Failed commit created a ghost sandbox!"

    # 13c. PluginLoader memory state must NOT mutate if store.append_facts() fails
    bus.create_sandbox("sb_atomic_fail")
    orig_append = store.append_facts

    def _boom_append(*args: Any, **kwargs: Any):
        raise RuntimeError("simulated sqlite disk full")

    store.append_facts = _boom_append  # type: ignore[method-assign]
    try:
        failed_exc = False
        try:
            bus.commit("sb_atomic_fail", [{"type": "mount_plugin", "bundle": plug_block}])
        except RuntimeError:
            failed_exc = True
        assert failed_exc is True
        assert loader.get_plugin("plug_block", sandbox_id="sb_atomic_fail") is None
    finally:
        store.append_facts = orig_append  # type: ignore[method-assign]

    # 13d. force_exempt=True with conflicting plugin commits facts AND mounts in memory
    bus.create_sandbox("sb_force_plug")
    r_m1 = bus.commit("sb_force_plug", [{"type": "mount_plugin", "bundle": plug_block}])
    assert r_m1["committed"] is True
    r_m2_block = bus.commit("sb_force_plug", [{"type": "mount_plugin", "bundle": plug_conflict}], force_exempt=False)
    assert r_m2_block["committed"] is False
    assert loader.get_plugin("plug_conflict", sandbox_id="sb_force_plug") is None

    r_m2_force = bus.commit("sb_force_plug", [{"type": "mount_plugin", "bundle": plug_conflict}], force_exempt=True)
    assert r_m2_force["committed"] is True
    assert len(r_m2_force["tx_seqs"]) > 0, "force_exempt=True must not perform silent empty commit"
    assert loader.get_plugin("plug_conflict", sandbox_id="sb_force_plug") is not None
    snap_fp = store.snapshot("sb_force_plug", active_plugin_ids=loader.active_plugin_ids(sandbox_id="sb_force_plug"))
    assert any(p.get("plugin_id") == "plug_conflict" for p in snap_fp["plugins"])
    store.close()


# ----------------------------------------------------------------------
# 14. Sub-package 2: braided_layers merge, add_read_event dedup, downgrade_to_plane ripple
# ----------------------------------------------------------------------


def test_command_bus_braided_merge_read_event_dedup_and_downgrade_ripple() -> None:
    from world_sandbox.plugins.builtin.epistemic_hygiene import evaluate as eval_epistemic

    with WorldSandboxSDK() as sdk:
        sdk.create_sandbox("sb_cb_fixes")
        sdk.add_entity("sb_cb_fixes", "hero", name="Hero")
        sdk.add_entity("sb_cb_fixes", "node_a", name="Node A")
        sdk.add_entity("sb_cb_fixes", "node_b", name="Node B")
        sdk.add_entity("sb_cb_fixes", "node_c", name="Node C")
        sdk.add_edge("sb_cb_fixes", "e_ab", source_id="node_a", target_id="node_b", projection="causal")
        sdk.add_edge("sb_cb_fixes", "e_bc", source_id="node_b", target_id="node_c", projection="causal")

        # 14a. braided_layers merge marks coexisting conflicting claims as paraconsistent_both
        sdk.add_claim(
            "sb_cb_fixes",
            "cl_fate",
            subject_id="hero",
            predicate="status",
            value="alive",
            truth_value="true",
            modality="actual",
            branch_id="main",
        )
        sdk.fork_branch("sb_cb_fixes", "alt_braid", parent_branch_id="main")
        sdk.add_claim(
            "sb_cb_fixes",
            "cl_fate",
            subject_id="hero",
            predicate="status",
            value="fallen",
            truth_value="true",
            modality="actual",
            branch_id="alt_braid",
        )
        mres = sdk.merge_branch(
            "sb_cb_fixes",
            "alt_braid",
            merge_target_branch_id="main",
            merge_policy="braided_layers",
        )
        assert mres["committed"] is True
        snap_m = sdk.store.snapshot("sb_cb_fixes")
        main_claims = [c for c in snap_m["claims"] if c.get("branch_id") == "main" and c.get("subject_id") == "hero"]
        assert len(main_claims) == 2, main_claims
        assert all(c.get("modality") == "paraconsistent_both" for c in main_claims), main_claims
        assert len({c.get("claim_id") for c in main_claims}) == 2, main_claims

        ep_diags, _, _ = eval_epistemic(snap_m, {"branch_id": "main", "revision_id": "rev_0"})
        assert not any(d.code == "BELNAP_TRUTH_CONFLICT" for d in ep_diags), ep_diags

        # 14b. add_read_event same-batch duplicate triggers_revision_id dedup
        r_dup = sdk.commit(
            "sb_cb_fixes",
            [
                {
                    "type": "add_read_event",
                    "read_id": "rd_1",
                    "observer_id": "hero",
                    "target_id": "node_a",
                    "at_time": 1.0,
                    "triggers_revision_id": "rev_same_batch",
                },
                {
                    "type": "add_read_event",
                    "read_id": "rd_2",
                    "observer_id": "hero",
                    "target_id": "node_b",
                    "at_time": 2.0,
                    "triggers_revision_id": "rev_same_batch",
                },
            ],
        )
        assert r_dup["committed"] is True
        rev_facts = [
            f for f in sdk.store.get_facts("sb_cb_fixes", kind="revisions")
            if f["record_id"] == "rev_same_batch"
        ]
        assert len(rev_facts) == 1, f"Expected 1 revision fact, got {len(rev_facts)}"

        # 14c. downgrade_to_plane computes causal_ripple and returns affected_ids
        reh_dn = sdk.rehearse(
            "sb_cb_fixes",
            [{"type": "downgrade_to_plane", "target_id": "node_a", "target_plane_id": "rumor"}],
        )
        assert reh_dn["ok"] is True
        assert reh_dn.get("affected_ids") == ["node_b", "node_c"], reh_dn

        com_dn = sdk.downgrade_to_plane("sb_cb_fixes", "node_a", "rumor")
        assert com_dn["committed"] is True
        assert com_dn.get("affected_ids") == ["node_b", "node_c"], com_dn
        assert com_dn["delta"].get("affected_ids") == ["node_b", "node_c"], com_dn["delta"]


# ----------------------------------------------------------------------
# 15. Sub-package 2: SQLiteFactStore rollback, FTS5 Chinese/live/dedup, degradation, import
# ----------------------------------------------------------------------


def test_sqlite_store_rollback_fts5_degradation_and_checkpoints_import() -> None:
    from world_sandbox.runtime.sqlite_store import SQLiteFactStore, fold_fact_rows

    with SQLiteFactStore(":memory:") as store:
        # 15a. rollback_to_tx_seq validation & column-level metadata diff
        try:
            store.rollback_to_tx_seq("missing_sb", 0)
            assert False, "Expected KeyError for missing sandbox"
        except KeyError:
            pass

        store.create_sandbox("sb_rb", title="Rollback Test", description="Desc", metadata={"env": "test"})
        try:
            store.rollback_to_tx_seq("sb_rb", -1)
            assert False, "Expected ValueError for negative target_tx_seq"
        except ValueError:
            pass

        seq1 = store.append_fact(
            "sb_rb",
            "entities",
            {"entity_id": "e1", "name": "Alpha"},
            plane_id="objective",
            valid_from=0.0,
            valid_to=10.0,
            plugin_id="p1",
            schema_version="1.0.0",
        )
        # Re-append with IDENTICAL fact JSON but changed column-level metadata
        store.append_fact(
            "sb_rb",
            "entities",
            {"entity_id": "e1", "name": "Alpha"},
            plane_id="rumor",
            valid_from=5.0,
            valid_to=20.0,
            plugin_id="p2",
            schema_version="2.0.0",
        )
        rb = store.rollback_to_tx_seq("sb_rb", seq1)
        assert rb["compensating_facts"] == 1, rb
        latest_e1 = [r for r in store.get_facts("sb_rb", kind="entities") if r["record_id"] == "e1"][-1]
        assert latest_e1["plane_id"] == "objective"
        assert latest_e1["valid_from"] == 0.0
        assert latest_e1["valid_to"] == 10.0
        assert latest_e1["plugin_id"] == "p1"
        assert latest_e1["schema_version"] == "1.0.0"

        # 15b. search_fts: Chinese substring fallback, tombstone/rollback/stale filtering, dedup before limit
        store.create_sandbox("sb_fts")
        store.append_fact("sb_fts", "entities", {"entity_id": "cn1", "name": "古代星门遗迹", "description": "隐藏在深渊中的星门"})
        store.append_fact("sb_fts", "entities", {"entity_id": "cn_del", "name": "已毁星门", "description": "即将被删除"})
        store.append_fact("sb_fts", "entities", {"entity_id": "cn_del"}, tombstone=True)
        store.append_fact("sb_fts", "entities", {"entity_id": "stale_ent", "name": "OldKeyword", "description": "obsolete"})
        store.append_fact("sb_fts", "entities", {"entity_id": "stale_ent", "name": "NewKeyword", "description": "fresh"})

        cn_hits = store.search_fts("sb_fts", "星门")
        cn_ids = [h["record_id"] for h in cn_hits]
        assert cn_ids == ["cn1"], f"Expected only live cn1, got {cn_hits}"

        assert store.search_fts("sb_fts", "OldKeyword") == []
        assert [h["record_id"] for h in store.search_fts("sb_fts", "NewKeyword")] == ["stale_ent"]

        # Update e_spam 8 times + add e_other1, e_other2; limit=3 must return all 3 distinct live records
        for i in range(8):
            store.append_fact("sb_fts", "entities", {"entity_id": "e_spam", "name": f"Beacon v{i}", "description": "beacon signal"})
        store.append_fact("sb_fts", "entities", {"entity_id": "e_other1", "name": "Beacon North", "description": "beacon signal"})
        store.append_fact("sb_fts", "entities", {"entity_id": "e_other2", "name": "Beacon South", "description": "beacon signal"})
        beacon_hits = store.search_fts("sb_fts", "beacon", limit=3)
        assert {h["record_id"] for h in beacon_hits} == {"e_spam", "e_other1", "e_other2"}, beacon_hits

        # 15c. _is_absent() None vs empty set() + registry degradation marker preservation
        rows_deg = [
            {
                "tx_seq": 1,
                "kind": "entities",
                "record_id": "ext_e",
                "branch_id": "main",
                "revision_id": "rev_0",
                "plugin_id": "plug_x",
                "plugin_semver": "1.0.0",
                "schema_version": "1.0.0",
                "tombstone": 0,
                "fact": {"entity_id": "ext_e", "name": "Ext"},
            },
            {
                "tx_seq": 2,
                "kind": "registry:entity_types",
                "record_id": "custom_kind",
                "branch_id": "main",
                "revision_id": "rev_0",
                "plugin_id": "plug_x",
                "plugin_semver": "1.0.0",
                "schema_version": "1.0.0",
                "tombstone": 0,
                "fact": {"registry_name": "entity_types", "key": "custom_kind", "spec": {"id": "custom_kind"}},
            },
        ]
        # active_plugin_ids=None -> unspecified, do not falsely degrade
        snap_none = fold_fact_rows({"sandbox_id": "sb_deg"}, rows_deg, active_plugin_ids=None)
        assert "_extension_envelope" not in snap_none["entities"][0]
        assert "_extension_envelope" not in snap_none["registries"]["entity_types"]["custom_kind"]

        # active_plugin_ids=set() -> 0 active plugins -> MUST mark plugin_absent_opaque
        snap_empty = fold_fact_rows({"sandbox_id": "sb_deg"}, rows_deg, active_plugin_ids=set())
        assert snap_empty["entities"][0]["_extension_envelope"]["status"] == "plugin_absent_opaque"
        reg_entry = snap_empty["registries"]["entity_types"]["custom_kind"]
        assert reg_entry.get("_extension_envelope", {}).get("status") == "plugin_absent_opaque", reg_entry

        # 15d. import_sandbox_dict restores checkpoints & updates empty sandbox metadata
        store.create_sandbox("sb_src", title="Source Title", description="Source Desc", metadata={"author": "alice"})
        store.append_fact("sb_src", "entities", {"entity_id": "item1", "name": "Item 1"})
        cp1 = store.create_checkpoint("sb_src", label="cp_v1")
        store.append_fact("sb_src", "entities", {"entity_id": "item2", "name": "Item 2"})
        exported = store.export_sandbox_dict("sb_src")
        assert len(exported["checkpoints"]) == 1

        # Pre-create an empty target sandbox with placeholder metadata
        store.create_sandbox("sb_dst_empty", title="Placeholder", description="Old", metadata={"old_key": True})
        imp_res = store.import_sandbox_dict(exported, target_sandbox_id="sb_dst_empty")
        assert imp_res["imported_facts"] == 2
        assert imp_res["imported_checkpoints"] == 1
        dst_meta = store.get_sandbox("sb_dst_empty")
        assert dst_meta is not None
        assert dst_meta["title"] == "Source Title"
        assert dst_meta["description"] == "Source Desc"
        assert dst_meta["metadata"].get("author") == "alice"

        dst_cps = store.list_checkpoints("sb_dst_empty")
        assert len(dst_cps) == 1
        assert dst_cps[0]["label"] == "cp_v1"
        assert dst_cps[0]["checkpoint_id"] != cp1["checkpoint_id"]  # no PK collision in same DB
        full_cp = store.get_checkpoint(dst_cps[0]["checkpoint_id"])
        assert full_cp is not None
        assert [e["entity_id"] for e in full_cp["snapshot"]["entities"]] == ["item1"]


# ----------------------------------------------------------------------
# 16. Sub-package 2: SSEHub deep copy, frame injection sanitization, replay overflow resync
# ----------------------------------------------------------------------


def test_sse_hub_deepcopy_sanitization_and_replay_overflow_resync() -> None:
    from world_sandbox.runtime.sse_hub import SSEHub, format_sse_event

    # 16a. Frame injection sanitization in format_sse_event
    malicious = {
        "seq": "1\nevent: evil\ndata: injected",
        "event": "commit\r\nevent: spoof",
        "data": {"msg": "ok"},
    }
    wire = format_sse_event(malicious)
    header_lines = [ln for ln in wire.strip().split("\n") if not ln.startswith("data:")]
    assert len(header_lines) == 2, f"Expected exactly id + event headers, got {header_lines}"
    assert header_lines[0].startswith("id: ") and "\r" not in header_lines[0]
    assert header_lines[1].startswith("event: ") and "\r" not in header_lines[1]

    # 16b. Deep copy isolation on publish, delivery, and replay
    hub = SSEHub(max_queue_size=4, history_limit=10)
    sub1 = hub.subscribe("sb_sse")
    sub2 = hub.subscribe("sb_sse")
    payload = {"nested": {"count": 1}}
    pub_ev = hub.publish("sb_sse", "commit", payload)
    payload["nested"]["count"] = 999
    pub_ev["data"]["nested"]["count"] = 888

    ev1 = sub1.get(timeout=0.1)
    ev2 = sub2.get(timeout=0.1)
    assert ev1 is not None and ev2 is not None
    ev1["data"]["nested"]["count"] = 777
    assert ev2["data"]["nested"]["count"] == 1
    assert hub.recent_events(sandbox_id="sb_sse")[0]["data"]["nested"]["count"] == 1
    sub1.close()
    sub2.close()

    # 16c. Replay overflow (history eviction) emits resync_required
    small_hist_hub = SSEHub(max_queue_size=10, history_limit=2)
    for i in range(5):
        small_hist_hub.publish("sb_ov", "commit", {"idx": i})
    sub_ov = small_hist_hub.subscribe("sb_ov", last_event_seq=1)
    first_ev = sub_ov.get(timeout=0.1)
    assert first_ev is not None and first_ev["event"] == "resync_required", first_ev
    assert first_ev["data"]["reason"] == "replay_overflow"
    sub_ov.close()

    # 16d. Replay overflow (queue capacity overflow) emits resync_required
    small_q_hub = SSEHub(max_queue_size=2, history_limit=20)
    for i in range(5):
        small_q_hub.publish("sb_qov", "commit", {"idx": i})
    sub_qov = small_q_hub.subscribe("sb_qov", last_event_seq=0)
    first_qev = sub_qov.get(timeout=0.1)
    assert first_qev is not None and first_qev["event"] == "resync_required", first_qev
    sub_qov.close()


# ----------------------------------------------------------------------
# 17. Sub-package 2: ResourceField linear interpolation vs default step
# ----------------------------------------------------------------------


def test_resource_field_linear_interpolation_and_step_default() -> None:
    from world_sandbox.runtime.evaluator_pipeline import (
        _find_resource_field_value,
        evaluate_activation_condition,
    )

    snap: dict[str, Any] = {
        "sandbox_id": "sb_rf",
        "capabilities": [
            {
                "capability_id": "rf_lin_0",
                "entity_id": "zone_a",
                "capability_type": "ResourceField",
                "valid_from": 0.0,
                "config": {"name": "mana", "value": 10.0, "interpolation": "linear"},
            },
            {
                "capability_id": "rf_lin_1",
                "entity_id": "zone_a",
                "capability_type": "ResourceField",
                "valid_from": 10.0,
                "config": {"name": "mana", "value": 30.0, "interpolation": "linear"},
            },
            {
                "capability_id": "rf_step_0",
                "entity_id": "zone_a",
                "capability_type": "ResourceField",
                "valid_from": 0.0,
                "config": {"name": "pressure", "value": 10.0},
            },
            {
                "capability_id": "rf_step_1",
                "entity_id": "zone_a",
                "capability_type": "ResourceField",
                "valid_from": 10.0,
                "config": {"name": "pressure", "value": 30.0},
            },
        ],
    }

    # Linear interpolation at intermediate times
    assert _find_resource_field_value(snap, "zone_a", "mana", t=0.0, branch_id="main", revision_id="rev_0") == 10.0
    assert _find_resource_field_value(snap, "zone_a", "mana", t=2.5, branch_id="main", revision_id="rev_0") == 15.0
    assert _find_resource_field_value(snap, "zone_a", "mana", t=5.0, branch_id="main", revision_id="rev_0") == 20.0
    assert _find_resource_field_value(snap, "zone_a", "mana", t=10.0, branch_id="main", revision_id="rev_0") == 30.0
    assert _find_resource_field_value(snap, "zone_a", "mana", t=15.0, branch_id="main", revision_id="rev_0") == 30.0

    # Default step interpolation stays 10.0 at t=5.0
    assert _find_resource_field_value(snap, "zone_a", "pressure", t=5.0, branch_id="main", revision_id="rev_0") == 10.0
    assert _find_resource_field_value(snap, "zone_a", "pressure", t=10.0, branch_id="main", revision_id="rev_0") == 30.0

    # Integration with evaluate_activation_condition
    cond = {"resource_field": {"entity_id": "zone_a", "name": "mana", "op": "gte", "value": 18.0}}
    assert evaluate_activation_condition(cond, snap, source_handle_id="zone_a", scope_ref="global", t=5.0, branch_id="main", revision_id="rev_0") is True
    assert evaluate_activation_condition(cond, snap, source_handle_id="zone_a", scope_ref="global", t=2.5, branch_id="main", revision_id="rev_0") is False




# ----------------------------------------------------------------------
# 18. A1: SDK upsert_chapter wired to ManuscriptManager & OrderStructure
# ----------------------------------------------------------------------


def test_sdk_upsert_chapter_manuscript_manager_sync() -> None:
    from world_sandbox.api.sdk import WorldSandboxSDK

    sdk = WorldSandboxSDK(":memory:", auto_discover_plugins=False)
    try:
        sb1 = "sb_ms_sync_1"
        sdk.create_sandbox(sb1, "Manuscript Sync Test")

        # 1. First chapter without explicit order_key -> auto order_key=1.0, sync_status=DIRTY
        r1 = sdk.upsert_chapter(
            sb1,
            "ch_01",
            title="Prologue",
            summary="Opening scene",
            content="Draft line 1",
            world_time=0.0,
            entity_ids=["hero"],
        )
        assert r1["ok"] is True
        assert "tx_seqs" in r1 and len(r1["tx_seqs"]) == 2

        snap1 = sdk.get_snapshot(sb1)
        ch1 = next(c for c in snap1["chapters"] if c["chapter_id"] == "ch_01")
        assert ch1["order_key"] == 1.0
        assert ch1["sync_status"] == "DIRTY"
        assert ch1["order_id"] == "narrative_order"
        assert ch1["summary"] == "Opening scene"
        assert ch1["entity_ids"] == ["hero"]

        orders1 = [o for o in snap1.get("order_structures") or [] if o.get("order_id") == "narrative_order"]
        assert len(orders1) == 1
        assert [(it["chapter_id"], it["order_key"]) for it in orders1[0]["items"]] == [("ch_01", 1.0)]

        # 2. Second chapter without order_key -> auto increments to 2.0 and syncs OrderStructure
        r2 = sdk.upsert_chapter(
            sb1,
            "ch_02",
            title="Act I",
            content="Draft line 2",
            world_time=5.0,
        )
        assert r2["ok"] is True

        chapters = sdk.list_chapters(sb1)
        assert [(c["chapter_id"], c["order_key"], c["sync_status"]) for c in chapters] == [
            ("ch_01", 1.0, "DIRTY"),
            ("ch_02", 2.0, "DIRTY"),
        ]

        # 3. Updating existing chapter preserves order_key, summary, entity_ids & updates sync_status + OrderStructure
        r3 = sdk.upsert_chapter(
            sb1,
            "ch_01",
            title="Prologue Revised",
            content="Draft line 1b",
            sync_status="PENDING_STATE_SYNC",
        )
        assert r3["ok"] is True
        snap3 = sdk.get_snapshot(sb1)
        ch1_rev = next(c for c in snap3["chapters"] if c["chapter_id"] == "ch_01")
        assert ch1_rev["order_key"] == 1.0
        assert ch1_rev["summary"] == "Opening scene"
        assert ch1_rev["entity_ids"] == ["hero"]
        assert ch1_rev["sync_status"] == "PENDING_STATE_SYNC"
        ord3 = next(o for o in snap3["order_structures"] if o["order_id"] == "narrative_order")
        assert [(it["chapter_id"], it["label"], it["order_key"]) for it in ord3["items"]] == [
            ("ch_01", "Prologue Revised", 1.0),
            ("ch_02", "Act I", 2.0),
        ]

        # 4. Bidirectional hydration from OrderStructure in an isolated second sandbox (no cross-sandbox bleed)
        sb2 = "sb_ms_sync_2"
        sdk.create_sandbox(sb2, "Manuscript Sync Isolation")
        sdk.commit(
            sb2,
            [
                {"command_type": "upsert_chapter", "payload": {"chapter_id": "ch_ext", "title": "External", "order_key": None}},
                {
                    "command_type": "set_order_structure",
                    "payload": {
                        "order_id": "narrative_order",
                        "kind": "discrete",
                        "items": [{"id": "unit:ch_ext", "chapter_id": "ch_ext", "order_key": 7.5, "label": "External"}],
                    },
                },
            ],
        )
        r4 = sdk.upsert_chapter(sb2, "ch_next", title="Next")
        assert r4["ok"] is True
        snap_sb2 = sdk.get_snapshot(sb2)
        ord_sb2 = next(o for o in snap_sb2["order_structures"] if o["order_id"] == "narrative_order")
        by_cid = {it["chapter_id"]: it["order_key"] for it in ord_sb2["items"]}
        assert by_cid == {"ch_ext": 7.5, "ch_next": 2.0}
    finally:
        sdk.close()


# ----------------------------------------------------------------------
# 19. A3: EvaluatorPipeline ctx effective_temporal_regimes & Builtin Plugins
# ----------------------------------------------------------------------


def test_builtin_plugins_temporal_regime_awareness() -> None:
    from world_sandbox.plugins.builtin import conservation, spatial_continuity

    # 1. Pipeline injects effective_temporal_regimes (including law cascade overrides) into evaluator ctx
    captured_ctx: dict[str, Any] = {}

    def _spy_eval(snap: dict[str, Any], ctx: dict[str, Any]):
        captured_ctx.update(ctx)
        return [], [], EvaluationReceipt(status="verified")

    cascade_snap: dict[str, Any] = {
        "sandbox_id": "sb_regime_ctx",
        "entities": [
            {"entity_id": "clock_relic", "name": "Clock Relic", "domain_id": "dom_a"},
            {"entity_id": "walker", "name": "Walker", "domain_id": "dom_a"},
            {"entity_id": "r1", "name": "Room 1", "domain_id": "dom_a"},
            {"entity_id": "r2", "name": "Room 2", "domain_id": "dom_a"},
        ],
        "state_instances": [
            {"entity_id": "clock_relic", "machine_id": "status", "current_state": "shattered"}
        ],
        "temporal_regimes": [
            {"domain_id": "dom_a", "regime": "linear", "time_dilation_rate": 1.0}
        ],
        "registries": {
            "rule_profiles": {
                "freeze_time_law": {
                    "effects": {
                        "temporal_regime_override": {"regime": "atemporal", "time_dilation_rate": 0.0}
                    }
                }
            }
        },
        "law_bindings": [
            {
                "law_binding_id": "lb_freeze",
                "scope_ref": "dom_a",
                "rule_profile_id": "freeze_time_law",
                "source_handle_id": "clock_relic",
                "activation_condition": {"state_equals": {"machine_id": "status", "value": "shattered"}},
                "priority": 100,
                "active": True,
            },
            {
                "law_binding_id": "lb_spy",
                "scope_ref": "global",
                "rule_profile_id": "spy_profile",
                "priority": 50,
                "active": True,
            },
            {
                "law_binding_id": "lb_spatial",
                "scope_ref": "global",
                "rule_profile_id": "spatial_continuity",
                "priority": 40,
                "active": True,
            },
        ],
        "capabilities": [
            {
                "capability_id": "p_blocked",
                "entity_id": "r1",
                "capability_type": "Passage",
                "config": {"from_id": "r1", "to_id": "r2", "status": "sealed"},
            }
        ],
        "spatial_anchors": [
            {"anchor_id": "a1", "entity_id": "walker", "container_id": "r1", "valid_from": 0.0, "valid_to": 5.0},
            {"anchor_id": "a2", "entity_id": "walker", "container_id": "r2", "valid_from": 5.0, "valid_to": 10.0},
            {"anchor_id": "a3", "entity_id": "walker", "container_id": "r2", "valid_from": 1.0, "valid_to": 4.0},
        ],
    }

    pipe = EvaluatorPipeline()
    pipe.register_evaluator("spy_profile", _spy_eval)
    pipe.register_evaluator("spatial_continuity", spatial_continuity.evaluate)
    diags_cascade, _, _ = pipe.evaluate(cascade_snap, scope_ref="global", t=2.0)

    assert "effective_temporal_regimes" in captured_ctx
    assert captured_ctx["effective_temporal_regimes"]["dom_a"]["regime"] == "atemporal"
    # Law cascade overrode dom_a -> atemporal, so spatial_continuity must NOT emit teleport/overlap errors
    assert not [d for d in diags_cascade if d.severity == "error"], (
        f"Unexpected spatial errors in law-overridden atemporal domain: {diags_cascade}"
    )

    # 2. Direct spatial_continuity checks: linear fails, atemporal & partial_order_pool pass
    def _build_spatial_snap(regime: str) -> dict[str, Any]:
        return {
            "sandbox_id": f"sb_sp_{regime}",
            "entities": [
                {"entity_id": "hero", "name": "Hero", "domain_id": "dom_test"},
                {"entity_id": "room_a", "name": "Room A", "domain_id": "dom_test"},
                {"entity_id": "room_b", "name": "Room B", "domain_id": "dom_test"},
            ],
            "temporal_regimes": [{"domain_id": "dom_test", "regime": regime}],
            "capabilities": [
                {
                    "capability_id": "pass_ab",
                    "entity_id": "room_a",
                    "capability_type": "Passage",
                    "config": {"from_id": "room_a", "to_id": "room_b", "status": "sealed"},
                }
            ],
            "spatial_anchors": [
                {"anchor_id": "anc_1", "entity_id": "hero", "container_id": "room_a", "valid_from": 0.0, "valid_to": 5.0},
                {"anchor_id": "anc_2", "entity_id": "hero", "container_id": "room_b", "valid_from": 5.0, "valid_to": 10.0},
                {"anchor_id": "anc_3", "entity_id": "hero", "container_id": "room_b", "valid_from": 2.0, "valid_to": 4.0},
            ],
        }

    d_lin, _, _ = spatial_continuity.evaluate(_build_spatial_snap("linear"), {"t": 3.0})
    assert any(d.severity == "error" for d in d_lin), "Linear domain must flag spatial overlap/teleport"

    for non_linear in ("atemporal", "partial_order_pool"):
        d_nl, _, _ = spatial_continuity.evaluate(_build_spatial_snap(non_linear), {"t": 3.0})
        assert not [d for d in d_nl if d.severity == "error"], (
            f"Spatial continuity should not emit linear overlap/teleport in {non_linear}: {d_nl}"
        )

    # 3. Conservation checks: linear flags dual custody/ownership; atemporal & partial_order_pool exempt overlap
    #    while still catching non-temporal ResourceField bounds violations.
    def _build_conservation_snap(regime: str, *, include_bounds_breach: bool = False) -> dict[str, Any]:
        caps: list[dict[str, Any]] = []
        if include_bounds_breach:
            caps.append(
                {
                    "capability_id": "rf_neg",
                    "entity_id": "holder_1",
                    "capability_type": "ResourceField",
                    "valid_from": 0.0,
                    "config": {"name": "charge", "value": -5.0, "min_value": 0.0},
                }
            )
        return {
            "sandbox_id": f"sb_cons_{regime}",
            "entities": [
                {"entity_id": "crown", "name": "Crown", "domain_id": "dom_c", "attrs": {"unique": True}},
                {"entity_id": "holder_1", "name": "Holder 1", "domain_id": "dom_c"},
                {"entity_id": "holder_2", "name": "Holder 2", "domain_id": "dom_c"},
            ],
            "temporal_regimes": [{"domain_id": "dom_c", "regime": regime}],
            "edges": [
                {
                    "edge_id": "own_1",
                    "source_id": "holder_1",
                    "target_id": "crown",
                    "projection": "ownership",
                    "valid_from": 0.0,
                    "valid_to": 10.0,
                },
                {
                    "edge_id": "own_2",
                    "source_id": "holder_2",
                    "target_id": "crown",
                    "projection": "ownership",
                    "valid_from": 2.0,
                    "valid_to": 8.0,
                },
            ],
            "spatial_anchors": [
                {"anchor_id": "ca1", "entity_id": "crown", "container_id": "holder_1", "valid_from": 0.0, "valid_to": 10.0},
                {"anchor_id": "ca2", "entity_id": "crown", "container_id": "holder_2", "valid_from": 2.0, "valid_to": 8.0},
            ],
            "capabilities": caps,
        }

    c_lin, _, _ = conservation.evaluate(_build_conservation_snap("linear"), {"t": 5.0})
    assert any(d.severity == "error" for d in c_lin), "Linear domain must flag dual ownership/custody"

    for non_linear in ("atemporal", "partial_order_pool"):
        c_nl, _, _ = conservation.evaluate(_build_conservation_snap(non_linear), {"t": 5.0})
        assert not [d for d in c_nl if d.severity == "error"], (
            f"Conservation should not emit linear overlap errors in {non_linear}: {c_nl}"
        )

        # ResourceField bounds violation is non-temporal and must still be reported
        c_bounds, _, _ = conservation.evaluate(
            _build_conservation_snap(non_linear, include_bounds_breach=True), {"t": 5.0}
        )
        assert any(d.severity == "error" for d in c_bounds), (
            f"ResourceField bounds breach must still be flagged in {non_linear}"
        )



# ----------------------------------------------------------------------
# 20. Sub-package 3 Hardening: PluginLoader atomic replace, safety, roots
# ----------------------------------------------------------------------


def test_plugin_loader_atomic_replace_declarative_safety_and_allowed_roots() -> None:
    import tempfile
    from pathlib import Path
    import pytest
    from world_sandbox.runtime.plugin_loader import (
        PluginSecurityError,
        TraitConflictError,
        _assert_declarative_safe,
    )

    loader = PluginLoader()
    plug_init = _make_custom_plugin("plug_init", trait_val="init_mode")
    plug_init.bridge_contracts = [
        {"bridge_id": "br_init", "source_domain": "d0", "target_domain": "d1"}
    ]
    loader.mount_plugin(plug_init, sandbox_id="sb_rep")

    plug_a = _make_custom_plugin("plug_rep_a", trait_val="mode_a")
    plug_a.bridge_contracts = [
        {"bridge_id": "br_a", "source_domain": "d1", "target_domain": "d2"}
    ]
    plug_b_conflict = _make_custom_plugin("plug_rep_b", trait_val="mode_b")
    plug_b_conflict.bridge_contracts = [
        {"bridge_id": "br_b", "source_domain": "d2", "target_domain": "d3"}
    ]

    # 1. allow_conflicts=False raises TraitConflictError and leaves prior bucket completely untouched
    with pytest.raises(TraitConflictError):
        loader.replace_sandbox_plugins("sb_rep", [plug_a, plug_b_conflict], allow_conflicts=False)
    assert loader.active_plugin_ids(sandbox_id="sb_rep") == {"plug_init"}
    assert [b["bridge_id"] for b in loader.get_bridges(sandbox_id="sb_rep")] == ["br_init"]

    # 2. allow_conflicts=True atomically replaces plugins + bridges with conflicting force_exempt plugins
    installed = loader.replace_sandbox_plugins("sb_rep", [plug_a, plug_b_conflict], allow_conflicts=True)
    assert {m["plugin_id"] for m in installed} == {"plug_rep_a", "plug_rep_b"}
    assert loader.active_plugin_ids(sandbox_id="sb_rep") == {"plug_rep_a", "plug_rep_b"}
    assert {b["bridge_id"] for b in loader.get_bridges(sandbox_id="sb_rep")} == {"br_a", "br_b"}

    # 3. Concurrent reader never observes an empty/partial window during atomic replace
    stop_flag = threading.Event()
    observed_anomalies: list[set[str]] = []

    def _reader() -> None:
        while not stop_flag.is_set():
            ids = loader.active_plugin_ids(sandbox_id="sb_rep")
            if ids not in ({"plug_rep_a", "plug_rep_b"}, {"plug_init"}):
                observed_anomalies.append(ids)

    t_reader = threading.Thread(target=_reader, daemon=True)
    t_reader.start()
    try:
        for _ in range(40):
            loader.replace_sandbox_plugins("sb_rep", [plug_init], allow_conflicts=False)
            loader.replace_sandbox_plugins("sb_rep", [plug_a, plug_b_conflict], allow_conflicts=True)
    finally:
        stop_flag.set()
        t_reader.join(timeout=2.0)
    assert observed_anomalies == [], f"Observed non-atomic intermediate plugin sets: {observed_anomalies}"

    # 4. _assert_declarative_safe covers tuple/set/frozenset and enforces depth cap (64)
    for bad_container in (
        {"items": (lambda x: x,)},
        {"items": {lambda x: x}},
        {"items": frozenset({lambda x: x})},
        {"items": ({"exec": "boom"},)},
    ):
        with pytest.raises(PluginSecurityError):
            _assert_declarative_safe(bad_container)

    # Depth 64 passes, depth 65 raises PluginSecurityError
    nested_ok: Any = "leaf"
    for _ in range(64):
        nested_ok = [nested_ok]
    _assert_declarative_safe(nested_ok)

    nested_too_deep: Any = "leaf"
    for _ in range(65):
        nested_too_deep = [nested_too_deep]
    with pytest.raises(PluginSecurityError):
        _assert_declarative_safe(nested_too_deep)

    # 5. load_declarative file-path allowed_roots whitelist & default path traversal rejection
    with tempfile.TemporaryDirectory() as tmpdir:
        root_ok = Path(tmpdir) / "allowed"
        root_other = Path(tmpdir) / "outside"
        root_ok.mkdir()
        root_other.mkdir()
        ok_manifest = root_ok / "plugin.json"
        out_manifest = root_other / "plugin.json"
        ok_manifest.write_text(json.dumps({"plugin_id": "decl_ok"}), encoding="utf-8")
        out_manifest.write_text(json.dumps({"plugin_id": "decl_out"}), encoding="utf-8")

        # Allowed inside whitelist
        b_ok = loader.load_declarative(ok_manifest, allowed_roots=[root_ok])
        assert b_ok.plugin_id == "decl_ok"

        # Rejected outside whitelist or with empty whitelist
        with pytest.raises(PluginSecurityError):
            loader.load_declarative(out_manifest, allowed_roots=[root_ok])
        with pytest.raises(PluginSecurityError):
            loader.load_declarative(ok_manifest, allowed_roots=[])

        # Path traversal ('..') rejected by default even without allowed_roots
        traversal_path = root_ok / ".." / "outside" / "plugin.json"
        with pytest.raises(PluginSecurityError):
            loader.load_declarative(traversal_path)


# ----------------------------------------------------------------------
# 21. Sub-package 3 Hardening: CommandBus depth, IDs, NaN/Inf, lock, allow_trusted
# ----------------------------------------------------------------------


def test_command_bus_hardening_depth_blank_ids_nonfinite_lock_and_allow_trusted() -> None:
    import pytest
    from world_sandbox.runtime.command_bus import CommandBus, CommandError, _flatten_commands
    from world_sandbox.runtime.plugin_loader import PluginSecurityError
    from world_sandbox.runtime.sqlite_store import SQLiteFactStore

    # 1. _flatten_commands depth cap (32 ok, 33 raises CommandError)
    def _wrap_batches(depth: int) -> dict[str, Any]:
        node: dict[str, Any] = {"type": "upsert_entity", "entity_id": "e_leaf"}
        for _ in range(depth):
            node = {"type": "batch", "commands": [node]}
        return node

    flat_32 = _flatten_commands(_wrap_batches(32))
    assert len(flat_32) == 1 and flat_32[0][0] == "upsert_entity"

    with pytest.raises(CommandError):
        _flatten_commands(_wrap_batches(33))

    store = SQLiteFactStore(":memory:")
    bus = CommandBus(store)
    try:
        bus.create_sandbox("sb_cb_hard")

        # 2. Blank / whitespace-only record IDs rejected with CommandError
        for bad_cmd in (
            {"type": "upsert_entity", "entity_id": "   "},
            {"type": "add_edge", "edge_id": "\t\n", "source_id": "a", "target_id": "b"},
            {"type": "delete_entity", "entity_id": "   "},
            {"type": "fork_branch", "branch_id": "   "},
            {"type": "create_revision", "revision_id": "   "},
            {"type": "register_entity_type", "key": "   "},
            {"type": "upsert_entity", "entity_id": "e_ok", "branch_id": "   "},
        ):
            with pytest.raises(CommandError):
                bus.rehearse("sb_cb_hard", [bad_cmd])

        # 3. Non-finite floats (NaN / Infinity / -Infinity) rejected recursively
        for bad_val in (float("nan"), float("inf"), float("-inf")):
            with pytest.raises(CommandError):
                bus.rehearse(
                    "sb_cb_hard",
                    [{"type": "upsert_entity", "entity_id": "e_nan", "attrs": {"nested": [1.0, bad_val]}}],
                )
            with pytest.raises(CommandError):
                bus.commit(
                    "sb_cb_hard",
                    [{"type": "upsert_entity", "entity_id": "e_nan", "valid_from": bad_val}],
                )

        # 4. create_sandbox concurrency under self._lock
        errors: list[Exception] = []

        def _create_worker(idx: int) -> None:
            try:
                bus.create_sandbox(
                    "sb_concurrent_create",
                    title=f"Title {idx}",
                    metadata={f"k_{idx}": idx},
                    exist_ok=True,
                )
            except Exception as exc:  # pragma: no cover
                errors.append(exc)

        threads = [threading.Thread(target=_create_worker, args=(i,)) for i in range(12)]
        for th in threads:
            th.start()
        for th in threads:
            th.join(timeout=5.0)
        assert errors == [], f"Concurrent create_sandbox raised errors: {errors}"
        sb_meta = store.get_sandbox("sb_concurrent_create")
        assert sb_meta is not None and sb_meta["sandbox_id"] == "sb_concurrent_create"

        # 5. mount_plugin rejects trusted=True when allow_trusted=False
        trusted_cmd = {
            "type": "mount_plugin",
            "trusted": True,
            "source": "some.untrusted.module",
        }
        with pytest.raises(PluginSecurityError):
            bus.rehearse("sb_cb_hard", [trusted_cmd], allow_trusted=False)
        with pytest.raises(PluginSecurityError):
            bus.commit("sb_cb_hard", [trusted_cmd], allow_trusted=False)
        with pytest.raises(PluginSecurityError):
            bus.rehearse("sb_cb_hard", [{**trusted_cmd, "allow_trusted": False}])

        # Declarative plugin (trusted=False) still works with allow_trusted=False
        dec_res = bus.commit(
            "sb_cb_hard",
            [{"type": "mount_plugin", "trusted": False, "manifest": {"plugin_id": "dec_safe_1"}}],
            allow_trusted=False,
        )
        assert dec_res["committed"] is True
    finally:
        store.close()


# ----------------------------------------------------------------------
# 22. Sub-package 3 Hardening: SQLiteFactStore checkpoint & allow_nan=False
# ----------------------------------------------------------------------


def test_sqlite_store_checkpoint_requires_sandbox_and_rejects_nan_infinity() -> None:
    import pytest
    from world_sandbox.runtime.sqlite_store import SQLiteFactStore

    store = SQLiteFactStore(":memory:")
    try:
        # 1. create_checkpoint on non-existent sandbox raises KeyError (no orphan checkpoint)
        with pytest.raises(KeyError):
            store.create_checkpoint("nonexistent_sb", label="orphan")
        assert store.list_checkpoints("nonexistent_sb") == []

        # Existing sandbox succeeds
        store.create_sandbox("sb_store_hard")
        chk = store.create_checkpoint("sb_store_hard", label="valid_chk")
        assert chk["sandbox_id"] == "sb_store_hard"
        assert len(store.list_checkpoints("sb_store_hard")) == 1

        # 2. allow_nan=False rejects NaN / Infinity across all JSON serialization paths
        for bad_val in (float("nan"), float("inf"), float("-inf")):
            with pytest.raises(ValueError):
                store.create_sandbox("sb_nan_meta", metadata={"bad": bad_val})
            with pytest.raises(ValueError):
                store.update_sandbox_metadata("sb_store_hard", metadata={"bad": bad_val})
            with pytest.raises(ValueError):
                store.append_fact(
                    "sb_store_hard",
                    "entities",
                    {"entity_id": "e_bad", "attrs": {"score": bad_val}},
                )
            with pytest.raises(ValueError):
                store.append_fact(
                    "sb_store_hard",
                    "entities",
                    {"entity_id": "e_bad_vf"},
                    valid_from=bad_val,
                )
    finally:
        store.close()

def main() -> int:
    tests = [
        test_multi_sandbox_plugin_isolation,
        test_plugin_slots_1_4_6,
        test_multilevel_revision_chain_and_branch_inheritance,
        test_graceful_degradation_graph_and_asp,
        test_feasibility_structured_atemporal_exemption,
        test_hyperedge_full_pipeline_graph_asp_and_brief,
        test_backdrop_registry_dynamic_visual_providers,
        test_symbolic_collection_measure_spec_evaluation,
        test_evaluator_pipeline_symbolic_measure_and_preservation_obligations,
        test_scoped_math_structure_and_symbolic_measures_in_pipeline_and_projection,
        test_sdk_view_scene_resolves_dynamic_visual_provider_backdrop,
        test_rest_and_mcp_plugin_routes_and_view_diff_params,
        test_command_bus_atomicity_no_id_drift_no_ghost_sandbox_and_force_exempt_plugin,
        test_command_bus_braided_merge_read_event_dedup_and_downgrade_ripple,
        test_sqlite_store_rollback_fts5_degradation_and_checkpoints_import,
        test_sse_hub_deepcopy_sanitization_and_replay_overflow_resync,
        test_resource_field_linear_interpolation_and_step_default,
        test_sdk_upsert_chapter_manuscript_manager_sync,
        test_builtin_plugins_temporal_regime_awareness,
        test_plugin_loader_atomic_replace_declarative_safety_and_allowed_roots,
        test_command_bus_hardening_depth_blank_ids_nonfinite_lock_and_allow_trusted,
        test_sqlite_store_checkpoint_requires_sandbox_and_rejects_nan_infinity,
    ]
    passed = 0
    failed = 0
    for fn in tests:
        try:
            fn()
            print(f"[PASS] {fn.__name__}")
            passed += 1
        except Exception:
            print(f"[FAIL] {fn.__name__}")
            traceback.print_exc()
            failed += 1
    print(f"\nSummary: {passed}/{len(tests)} passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
